// Integración con el combate existente: TurnProcessor, sesionesCombate, combateUI y exploración.
const test = require("node:test")
const assert = require("node:assert/strict")
const { jugador, criatura, combate, ponerFase, Dis, TurnProcessor, cache, textos } = require("./_entorno")
const CombatUI = require("../../functions/Duelo/combateUI")
const integracion = require("../../functions/Disonancia/integracion")
const { aplicarEfecto } = require("../../functions/Duelo/hechizos/efectos")

test.before(async () => { await cache.asegurar() })

test("resolveAction: Mirar gratis no consume el turno; Afinar sí", async () => {
    const pj = jugador()
    const e = criatura({ plantilla: "errante" })
    const { s } = combate([pj], [e], { fase: "senal" })
    let r = await TurnProcessor.resolveAction(s, pj.ID, { tipo: "mirar", postura: "fijo", targetId: e.ID })
    assert.equal(r.success, true); assert.equal(r.consumeTurno, false)
    r = await TurnProcessor.resolveAction(s, pj.ID, { tipo: "afinar", targetId: e.ID })
    assert.equal(r.success, true); assert.equal(r.consumeTurno, true)
    r = await TurnProcessor.resolveAction(s, pj.ID, { tipo: "afinar", targetId: e.ID })
    assert.equal(r.success, false, "un intento por turno")
})

test("resolveAction: las acciones de Disonancia no existen en PvP", async () => {
    const a = jugador(), b = jugador()
    const s = require("./_entorno").sesion([a], [b], { type: "pvp" })
    const r = await TurnProcessor.resolveAction(s, a.ID, { tipo: "mirar", postura: "lado" })
    assert.equal(r.success, false)
})

test("Turno del enemigo en Señal: no ataca y el compás sigue", async () => {
    const pj = jugador()
    const e = criatura({ plantilla: "errante" })
    const { s } = combate([pj], [e], { fase: "senal" })
    const hp = pj.HP
    const resuelto = await TurnProcessor._turnoAutomatico(s, e)
    assert.equal(resuelto, true)
    assert.equal(pj.HP, hp)
    assert.ok(s.actuaronEsteSubturno.has(e.ID))
})

test("La criatura incapacitada no actúa ni sostiene a su bando", async () => {
    const pj = jugador()
    const e = criatura({ plantilla: "errante", grado: 3 })
    const { s } = combate([pj], [e], { fase: "accion" })
    Dis.sesion.desprender(s, e)
    assert.equal(await TurnProcessor._turnoAutomatico(s, e), true)
    pj.HP = 0; pj.defeated = true
    const fin = s.checkGameOver()
    assert.equal(fin.gameOver, true)
    assert.equal(e.dis.estado, "muerto", "21.4: muere al no quedar jugadores")
})

test("cerrarRonda avanza el ciclo una vez por ronda y aplica la exposición", () => {
    const pj = jugador()
    const e = criatura({ plantilla: "errante", grado: 2 })
    const { s } = combate([pj], [e])
    e.dis.faseIdx = 0; e.dis.cicloIniciado = true
    s.cerrarRonda()
    assert.equal(Dis.enemigo.faseActual(e), "accion")
    assert.equal(pj.disJugador.dj, 3)
    s.cerrarRonda()
    assert.equal(Dis.enemigo.faseActual(e), "ventana")
})

test("_aplicarDaño: Proteger ×2 y redirección del golpe al protector", () => {
    const pj = jugador({ stats: { resFisica: 0 } }), compa = jugador()
    const e = criatura({ plantilla: "errante", grado: 3 })
    const otro = criatura({ plantilla: "errante" })
    const { s } = combate([pj, compa], [e, otro], { fase: "accion" })
    const rem = Dis.sesion.desprender(s, e)
    const golpe = { base: 20, esFisico: true }
    const sin = () => require("./_entorno").conAzar(0.99, () => TurnProcessor._aplicarDaño({ ...golpe, yaEsquivado: true }, otro, compa, { _id: "x", Elemento: "Neutro" }, s).cantidad)
    const base = sin()
    Dis.proteger(s, pj, e.ID)
    const hpE = e.HP, hpPj = pj.HP
    const r = require("./_entorno").conAzar(0.99, () => TurnProcessor._aplicarDaño({ ...golpe, yaEsquivado: true }, rem, e, { _id: "x", Elemento: "Neutro" }, s))
    assert.equal(e.HP, hpE, "el incapacitado no recibe el golpe")
    assert.ok(pj.HP < hpPj, "lo recibe su protector")
    assert.ok(r.cantidad > base, "con ×2 (Proteger) y ×1.2 (Remanente)")
    assert.equal(pj.disJugador.dj, 5, "golpe de Remanente: +5 D_j")
})

