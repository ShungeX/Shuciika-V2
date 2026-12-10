// ─── Recelo de la zona (sección 14) ──────────────────────────────────────────
// Contador DE LA ZONA (no del jugador, no toca la Reputación Social). Estado puro:
// { recelo, ultimoDia } donde ultimoDia es "YYYY-MM-DD" en hora de Ciudad de México.
// Dónde se guarda en BD (Regiones → área/subzona) está pendiente de confirmar con Angel.

const { RECELO, HOSTILIDAD } = require("./config")
const { diaMexico, diasEntre } = require("./tiempo")

const limitar = (v) => Math.max(RECELO.MIN, Math.min(RECELO.MAX, v))

function estadoInicial(ahora = new Date()) {
    return { recelo: 0, ultimoDia: diaMexico(ahora, RECELO.ZONA_HORARIA) }
}

/** Decae −2 por cada día natural de México transcurrido desde la última lectura. */
function aplicarDecaimiento(zona, ahora = new Date()) {
    const hoy = diaMexico(ahora, RECELO.ZONA_HORARIA)
    if (!zona.ultimoDia) { zona.ultimoDia = hoy; return 0 }
    const dias = diasEntre(zona.ultimoDia, hoy)
    if (dias <= 0) return 0
    const antes = zona.recelo
    zona.recelo = limitar(antes - dias * RECELO.DECAIMIENTO_DIARIO)
    zona.ultimoDia = hoy
    return antes - zona.recelo
}

/**
 * Muerte de fauna clase A: +10 (Cría ×3). Un Remanente destruido NO suma (llamar solo con fauna).
 * @param {{ cria?: boolean }} [o]
 */
function registrarMuerteFauna(zona, o = {}, ahora = new Date()) {
    aplicarDecaimiento(zona, ahora)
    const suma = RECELO.MUERTE_FAUNA * (o.cria ? RECELO.FACTOR_CRIA : 1)
    const antes = zona.recelo
    zona.recelo = limitar(antes + suma)
    return zona.recelo - antes
}

/** H inicial que suma el Recelo a los enemigos de la zona. */
const hInicial = (recelo) => Math.floor((Number(recelo) || 0) / HOSTILIDAD.RECELO_DIVISOR)

/** Probabilidad (%) de que el encuentro aparezca como grupo = Recelo %. */
const probGrupo = (recelo) => limitar(Number(recelo) || 0)

module.exports = { estadoInicial, aplicarDecaimiento, registrarMuerteFauna, hInicial, probGrupo }
