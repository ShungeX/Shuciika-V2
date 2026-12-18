// ─── Núcleo de sesión: instalación, consultas y transiciones de estado ──────
// Trabaja sobre la sesión del combate existente (functions/Duelo/sesionesCombate.js): `teams`,
// `ronda`, `addLog`. Estado del módulo: session.disonancia; enemigo: npc.dis; jugador en
// combate: pj.disCombate; Disonancia persistente del jugador: pj.disJugador.

const { ENEMIGO, ARRAIGO, DANIO, HOSTILIDAD, JUGADOR, PROPUESTAS, PENDIENTES } = require("./config")
const E = require("./enemigo")
const J = require("./jugador")
const R = require("./recelo")
const T = require("./textos")
const { porDefecto } = require("./azar")

// ─── Instalación ─────────────────────────────────────────────────────────────

function estadoCombateJugador() {
    return {
        // Postura inicial: de reojo (decisión de Angel, 2026-12-12; el documento decía Neutral)
        mirada: { postura: "lado", objetivoId: null },
        cambioGratisUsado: false,
        afinoEsteTurno: false,
        protegiendo: null,
        dejoProtegerEsteTurno: false,
        desfasePendiente: false,
        defendioEnAviso: false,
        inmuneDesfase: 0,
        falsoPasivoCastigo: null,     // id del Externo que castiga el próximo golpe
    }
}

/**
 * Activa el módulo en una sesión. Medidores de enemigo SOLO con NPCs/criaturas: en PvP nunca
 * se instala (DECIDIDO). Un NPC participa si trae `disDatos` ({ plantilla, modificadores, grado,
 * arraigoZona, dBase, lider }).
 * @param {Object} session
 * @param {{ rng?: Function, zona?: { recelo, ultimoDia }, crearNPC?: Function }} [o]
 * @returns {boolean} si quedó activo
 */
function instalar(session, o = {}) {
    // TODO [PENDIENTE §3 / §22.5]: Disonancia total del jugador en PvP ("solo D_j, cuando sea
    // relevante"). Sin regla todavía: en PvP el módulo no se instala.
    if (!session || String(session.type).toLowerCase() === "pvp") return false
    // Jugadores en los dos bandos = combate entre jugadores: los medidores nunca aplican (DECIDIDO)
    if (session.teams.filter(t => t.some(c => !c.isNPC)).length > 1) return false
    // TODO [PENDIENTE §22.8]: clase C (eventos sin combate) no usa plantillas; aquí no entra.
    const rng = o.rng ?? porDefecto
    // Solo los NPC del bando enemigo son disonantes (un aliado NPC pelea normal). Un NPC con
    // habilidad única (Sosias, El Anfitrión y sus reflejos) nunca lo es: sus fases y su turno propio
    // chocarían con el ciclo y con Afinar (el Anfitrión hereda los campos de Sosias al disfrazarse).
    const npcs = equipoEnemigos(session).filter(c => c.isNPC && c.disDatos && !c.habilidadUnica)
    for (const c of equipoEnemigos(session)) if (c.habilidadUnica) delete c.disDatos
    if (!npcs.length) return false

    const zona = o.zona ?? null
    if (zona) R.aplicarDecaimiento(zona)
    session.disonancia = {
        activo: true, rng, zona, ritmo: [], faunaMuerta: [], llevados: [],
        crearNPC: o.crearNPC ?? null,
    }
    for (const npc of npcs) {
        npc.dis = E.crearEstadoEnemigo({ ...npc.disDatos, recelo: zona?.recelo ?? 0 }, rng)
    }
    for (const pj of jugadores(session)) prepararJugador(pj)
    return true
}

function prepararJugador(pj) {
    pj.disCombate = estadoCombateJugador()
    pj.disJugador = J.normalizar(pj.disJugadorDatos ?? pj.disJugador ?? {})
}

const activo = (session) => Boolean(session?.disonancia?.activo && session.type !== "pvp")
const rngDe = (session) => session?.disonancia?.rng ?? porDefecto

// ─── Consultas ───────────────────────────────────────────────────────────────

/** Índice del equipo de los jugadores (el que tiene algún no-NPC). */
function equipoJugadoresIdx(session) {
    const i = session.teams.findIndex(t => t.some(c => !c.isNPC))
    return i < 0 ? 0 : i
}
const equipoJugadores = (session) => session.teams[equipoJugadoresIdx(session)]
const equipoEnemigos = (session) => session.teams[1 - equipoJugadoresIdx(session)]

const jugadores = (session) => session.teams.flat().filter(c => !c.isNPC)
/** Jugadores que siguen en juego (no caídos ni fuera por Disonancia). */
const jugadoresActivos = (session) => jugadores(session).filter(c => !c.defeated && !c.disCombate?.fuera)
const enemigosDisonantes = (session) => equipoEnemigos(session).filter(E.esDisonante)
const enemigosActivos = (session) => equipoEnemigos(session).filter(c => c.isNPC && !c.defeated && (!c.dis || E.esActivo(c)))
/** Criaturas incapacitadas por Desprendimiento que siguen vivas. */
const incapacitados = (session) => session.teams.flat().filter(c => c.dis?.estado === "incapacitado" && !c.defeated && c.HP > 0)