test("Proteger bloquea Atacar en resolveAction", async () => {
    const pj = jugador(), compa = jugador()
    const e = criatura({ plantilla: "errante", grado: 3 }), otro = criatura({ plantilla: "errante" })
    const { s } = combate([pj, compa], [e, otro], { fase: "accion" })
    Dis.sesion.desprender(s, e)
    Dis.proteger(s, pj, e.ID)
    const r = await TurnProcessor.resolveAction(s, pj.ID, { tipo: "attack", targetId: otro.ID })
    assert.equal(r.success, false); assert.match(r.message, /proteges/)
})

test("UI: sin fijar el rival muestra la pista; con fijar, HP, Disonancia y Arraigo", () => {
    const pj = jugador()
    const e = criatura({ plantilla: "enraizado", arraigoZona: 1 }, { nombre: "Hiedra" })
    const { s } = combate([pj], [e], { fase: "senal" })
    let texto = CombatUI.listaRivalesDisonancia(s, pj, [e])
    assert.match(texto, /Estable/); assert.doesNotMatch(texto, /Disonancia:/)
    Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: e.ID })
    texto = CombatUI.listaRivalesDisonancia(s, pj, [e])
    assert.match(texto, /Disonancia: .* 60\/60/); assert.match(texto, /Arraigo: ●●○/)
    assert.match(CombatUI.lineaDisonanciaJugador(pj), /0\/150/)
    const panel = JSON.stringify(CombatUI.buildActorMessages(s, null, true, pj, [e]))
    for (const b of ["Instinto", "Hechizos", "Actuar", "Afinar", "Proteger"]) assert.ok(panel.includes(`"label":"${b}"`), b)
    for (const b of ["Atacar", "Defenderse", "Mirar", "Huir", "Rendirse"]) assert.ok(!panel.includes(`"label":"${b}"`), `${b} va dentro de Instinto`)
})

const etiquetas = (comp) => [...JSON.stringify(comp).matchAll(/"label":"([^"]+)"/g)].map(m => m[1])

test("Instinto: Atacar, Defenderse, Inventario, Mirar y Huir (exploración); Regresar en otra fila", () => {
    const pj = jugador()
    const e = criatura({ plantilla: "errante" })
    const { s } = combate([pj], [e], { fase: "senal" })
    s.type = "exploration"
    pj._menuInstinto = true
    const botones = CombatUI.createActionButtons(s, pj)
    const filas = botones.filter(b => b.type === 1)
    assert.deepEqual(filas[0].components.map(b => b.label), ["Atacar", "Defenderse", "Mochila", "Mirar", "Huir"])
    assert.deepEqual(filas[1].components.map(b => b.label), ["Regresar"])
    assert.ok(!etiquetas(botones).includes("Rendirse"), "con Huir disponible no aparece Rendirse")
})

test("Instinto: sin Huir (sala o combate sin Disonancia) aparece Rendirse", () => {
    const pj = jugador()
    const e = criatura({ plantilla: "errante" })
    const { s } = combate([pj], [e], { fase: "senal" })   // tipo "pve": no es exploración
    pj._menuInstinto = true
    assert.deepEqual(CombatUI.createActionButtons(s, pj).filter(b => b.type === 1)[0].components.map(b => b.label),
        ["Atacar", "Defenderse", "Inventario", "Mirar", "Rendirse"])
    // Combate sin Disonancia: panel con Instinto y Hechizos
    const a = jugador(), b = jugador()
    const s2 = require("./_entorno").sesion([a], [b], { type: "pvp" })
    assert.deepEqual(etiquetas(CombatUI.createActionButtons(s2, a)), ["Instinto", "Hechizos"])
})

test("Instinto: el submenú se cierra al terminar el turno", () => {
    const pj = jugador()
    const e = criatura({ plantilla: "errante" })
    const { s } = combate([pj], [e])
    pj._menuInstinto = true
    TurnProcessor._procesarFinDeAccion(s, pj)
    assert.equal(pj._menuInstinto, undefined)
})

