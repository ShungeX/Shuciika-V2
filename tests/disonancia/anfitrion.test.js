// El Anfitrión frente a la Disonancia y al panel Instinto: que nada lo rompa.
const test = require("node:test")
const assert = require("node:assert/strict")
const { jugador, npc, criatura, sesion, Dis, TurnProcessor, cache } = require("./_entorno")
const A = require("../../functions/Duelo/habilidadesNPC/anfitrion")
const P = require("../../functions/Duelo/habilidadesNPC/anfitrion/perfil")
const V = require("../../functions/Duelo/habilidadesNPC/anfitrion/voz")
const R = require("../../functions/Duelo/habilidadesNPC/robos")
const CombatUI = require("../../functions/Duelo/combateUI")
const integracion = require("../../functions/Disonancia/integracion")

test.before(async () => { await cache.asegurar() })

function jefe(nombre = "Sosias") {
    const j = npc({ nombre })
    j.habilidadUnica = "anfitrion"
    return j
}
const etiquetasFila = (botones, i) => botones.filter(b => b.type === 1)[i].components.map(b => b.label)

test("Anfitrión disfrazado de un Sosias marcado disonante: NO se vuelve disonante", () => {
    const pj = jugador()
    const j = jefe()
    const s = sesion([pj], [j], { type: "exploration" })
    j.disDatos = { plantilla: "errante" }   // lo que hereda de Sosias con vestirDeSosias
    assert.equal(Dis.instalar(s), false)
    assert.equal(j.dis, undefined)
    assert.equal(j.disDatos, undefined)
    assert.equal(Dis.activo(s), false)
    // Su turno sigue siendo el suyo (la Disonancia no lo intercepta)
    assert.equal(Dis.turnoEnemigo(s, j).motivo, "sin_disonancia")
})

test("Sosias (habilidad única) tampoco se vuelve disonante", () => {
    const pj = jugador()
    const sosias = npc({ nombre: "Sosias" })
    sosias.habilidadUnica = "sosias"
    sosias.disDatos = { plantilla: "errante" }
    const s = sesion([pj], [sosias], { type: "NPC" })
    assert.equal(Dis.instalar(s), false)
})

test("Sala con Anfitrión + enemigo disonante: la Disonancia solo afecta al disonante", async () => {
    const pj = jugador()
    const j = jefe()
    const e = criatura({ plantilla: "errante" })
    const s = sesion([pj], [j, e], { type: "NPC" })
    integracion.prepararCombateSala({ sesion: s, datosNPC: new Map([[String(j.ID), { disonancia: { plantilla: "errante" } }], [String(e.ID), { disonancia: e.disDatos }]]), souls: [] })
    assert.equal(Dis.activo(s), true)
    assert.equal(j.dis, undefined); assert.ok(e.dis)
    assert.equal(Dis.turnoEnemigo(s, j).motivo, "sin_disonancia")
    // No se puede afinar al jefe
    const r = await TurnProcessor.resolveAction(s, pj.ID, { tipo: "afinar", targetId: j.ID })
    assert.equal(r.success, false)
    assert.equal(j.defeated, false)
    // El jefe se sigue viendo y "Dejar ir" no puede saltárselo
    assert.equal(Dis.puedeDejarIr(s), false)
    e.dis.estado = "pasivo"
    assert.equal(Dis.puedeDejarIr(s), false, "el Anfitrión no está en calma")
})

test("Hábitos: las acciones de Disonancia no rompen la lectura ni la voz del Anfitrión", () => {
    const pj = jugador()
    const j = jefe()
    const e = criatura({ plantilla: "errante" })
    const s = sesion([pj], [j, e], { type: "NPC" })
    integracion.prepararCombateSala({ sesion: s, datosNPC: new Map([[String(e.ID), { disonancia: e.disDatos }]]), souls: [] })
    for (let i = 0; i < 4; i++) TurnProcessor._registrarAccion(pj, { categoria: "disonancia", clave: "actuar" }, s)
    assert.equal(P.rasgos(pj).masUsada, "disonancia")
    const frase = V.frase("fase2", pj)
    assert.match(frase, /intentar calmar a las criaturas/)
    assert.doesNotMatch(frase, /undefined/)
    // Imitar / robar / repetir: solo golpe, guardia, hechizos y objetos (nunca "actuar")
    A.estado(j).copiadoId = pj.ID
    assert.notEqual(A.claveEspejo(s, j), "actuar")
    // Con una predicción en pie, una acción de Disonancia cuenta como "no te leyó" (sin errores)
    s.anfitrion = { realId: j.ID, solo: true, huidas: {}, dichos: new Set() }
    Object.assign(A.estado(j), { rupturado: true, expectativa: { categoria: "golpe", pjId: null } })
    assert.doesNotThrow(() => TurnProcessor._registrarAccion(pj, { categoria: "disonancia", clave: "afinar" }, s))
    assert.equal(A.estado(j).expectativa, null)
    assert.equal(j._bloqueaProximo, undefined, "no bloquea lo que no esperaba")
})

test("Voz: 'disonancia' no cuenta como acción evitada en combates sin Disonancia", () => {
    const pj = jugador()
    for (const c of ["golpe", "guardia", "hechizo_dano", "hechizo_cura", "hechizo_apoyo", "objeto"]) pj.usosCategoria = { ...(pj.usosCategoria || {}), [c]: 1 }
    assert.notEqual(P.rasgos(pj).evitada, "disonancia")
    pj.disCombate = {}
    assert.equal(P.rasgos(pj).evitada, "disonancia")
})

test("El Anfitrión nunca copia a una criatura incapacitada de tu bando", () => {
    const pj = jugador()
    const j = jefe()
    const e = criatura({ plantilla: "errante", grado: 3 })
    const s = sesion([pj], [j, e], { type: "NPC" })
    integracion.prepararCombateSala({ sesion: s, datosNPC: new Map([[String(e.ID), { disonancia: e.disDatos }]]), souls: [] })
    Dis.sesion.desprender(s, e)
    assert.ok(s.teams[0].includes(e))
    for (let i = 0; i < 20; i++) assert.equal(A.objetivo(s, j), pj)
})

test("Instinto con robos: Atacar/Defenderse robados desaparecen; Rendirse bloqueado tras la Ruptura", () => {
    const pj = jugador()
    const j = jefe()
    const s = sesion([pj], [j], { type: "pve" })
    R.robar(pj, "attack", j.ID)
    R.robar(pj, "defend", j.ID)
    s.sinRendicion = true
    pj._menuInstinto = true
    const botones = CombatUI.createActionButtons(s, pj)
    assert.deepEqual(etiquetasFila(botones, 0), ["Inventario", "Rendirse"])
    assert.equal(botones.filter(b => b.type === 1)[0].components.find(b => b.label === "Rendirse").disabled, true)
    assert.deepEqual(etiquetasFila(botones, 1), ["Regresar"])
    pj._menuInstinto = false
    assert.deepEqual(etiquetasFila(CombatUI.createActionButtons(s, pj), 0), ["Instinto", "Hechizos"])
})

test("Huir respeta la Ruptura del Anfitrión (sinRendicion)", () => {
    const pj = jugador()
    const e = criatura({ plantilla: "errante" })
    const s = sesion([pj], [e], { type: "exploration" })
    Dis.instalar(s)
    s.sinRendicion = true
    s.disonancia.rng = () => 0
    assert.equal(integracion.huirEnCombate(s, pj).success, false)
    assert.equal(pj.defeated, false)
})
