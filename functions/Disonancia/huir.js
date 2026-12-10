// ─── Huir con incapacitados (21.6, DECIDIDO) ─────────────────────────────────
// La tirada de huida es la del sistema existente (functions/Exploracion/escape.js): aquí llega
// solo su resultado.

const { HUIR, PROPUESTAS } = require("./config")
const S = require("./sesion")
const T = require("./textos")
const { tirada, elegir } = require("./azar")

/**
 * @param {Object} session
 * @param {Object} pj - quien huye
 * @param {boolean} exitoHuida - resultado de la tirada de huida existente
 * @returns {{ continua: boolean, llevado?: { id, nombre, recompensaFactor }, muertos?: string[], destino?: string }}
 */
function huir(session, pj, exitoHuida) {
    if (!exitoHuida) return { continua: true }   // el combate sigue; el incapacitado queda donde estaba
    if (!S.activo(session)) return { continua: false, muertos: [], destino: "ultimo_faro" }
    const p = require("./proteger").motivoBloqueoProtegiendo(pj, { tipo: "huir" })
    if (p) return { continua: true, motivo: p }

    const incaps = S.incapacitados(session)
    const res = { continua: false, llevado: null, muertos: [], destino: "ultimo_faro" }
    if (incaps.length) {
        const rng = S.rngDe(session)
        if (tirada(rng, HUIR.PROB_LLEVAR)) {
            const elegido = elegir(rng, incaps)                 // solo 1, al azar
            elegido.dis.estado = "llevado"
            elegido.defeated = true
            res.llevado = { id: elegido.ID, nombre: elegido.Nombre, recompensaFactor: HUIR.RECOMPENSA_LLEVADO }
            session.disonancia.llevados.push({ ...res.llevado, jugador: pj.ID })
            S.log(session, T.huir.llevado(elegido.Nombre))
            // Los demás incapacitados (si había más de uno) no se pueden llevar
            for (const otro of incaps.filter(i => i !== elegido)) perder(session, otro, res)
        } else {
            for (const c of incaps) perder(session, c, res)
        }
    }
    // TODO [INTEGRACIÓN]: "Huir lleva al último Faro con las sanciones ya establecidas". Hoy el
    // código de exploración no guarda un "último Faro" ni tiene sanción por huir (escape.js /
    // battleExploration.js: al huir sigue explorando con profundidad + 1). Ver reporte.
    // TODO [INTEGRACIÓN]: guardar `llevado` en el "map" del jugador (no existe; ver reporte), afinarlo
    // al terminar la exploración y dar el 50% de la recompensa.
    return res
}

function perder(session, c, res) {
    S.log(session, T.huir.perdido(c.Nombre))
    c.HP = 0
    if (PROPUESTAS.INCAPACITADO_HUIDA_SUMA_RECELO) {   // PROPUESTA: cuenta como fauna muerta
        S.alMorir(session, c)
    } else {
        c.dis.estado = "muerto"
        c.defeated = true
    }
    res.muertos.push(c.ID)
}

module.exports = { huir }
