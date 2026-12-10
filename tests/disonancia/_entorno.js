// Entorno de pruebas del módulo de Disonancia: reutiliza los dobles del combate (sin Discord ni
// Mongo) y arma sesiones PvE con NPCs disonantes.
const base = require("../hechizos/_entorno")
const { NPC } = require("../../functions/Duelo/combatientes")
const Dis = require("../../functions/Disonancia")
const { secuencia, crearAzar } = Dis.azar

let n = 0
/** NPC disonante. `disDatos` = { plantilla, modificadores, grado, arraigoZona, dBase, lider } */
function criatura(disDatos, { nombre, hp = 100 } = {}) {
    const id = `NPC-D${++n}`
    const c = new NPC(id, { Nombre: nombre ?? disDatos.plantilla, HP: hp, Mana: 50, Elemento: "Neutro", stats: { hpMax: hp, agilidad: 5 }, ataques: [] })
    c.disDatos = disDatos
    return c
}

/**
 * Sesión PvE con el módulo instalado.
 * @param {Object[]} pjs
 * @param {Object[]} enemigos
 * @param {{ rng?: Function, zona?: Object, ronda?: number, fase?: string|Object }} [o]
 *   fase: fija la fase del ciclo de todos los enemigos ('senal'|'accion'|'ventana')
 */
function combate(pjs, enemigos, o = {}) {
    const s = base.sesion(pjs, enemigos, { type: "pve" })
    const ok = Dis.instalar(s, { rng: o.rng ?? crearAzar(1), zona: o.zona })
    if (o.fase) for (const e of enemigos) ponerFase(e, o.fase)
    if (o.ronda) s.ronda = o.ronda
    return { s, ok }
}

/** Fija la fase actual del ciclo (como si ya se hubiera anunciado al inicio de la ronda). */
function ponerFase(e, fase) {
    const i = e.dis.ciclo.indexOf(fase)
    if (i < 0) throw new Error(`fase ${fase} no existe en ${e.dis.plantilla}`)
    e.dis.faseIdx = i
    e.dis.cicloIniciado = true
}

const textos = (s) => s.log.map(l => l.data?.textoLog).filter(Boolean)

module.exports = { ...base, Dis, criatura, combate, ponerFase, secuencia, crearAzar, textos }
