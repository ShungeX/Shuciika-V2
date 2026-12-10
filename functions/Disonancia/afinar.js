// ─── Afinar (sección 7) y acción de Pasivo (6.4) ─────────────────────────────

const { AFINAR, PASIVO, ENEMIGO, PROPUESTAS } = require("./config")
const E = require("./enemigo")
const S = require("./sesion")
const J = require("./jugador")
const T = require("./textos")
const { tirada, elegir } = require("./azar")

/** Elemento con el que afina el jugador (desafinados: el que traduce su contenedor). */
const elementoDe = (pj) => pj?.elementoActivo ?? pj?.elemento ?? null

/** Suma de `ritmo` disponible para la siguiente tirada (PROPUESTA: acumulable). */
function bonoRitmo(session) {
    const r = session.disonancia?.ritmo || []
    if (!r.length) return 0
    return PROPUESTAS.RITMO_ACUMULABLE ? r.reduce((s, b) => s + b.bono, 0) : Math.max(...r.map(b => b.bono))
}

/**
 * P de afinar (7.2), en %:
 *   P0_ef = min(95, (P0_estado + bonos − 20·D/Dmax) · f_lux)
 *   P     = P0_ef · (1 − H/Hmax)
 * @param {{ ritmo?: number }} [o] - fuerza el bono de ritmo (si no, se lee de la sesión)
 */
function probabilidadAfinar(session, pj, npc, o = {}) {
    const dis = npc.dis
    const estado = E.estadoEfectivo(npc)
    let p0 = AFINAR.P0[estado] ?? AFINAR.P0.normal
    if (estado === "normal" && dis.p0Normal !== null && dis.p0Normal !== undefined) p0 = dis.p0Normal   // Cría (PROPUESTA)
    let bonos = 0
    if (E.enVentana(npc)) bonos += AFINAR.BONO_VENTANA
    bonos += o.ritmo ?? bonoRitmo(session)
    const penal = dis.dMax > 0 ? AFINAR.PENALIZACION_D * (dis.d / dis.dMax) : 0
    const fLux = elementoDe(pj) === AFINAR.ELEMENTO_LUX ? AFINAR.F_LUX : 1
    const p0ef = Math.min(AFINAR.TOPE, (p0 + bonos - penal) * fLux)
    return Math.max(0, p0ef * E.factorH(npc))
}

/** ¿Puede este jugador intentar afinar a este enemigo ahora? */
function validarAfinar(session, pj, npc) {
    if (!npc?.dis || npc.defeated && npc.dis.estado !== "incapacitado") return T.afinar.noValido
    if (npc.dis.clase !== "A") return T.afinar.noClaseB
    if (npc.dis.estado === "incapacitado" || E.estaResuelto(npc)) return T.afinar.noValido   // 11.1: se resuelve con el Remanente
    if (pj.disCombate?.afinoEsteTurno) return T.afinar.yaIntentado
    if (pj.disJugador && !J.puedeAfinar(pj.disJugador)) return T.afinar.tramoAlto
    return null
}

/**
 * Comando Afinar (propio, consume el turno). Un intento por jugador y turno; todos comparten H.
 * @returns {{ ok: boolean, motivo?: string, exito?: boolean, p?: number, desprendimiento?: boolean, consumeTurno?: boolean }}
 */
function afinar(session, pj, objetivoId) {
    const npc = S.buscar(session, objetivoId)
    const motivo = validarAfinar(session, pj, npc)
    if (motivo) return { ok: false, motivo }
    const rng = S.rngDe(session)
    pj.disCombate.afinoEsteTurno = true

    const p = probabilidadAfinar(session, pj, npc)
    session.disonancia.ritmo = []   // `ritmo` es bono a la SIGUIENTE tirada de afinar: se consume
    const exito = tirada(rng, p)

    if (exito) {
        const dis = npc.dis
        const cortaRaices = dis.senalRuptura && PROPUESTAS.AFINAR_CON_SENAL_SIN_P_ND   // PROPUESTA
        if (!cortaRaices && dis.grado >= AFINAR.GRADO_P_ND && dis.puedeDesprenderse && dis.arraigo > 0) {
            if (tirada(rng, AFINAR.P_ND_POR_ARRAIGO * dis.arraigo)) {
                S.log(session, T.afinar.noSeDisipa(npc.Nombre))
                S.desprender(session, npc)
                return { ok: true, exito: true, p, desprendimiento: true, consumeTurno: true }
            }
        }
        S.afinarEnemigo(session, npc, T.afinar.exito(pj.Nombre, npc.Nombre))
        return { ok: true, exito: true, p, consumeTurno: true }
    }

    const hAntes = npc.dis.h
    fallo(session, pj, npc, AFINAR.FALLO_H)
    S.log(session, T.afinar.fallo(npc.Nombre))
    contagio(session, npc, PROPUESTAS.CONTAGIO_H_ANTES_DEL_FALLO ? hAntes : npc.dis.h)
    return { ok: true, exito: false, p, consumeTurno: true }
}

