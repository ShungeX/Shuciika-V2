// ─── Ronda, ciclo del enemigo, objetivo, Arraigo y fin del combate ──────────
// "Ronda" y "turno" dependen del compás del combate existente (session.ronda / cerrarRonda).

const { ARRAIGO, JUGADOR, MIRAR, HOSTILIDAD, PROPUESTAS } = require("./config")
const E = require("./enemigo")
const S = require("./sesion")
const J = require("./jugador")
const T = require("./textos")
const A = require("./afinar")
const M = require("./mirar")
const { tirada, elegir } = require("./azar")

// ─── Inicio de ronda / turno ─────────────────────────────────────────────────

/** 2.1 inicio de ronda: avanza el ciclo de cada enemigo y anuncia la Señal / la Ventana. */
function inicioRonda(session) {
    if (!S.activo(session)) return
    for (const npc of S.enemigosDisonantes(session)) {
        if (!E.esActivo(npc)) continue
        const fase = E.avanzarCiclo(npc)
        const datos = require("./plantillas").obtenerPlantilla(npc.dis.plantilla)
        const paso = datos?.ciclo?.find(f => f.fase === fase)
        if (fase === "senal" && paso?.texto) S.log(session, `${npc.Nombre}: ${paso.texto}`)
        if (fase === "ventana") S.log(session, paso?.texto ? `${npc.Nombre}: ${paso.texto}` : T.ciclo.ventana(npc.Nombre))
    }
}

/**
 * Inicio del turno de un jugador: renueva el cambio de mirada gratis y el intento de afinar, y
 * tira el Desfase (15.6).
 * @returns {{ aturdido: boolean, aviso: boolean }}
 */
function inicioTurnoJugador(session, pj) {
    const c = pj.disCombate
    if (!S.activo(session) || !c || c.fuera) return { aturdido: false, aviso: false }
    // El fijar gratis al entrar al combate cuenta como el cambio del turno 1 (4.2)
    if (c.yaJugo) c.cambioGratisUsado = false
    c.yaJugo = true
    c.afinoEsteTurno = false
    c.dejoProtegerEsteTurno = 0
    const r = J.inicioTurnoDesfase(pj.disJugador, c, S.rngDe(session))
    if (r.aviso) S.log(session, T.jugador.desfase, { autor: pj.Nombre })
    if (r.aturdido) S.log(session, T.jugador.aturdido(pj.Nombre))
    return r
}

/** El jugador usó Defender: si había aviso de Desfase, lo cancela (PROPUESTA). */
function alDefender(session, pj) {
    if (pj.disCombate?.desfasePendiente) pj.disCombate.defendioEnAviso = true
}

// ─── Selección de objetivo (9.2, DECIDIDO) ───────────────────────────────────

/**
 * 1. Provocar activo → el provocador. 2. Incapacitado sin protector → él.
 * 3. Incapacitado con protector → su protector. 4. Aleatorio entre jugadores activos. Sin aggro.
 * @returns {{ objetivo: Object|null, motivo: string }}
 */
function seleccionarObjetivo(session, npc) {
    const { modificadores } = require("../Duelo/hechizos/efectos")
    const { protectorDe } = require("./proteger")
    const rng = S.rngDe(session)
    const activos = S.jugadoresActivos(session)
    const provocan = activos.filter(j => modificadores(j).provoca)
    if (provocan.length) return { objetivo: elegir(rng, provocan), motivo: "provocar" }
    const incaps = S.incapacitados(session)
    const libres = incaps.filter(i => !protectorDe(session, i.ID))
    if (libres.length) return { objetivo: elegir(rng, libres), motivo: "incapacitado" }
    if (incaps.length) return { objetivo: protectorDe(session, elegir(rng, incaps).ID), motivo: "protector" }
    return { objetivo: elegir(rng, activos), motivo: "aleatorio" }
}

/** Redirección: un golpe dirigido a un incapacitado protegido va a su protector. */
function redirigir(session, objetivo) {
    if (objetivo?.dis?.estado !== "incapacitado") return objetivo
    return require("./proteger").protectorDe(session, objetivo.ID) ?? objetivo
}

