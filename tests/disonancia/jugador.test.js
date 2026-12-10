// Disonancia del jugador (15) y Recelo con día natural de México (14).
const test = require("node:test")
const assert = require("node:assert/strict")
const { jugador, criatura, combate, Dis, textos } = require("./_entorno")
const J = Dis.jugador
const R = Dis.recelo

test("Ejemplo B: D_base 10, U 170, D_j 168 + golpe de Remanente (+5) → fuera del combate", () => {
    const pj = jugador({ nombre: "Ana" }), compa = jugador({ nombre: "Beto" })
    pj.disJugadorDatos = { dj: 168, dBase: 10, fase: 0 }
    const e = criatura({ plantilla: "errante", grado: 3 })
    const { s } = combate([pj, compa], [e], { fase: "accion" })
    assert.equal(J.umbral(pj.disJugador.dBase), 170)
    const rem = Dis.sesion.desprender(s, e)

    const r = Dis.alGolpearJugador(s, pj, rem)
    assert.equal(r.incapacitado, true)
    assert.equal(r.uAnterior, 170)
    assert.equal(pj.disCombate.fuera, true)
    assert.equal(pj.defeated, true, "sale del combate")
    assert.equal(pj.sinRecompensa, true, "pierde la recompensa (derrota normal)")
    assert.equal(pj.disJugador.dBase, 20)
    assert.equal(pj.disJugador.fase, 1); assert.equal(J.nombreFase(1), "Somnus")
    assert.equal(J.umbral(pj.disJugador.dBase), 190)
    assert.equal(pj.disJugador.dj, 76)
    assert.equal(pj.disJugador.estado, "normal", "76 < 95: sale del estado Incapacitado")
    assert.ok(textos(s).some(t => /Somnus/.test(t)), "se avisa de la nueva fase")
    // No es objetivo ni puede ser protegido; sus compañeros siguen
    assert.equal(Dis.seleccionarObjetivo(s, rem).objetivo, e)
    assert.equal(Dis.combateResuelto(s).terminado, false)
    assert.deepEqual(Dis.sesion.jugadoresActivos(s), [compa])
})

test("Sin incapacitaciones: fase null y U 150; la primera lleva a Latente con D_base 10", () => {
    const e = J.estadoInicial()
    assert.equal(e.fase, null)
    assert.equal(J.umbral(e.dBase), 150)
    J.sumarDisonancia(e, 150)
    assert.equal(J.comprobarIncapacitacion(e), null, "150 no supera 150")
    J.sumarDisonancia(e, 1)
    const r = J.comprobarIncapacitacion(e)
    assert.equal(r.faseAnterior, null)
    assert.equal(e.fase, 0); assert.equal(J.nombreFase(0), "Latente")
    assert.equal(e.dBase, 10); assert.equal(J.umbral(e.dBase), 170)
    assert.equal(e.dj, 68); assert.equal(e.estado, "normal")
})

test("Tabla de lectura de fases (PROPUESTA): el extremo llega en la 5.ª incapacitación", () => {
    const e = J.estadoInicial()
    const fases = []
    for (let i = 0; i < 6; i++) {
        e.dj = J.umbral(e.dBase) + 1
        fases.push([J.comprobarIncapacitacion(e).fase, e.dBase, J.umbral(e.dBase)])
    }
    assert.deepEqual(fases.slice(0, 5), [[0, 10, 170], [1, 20, 190], [2, 30, 210], [3, 40, 230], [4, 50, 250]])
    assert.equal(fases[5][0], 4, "la fase no pasa de 4")
})

test("D_j: tope 300, solo sube por exposición; Almas Desafinadas ×1.5 (PROPUESTA)", () => {
    const e = J.estadoInicial()
    J.sumarDisonancia(e, 1000)
    assert.equal(e.dj, 300)
    const d = J.estadoInicial()
    J.sumarDisonancia(d, 10, { desafinado: true })
    assert.equal(d.dj, 15)
})

test("Exposición por ronda según el Grado (máximo presente)", () => {
    const pj = jugador()
    const a = criatura({ plantilla: "errante", grado: 1 }), b = criatura({ plantilla: "gran_manso", grado: 3 })
    const { s } = combate([pj], [a, b], { fase: "senal" })
    Dis.finRonda(s)
    assert.equal(pj.disJugador.dj, 6)
})

test("Tramos (PROPUESTA): Estable / Leve / Medio / Alto como % de U; en Alto no se afina", () => {
    const e = J.estadoInicial()
    const en = (dj) => { e.dj = dj; return J.tramo(e).id }
    assert.equal(en(37), "estable"); assert.equal(en(38), "leve")
    assert.equal(en(75), "medio"); assert.equal(en(113), "alto"); assert.equal(en(150), "alto")
    assert.equal(J.puedeAfinar(e), false)
    e.dj = 112; assert.equal(J.puedeAfinar(e), true)
    assert.equal(J.falloHechizoExtra(e), 25)
})

