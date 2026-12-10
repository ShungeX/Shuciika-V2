// ─── Disonancia del jugador (sección 15) ─────────────────────────────────────
// Estado persistente por personaje: { dj, dBase, fase, estado, ultimaAfinacion }.
// OJO: NO es `Soul.sendero.disonancia` (eso es el sendero narrativo 0–50 que ya existe).
// Dónde se guarda en BD está pendiente de confirmar con Angel (ver reporte).

const { JUGADOR, PROPUESTAS, RECELO } = require("./config")
const { tirada } = require("./azar")
const { diaMexico, diasEntre } = require("./tiempo")

function estadoInicial() {
    return { dj: 0, dBase: 0, fase: null, estado: "normal", ultimaAfinacion: null }
}

/** Normaliza un estado leído de BD (campos ausentes → valores iniciales). */
function normalizar(e = {}) {
    const base = estadoInicial()
    return {
        dj: Math.max(0, Math.min(JUGADOR.D_J_TOPE, Number(e.dj ?? base.dj) || 0)),
        dBase: Math.max(0, Number(e.dBase ?? base.dBase) || 0),
        fase: e.fase === null || e.fase === undefined ? null : Math.max(0, Math.min(JUGADOR.FASE_MAX, Number(e.fase))),
        estado: e.estado === "incapacitado" ? "incapacitado" : "normal",
        ultimaAfinacion: e.ultimaAfinacion ?? null,
    }
}

/** Umbral de incapacitación: U = 150 + 2·D_base (el factor 2 es PROPUESTA, ver config). */
const umbral = (dBase) => JUGADOR.U_BASE + JUGADOR.U_FACTOR_BASE * (Number(dBase) || 0)

const nombreFase = (fase) => (fase === null || fase === undefined ? null : JUGADOR.FASES[fase])

/**
 * Suma Disonancia por exposición (nunca por inactividad: no hay ninguna fuente por tiempo).
 * @param {Object} e - estado del jugador (se modifica)
 * @param {number} cantidad
 * @param {{ desafinado?: boolean }} [o] - Almas Desafinadas ×1.5 (PROPUESTA 15.2)
 * @returns {number} lo que subió de verdad
 */
function sumarDisonancia(e, cantidad, o = {}) {
    let c = Math.max(0, Number(cantidad) || 0)
    if (o.desafinado) c *= PROPUESTAS.ALMA_DESAFINADA_FACTOR_D_J   // PROPUESTA
    const antes = e.dj
    e.dj = Math.min(JUGADOR.D_J_TOPE, antes + c)
    return e.dj - antes
}

/**
 * 15.3: si D_j > U el jugador queda incapacitado. Se aplica todo en el acto: sube D_base (+10),
 * sube la fase (o entra en Latente) y se afina solo a 40% del nuevo U; si queda por debajo
 * del 50% del nuevo U sale del estado Incapacitado.
 * Sacar al jugador del combate y aplicar la derrota normal lo hace el motor con el resultado.
 * @returns {null | { incapacitado: true, faseAnterior, fase, nombreFase, dBase, u, uAnterior, dj, salio, extremo }}
 */
function comprobarIncapacitacion(e) {
    e.dj = Math.min(e.dj, JUGADOR.D_J_TOPE)
    const u = umbral(e.dBase)                     // se calcula ANTES de subir la base
    if (!(e.dj > u) || e.estado === "incapacitado") return null

    e.estado = "incapacitado"
    e.dBase += JUGADOR.D_BASE_POR_INCAPACITACION  // cicatrices (DECIDIDO)
    const faseAnterior = e.fase
    e.fase = faseAnterior === null ? 0 : Math.min(faseAnterior + 1, JUGADOR.FASE_MAX)
    const uNuevo = umbral(e.dBase)
    e.dj = Math.floor(JUGADOR.AFINACION_AUTO_PCT * uNuevo)   // afinación automática (DECIDIDO)
    const salio = intentarSalir(e)

    const extremo = e.fase === JUGADOR.FASE_MAX
    if (extremo) {
        // TODO [PENDIENTE 15.4 / §22.1]: momento exacto del no retorno respecto a la ventana de
        // rescate (sin límite de tiempo mientras siga vivo). Hoy SOLO se avisa; no hay efecto.
        alcanzarExtremo(e)
    }
    return { incapacitado: true, faseAnterior, fase: e.fase, nombreFase: nombreFase(e.fase), dBase: e.dBase, u: uNuevo, uAnterior: u, dj: e.dj, salio, extremo }
}

/** Sale del estado Incapacitado cuando D_j < 50% del U actual (DECIDIDO). */
function intentarSalir(e) {
    if (e.estado !== "incapacitado") return false
    if (e.dj < JUGADOR.SALIDA_INCAPACITADO_PCT * umbral(e.dBase)) {
        e.estado = "normal"
        return true
    }
    return false
}