// ─── Turno del enemigo ───────────────────────────────────────────────────────

/**
 * Inicio del turno de un enemigo disonante. Resuelve Rechazo, la Señal de ruptura y el
 * Desprendimiento y dice si ataca (solo en su fase de Acción) y a quién.
 * @returns {{ actua: boolean, motivo: string, objetivo?: Object }}
 */
function turnoEnemigo(session, npc) {
    if (!S.activo(session) || !npc?.dis) return { actua: true, motivo: "sin_disonancia" }
    const dis = npc.dis
    if (dis.estado === "incapacitado") return { actua: false, motivo: "incapacitado" }
    if (E.estaResuelto(npc)) return { actua: false, motivo: "resuelto" }

    if (A.rechazo(session, npc)) return { actua: false, motivo: "rechazo" }

    // Arraigo (10.2): desde la ronda 2; el Pasivo impide tirar una Señal nueva
    if (dis.puedeDesprenderse && dis.arraigo > 0) {
        if (dis.senalRuptura && session.ronda > dis.senalRonda && (dis.estado !== "pasivo" || PROPUESTAS.SENAL_ACTIVA_IGNORA_PASIVO)) {
            S.desprender(session, npc)
            return { actua: false, motivo: "desprendimiento" }
        }
        if (!dis.senalRuptura && !dis.desprendido && dis.estado !== "pasivo" && session.ronda >= ARRAIGO.RONDA_MINIMA) {
            if (tirada(S.rngDe(session), ARRAIGO.PROB_SENAL[dis.arraigo] ?? 0)) {
                dis.senalRuptura = true
                dis.senalRonda = session.ronda
                anunciarSenal(session, npc)
            }
        }
    }

    if (dis.estado === "pasivo") return { actua: false, motivo: "pasivo" }
    if (dis.falsoPasivoActivo) return { actua: false, motivo: "falso_pasivo" }
    const fase = E.faseActual(npc)
    if (fase && fase !== "accion") return { actua: false, motivo: fase }
    const { objetivo, motivo } = seleccionarObjetivo(session, npc)
    return { actua: Boolean(objetivo), motivo, objetivo }
}

/** Aviso honesto: con Mirar fijo se ve claro; con Mirar de lado o sin fijar, "Algo se mueve". */
function anunciarSenal(session, npc) {
    const fijos = S.jugadores(session).filter(j => M.miraFijoA(j, npc))
    S.log(session, fijos.length ? T.arraigo.senalFijo(npc.Nombre) : T.arraigo.senalOtro(), { mirada: fijos.map(j => j.ID) })
}

/**
 * TODO [PENDIENTE]: cuándo activa un Externo el Falso Pasivo (los documentos no dan frecuencia).
 * Se expone para llamarlo cuando Angel lo defina; dura hasta el fin de la ronda.
 */
function activarFalsoPasivo(session, npc) {
    if (!npc?.dis?.falsoPasivo) return false
    npc.dis.falsoPasivoActivo = true
    return true
}

// ─── Daño ────────────────────────────────────────────────────────────────────

/** Factor sobre el daño que INFLIGE `atacante` a `objetivo` (Remanente ×1.2, fijo vs Difuso −20%). */
function multiplicadorDanioInfligido(session, atacante, objetivo) {
    if (!S.activo(session)) return 1
    let f = 1
    if (atacante?.dis?.plantilla === "remanente") f *= Number(atacante.multiplicadorDanioRemanente) || 1
    if (objetivo?.dis?.difuso && M.miraFijoA(atacante, objetivo)) f *= 1 + MIRAR.FIJO_DANIO_INFLIGIDO_DIFUSO
    return f
}

/**
 * Tras dañar a un enemigo disonante: rompe el Pasivo, enfurece al adulto si es una Cría, y
 * resuelve la muerte (fauna / Remanente).
 */
