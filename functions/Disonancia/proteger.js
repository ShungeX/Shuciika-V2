// ─── Proteger (11.2) y multiplicadores de daño recibido (2.4) ───────────────

const { DANIO, MIRAR, PROPUESTAS } = require("./config")
const S = require("./sesion")
const T = require("./textos")

const protegiendo = (pj) => pj?.disCombate?.protegiendo ?? null
const protectorDe = (session, incapId) => S.jugadoresActivos(session).find(j => String(protegiendo(j)) === String(incapId)) ?? null

/**
 * Activa el modo Proteger sobre una criatura incapacitada. Con más de un jugador vivo del lado
 * aliado gasta el turno; si solo queda uno, es gratis.
 */
function proteger(session, pj, incapId) {
    const c = pj.disCombate
    if (!c || c.fuera) return { ok: false, motivo: T.proteger.noIncapacitado }
    const incap = S.buscar(session, incapId)
    if (!incap || incap.dis?.estado !== "incapacitado" || incap.HP <= 0) return { ok: false, motivo: T.proteger.noIncapacitado }
    if (c.protegiendo) return { ok: false, motivo: T.proteger.yaProteges }
    if (protectorDe(session, incap.ID)) return { ok: false, motivo: T.proteger.yaProtegido }
    c.protegiendo = incap.ID
    S.log(session, T.proteger.activa(pj.Nombre, incap.Nombre))
    return { ok: true, consumeTurno: S.jugadoresActivos(session).length > 1 }
}

/** Dejar de proteger: gratis, una vez por turno (PROPUESTA). */
function dejarProteger(session, pj) {
    const c = pj.disCombate
    if (!c?.protegiendo) return { ok: false, motivo: "No estás protegiendo a nadie." }
    if (c.dejoProtegerEsteTurno >= PROPUESTAS.PROTEGER_DEJAR_GRATIS_POR_TURNO) return { ok: false, motivo: T.proteger.dejarUsado }
    const incap = S.buscar(session, c.protegiendo)
    c.protegiendo = null
    c.dejoProtegerEsteTurno = (Number(c.dejoProtegerEsteTurno) || 0) + 1
    S.log(session, T.proteger.deja(pj.Nombre, incap?.Nombre ?? "la criatura"))
    return { ok: true, consumeTurno: false }
}

/** ¿Un hechizo es "cercano"? Lo declara (`distancia: "cercana"`) o usa ≥ 3 vías (PROPUESTA). */
function hechizoCercano(h) {
    const d = String(h?.distancia ?? h?.Mecanicas?.distancia ?? "").toLowerCase()
    if (d === "cercana") return true
    if (d === "distancia") return false
    return (h?.Mecanicas?.cast?.vias?.length ?? 0) >= PROPUESTAS.HECHIZO_CERCANO_MIN_VIAS
}

/** "turnos" del hechizo = tiempo total de cast (cast.tiempo, sistema de hechizos). */
const turnosHechizo = (h) => Math.max(1, Number(h?.turnos ?? h?.Mecanicas?.cast?.tiempo ?? 1) || 1)

/**
 * Qué impide una acción mientras se protege (null = permitida).
 * @param {{ tipo: 'attack'|'defend'|'spell'|'actuar'|'item'|'huir'|'mirar'|'afinar', distancia?: string, hechizo?: Object }} accion
 */
function motivoBloqueoProtegiendo(pj, accion) {
    if (!protegiendo(pj)) return null
    switch (accion.tipo) {
        case "attack": return T.proteger.atacarBloqueado
        case "defend": case "mirar": case "dejar_proteger": return null
        case "actuar": return accion.distancia === "distancia" ? null : T.proteger.cercana
        case "spell":
            if (turnosHechizo(accion.hechizo) > PROPUESTAS.HECHIZO_TURNOS_MAX_PROTEGIENDO) return T.proteger.turnos
            return hechizoCercano(accion.hechizo) ? T.proteger.cercana : null
        case "item": return PROPUESTAS.PROTEGIENDO_PERMITE_OBJETO ? null : T.proteger.noPermitida
        case "huir": return PROPUESTAS.PROTEGIENDO_PERMITE_HUIR ? null : T.proteger.noPermitida
        default: return T.proteger.noPermitida   // Afinar u otras: 11.2 no las enumera
    }
}

/** ¿El jugador se está cubriendo con Defender? (estado Guardia del sistema existente) */
function defendiendo(pj) {
    const { modificadores } = require("../Duelo/hechizos/efectos")
    return modificadores(pj).guardia > 0
}

/**
 * Multiplicador de daño RECIBIDO por un jugador (2.4). Se multiplican entre sí con tope ×3.0
 * (también para el Falso Pasivo). Defender sin Proteger no entra aquí: lo aplica el sistema
 * existente (Guardia). Con Proteger + Defender el factor es ×1.5 con piso ×1.25 y la Guardia
 * existente NO debe aplicarse además (lo indica `reemplazaGuardia`).
 */
function multiplicadorDanioRecibido(session, objetivo, atacante) {
    const c = objetivo?.disCombate
    if (!S.activo(session) || !c) return { factor: 1, reemplazaGuardia: false, partes: [] }
    const partes = []
    const m = c.mirada
    const enemigos = S.enemigosActivos(session)
    if (m.postura === "fijo") {
        const obj = S.buscar(session, m.objetivoId)
        if (obj && enemigos.some(e => e !== obj)) partes.push(["mirar_fijo", MIRAR.FIJO_DANIO_RECIBIDO_CON_ALIADOS])
    } else if (m.postura === "lado" && enemigos.length >= MIRAR.LADO_MIN_ENEMIGOS) {
        partes.push(["mirar_lado", MIRAR.LADO_DANIO_RECIBIDO_VARIOS])
    }
    let reemplazaGuardia = false
    const def = c.protegiendo && defendiendo(objetivo)
    if (c.protegiendo) {
        partes.push(["proteger", def ? DANIO.PROTEGER_DEFENDER : DANIO.PROTEGER])
        reemplazaGuardia = def
    }
    if (atacante && String(c.falsoPasivoCastigo) === String(atacante.ID)) partes.push(["falso_pasivo", DANIO.FALSO_PASIVO])

    let factor = partes.reduce((f, [, v]) => f * v, 1)
    if (def) factor = Math.max(factor, DANIO.PROTEGER_DEFENDER_PISO)
    factor = Math.min(factor, DANIO.TOPE_MULTIPLICADOR)
    return { factor, reemplazaGuardia, partes }
}

module.exports = {
    proteger, dejarProteger, protectorDe, protegiendo, hechizoCercano, turnosHechizo,
    motivoBloqueoProtegiendo, multiplicadorDanioRecibido, defendiendo,
}