test("Desfase: aviso, aturdimiento al turno siguiente, Defender lo cancela, inmunidad 2 turnos", () => {
    const pj = jugador()
    pj.disJugadorDatos = { dj: 120 }   // Alto: 10%
    const e = criatura({ plantilla: "errante" })
    const cola = [0]
    const rng = () => (cola.length ? cola.shift() : 0.99)
    const { s } = combate([pj], [e], { rng })
    cola.push(0.05)
    assert.deepEqual(Dis.inicioTurnoJugador(s, pj), { aturdido: false, aviso: true })
    assert.ok(textos(s).includes("Tu pulso se desfasa…"))
    assert.equal(Dis.inicioTurnoJugador(s, pj).aturdido, true)
    assert.equal(Dis.inicioTurnoJugador(s, pj).aviso, false, "inmune")
    assert.equal(Dis.inicioTurnoJugador(s, pj).aviso, false, "inmune")
    cola.push(0.05)
    assert.equal(Dis.inicioTurnoJugador(s, pj).aviso, true)
    Dis.alDefender(s, pj)
    assert.equal(Dis.inicioTurnoJugador(s, pj).aturdido, false, "Defender en el turno del aviso lo cancela")
})

test("Fallos en tramos Medio/Alto suman H +10 extra", () => {
    const pj = jugador()
    pj.disJugadorDatos = { dj: 80 }   // Medio
    const e = criatura({ plantilla: "errante" })
    const cola = [0]
    const { s } = combate([pj], [e], { rng: () => (cola.length ? cola.shift() : 0.99) })
    Dis.inicioTurnoJugador(s, pj)
    Dis.afinar(s, pj, e.ID)
    assert.equal(e.dis.h, 30)
})

test("Afinación cotidiana: D_j −40, no baja D_base, 1 por día natural de México", () => {
    const e = J.normalizar({ dj: 100, dBase: 20, fase: 1 })
    const noche = new Date("2026-12-03T05:30:00Z")     // 2 dic, 23:30 en CDMX
    assert.equal(J.afinacionCotidiana(e, noche).ok, true)
    assert.equal(e.dj, 60); assert.equal(e.dBase, 20)
    assert.equal(J.afinacionCotidiana(e, new Date("2026-12-03T05:59:00Z")).ok, false, "mismo día en México")
    assert.equal(J.afinacionCotidiana(e, new Date("2026-12-03T06:01:00Z")).ok, true, "ya es 3 dic en México")
    assert.equal(e.dj, 20)
})

test("Fase: bajar_fase es un gancho PENDIENTE sin efecto", () => {
    const e = J.normalizar({ dj: 10, dBase: 20, fase: 1 })
    assert.equal(J.bajarFase(e).cambiado, false)
    assert.equal(e.fase, 1); assert.equal(e.dBase, 20)
})

// ─── Recelo ──────────────────────────────────────────────────────────────────

test("Recelo: muerte de fauna +10, Cría ×3, tope 100; H inicial = Recelo/4; grupo = Recelo %", () => {
    const ahora = new Date("2026-12-02T18:00:00Z")
    const z = R.estadoInicial(ahora)
    R.registrarMuerteFauna(z, {}, ahora)
    R.registrarMuerteFauna(z, { cria: true }, ahora)
    assert.equal(z.recelo, 40)
    assert.equal(R.hInicial(z.recelo), 10)
    assert.equal(R.probGrupo(z.recelo), 40)
    for (let i = 0; i < 10; i++) R.registrarMuerteFauna(z, {}, ahora)
    assert.equal(z.recelo, 100)
    // El Recelo de la zona entra como H inicial de los enemigos
    const e = criatura({ plantilla: "errante" })
    combate([jugador()], [e], { zona: { recelo: 40, ultimoDia: "2026-12-02" } })
    assert.ok(e.dis.h <= 10 && e.dis.h >= 0)
})

test("Recelo: decae −2 por día natural de America/Mexico_City (medianoche de México, no UTC)", () => {
    // 2 dic 23:30 en CDMX = 3 dic 05:30 UTC
    const z = { recelo: 20, ultimoDia: null }
    R.aplicarDecaimiento(z, new Date("2026-12-03T05:30:00Z"))
    assert.equal(z.ultimoDia, "2026-12-02")
    // Cruza la medianoche UTC pero no la de México: no decae
    R.aplicarDecaimiento(z, new Date("2026-12-03T05:59:00Z"))
    assert.equal(z.recelo, 20)
    const z2 = { recelo: 20, ultimoDia: "2026-12-02" }
    R.aplicarDecaimiento(z2, new Date("2026-12-02T23:00:00Z"))   // 17:00 CDMX
    R.aplicarDecaimiento(z2, new Date("2026-12-03T01:00:00Z"))   // 19:00 CDMX (ya es 3 dic en UTC)
    assert.equal(z2.recelo, 20, "la medianoche UTC no cuenta")
    // Cruza la medianoche de México
    R.aplicarDecaimiento(z, new Date("2026-12-03T06:01:00Z"))   // 3 dic 00:01 CDMX
    assert.equal(z.recelo, 18)
    // Tres días después
    R.aplicarDecaimiento(z, new Date("2026-12-06T12:00:00Z"))
    assert.equal(z.recelo, 12)
    // Nunca baja de 0
    R.aplicarDecaimiento(z, new Date("2027-02-01T12:00:00Z"))
    assert.equal(z.recelo, 0)
})
