// ─── Integración con BD y exploración ────────────────────────────────────────
// Lo único del módulo que toca Mongo. Decisiones de Angel (2026-12-02):
//   · D_j del jugador en Soul.disonanciaJugador (NO en sendero.disonancia)
//   · NPC disonante: campo NPC.disonancia { plantilla, modificadores, grado, dBase, lider }
//   · Recelo por subzona: Regiones.areas.<zona>.subzonas.<subzona>.recelo / receloDia
//   · Huir (solo combates con Disonancia): vuelve al último Faro y pierde lo recogido desde
//     ese Faro; si no hubo Faro, la exploración termina como una rendición.

const Dis = require("./index")
const { sanitizarDisDatos } = require("./plantillas")
const { normalizar } = require("./jugador")

const db = () => require("../../Server").db("Rol_db")

// ─── Recelo de la subzona ────────────────────────────────────────────────────

const rutaSubzona = (ub) => `areas.${ub.zona}.subzonas.${ub.subzona}`

async function leerRecelo(ub) {
    if (!ub?.region || !ub.zona || !ub.subzona) return null
    const region = await db().collection("Regiones").findOne({ _id: ub.region }, { projection: { [rutaSubzona(ub)]: 1 } })
    const sub = region?.areas?.[ub.zona]?.subzonas?.[ub.subzona]
    if (!sub) return null
    return { recelo: Number(sub.recelo) || 0, ultimoDia: sub.receloDia ?? null }
}

async function guardarRecelo(ub, zona) {
    if (!ub?.region || !zona) return
    const ruta = rutaSubzona(ub)
    await db().collection("Regiones").updateOne({ _id: ub.region }, { $set: { [`${ruta}.recelo`]: zona.recelo, [`${ruta}.receloDia`]: zona.ultimoDia } })
}

// ─── Combate de exploración ──────────────────────────────────────────────────

/**
 * Prepara la Disonancia antes del primer turno. No hace nada si el NPC no es disonante.
 * @returns {Promise<boolean>} si el módulo quedó activo
 */
async function prepararCombateExploracion({ sesion, enemy, soul, cache, jugador, npc, character }) {
    const datos = sanitizarDisDatos(enemy?.disonancia)
    if (!datos) return false
    npc.disDatos = datos
    jugador.disJugadorDatos = normalizar(soul?.disonanciaJugador ?? {})
    // TODO [PENDIENTE]: qué objetos son "instrumento" (config PENDIENTES.INSTRUMENTO_IDS, hoy vacío)
    const ids = Dis.config.PENDIENTES.INSTRUMENTO_IDS
    jugador.tieneInstrumento = (character?.economia?.Inventario || []).some(i => ids.includes(Number(i.ID)) && Number(i.Cantidad ?? i.cantidad ?? 1) > 0)
    const ub = { region: cache?.regionSelect, zona: cache?.zona, subzona: cache?.subzona }
    const zona = await leerRecelo(ub).catch(e => { console.error("[Disonancia] No se pudo leer el Recelo:", e.message); return null })
    // TODO [ZONAS]: el Arraigo inicial por semáforo necesita el Riesgo de la zona, que aún no existe.
    const ok = Dis.instalar(sesion, { zona })
    if (!ok) return false
    sesion.disonancia.ubicacion = ub
    sesion.disonancia.enemigoDatos = enemy
    Dis.inicioRonda(sesion)
    return true
}

// ─── Salas del dashboard (duelos personalizados contra NPC) ──────────────────

/**
 * Sala contra NPC (dashboard → duelStart): funciona igual que en exploración, pero NADA de la
 * Disonancia queda de forma permanente (pedido de Angel, 2026-12-02): ni D_j/D_base/fase del
 * jugador ni Recelo. Se parte de la D_j real del jugador para que el combate se sienta igual.
 * Huir no existe en las salas (solo en exploración): ahí se usa Rendirse.
 * @param {{ sesion: Object, datosNPC: Map<string, Object>, souls: Object[] }} o
 *   datosNPC: id del combatiente → documento del NPC (con `disonancia`)
 */
function prepararCombateSala({ sesion, datosNPC, souls = [] }) {
    for (const c of sesion.getAllCombatientes()) {
        if (c.isNPC) {
            const datos = sanitizarDisDatos(datosNPC.get(String(c.ID))?.disonancia)
            if (datos) c.disDatos = datos
        } else {
            const alma = souls.find(s => s && String(s._id) === String(c.ID))
            c.disJugadorDatos = normalizar(alma?.disonanciaJugador ?? {})
        }
    }
    const ok = Dis.instalar(sesion, { zona: null })
    if (!ok) return false
    sesion.disonancia.sinPersistir = true
    Dis.inicioRonda(sesion)
    return true
}

/** Al cerrar el combate: guarda la D_j de cada jugador y el Recelo de la subzona. */
async function persistirSesion(sesion) {
    if (!Dis.activo(sesion)) return
    // Salas del dashboard: la Disonancia nunca queda de forma permanente
    if (sesion.disonancia.sinPersistir || String(sesion.type) !== "exploration") return
    const souls = db().collection("Soul")
    await Promise.all(Dis.sesion.jugadores(sesion).filter(j => j.disJugador).map(j =>
        souls.updateOne({ _id: Number(j.ID) }, { $set: { disonanciaJugador: j.disJugador } })))
    if (sesion.disonancia.zona) await guardarRecelo(sesion.disonancia.ubicacion, sesion.disonancia.zona)
}

