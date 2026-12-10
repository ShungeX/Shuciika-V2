// ─── Estado de un enemigo disonante: medidores, Hostilidad y ciclo ──────────
// El estado vive en `npc.dis` (NPC de functions/Duelo/combatientes.js). Solo NPCs y criaturas:
// en PvP nunca se crea (ver motor.instalar).

const { ENEMIGO, TIERS, HOSTILIDAD, CICLO, PROPUESTAS, ARRAIGO } = require("./config")
const { obtenerPlantilla } = require("./plantillas")
const { entre } = require("./azar")

const ESTADOS_RESUELTOS = new Set(["afinado", "muerto", "destruido", "dejado"])

const limitar = (v, min, max) => Math.max(min, Math.min(max, v))

/** Sube el tier un escalón (Élite: +1 tier de HP y D). */
function subirTier(tier, pasos = 1) {
    const i = TIERS.indexOf(tier)
    if (i < 0) return tier
    return TIERS[Math.min(TIERS.length - 1, i + pasos)]
}

/**
 * Crea `dis` para un enemigo a partir de su plantilla y modificadores.
 * @param {Object} o
 * @param {string} o.plantilla
 * @param {string[]} [o.modificadores] - 'elite' | 'arraigado' | 'contagioso'
 * @param {number} [o.grado] - si no viene, el mínimo de la plantilla
 * @param {number} [o.arraigoZona] - lo que suma la zona (Zonas_Riesgo_Semaforo §4.2)
 * @param {number} [o.recelo] - Recelo de la zona (H inicial = Recelo / 4)
 * @param {number} [o.dBase] - d_base de la piel (Externo)
 * @param {boolean} [o.lider] - Líder de la Manada
 * @param {Function} rng
 */
function crearEstadoEnemigo(o, rng) {
    const p = obtenerPlantilla(o.plantilla)
    if (!p) throw new Error(`Plantilla de Disonancia desconocida: ${o.plantilla}`)
    const mods = new Set((o.modificadores || []).map(m => String(m).toLowerCase()))
    const elite = mods.has("elite")

    let tier = p.tier
    if (elite && tier) tier = subirTier(tier, PROPUESTAS.ELITE.TIER_MAS)   // PROPUESTA 17
    let dMax = p.clase === "A" ? (elite ? ENEMIGO.D_MAX_POR_TIER[tier] : p.d_max) : 0

    let arraigo = Number(p.arraigo_base) || 0
    if (elite) arraigo += PROPUESTAS.ELITE.ARRAIGO_MAS                  // PROPUESTA 17
    if (mods.has("arraigado")) arraigo += PROPUESTAS.ARRAIGADO_ARRAIGO_MAS   // PROPUESTA 17
    arraigo += Number(o.arraigoZona) || 0
    arraigo = limitar(arraigo, 0, ENEMIGO.ARRAIGO_MAX)

    const fasesCiclo = (p.ciclo || []).map(f => f.fase)
    // PROPUESTA 9.1: cada enemigo empieza en una fase al azar para no sincronizarse
    const faseInicial = fasesCiclo.length && PROPUESTAS.CICLO_FASE_INICIAL_ALEATORIA ? entre(rng, 0, fasesCiclo.length - 1) : 0

    const dBase = o.dBase ?? p.d_base
    return {
        plantilla: p.plantilla,
        clase: p.clase,
        tier,
        grado: Number(o.grado ?? p.grado[0]),
        dMax,
        d: dMax,
        dBase: dBase === null || dBase === undefined ? null : limitar(Number(dBase) || 0, 0, ENEMIGO.D_BASE_MAX),
        h: limitar(Math.floor((Number(o.recelo) || 0) / HOSTILIDAD.RECELO_DIVISOR), 0, ENEMIGO.H_MAX),
        arraigo: p.puede_desprenderse ? arraigo : 0,
        puedeDesprenderse: Boolean(p.puede_desprenderse),
        externo: Boolean(p.externo),
        falsoPasivo: Boolean(p.falso_pasivo),
        difuso: Boolean(p.difuso),
        cria: Boolean(p.cria),
        contagio: Boolean(p.contagio) || mods.has("contagioso"),
        grupo: p.grupo,
        lider: Boolean(o.lider),
        p0Normal: p.p0_normal,
        pasivoAciertosNecesarios: elite ? Math.max(p.pasivo_aciertos, PROPUESTAS.ELITE.PASIVO_ACIERTOS) : p.pasivo_aciertos,   // PROPUESTA 17
        pasivoAciertos: 0,
        acciones: p.acciones,
        modificadores: [...mods],
        estado: "normal",            // normal | pasivo | incapacitado | afinado | muerto | destruido | dejado
        pasivoRondas: 0,
        ciclo: fasesCiclo,
        faseIdx: faseInicial,
        cicloIniciado: false,
        senalRuptura: false,
        senalRonda: null,
        desprendido: false,
        falsoPasivoActivo: false,
        anfitrionId: null,           // Remanente → anfitrión
        remanenteId: null,           // anfitrión → Remanente
    }
}