const buscar = (session, id) => session.teams.flat().find(c => String(c.ID) === String(id)) ?? null

function log(session, texto, extra = {}) {
    session?.addLog?.("objeto", {
        autor: extra.autor || "",
        item: { Nombre: "Disonancia", Tipo: "sistema", tipo: "sistema" },
        efectos: [], objetivos: [], textoLog: texto, disonancia: true, ...extra,
    })
}

// ─── Transiciones de enemigo ─────────────────────────────────────────────────

/** Quita la mirada fija de todos los jugadores que miraban a `npc` (PROPUESTA 4.3). */
function autoDesfijar(session, npc) {
    if (!PROPUESTAS.MIRAR_AUTO_DESFIJAR) return
    for (const pj of jugadores(session)) {
        const m = pj.disCombate?.mirada
        if (m?.postura === "fijo" && String(m.objetivoId) === String(npc.ID)) {
            pj.disCombate.mirada = { postura: "lado", objetivoId: null }   // vuelve a mirar de reojo; no gasta el cambio gratis
        }
    }
}

/** Saca al enemigo del combate como resuelto (afinado, dejado, destruido). */
function resolver(session, npc, estado) {
    npc.dis.estado = estado
    npc.dis.senalRuptura = false
    npc.defeated = true
    npc.resueltoPor = estado
    delete npc.activeCast
    autoDesfijar(session, npc)
}

/** Afinado (sale con vida). Si es el Líder de una Manada, −15 D al resto (16). */
function afinarEnemigo(session, npc, texto) {
    resolver(session, npc, "afinado")
    if (texto) log(session, texto)
    if (npc.dis.lider && npc.dis.grupo === "manada") {
        log(session, T.afinar.lider(npc.Nombre))
        for (const otro of enemigosDisonantes(session)) {
            if (otro === npc || otro.dis.grupo !== "manada" || !E.esActivo(otro)) continue
            E.cambiarD(otro, ARRAIGO.MANADA_LIDER_D)
            if (otro.dis.d <= 0) afinarEnemigo(session, otro, T.afinar.dCero(otro.Nombre))
        }
    }
}

/**
 * Muerte de una criatura (HP 0). Clase A o incapacitada → fauna muerta (Recelo). Un Remanente
 * destruido no suma Recelo y afina a su anfitrión si vive.
 */
function alMorir(session, npc) {
    const dis = npc.dis
    if (!dis || E.estaResuelto(npc)) return
    if (dis.clase === "B") {
        resolver(session, npc, "destruido")
        if (dis.anfitrionId) {
            const anfitrion = buscar(session, dis.anfitrionId)
            if (anfitrion && anfitrion.dis?.estado === "incapacitado" && anfitrion.HP > 0) {
                afinarEnemigo(session, anfitrion, T.arraigo.remanenteDestruido(anfitrion.Nombre))
                anfitrion.defeated = true
            }
        }
        return
    }
    const eraIncapacitado = dis.estado === "incapacitado"
    dis.estado = "muerto"
    npc.defeated = true
    autoDesfijar(session, npc)
    for (const pj of jugadores(session)) if (String(pj.disCombate?.protegiendo) === String(npc.ID)) pj.disCombate.protegiendo = null
    registrarFaunaMuerta(session, npc)
    log(session, eraIncapacitado ? T.estado.incapacitadoMuere(npc.Nombre) : T.estado.muerte(npc.Nombre))
    // 8: muerte de otro miembro del grupo → H +15 a los demás
    let tensos = false
    for (const otro of enemigosDisonantes(session)) {
        if (otro === npc || !E.esActivo(otro) || otro.dis.clase !== "A") continue
        E.cambiarH(otro, HOSTILIDAD.MUERTE_MIEMBRO_GRUPO)
        tensos = true
    }
    if (tensos) log(session, T.estado.grupoTenso(npc.Nombre))
}

function registrarFaunaMuerta(session, npc) {
    const reg = { id: npc.ID, nombre: npc.Nombre, cria: Boolean(npc.dis.cria) }
    session.disonancia.faunaMuerta.push(reg)
    if (session.disonancia.zona) R.registrarMuerteFauna(session.disonancia.zona, { cria: reg.cria })
}

/** Añade un combatiente a mitad de combate y le da su lugar en el compás. */
function insertarCombatiente(session, equipo, c) {
    equipo.push(c)
    if (c.effectiveTempo) {
        c.valorCompas = Math.min(1000, Math.floor(1000 / c.effectiveTempo))
        c.bolitaPos = c.valorCompas
        if (session.compasMax !== undefined && c.valorCompas > session.compasMax) session.actuaronEsteSubturno?.add(c.ID)
    }
    if (c.ownerId && session.mensajes?.jugadores && !c.isNPC) session.mensajes.jugadores.set(String(c.ownerId), { channelId: null, messageId: null })
}

function quitarDeEquipo(session, c) {
    for (const t of session.teams) {
        const i = t.indexOf(c)
        if (i >= 0) t.splice(i, 1)
    }
}