function alDaniarEnemigo(session, npc, cantidad, atacante) {
    if (!S.activo(session) || !npc?.dis || !(cantidad > 0)) return
    const dis = npc.dis
    if (dis.estado === "pasivo") {
        dis.estado = "normal"
        dis.pasivoRondas = 0
        S.log(session, T.estado.pasivoTermina(npc.Nombre))
    }
    if (dis.cria && PROPUESTAS.CRIA_ADULTO_AFIN_CUALQUIER_CLASE_A) {
        for (const adulto of S.enemigosDisonantes(session)) {
            if (adulto === npc || adulto.dis.cria || adulto.dis.clase !== "A" || !E.esActivo(adulto)) continue
            E.cambiarH(adulto, HOSTILIDAD.CRIA_ADULTO_ENFURECE)
            S.log(session, T.estado.criaAdulto(adulto.Nombre))
        }
    }
    if (npc.HP <= 0) S.alMorir(session, npc)
}

/**
 * Tras golpear a un jugador: golpe de Remanente +5 D_j; castigo del Falso Pasivo (+30% del d_base
 * del Externo, máx. +3) y se consume.
 */
function alGolpearJugador(session, pj, atacante) {
    if (!S.activo(session) || !pj?.disCombate || pj.disCombate.fuera) return null
    let suma = 0
    if (atacante?.dis?.plantilla === "remanente") suma += JUGADOR.GOLPE_REMANENTE
    if (atacante && String(pj.disCombate.falsoPasivoCastigo) === String(atacante.ID)) {
        suma += JUGADOR.FALSO_PASIVO_PCT_D_BASE * (Number(atacante.dis?.dBase) || 0)
        pj.disCombate.falsoPasivoCastigo = null
    }
    if (pj.disCombate.protegiendo && pj.HP <= 0) {
        S.log(session, T.proteger.cae(pj.Nombre))
        pj.disCombate.protegiendo = null
    }
    if (pj.HP <= 0) S.alSalirJugador(session)
    return suma > 0 ? S.aplicarDisonanciaJugador(session, pj, suma) : null
}

// ─── Fin de ronda ────────────────────────────────────────────────────────────

/** 2.1 fin de ronda: decaimientos, exposición del jugador y comprobación de fin. */
function finRonda(session) {
    if (!S.activo(session)) return { terminado: false }
    const d = session.disonancia
    d.ritmo = d.ritmo.filter(b => b.expira > session.ronda)
    for (const npc of S.enemigosDisonantes(session)) {
        const dis = npc.dis
        dis.falsoPasivoActivo = false
        if (dis.estado === "pasivo" && --dis.pasivoRondas <= 0) {
            dis.estado = "normal"
            S.log(session, T.estado.pasivoTermina(npc.Nombre))
        }
    }
    // 15.2: ronda de combate contra enemigos de Grado N
    const grados = S.enemigosActivos(session).filter(e => e.dis).map(e => e.dis.grado)
    if (grados.length) {
        const exp = PROPUESTAS.EXPOSICION_GRADO_MAXIMO
            ? (JUGADOR.EXPOSICION_RONDA_POR_GRADO[Math.max(...grados)] ?? 0)
            : grados.reduce((s, g) => s + (JUGADOR.EXPOSICION_RONDA_POR_GRADO[g] ?? 0), 0)
        if (exp > 0) for (const pj of S.jugadoresActivos(session)) S.aplicarDisonanciaJugador(session, pj, exp)
    }
    return combateResuelto(session)
}

/**
 * 2.3: termina cuando todos los enemigos están resueltos (Afinado, Destruido, Muerto o Dejado)
 * y no queda Remanente; o cuando no queda ningún jugador en juego.
 */
function combateResuelto(session) {
    if (!S.activo(session)) return { terminado: false }
    if (!S.jugadoresActivos(session).length) return { terminado: true, motivo: "jugadores_fuera" }
    const pendientes = S.equipoEnemigos(session).filter(c => c.isNPC && !c.defeated)
    if (!pendientes.length) return { terminado: true, motivo: "enemigos_resueltos" }
    return { terminado: false }
}

module.exports = {
    inicioRonda, inicioTurnoJugador, alDefender, seleccionarObjetivo, redirigir, turnoEnemigo,
    anunciarSenal, activarFalsoPasivo, multiplicadorDanioInfligido, alDaniarEnemigo,
    alGolpearJugador, finRonda, combateResuelto,
}