/**
 * TODO [PENDIENTE 15.4 / §22.2]: cómo y cuándo baja la fase, y si al bajar también bajan
 * D_base y U. Decidido solo que PUEDE bajar. No hace nada hasta que Angel defina la regla.
 */
function bajarFase(e) { // eslint-disable-line no-unused-vars
    return { cambiado: false, motivo: "PENDIENTE: regla de bajada de fase sin definir" }
}

/**
 * TODO [PENDIENTE 15.4 / §22.1]: punto de no retorno (Νύξ Ἀρχαία). Lo que ocurre con el personaje
 * tras el extremo se define aparte. Gancho vacío a propósito.
 */
function alcanzarExtremo(e) { // eslint-disable-line no-unused-vars
    return null
}

// ─── Tramos (PROPUESTA 15.5) ─────────────────────────────────────────────────
function tramo(e) {
    if (e.estado === "incapacitado") return { id: "incapacitado", falloHechizo: null }
    const pct = e.dj / umbral(e.dBase)
    if (pct > 1) return { id: "incapacitado", falloHechizo: null }
    for (const t of PROPUESTAS.TRAMOS) if (pct < t.hasta) return t
    return PROPUESTAS.TRAMOS[PROPUESTAS.TRAMOS.length - 1]   // exactamente 100% → Alto
}

/** DECIDIDO: a nivel alto no se puede afinar. */
const puedeAfinar = (e) => tramo(e).id !== "alto" && tramo(e).id !== "incapacitado"
const falloHechizoExtra = (e) => tramo(e).falloHechizo ?? 0
const hExtraPorFallo = (e) => (["medio", "alto"].includes(tramo(e).id) ? JUGADOR.FALLO_H_EXTRA_MEDIO_ALTO : 0)
const ritmoEstable = (e) => (tramo(e).id === "estable" ? PROPUESTAS.RITMO_ESTABLE_FACTOR : 1)

// ─── Aturdimiento con aviso (15.6) ───────────────────────────────────────────
/**
 * Inicio del turno del jugador. `c` es su estado de combate (pj.disCombate).
 * @returns {{ aturdido: boolean, aviso: boolean }}
 */
function inicioTurnoDesfase(e, c, rng) {
    if (c.desfasePendiente) {
        c.desfasePendiente = false
        const cancelado = PROPUESTAS.DESFASE_DEFENDER_CANCELA && c.defendioEnAviso   // PROPUESTA
        c.defendioEnAviso = false
        if (!cancelado) {
            c.inmuneDesfase = JUGADOR.DESFASE_INMUNIDAD_TURNOS
            return { aturdido: true, aviso: false }
        }
        return { aturdido: false, aviso: false, cancelado: true }
    }
    if (c.inmuneDesfase > 0) { c.inmuneDesfase--; return { aturdido: false, aviso: false } }
    const prob = JUGADOR.DESFASE_PROB[tramo(e).id] ?? 0
    if (prob > 0 && tirada(rng, prob)) {
        c.desfasePendiente = true
        c.defendioEnAviso = false
        return { aturdido: false, aviso: true }
    }
    return { aturdido: false, aviso: false }
}

// ─── Afinación cotidiana (15.7) ──────────────────────────────────────────────
/**
 * Servicio voluntario: D_j −40, no reduce D_base. 1 por día natural de México (PROPUESTA).
 * El cobro (moneda existente, JUGADOR.AFINACION_COTIDIANA_COSTO) lo hace quien llame.
 */
function afinacionCotidiana(e, ahora = new Date()) {
    const hoy = diaMexico(ahora, RECELO.ZONA_HORARIA)
    if (e.ultimaAfinacion && diasEntre(e.ultimaAfinacion, hoy) < PROPUESTAS.AFINACION_COTIDIANA_POR_DIA) {
        return { ok: false, motivo: "Ya te afinaron hoy. Vuelve mañana: tu pulso necesita reposo." }
    }
    const antes = e.dj
    e.dj = Math.max(0, e.dj + JUGADOR.AFINACION_COTIDIANA_D)
    e.ultimaAfinacion = hoy
    intentarSalir(e)
    return { ok: true, bajo: antes - e.dj, costo: JUGADOR.AFINACION_COTIDIANA_COSTO }
}

module.exports = {
    estadoInicial, normalizar, umbral, nombreFase, sumarDisonancia, comprobarIncapacitacion,
    intentarSalir, bajarFase, alcanzarExtremo, tramo, puedeAfinar, falloHechizoExtra,
    hExtraPorFallo, ritmoEstable, inicioTurnoDesfase, afinacionCotidiana,
}
