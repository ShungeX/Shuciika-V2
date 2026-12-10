// ─── Mirar (sección 4) ───────────────────────────────────────────────────────
// Posturas: neutral | fijo(objetivo) | lado. Un cambio gratis por turno; la postura se mantiene
// entre turnos; la información solo dura mientras se fija la mirada.

const { MIRAR, PISTAS_HP, AFINAR, PROPUESTAS } = require("./config")
const { ACCIONES_ACTUAR } = require("./plantillas")
const E = require("./enemigo")
const S = require("./sesion")
const T = require("./textos")

/**
 * Coste de pasar de `de` a `a` sin contar el cambio gratis ya usado.
 * @returns {boolean} true si el cambio consume el turno por sí mismo
 */
function costoTransicion(de, a) {
    if (de.postura === "fijo" && a.postura === "fijo") return PROPUESTAS.MIRAR_FIJO_A_FIJO_GASTA_TURNO   // PROPUESTA: desfijar gratis, fijar B gasta turno
    if (de.postura === "fijo" && a.postura === "lado") return PROPUESTAS.MIRAR_FIJO_A_LADO_GASTA_TURNO   // PROPUESTA
    if (de.postura === "lado" && a.postura === "fijo") return !PROPUESTAS.MIRAR_LADO_A_FIJO_GRATIS      // PROPUESTA
    return false   // Neutral→Fijo, Fijo→Neutral, Neutral↔De lado: gratis
}

/**
 * Cambia la mirada. Cualquier segundo cambio del turno consume el turno.
 * @param {{ postura: 'neutral'|'fijo'|'lado', objetivoId?: string }} nueva
 * @returns {{ ok: boolean, consumeTurno?: boolean, motivo?: string }}
 */
function cambiarMirada(session, pj, nueva) {
    const c = pj.disCombate
    if (!c) return { ok: false, motivo: "Mirar no está disponible en este combate." }
    const de = c.mirada
    const a = { postura: nueva.postura, objetivoId: nueva.postura === "fijo" ? String(nueva.objetivoId) : null }
    if (!["neutral", "fijo", "lado"].includes(a.postura)) return { ok: false, motivo: "Postura desconocida." }
    if (a.postura === "fijo") {
        const obj = S.buscar(session, a.objetivoId)
        if (!obj || !obj.isNPC || obj.defeated || S.equipoEnemigos(session).indexOf(obj) < 0) return { ok: false, motivo: "No hay nadie ahí a quien mirar." }
    }
    if (de.postura === a.postura && String(de.objetivoId) === String(a.objetivoId)) return { ok: false, motivo: T.mirar.sinCambio }

    const consumeTurno = c.cambioGratisUsado || costoTransicion(de, a)
    c.mirada = a
    c.cambioGratisUsado = true
    const obj = a.objetivoId ? S.buscar(session, a.objetivoId) : null
    S.log(session, a.postura === "fijo" ? T.mirar.fijo(pj.Nombre, obj.Nombre) : a.postura === "lado" ? T.mirar.lado(pj.Nombre) : T.mirar.neutral(pj.Nombre))
    return { ok: true, consumeTurno }
}

const miraFijoA = (pj, npc) => pj?.disCombate?.mirada?.postura === "fijo" && String(pj.disCombate.mirada.objetivoId) === String(npc?.ID)
const miraDeLado = (pj) => pj?.disCombate?.mirada?.postura === "lado"

/** Pista cualitativa del HP, siempre visible y sin números (DECIDIDO). */
function pista(npc) {
    const f = E.fraccionHP(npc)
    const tambalea = PROPUESTAS.PISTA_TAMBALEA_INCLUYE_25 ? f <= PISTAS_HP.TAMBALEA : f < PISTAS_HP.TAMBALEA
    if (tambalea) return T.pista.tambalea(npc.Nombre)
    if (f < PISTAS_HP.RESPIRA) return T.pista.respira()
    return T.pista.estable()
}

/**
 * Lo que el jugador sabe de `npc`. Con Mirar fijo: todo (mientras dure). Sin fijar: la pista.
 * De lado: solo la pista y el aviso general.
 */
function infoObjetivo(session, pj, npc) {
    const base = { id: npc.ID, nombre: npc.Nombre, pista: pista(npc), completa: false }
    if (!miraFijoA(pj, npc)) return base
    const dis = npc.dis
    const info = { ...base, completa: true, hp: npc.HP, hpMax: npc.stats?.hpMax ?? npc.HP }
    if (dis) {
        info.clase = dis.clase
        info.estado = E.estadoEfectivo(npc)
        if (dis.clase === "A") Object.assign(info, { d: dis.d, dMax: dis.dMax })
        info.arraigo = dis.puedeDesprenderse ? dis.arraigo : null
        info.arraigoTexto = info.arraigo === null ? null : "●".repeat(dis.arraigo) + "○".repeat(3 - dis.arraigo)
        info.acciones = accionesDisponibles(session, pj)
        info.debilidades = dis.clase === "A" ? [`${AFINAR.ELEMENTO_LUX}: afina ×${AFINAR.F_LUX}`] : []
        if (dis.falsoPasivoActivo) info.aviso = T.mirar.externoNoBaja
    }
    return info
}

/** Acciones de Actuar que el menú ofrece: generales siempre; las de plantilla solo con Mirar fijo. */
function accionesDisponibles(session, pj) {
    const generales = Object.entries(ACCIONES_ACTUAR).filter(([, a]) => a.general).map(([id]) => id)
    const m = pj.disCombate?.mirada
    const obj = m?.postura === "fijo" ? S.buscar(session, m.objetivoId) : null
    if (!obj?.dis) return PROPUESTAS.ACTUAR_SIN_FIJAR_SOLO_GENERALES ? generales : todasLasAcciones(session)   // PROPUESTA
    const a = obj.dis.acciones
    return [...new Set([...a.pasivo, ...a.apoyo, ...a.riesgo, ...generales])]
}

function todasLasAcciones(session) {
    const ids = new Set(Object.entries(ACCIONES_ACTUAR).filter(([, a]) => a.general).map(([id]) => id))
    for (const e of S.enemigosDisonantes(session)) for (const lista of Object.values(e.dis.acciones)) lista.forEach(x => ids.add(x))
    return [...ids]
}

// ─── Modificadores de combate por la mirada ──────────────────────────────────

/** Puntos de evasión (en %) que suma o resta la mirada del atacante sobre el objetivo. */
function modificadorEvasion(atacante, objetivo) {
    if (!atacante?.disCombate || !objetivo?.dis) return 0
    if (miraFijoA(atacante, objetivo)) {
        // Difuso en Ventana: un golpe fijado ignora la evasión (lo resuelve ignoraEvasion)
        return objetivo.dis.difuso ? MIRAR.FIJO_EVASION_DIFUSO : MIRAR.FIJO_EVASION_NORMAL
    }
    if (miraDeLado(atacante)) return MIRAR.LADO_EVASION
    return 0
}

/** Difuso en su Ventana: un golpe con la mirada fija ignora la evasión (16). */
const ignoraEvasion = (atacante, objetivo) => Boolean(objetivo?.dis?.difuso && miraFijoA(atacante, objetivo) && E.enVentana(objetivo))

module.exports = {
    cambiarMirada, costoTransicion, miraFijoA, miraDeLado, pista, infoObjetivo, accionesDisponibles,
    modificadorEvasion, ignoraEvasion,
}