/** Fallo de Pasivo o Afinar: H +20 (+10 extra en tramos Medio/Alto del jugador). */
function fallo(session, pj, npc, h) {
    E.cambiarH(npc, h + (pj.disJugador ? J.hExtraPorFallo(pj.disJugador) : 0))
}

/** Contagio (12): Manada, Alado o Contagioso; fallo con H ≥ 40 → +15 D a otro enemigo. */
function contagio(session, npc, h) {
    if (!npc.dis.contagio || h < AFINAR.CONTAGIO_H_MIN) return null
    const otros = S.enemigosDisonantes(session).filter(o => o !== npc && E.esActivo(o) && o.dis.clase === "A")
    const destino = elegir(S.rngDe(session), otros)
    if (!destino) return null
    E.cambiarD(destino, AFINAR.CONTAGIO_D)
    S.log(session, T.afinar.contagio(npc.Nombre, destino.Nombre))
    return destino
}

/**
 * Acción de Pasivo (6.4): p = 45·(1 − H/Hmax) + 20 en Ventana. Falla → H +20.
 * Con `pasivoAciertosNecesarios` > 1 hacen falta aciertos seguidos (un fallo reinicia la cuenta).
 */
function accionPasivo(session, pj, npc) {
    const dis = npc.dis
    const p = PASIVO.PROB_BASE * E.factorH(npc) + (E.enVentana(npc) ? PASIVO.BONO_VENTANA : 0)
    if (tirada(S.rngDe(session), p)) {
        dis.pasivoAciertos++
        const faltan = dis.pasivoAciertosNecesarios - dis.pasivoAciertos
        if (faltan > 0) {
            S.log(session, T.actuar.pasivoParcial(npc.Nombre, faltan))
            return { exito: true, pasivo: false, p }
        }
        dis.pasivoAciertos = 0
        dis.estado = "pasivo"
        dis.pasivoRondas = ENEMIGO.PASIVO_RONDAS
        S.autoDesfijar(session, npc)   // PROPUESTA 4.3
        S.log(session, T.actuar.pasivoOk(npc.Nombre))
        return { exito: true, pasivo: true, p }
    }
    dis.pasivoAciertos = 0
    fallo(session, pj, npc, PASIVO.FALLO_H)
    S.log(session, T.actuar.pasivoFallo(npc.Nombre))
    return { exito: false, pasivo: false, p }
}

/**
 * Rechazo (7.5): al inicio del turno del enemigo, si D ≤ 25% D_máx y H < 30, 15% de afinarse solo.
 * @returns {boolean} si se afinó
 */
function rechazo(session, npc) {
    const dis = npc.dis
    if (dis.clase !== "A" || !E.esActivo(npc)) return false
    if (dis.d > AFINAR.RECHAZO_D_MAX * dis.dMax || dis.h >= AFINAR.RECHAZO_H_MENOR) return false
    if (!tirada(S.rngDe(session), AFINAR.RECHAZO_PROB)) return false
    S.afinarEnemigo(session, npc, T.afinar.rechazo(npc.Nombre))
    return true
}

/** "Dejar ir" (7.7): si todos los enemigos restantes están en Pasivo, se acaba sin afinar. */
function puedeDejarIr(session) {
    const restantes = S.enemigosActivos(session)
    return restantes.length > 0 && restantes.every(e => e.dis?.estado === "pasivo") && S.incapacitados(session).length === 0
}

function dejarIr(session) {
    if (!puedeDejarIr(session)) return { ok: false, motivo: "Solo se puede dejar ir cuando todas las criaturas están en calma." }
    for (const e of S.enemigosActivos(session)) S.resolver(session, e, "dejado")   // conserva su D: no cuenta como afinada ni muerta
    S.log(session, T.estado.dejarIr)
    return { ok: true }
}

module.exports = {
    probabilidadAfinar, validarAfinar, afinar, accionPasivo, rechazo, contagio, bonoRitmo,
    puedeDejarIr, dejarIr, elementoDe,
}
