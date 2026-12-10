// ─── Actuar (sección 5) ──────────────────────────────────────────────────────
// Toda acción de Actuar pasa por evaluarCasteo como pseudo-hechizo con sus vías (5.0): si un
// efecto inhabilita un movimiento, queda inhabilitada toda acción que lo requiera.

const { ACTUAR } = require("./config")
const { ACCIONES_ACTUAR, comoPseudoHechizo } = require("./plantillas")
const E = require("./enemigo")
const S = require("./sesion")
const J = require("./jugador")
const T = require("./textos")
const M = require("./mirar")
const A = require("./afinar")
const P = require("./proteger")

/** ¿Las vías de la acción están libres? (reutiliza la validación única del sistema de hechizos) */
function viasLibres(pj, idAccion) {
    const { evaluarCasteo } = require("../Duelo/hechizos/casteo")
    const ev = evaluarCasteo(pj, comoPseudoHechizo(idAccion), { ignorarCostos: true, ignorarKit: true })
    return ev.ok ? null : ev.motivo
}

/**
 * Ejecuta una acción de Actuar (consume el turno).
 * @param {Object} session
 * @param {Object} pj
 * @param {string} idAccion
 * @param {string} [objetivoId] - por defecto, el enemigo fijado
 * @param {{ tieneInstrumento?: boolean }} [o]
 */
function actuar(session, pj, idAccion, objetivoId, o = {}) {
    const accion = ACCIONES_ACTUAR[idAccion]
    if (!accion) return { ok: false, motivo: T.actuar.noDisponible }
    if (!M.accionesDisponibles(session, pj).includes(idAccion)) {
        return { ok: false, motivo: accion.general ? T.actuar.noDisponible : T.actuar.sinFijar }
    }
    if (accion.requiereItem === "instrumento" && !o.tieneInstrumento) return { ok: false, motivo: T.actuar.sinItem }
    const motivoProteger = P.motivoBloqueoProtegiendo(pj, { tipo: "actuar", distancia: accion.distancia })
    if (motivoProteger) return { ok: false, motivo: motivoProteger }
    const bloqueo = viasLibres(pj, idAccion)
    if (bloqueo) return { ok: false, motivo: T.actuar.bloqueada(bloqueo) }

    const m = pj.disCombate.mirada
    const npc = S.buscar(session, objetivoId ?? (m.postura === "fijo" ? m.objetivoId : null))
        ?? S.enemigosActivos(session).find(e => e.dis)
    if (!npc?.dis || !E.esActivo(npc)) return { ok: false, motivo: T.actuar.noDisponible }

    const dis = npc.dis
    const r = { ok: true, consumeTurno: true, accion: idAccion, objetivo: npc.ID, efectos: [] }

    // Falso Pasivo (12): actuar sobre un Externo que finge calma → castigo en su próximo golpe
    if (dis.falsoPasivoActivo) {
        pj.disCombate.falsoPasivoCastigo = npc.ID
        r.efectos.push("falso_pasivo")
    }

    const esPasivo = dis.acciones.pasivo.includes(idAccion)
    const esApoyo = dis.acciones.apoyo.includes(idAccion)
    const esRiesgo = dis.acciones.riesgo.includes(idAccion)

    if (accion.musical) {
        if (dis.clase === "B") {
            // Contra origen externo: sin bono y lo irrita (sirve de diagnóstico)
            E.cambiarH(npc, ACTUAR.MUSICAL_VS_EXTERNO_H)
            S.log(session, T.actuar.irrita(npc.Nombre))
            r.efectos.push("irrita")
            return r
        }
        let bono = ACTUAR.RITMO[accion.musical] ?? 0
        if (pj.disJugador) bono *= J.ritmoEstable(pj.disJugador)   // PROPUESTA: ×1.25 en Estable (según quien toca)
        session.disonancia.ritmo.push({ bono, expira: session.ronda + ACTUAR.RITMO_RONDAS, fuente: pj.ID })
        S.log(session, T.actuar.ritmo(pj.Nombre, bono))
        r.efectos.push("ritmo")
    }

    if (esApoyo && dis.clase === "A") {
        E.cambiarD(npc, ACTUAR.APOYO_D)
        E.cambiarH(npc, ACTUAR.APOYO_H)
        S.log(session, T.actuar.apoyo(pj.Nombre, accion.nombre, npc.Nombre))
        r.efectos.push("apoyo")
        if (dis.d <= 0) {
            S.afinarEnemigo(session, npc, T.afinar.dCero(npc.Nombre))   // 7.5: D = 0 → se afina solo
            r.efectos.push("afinado")
            return r
        }
    }
    if (esRiesgo) {
        E.cambiarH(npc, ACTUAR.RIESGO_H)
        S.log(session, T.actuar.riesgo(pj.Nombre, accion.nombre, npc.Nombre))
        r.efectos.push("riesgo")
    }
    if (esPasivo && dis.clase === "A" && dis.estado !== "pasivo") {
        r.pasivo = A.accionPasivo(session, pj, npc)
        r.efectos.push("pasivo")
    }
    return r
}

module.exports = { actuar, viasLibres }