/** Estado para afinar/pistas: pasivo > vacilante > normal (Vacilante solo clase A, HP ≤ 25%). */
function estadoEfectivo(npc) {
    const dis = npc?.dis
    if (!dis) return null
    if (dis.estado !== "normal" && dis.estado !== "pasivo") return dis.estado
    if (dis.estado === "pasivo") return "pasivo"
    if (dis.clase === "A" && fraccionHP(npc) <= ENEMIGO.VACILANTE_HP) return "vacilante"
    return "normal"
}

function fraccionHP(c) {
    const max = Number(c?.stats?.hpMax) || Number(c?.HP) || 1
    return Math.max(0, Number(c?.HP) || 0) / max
}

const estaResuelto = (npc) => ESTADOS_RESUELTOS.has(npc?.dis?.estado)
const esDisonante = (c) => Boolean(c?.isNPC && c.dis)
const esActivo = (npc) => esDisonante(npc) && !estaResuelto(npc) && npc.dis.estado !== "incapacitado" && !npc.defeated

// ─── Hostilidad ──────────────────────────────────────────────────────────────
function cambiarH(npc, delta) {
    if (!npc?.dis) return 0
    const antes = npc.dis.h
    npc.dis.h = limitar(antes + (Number(delta) || 0), 0, ENEMIGO.H_MAX)
    return npc.dis.h - antes
}

function cambiarD(npc, delta) {
    if (!npc?.dis || npc.dis.clase !== "A") return 0
    const antes = npc.dis.d
    npc.dis.d = limitar(antes + (Number(delta) || 0), 0, npc.dis.dMax)
    return npc.dis.d - antes
}

const factorH = (npc) => 1 - (npc.dis.h / ENEMIGO.H_MAX)

// ─── Ciclo de 3 turnos (PROPUESTA 9.1) ───────────────────────────────────────
function faseActual(npc) {
    const c = npc?.dis?.ciclo
    if (!c?.length) return null
    return c[npc.dis.faseIdx % c.length]
}

/**
 * Inicio de ronda: avanza el ciclo (la primera ronda usa la fase inicial) y devuelve la fase.
 * Al entrar en Ventana, H −10.
 */
function avanzarCiclo(npc) {
    const dis = npc.dis
    if (!dis.ciclo?.length) return null
    if (dis.cicloIniciado) dis.faseIdx = (dis.faseIdx + 1) % dis.ciclo.length
    dis.cicloIniciado = true
    const fase = faseActual(npc)
    if (fase === "ventana") cambiarH(npc, HOSTILIDAD.VENTANA)
    return fase
}

const enVentana = (npc) => faseActual(npc) === "ventana"

/** Ciclo del Remanente: el del anfitrión sin Ventana (11.4). */
function cicloSinVentana(ciclo = []) {
    const sin = ciclo.filter(f => f !== "ventana")
    return sin.length ? sin : ["senal", "accion"]
}

/** Arraigo inicial según el semáforo de la zona (ZONAS, requiere revisión de Angel). */
function arraigoPorSemaforo(semaforo, rng, tabla) {
    const r = tabla?.[semaforo]
    if (!r) return 0
    return entre(rng, r[0], r[1])
}

module.exports = {
    crearEstadoEnemigo, estadoEfectivo, fraccionHP, estaResuelto, esDisonante, esActivo,
    cambiarH, cambiarD, factorH, faseActual, avanzarCiclo, enVentana, cicloSinVentana, subirTier,
    arraigoPorSemaforo, ESTADOS_RESUELTOS, limitar, ARRAIGO,
}