// ─── Huir ────────────────────────────────────────────────────────────────────

/**
 * Comando Huir dentro de un combate con Disonancia: usa la tirada existente (escape.js).
 * @returns {{ success: boolean, message?: string, huyo?: boolean, resultado?: Object }}
 */
function huirEnCombate(sesion, pj) {
    // Huir solo existe en exploración (Angel, 2026-12-02): en las salas personalizadas se usa Rendirse
    if (!Dis.activo(sesion) || String(sesion.type) !== "exploration") return { success: false, message: "Aquí no se puede huir." }
    // Tras la Ruptura del Anfitrión no se puede huir (misma regla que Rendirse)
    if (sesion.sinRendicion) return { success: false, message: "Aquí ya no se puede huir." }
    const bloqueo = Dis.motivoBloqueoProtegiendo(pj, { tipo: "huir" })
    if (bloqueo) return { success: false, message: bloqueo }
    const { getEscapeP } = require("../Exploracion/escape")
    const enemigo = Dis.sesion.equipoEnemigos(sesion).find(c => c.isNPC && !c.defeated) ?? {}
    const almaFalsa = { stats: pj.stats, sendero: { StelarFragmentsTotal: pj.StelarFragmentsTotal } }
    const npcFalso = { stats: enemigo.stats, nivel: enemigo.nivel, restrictions: enemigo.restrictions, isBoss: enemigo.esJefe }
    const p = getEscapeP(almaFalsa, npcFalso).porcentaje
    const exito = Dis.azar.tirada(Dis.sesion.rngDe(sesion), p)
    const r = Dis.huir(sesion, pj, exito)
    if (r.continua) {
        Dis.sesion.log(sesion, r.motivo ?? `${pj.Nombre} intenta huir, pero no encuentra salida.`)
        return { success: true, huyo: false, resultado: r }
    }
    pj.huyo = true
    pj.defeated = true
    pj.surrender = true   // fin de combate como retirada, no como derrota por vida
    delete pj.activeCast
    sesion.disonancia.huida = { jugador: pj.ID, ...r }
    Dis.sesion.log(sesion, `${pj.Nombre} huye hacia el último Faro.`)
    return { success: true, huyo: true, resultado: r }
}

/** Copia del talismán (ID + Región → cantidad) al salir de un Faro. */
function fotoTalisman(talisman = []) {
    const foto = {}
    for (const it of talisman) {
        const k = `${it.Region || "Global"}:${Number(it.ID)}`
        foto[k] = (foto[k] || 0) + Number(it.Cantidad ?? it.cantidad ?? 1)
    }
    return foto
}

/** Talismán sin lo recogido después de la foto (lo gastado desde entonces sigue gastado). */
function recortarTalisman(talisman = [], foto = {}) {
    const resto = { ...foto }
    const out = []
    for (const it of talisman) {
        const k = `${it.Region || "Global"}:${Number(it.ID)}`
        const cant = Math.min(Number(it.Cantidad ?? it.cantidad ?? 1), resto[k] || 0)
        if (cant <= 0) continue
        resto[k] -= cant
        const copia = { ...it, Cantidad: cant }
        delete copia.cantidad
        out.push(copia)
    }
    return out
}

/** Al salir de un Faro: recuerda la profundidad y el talismán (para la sanción de Huir). */
async function registrarSalidaFaro(cache, characterId) {
    if (!cache) return
    const pj = await db().collection("Personajes").findOne({ _id: isNaN(Number(characterId)) ? characterId : Number(characterId) }, { projection: { "economia.inventarioTalisman": 1 } })
    cache.ultimoFaro = { ...(cache.ultimoFaro || {}), talisman: fotoTalisman(pj?.economia?.inventarioTalisman || []) }
}

/**
 * Tras huir: vuelve al último Faro perdiendo lo recogido desde entonces. Sin Faro → null
 * (quien llama termina la exploración como una rendición).
 * @returns {Promise<{ profundidad: number, perdidos: number } | null>}
 */
async function volverAlFaro(cache, characterId, huida) {
    // TODO [INTEGRACIÓN]: la criatura llevada (huida.llevado) se guarda en el "mapa" de la exploración;
    // afinarla al terminar y dar el 50% de su recompensa queda para cuando exista ese cierre.
    if (huida?.llevado) (cache.mapa ??= { incapacitados: [] }).incapacitados.push(huida.llevado)
    if (!cache?.ultimoFaro || cache.ultimoFaro.profundidad === undefined) return null
    const col = db().collection("Personajes")
    const id = isNaN(Number(characterId)) ? characterId : Number(characterId)
    const pj = await col.findOne({ _id: id }, { projection: { "economia.inventarioTalisman": 1 } })
    const antes = pj?.economia?.inventarioTalisman || []
    const despues = cache.ultimoFaro.talisman ? recortarTalisman(antes, cache.ultimoFaro.talisman) : antes
    await col.updateOne({ _id: id }, { $set: { "economia.inventarioTalisman": despues } })
    const cuenta = (l) => l.reduce((s, it) => s + Number(it.Cantidad ?? it.cantidad ?? 1), 0)
    cache.profundidad = cache.ultimoFaro.profundidad
    return { profundidad: cache.profundidad, perdidos: cuenta(antes) - cuenta(despues) }
}

module.exports = {
    leerRecelo, guardarRecelo, prepararCombateExploracion, prepararCombateSala, persistirSesion, huirEnCombate,
    fotoTalisman, recortarTalisman, registrarSalidaFaro, volverAlFaro,
}