/**
 * Desprendimiento (10.3): el anfitrión queda Incapacitado en el bando del jugador con
 * HP = máx(actual, 40% máx) y D = 0; aparece un Remanente (clase B).
 */
function desprender(session, npc) {
    const dis = npc.dis
    dis.estado = "incapacitado"
    dis.desprendido = true
    dis.senalRuptura = false
    dis.d = 0
    delete npc.activeCast
    const hpMax = Number(npc.stats?.hpMax) || npc.HP
    npc.HP = Math.max(npc.HP, Math.ceil(ARRAIGO.HP_INCAPACITADO_MIN * hpMax))
    npc.defeated = false
    autoDesfijar(session, npc)
    quitarDeEquipo(session, npc)
    equipoJugadores(session).push(npc)   // bando del jugador; no actúa (ver turnoEnemigo)
    log(session, T.arraigo.desprendimiento(npc.Nombre))

    const rem = crearRemanente(session, npc)
    if (rem) {
        dis.remanenteId = rem.ID
        insertarCombatiente(session, equipoEnemigos(session), rem)
    }
    return rem
}

function crearRemanente(session, anfitrion) {
    const fabrica = session.disonancia.crearNPC ?? crearNPCPorDefecto
    const hpMax = Number(anfitrion.stats?.hpMax) || anfitrion.HP
    // TODO [PENDIENTE]: HP del Remanente "según el tier" (valores de Angel). Hoy: HP máx. del anfitrión.
    const hp = PENDIENTES.REMANENTE_HP_POR_TIER?.[anfitrion.dis.tier] ?? hpMax
    const rem = fabrica(`${anfitrion.ID}-REM`, {
        Nombre: T.arraigo.remanente(anfitrion.Nombre),
        avatarURL: anfitrion.avatarURL,
        HP: hp,
        Elemento: anfitrion.elemento,
        stats: { ...(anfitrion.stats || {}), hpMax: hp },
        ataques: (anfitrion.ataques || []).map(a => ({ ...a })),
        nivel: anfitrion.nivel,
    })
    rem.multiplicadorDanioRemanente = DANIO.REMANENTE_DANIO   // ⚙ ×1.2 (lo aplica multiplicadorDanioInfligido)
    rem.dis = {
        ...E.crearEstadoEnemigo({ plantilla: "remanente", grado: Math.max(3, anfitrion.dis.grado) }, rngDe(session)),
        tier: anfitrion.dis.tier,
        ciclo: E.cicloSinVentana(anfitrion.dis.ciclo),
        faseIdx: 0,
        anfitrionId: anfitrion.ID,
    }
    return rem
}

function crearNPCPorDefecto(id, datos) {
    const { NPC } = require("../Duelo/combatientes")
    return new NPC(id, datos)
}

// ─── Disonancia del jugador dentro del combate ───────────────────────────────

/**
 * Suma D_j a un jugador en combate y comprueba la incapacitación (15.3).
 * @returns {Object|null} resultado de comprobarIncapacitacion
 */
function aplicarDisonanciaJugador(session, pj, cantidad) {
    if (!pj.disJugador || pj.disCombate?.fuera) return null
    J.sumarDisonancia(pj.disJugador, cantidad, { desafinado: pj.desafinado === true })
    const r = J.comprobarIncapacitacion(pj.disJugador)
    if (r) sacarJugador(session, pj, r)
    return r
}

/**
 * Jugador incapacitado por Disonancia (6.3): sale del combate, no es objetivo ni se le protege,
 * pierde la recompensa (derrota normal). La afinación automática ya la aplicó jugador.js.
 */
function sacarJugador(session, pj, r) {
    pj.disCombate.fuera = true
    pj.disCombate.mirada = { postura: "lado", objetivoId: null }
    pj.disCombate.protegiendo = null
    pj.defeated = true
    pj.fueraPorDisonancia = true
    pj.sinRecompensa = true          // la integración con rewardCalculator la aplica como derrota normal
    delete pj.activeCast
    log(session, T.jugador.fuera(pj.Nombre))
    const nombre = J.nombreFase(r.fase)
    log(session, r.faseAnterior === null ? T.jugador.primeraFase(nombre) : r.extremo ? T.jugador.extremo(nombre) : T.jugador.fase(nombre))
    alSalirJugador(session)
}

/** 21.4: si ya no queda ningún jugador activo, las criaturas incapacitadas vivas mueren. */
function alSalirJugador(session) {
    if (jugadoresActivos(session).length) return
    for (const c of incapacitados(session)) {
        c.HP = 0
        alMorir(session, c)
    }
}

module.exports = {
    instalar, prepararJugador, activo, rngDe, equipoJugadores, equipoEnemigos, equipoJugadoresIdx,
    jugadores, jugadoresActivos, enemigosDisonantes, enemigosActivos, incapacitados, buscar, log,
    autoDesfijar, resolver, afinarEnemigo, alMorir, desprender, crearRemanente, insertarCombatiente,
    aplicarDisonanciaJugador, sacarJugador, alSalirJugador, registrarFaunaMuerta, estadoCombateJugador,
    JUGADOR, ENEMIGO,
}