test("Resumen final: lista quién fue afinado y quién fue salvado", () => {
    const pj = jugador()
    const a = criatura({ plantilla: "errante" }, { nombre: "Zorro" })
    const b = criatura({ plantilla: "errante", grado: 3 }, { nombre: "Ciervo" })
    const { s } = combate([pj], [a, b], { fase: "senal" })
    Dis.sesion.afinarEnemigo(s, a)
    const rem = Dis.sesion.desprender(s, b)
    rem.HP = 0
    Dis.alDaniarEnemigo(s, rem, 10, pj)
    const comp = CombatUI.buildEndMessage(s, pj, true, [pj], [a, rem], { type: "hp0", vista: 2 }, { recompensas: new Map() })
    const texto = JSON.stringify(comp)
    assert.match(texto, /Afinado:\*\* Zorro/)
    assert.match(texto, /Salvado:\*\* Ciervo/)
    assert.ok(texto.indexOf("Afinado") < texto.indexOf("Finalizado en la ronda"))
})

test("UI: los menús de Mirar y Actuar listan sus opciones", () => {
    const pj = jugador()
    const e = criatura({ plantilla: "errante" }, { nombre: "Zorro" })
    const { s } = combate([pj], [e], { fase: "senal" })
    const mirar = JSON.stringify(CombatUI.buildDisMenu(s, pj, "mirar"))
    assert.match(mirar, /Fijar la mirada en Zorro/); assert.match(mirar, /DuelDisonancia/)
    const actuar = JSON.stringify(CombatUI.buildDisMenu(s, pj, "actuar"))
    assert.match(actuar, /Tararear/); assert.doesNotMatch(actuar, /Alejar/)
    assert.equal(typeof CombatUI.buildDisMenu(s, pj, "proteger"), "string", "sin incapacitados no hay a quién proteger")
})

test("Tramo de Disonancia: suma puntos de fallo al lanzar hechizos", () => {
    const pj = jugador()
    pj.disJugadorDatos = { dj: 120 }   // Alto: +40
    const e = criatura({ plantilla: "errante" })
    const { s } = combate([pj], [e])
    assert.equal(Dis.jugador.falloHechizoExtra(pj.disJugador), 40)
})

// ─── Exploración: talismán y Faro ────────────────────────────────────────────

test("Huir: se pierde lo recogido desde el Faro (lo gastado sigue gastado)", () => {
    const foto = integracion.fotoTalisman([{ ID: 1, Region: "Global", Cantidad: 3 }, { ID: 2, Cantidad: 1 }])
    const ahora = [
        { ID: 1, Region: "Global", Cantidad: 5 },   // 2 nuevos → se pierden
        { ID: 2, Cantidad: 0 },                     // gastado
        { ID: 9, Cantidad: 4 },                     // nuevo → se pierde
    ]
    assert.deepEqual(integracion.recortarTalisman(ahora, foto), [{ ID: 1, Region: "Global", Cantidad: 3 }])
})

test("Huir en combate: usa la tirada existente; éxito marca la huida y termina el combate", () => {
    const pj = jugador()
    const e = criatura({ plantilla: "errante" })
    const { s } = combate([pj], [e])
    s.type = "exploration"
    s.disonancia.rng = () => 0.999   // falla la huida (el techo es 95%)
    let r = integracion.huirEnCombate(s, pj)
    assert.equal(r.success, true); assert.equal(r.huyo, false)
    s.disonancia.rng = () => 0
    r = integracion.huirEnCombate(s, pj)
    assert.equal(r.huyo, true)
    assert.equal(pj.huyo, true); assert.equal(pj.defeated, true)
    assert.equal(s.disonancia.huida.destino, "ultimo_faro")
    assert.equal(s.checkGameOver().gameOver, true)
})

test("sanitizarDisDatos: valida plantilla, modificadores, grado y d_base", () => {
    const { sanitizarDisDatos } = Dis.plantillas
    assert.equal(sanitizarDisDatos(null), null)
    assert.equal(sanitizarDisDatos({ plantilla: "dragon" }), null)
    assert.deepEqual(sanitizarDisDatos({ plantilla: "Externo", dBase: 50, grado: 9, modificadores: ["elite", "x"], lider: "si" }),
        { plantilla: "externo", modificadores: ["elite"], grado: 4, dBase: 10 })
})

// ─── Salas del dashboard (duelos personalizados contra NPC) ──────────────────

function sala(equipo1, equipo2, tipo = "NPC") {
    const { sesion } = require("./_entorno")
    const s = sesion(equipo1, equipo2, { type: tipo })
    return s
}

