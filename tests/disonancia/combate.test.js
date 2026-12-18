// Mirar, Actuar con vías, tope ×3.0, selección de objetivo, Proteger, Arraigo/Desprendimiento,
// Huir y PvP.
const test = require("node:test")
const assert = require("node:assert/strict")
const { jugador, criatura, combate, sesion, Dis, textos } = require("./_entorno")
const { aplicarEfecto } = require("../../functions/Duelo/hechizos/efectos")
const { ESTADOS } = require("../../functions/Duelo/hechizos/estados")
const { DANIO, MIRAR, ARRAIGO } = Dis.config

const cerca = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`)
function dados() {
    const cola = []
    const rng = () => (cola.length ? cola.shift() : 0.99)
    rng.poner = (...v) => cola.push(...v)
    return rng
}
const defender = (pj) => aplicarEfecto({ sesion: null, caster: pj, target: pj, efecto: { tipo: "guardia", nombre: "Guardia", valor: 0.5, duracion: 1 } })
const provocar = (pj) => aplicarEfecto({ sesion: null, caster: pj, target: pj, efecto: { tipo: "provocar", nombre: "Provocar", duracion: 2 } })
const control = (pj, estado) => aplicarEfecto({ sesion: null, caster: pj, target: pj, efecto: { tipo: "control", nombre: ESTADOS[estado].nombre, bloquea: [...ESTADOS[estado].bloquea], duracion: 2, probabilidad: 1 } })

/** Combate con una criatura ya desprendida (incapacitada) y su Remanente. */
function conIncapacitado(pjs) {
    const e = criatura({ plantilla: "errante", grado: 3 }, { nombre: "Zorro" })
    const otro = criatura({ plantilla: "errante" }, { nombre: "Perro" })
    const { s } = combate(pjs, [e, otro], { fase: "accion" })
    const rem = Dis.sesion.desprender(s, e)
    return { s, e, rem, otro }
}

// ─── Mirar ───────────────────────────────────────────────────────────────────

test("Mirar: se empieza de reojo; un cambio gratis por turno; el segundo consume el turno", () => {
    const pj = jugador()
    const a = criatura({ plantilla: "errante" }), b = criatura({ plantilla: "errante" })
    const { s } = combate([pj], [a, b])
    assert.deepEqual(pj.disCombate.mirada, { postura: "lado", objetivoId: null }, "postura inicial: de reojo")
    assert.equal(Dis.cambiarMirada(s, pj, { postura: "neutral" }).ok, false, "Neutral ya no existe")
    Dis.inicioTurnoJugador(s, pj)
    assert.equal(Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: a.ID }).consumeTurno, false, "De reojo → Fijo gratis")
    assert.equal(Dis.cambiarMirada(s, pj, { postura: "lado" }).consumeTurno, true, "segundo cambio del turno")
    Dis.inicioTurnoJugador(s, pj)
    assert.equal(Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: a.ID }).consumeTurno, false)
    Dis.inicioTurnoJugador(s, pj)
    assert.equal(Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: b.ID }).consumeTurno, true, "Fijo A → Fijo B gasta turno (PROPUESTA)")
    Dis.inicioTurnoJugador(s, pj)
    assert.equal(Dis.cambiarMirada(s, pj, { postura: "lado" }).consumeTurno, false, "Fijo → De reojo gratis (DECIDIDO)")
})

test("Mirar: fijar al entrar cuenta como el cambio del turno 1; la postura se mantiene", () => {
    const pj = jugador()
    const a = criatura({ plantilla: "errante" })
    const { s } = combate([pj], [a])
    Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: a.ID })   // al entrar al combate
    Dis.inicioTurnoJugador(s, pj)                                      // turno 1
    assert.equal(Dis.cambiarMirada(s, pj, { postura: "lado" }).consumeTurno, true)
    Dis.inicioTurnoJugador(s, pj)
    assert.equal(pj.disCombate.mirada.postura, "lado")
})

test("Mirar: información completa solo con fijo; pistas sin números sin fijar", () => {
    const pj = jugador()
    const a = criatura({ plantilla: "enraizado", arraigoZona: 1 }, { nombre: "Hiedra" })
    const { s } = combate([pj], [a])
    let info = Dis.infoObjetivo(s, pj, a)
    assert.equal(info.completa, false); assert.equal(info.pista, "Estable"); assert.equal(info.d, undefined)
    a.HP = 49; assert.equal(Dis.pista(a), "Respira con dificultad")
    a.HP = 25; assert.equal(Dis.pista(a), "Hiedra Tambalea")
    Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: a.ID })
    info = Dis.infoObjetivo(s, pj, a)
    assert.equal(info.completa, true); assert.equal(info.d, 60); assert.equal(info.arraigoTexto, "●●○")
    assert.ok(info.acciones.includes("podar"))
    Dis.inicioTurnoJugador(s, pj)
    Dis.cambiarMirada(s, pj, { postura: "lado" })
    assert.equal(Dis.infoObjetivo(s, pj, a).completa, false, "la información no es permanente")
})

test("Mirar: auto-desfijar sin gastar el cambio cuando el objetivo entra en Pasivo", () => {
    const pj = jugador()
    const a = criatura({ plantilla: "errante" })
    const rng = dados(); rng.poner(0)
    const { s } = combate([pj], [a], { rng, fase: "ventana" })
    Dis.inicioTurnoJugador(s, pj)
    Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: a.ID })
    rng.poner(0)
    Dis.actuar(s, pj, "acompanar")
    assert.equal(a.dis.estado, "pasivo")
    assert.equal(pj.disCombate.mirada.postura, "lado", "vuelve a mirar de reojo")
})

test("Mirar: modificadores de evasión (fijo −15, difuso +30, de lado −25)", () => {
    const pj = jugador()
    const a = criatura({ plantilla: "errante" }), d = criatura({ plantilla: "difuso" })
    const { s } = combate([pj], [a, d])
    Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: a.ID })
    assert.equal(Dis.modificadorEvasion(pj, a), MIRAR.FIJO_EVASION_NORMAL)
    pj.disCombate.mirada = { postura: "fijo", objetivoId: d.ID }
    assert.equal(Dis.modificadorEvasion(pj, d), MIRAR.FIJO_EVASION_DIFUSO)
    cerca(Dis.multiplicadorDanioInfligido(s, pj, d), 0.8)
    pj.disCombate.mirada = { postura: "lado", objetivoId: null }
    assert.equal(Dis.modificadorEvasion(pj, d), MIRAR.LADO_EVASION)
})

// ─── Actuar ──────────────────────────────────────────────────────────────────

test("Actuar: sin fijar solo las generales; vías bloqueadas por un control inhabilitan la acción", () => {
    const pj = jugador()
    const a = criatura({ plantilla: "errante" })
    const { s } = combate([pj], [a])
    assert.deepEqual(Dis.accionesDisponibles(s, pj).sort(), ["bailar", "instrumento", "tararear"])
    assert.equal(Dis.actuar(s, pj, "alejar").ok, false)
    assert.equal(Dis.actuar(s, pj, "instrumento").ok, false, "Tocar instrumento requiere el ítem")
    control(pj, "mutismo")   // bloquea la vía hablada
    const r = Dis.actuar(s, pj, "tararear")
    assert.equal(r.ok, false); assert.match(r.motivo, /Mutismo/)
    assert.equal(Dis.actuar(s, pj, "bailar").ok, true, "Bailar usa movimiento, no hablado")
})

// ─── Tope ×3.0 ───────────────────────────────────────────────────────────────

test("Tope ×3.0 de multiplicadores de daño recibido, incluido el Falso Pasivo", () => {
    const pj = jugador(), pj2 = jugador()
    const { s, e, rem, otro } = conIncapacitado([pj, pj2])
    Dis.proteger(s, pj, e.ID)
    // Se empieza de reojo: con 2+ enemigos ya suma ×0.85
    cerca(Dis.multiplicadorDanioRecibido(s, pj, rem).factor, DANIO.PROTEGER * MIRAR.LADO_DANIO_RECIBIDO_VARIOS)
    // Proteger ×2 · Mirar fijo con aliados ×1.3 = 2.6
    pj.disCombate.mirada = { postura: "fijo", objetivoId: otro.ID }
    cerca(Dis.multiplicadorDanioRecibido(s, pj, rem).factor, 2.6)
    // + Falso Pasivo ×4 → tope ×3.0
    pj.disCombate.falsoPasivoCastigo = rem.ID
    cerca(Dis.multiplicadorDanioRecibido(s, pj, rem).factor, DANIO.TOPE_MULTIPLICADOR)
    // Falso Pasivo solo: ×4 nominal → ×3.0
    pj2.disCombate.falsoPasivoCastigo = rem.ID
    cerca(Dis.multiplicadorDanioRecibido(s, pj2, rem).factor, 3)
})

test("Proteger + Defender: ×1.5 (reemplaza la Guardia) y piso ×1.25; de lado ×0.85", () => {
    const pj = jugador(), pj2 = jugador()
    const { s, e, rem } = conIncapacitado([pj, pj2])
    Dis.proteger(s, pj, e.ID)
    defender(pj)
    // De reojo (inicial) con 2+ enemigos: 1.5 × 0.85, nunca por debajo del piso ×1.25
    let m = Dis.multiplicadorDanioRecibido(s, pj, rem)
    cerca(m.factor, Math.max(DANIO.PROTEGER_DEFENDER * 0.85, DANIO.PROTEGER_DEFENDER_PISO)); assert.equal(m.reemplazaGuardia, true)
    // Con la mirada fija en alguien que tiene aliados: 1.5 × 1.3
    pj.disCombate.mirada = { postura: "fijo", objetivoId: rem.ID }
    m = Dis.multiplicadorDanioRecibido(s, pj, rem)
    cerca(m.factor, DANIO.PROTEGER_DEFENDER * MIRAR.FIJO_DANIO_RECIBIDO_CON_ALIADOS)
    cerca(Dis.multiplicadorDanioRecibido(s, pj2, rem).factor, MIRAR.LADO_DANIO_RECIBIDO_VARIOS)
})

// ─── Selección de objetivo ───────────────────────────────────────────────────

test("Objetivo: Provocar > incapacitado sin protector > protector > aleatorio", () => {
    const pj = jugador({ nombre: "P1" }), pj2 = jugador({ nombre: "P2" })
    const { s, e, rem } = conIncapacitado([pj, pj2])
    assert.deepEqual(Dis.seleccionarObjetivo(s, rem), { objetivo: e, motivo: "incapacitado" })
    Dis.proteger(s, pj2, e.ID)
    assert.deepEqual(Dis.seleccionarObjetivo(s, rem), { objetivo: pj2, motivo: "protector" })
    assert.equal(Dis.redirigir(s, e), pj2, "un golpe al incapacitado va a su protector")
    provocar(pj)
    assert.deepEqual(Dis.seleccionarObjetivo(s, rem), { objetivo: pj, motivo: "provocar" })

    const a = jugador(), b = jugador()
    const x = criatura({ plantilla: "errante" })
    const { s: s2 } = combate([a, b], [x])
    const r = Dis.seleccionarObjetivo(s2, x)
    assert.equal(r.motivo, "aleatorio"); assert.ok([a, b].includes(r.objetivo))
})

// ─── Proteger ────────────────────────────────────────────────────────────────

test("Proteger: gasta turno con más de un jugador vivo; gratis si está solo", () => {
    const pj = jugador(), pj2 = jugador()
    const { s, e } = conIncapacitado([pj, pj2])
    assert.equal(Dis.proteger(s, pj, e.ID).consumeTurno, true)
    const solo = jugador()
    const { s: s2, e: e2 } = conIncapacitado([solo])
    assert.equal(Dis.proteger(s2, solo, e2.ID).consumeTurno, false)
})

test("Proteger: 1 protector por incapacitado; un jugador protege a uno; dejar de proteger libera", () => {
    const pj = jugador(), pj2 = jugador()
    const { s, e, otro } = conIncapacitado([pj, pj2])
    Dis.proteger(s, pj, e.ID)
    assert.match(Dis.proteger(s, pj2, e.ID).motivo, /ya lo está protegiendo/)
    Dis.sesion.desprender(s, otro)
    assert.match(Dis.proteger(s, pj, otro.ID).motivo, /Ya estás protegiendo/)
    Dis.inicioTurnoJugador(s, pj)
    assert.equal(Dis.dejarProteger(s, pj).consumeTurno, false)
    assert.equal(Dis.proteger(s, pj2, e.ID).ok, true)
})

test("Proteger: restricciones de acciones (turnos = 1, solo a distancia, sin Atacar)", () => {
    const pj = jugador(), pj2 = jugador()
    const { s, e, otro } = conIncapacitado([pj, pj2])
    Dis.proteger(s, pj, e.ID)
    const B = Dis.motivoBloqueoProtegiendo
    const hechizo = (vias, tiempo) => ({ Mecanicas: { cast: { vias, tiempo } } })
    assert.ok(B(pj, { tipo: "attack" }))
    assert.equal(B(pj, { tipo: "defend" }), null)
    assert.equal(B(pj, { tipo: "spell", hechizo: hechizo(["hablado"], 1) }), null)
    assert.ok(B(pj, { tipo: "spell", hechizo: hechizo(["hablado"], 2) }), "más de un turno")
    assert.ok(B(pj, { tipo: "spell", hechizo: hechizo(["hablado", "movimiento", "escritura"], 1) }), "3 vías = cercana")
    assert.ok(B(pj, { tipo: "spell", hechizo: { distancia: "cercana", Mecanicas: { cast: { vias: ["hablado"], tiempo: 1 } } } }))
    assert.equal(B(pj, { tipo: "actuar", distancia: "distancia" }), null)
    assert.ok(B(pj, { tipo: "actuar", distancia: "cercana" }))
    assert.equal(B(pj2, { tipo: "attack" }), null, "quien no protege no tiene restricciones")
    // Mirar sigue funcionando
    Dis.inicioTurnoJugador(s, pj)
    assert.equal(Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: otro.ID }).ok, true)
})

// ─── Arraigo, Desprendimiento, Remanente ─────────────────────────────────────

test("Señal de ruptura desde la ronda 2 → Desprendimiento tras 1 ronda si nadie afina", () => {
    const rng = dados(); rng.poner(0)
    const pj = jugador()
    const e = criatura({ plantilla: "enraizado", grado: 2, arraigoZona: 1 }, { nombre: "Hiedra", hp: 100 })
    const { s } = combate([pj], [e], { rng, fase: "accion" })
    assert.equal(e.dis.arraigo, 2)
    s.ronda = 1
    Dis.turnoEnemigo(s, e)
    assert.equal(e.dis.senalRuptura, false, "ronda 1: no se tira")
    s.ronda = 2
    rng.poner(0.19)   // < 20%
    Dis.turnoEnemigo(s, e)
    assert.equal(e.dis.senalRuptura, true)
    assert.ok(textos(s).includes("Algo se mueve."), "sin fijar solo se ve 'Algo se mueve'")
    e.HP = 10
    s.ronda = 3
    assert.equal(Dis.turnoEnemigo(s, e).motivo, "desprendimiento")
    assert.equal(e.dis.estado, "incapacitado"); assert.equal(e.dis.d, 0)
    assert.equal(e.HP, Math.ceil(ARRAIGO.HP_INCAPACITADO_MIN * 100))
    assert.ok(Dis.sesion.equipoJugadores(s).includes(e), "pasa al bando del jugador")
    const rem = Dis.sesion.equipoEnemigos(s).find(c => c.dis?.plantilla === "remanente")
    assert.ok(rem); assert.equal(rem.dis.clase, "B"); assert.ok(!rem.dis.ciclo.includes("ventana"))
    assert.equal(Dis.turnoEnemigo(s, e).actua, false, "el incapacitado no actúa")
    // Destruir al Remanente afina al anfitrión y no suma Recelo
    rem.HP = 0
    Dis.alDaniarEnemigo(s, rem, 50, pj)
    assert.equal(e.dis.estado, "afinado")
    assert.equal(s.disonancia.faunaMuerta.length, 0)
    assert.equal(Dis.combateResuelto(s).terminado, true)
})

test("Señal con Mirar fijo: aviso claro; afinar a tiempo corta las raíces", () => {
    const rng = dados(); rng.poner(0)
    const pj = jugador()
    const e = criatura({ plantilla: "enraizado", grado: 3, arraigoZona: 1 })
    const { s } = combate([pj], [e], { rng, fase: "accion", ronda: 2 })
    Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: e.ID })
    rng.poner(0)
    Dis.turnoEnemigo(s, e)
    assert.ok(textos(s).some(t => /se está separando/.test(t)))
    Dis.inicioTurnoJugador(s, pj)
    rng.poner(0)
    const r = Dis.afinar(s, pj, e.ID)
    assert.equal(r.exito, true); assert.equal(r.desprendimiento, undefined)
    assert.equal(e.dis.estado, "afinado")
})

test("p_nd: afinar con éxito a un Grado ≥ 3 puede desprenderlo (15% × Arraigo)", () => {
    const rng = dados(); rng.poner(0)
    const pj = jugador()
    const e = criatura({ plantilla: "enraizado", grado: 3, arraigoZona: 1 })
    const { s } = combate([pj], [e], { rng, fase: "accion" })
    Dis.inicioTurnoJugador(s, pj)
    rng.poner(0, 0.29)   // afina; p_nd = 30% → sale
    const r = Dis.afinar(s, pj, e.ID)
    assert.equal(r.desprendimiento, true)
    assert.equal(e.dis.estado, "incapacitado")
})

test("Incapacitado que muere cuenta como fauna muerta; Cría ×3 al Recelo", () => {
    const zona = Dis.recelo.estadoInicial()
    const pj = jugador()
    const c = criatura({ plantilla: "cria" }), adulto = criatura({ plantilla: "errante" })
    const { s } = combate([pj], [c, adulto], { zona, fase: "accion" })
    c.HP -= 10
    Dis.alDaniarEnemigo(s, c, 10, pj)
    assert.equal(adulto.dis.h, 20, "el adulto afín se enfurece")
    c.HP = 0
    Dis.alDaniarEnemigo(s, c, 90, pj)
    assert.equal(c.dis.estado, "muerto")
    assert.equal(zona.recelo, 30)
    // El golpe que la mata también es daño a la cría (+20) y luego la muerte de un miembro (+15)
    assert.equal(adulto.dis.h, 20 + 20 + 15)
})

test("21.4: si el último jugador cae con un incapacitado vivo, la criatura muere", () => {
    const pj = jugador()
    const { s, e } = conIncapacitado([pj])
    pj.HP = 0; pj.defeated = true
    Dis.alGolpearJugador(s, pj, null)
    assert.equal(e.dis.estado, "muerto")
})

// ─── Huir ────────────────────────────────────────────────────────────────────

test("Huir: huida fallida → el combate continúa y el incapacitado sigue ahí", () => {
    const pj = jugador()
    const { s, e } = conIncapacitado([pj])
    assert.deepEqual(Dis.huir(s, pj, false), { continua: true })
    assert.equal(e.dis.estado, "incapacitado")
})

test("Huir: éxito + 10% → se lleva al incapacitado (mitad de recompensa)", () => {
    const pj = jugador()
    const { s, e } = conIncapacitado([pj])
    s.disonancia.rng = () => 0.05
    const r = Dis.huir(s, pj, true)
    assert.equal(r.continua, false)
    assert.deepEqual(r.llevado, { id: e.ID, nombre: e.Nombre, recompensaFactor: 0.5 })
    assert.equal(r.destino, "ultimo_faro")
    assert.equal(s.disonancia.faunaMuerta.length, 0)
})

test("Huir: éxito + 90% → el incapacitado muere (fauna muerta, Recelo)", () => {
    const zona = Dis.recelo.estadoInicial()
    const pj = jugador()
    const e = criatura({ plantilla: "errante", grado: 3 })
    const { s } = combate([pj], [e], { zona })
    Dis.sesion.desprender(s, e)
    s.disonancia.rng = () => 0.5
    const r = Dis.huir(s, pj, true)
    assert.deepEqual(r.muertos, [e.ID]); assert.equal(r.llevado, null)
    assert.equal(e.dis.estado, "muerto")
    assert.equal(zona.recelo, 10)
})

// ─── PvP ─────────────────────────────────────────────────────────────────────

test("PvP: los medidores de enemigo nunca se aplican", () => {
    const a = jugador(), b = jugador()
    const x = criatura({ plantilla: "errante" })
    const s = sesion([a], [b, x], { type: "pvp" })
    assert.equal(Dis.instalar(s), false)
    assert.equal(x.dis, undefined)
    assert.equal(a.disCombate, undefined)
    assert.equal(Dis.activo(s), false)
    assert.equal(Dis.multiplicadorDanioRecibido(s, a, b).factor, 1)
    assert.equal(Dis.multiplicadorDanioInfligido(s, a, b), 1)
    assert.equal(Dis.turnoEnemigo(s, x).motivo, "sin_disonancia")
    assert.deepEqual(Dis.finRonda(s), { terminado: false })
    // Sin NPCs disonantes tampoco se instala en PvE
    assert.equal(Dis.instalar(sesion([jugador()], [criatura({ plantilla: "errante" })].map(c => { delete c.disDatos; return c }), { type: "pve" })), false)
})