test("Sala: un NPC enemigo con `disonancia` activa el módulo, con la D_j real del jugador", () => {
    const pj = jugador()
    const { NPC } = require("../../functions/Duelo/combatientes")
    const npc = new NPC("NPC-009_enemigo_0", { Nombre: "Zorro", HP: 100, stats: { hpMax: 100 } })
    const s = sala([pj], [npc])
    const ok = integracion.prepararCombateSala({
        sesion: s,
        datosNPC: new Map([["NPC-009_enemigo_0", { disonancia: { plantilla: "errante", grado: 1 } }]]),
        souls: [{ _id: pj.ID, disonanciaJugador: { dj: 40, dBase: 10, fase: 0 } }],
    })
    assert.equal(ok, true)
    assert.equal(npc.dis.plantilla, "errante")
    assert.equal(pj.disJugador.dj, 40); assert.equal(pj.disJugador.dBase, 10)
    assert.equal(s.disonancia.sinPersistir, true)
    pj._menuInstinto = true
    const panel = JSON.stringify(CombatUI.buildActorMessages(s, null, true, pj, [npc]))
    assert.ok(!panel.includes('"label":"Huir"'), "en las salas no se puede huir")
    assert.ok(panel.includes('"label":"Rendirse"'))
})

test("Sala: nada de la Disonancia se guarda (ni en modo normal)", async () => {
    const { escrituras } = require("./_entorno")
    const pj = jugador()
    const e = criatura({ plantilla: "errante" })
    const s = sala([pj], [e], "amistoso")
    integracion.prepararCombateSala({ sesion: s, datosNPC: new Map([[String(e.ID), { disonancia: e.disDatos }]]), souls: [] })
    pj.disJugador.dj = 99
    const antes = escrituras.length
    await integracion.persistirSesion(s)
    assert.equal(escrituras.length, antes)
})

test("Sala: un NPC aliado disonante pelea normal; jugadores en ambos bandos → sin Disonancia", () => {
    const pj = jugador()
    const aliado = criatura({ plantilla: "errante" }), enemigo = criatura({ plantilla: "errante" })
    const s = sala([pj, aliado], [enemigo])
    integracion.prepararCombateSala({ sesion: s, datosNPC: new Map([[String(aliado.ID), { disonancia: aliado.disDatos }], [String(enemigo.ID), { disonancia: enemigo.disDatos }]]), souls: [] })
    assert.equal(aliado.dis, undefined); assert.ok(enemigo.dis)

    const a = jugador(), b = jugador()
    const x = criatura({ plantilla: "errante" })
    const s2 = sala([a], [b, x])
    assert.equal(integracion.prepararCombateSala({ sesion: s2, datosNPC: new Map([[String(x.ID), { disonancia: x.disDatos }]]), souls: [] }), false)
})

test("Sala: no se puede huir (solo en exploración)", async () => {
    const pj = jugador()
    const e = criatura({ plantilla: "errante" })
    const s = sala([pj], [e])
    integracion.prepararCombateSala({ sesion: s, datosNPC: new Map([[String(e.ID), { disonancia: e.disDatos }]]), souls: [] })
    s.disonancia.rng = () => 0
    assert.equal(integracion.huirEnCombate(s, pj).success, false)
    const r = await TurnProcessor.resolveAction(s, pj.ID, { tipo: "huir" })
    assert.equal(r.success, false)
    assert.equal(pj.defeated, false)
})

test("Menú Mirar: al inicio solo fijar (ya miras de reojo); tras fijar, «Mirar de reojo» va primero", () => {
    const pj = jugador()
    const a = criatura({ plantilla: "errante" }, { nombre: "Zorro" }), b = criatura({ plantilla: "errante" }, { nombre: "Lobo" })
    const { s } = combate([pj], [a, b], { fase: "senal" })
    const opciones = () => JSON.parse(JSON.stringify(CombatUI.buildDisMenu(s, pj, "mirar")))[0].components
        .find(c => c.type === 1 && c.components[0].type === 3).components[0].options.map(o => o.label)
    assert.deepEqual(opciones(), ["Fijar la mirada en Zorro", "Fijar la mirada en Lobo"])
    Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: a.ID })
    assert.deepEqual(opciones(), ["Mirar de reojo", "Fijar la mirada en Lobo"])
    assert.doesNotMatch(JSON.stringify(CombatUI.buildDisMenu(s, pj, "mirar")), /Relajar|neutral/)
})
