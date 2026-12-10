// Fórmula de afinar (7.2 / 7.3), Ejemplo A (19) y reglas de Pasivo/Rechazo/Contagio.
const test = require("node:test")
const assert = require("node:assert/strict")
const { jugador, criatura, combate, ponerFase, Dis, textos } = require("./_entorno")
const { AFINAR, ACTUAR, PROPUESTAS } = Dis.config

const cerca = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`)

/** Cola de dados: cada tirada saca el siguiente valor (0.99 si se acaba). */
function dados() {
    const cola = []
    const rng = () => (cola.length ? cola.shift() : 0.99)
    rng.poner = (...v) => cola.push(...v)
    return rng
}

function errante(o = {}) {
    const e = criatura({ plantilla: "errante", ...o })
    return e
}

test("Tabla 7.3: D = 50% de D_máx, sin Ventana ni ritmo", () => {
    const tabla = { 0: [40, 60, 80], 20: [32, 48, 64], 40: [24, 36, 48], 60: [16, 24, 32] }
    for (const [h, esperado] of Object.entries(tabla)) {
        const estados = ["normal", "vacilante", "pasivo"]
        estados.forEach((estado, i) => {
            const pj = jugador()
            const e = errante()
            const { s } = combate([pj], [e], { fase: "senal" })
            e.dis.d = e.dis.dMax / 2
            e.dis.h = Number(h)
            if (estado === "vacilante") e.HP = 25
            if (estado === "pasivo") e.dis.estado = "pasivo"
            cerca(Dis.probabilidadAfinar(s, pj, e), esperado[i])
        })
    }
})

test("Tope 95% y f_lux ×1.3 (solo Lux)", () => {
    const pj = jugador({ elemento: "Aqua" })
    const lux = jugador({ elemento: "Lux" })
    const e = errante()
    const { s } = combate([pj, lux], [e], { fase: "ventana" })
    e.dis.d = 0
    e.dis.estado = "pasivo"
    // 90 + 10 + 15 = 115 → 95
    cerca(Dis.probabilidadAfinar(s, pj, e, { ritmo: 15 }), AFINAR.TOPE)
    // Lux: (50 − 10) × 1.3 = 52
    ponerFase(e, "senal")
    e.dis.estado = "normal"
    e.dis.d = e.dis.dMax / 2
    cerca(Dis.probabilidadAfinar(s, lux, e), 52)
    cerca(Dis.probabilidadAfinar(s, pj, e), 40)
    // Lux nunca supera el tope
    e.dis.estado = "pasivo"
    e.dis.d = 0
    cerca(Dis.probabilidadAfinar(s, lux, e), AFINAR.TOPE)
})

test("Ejemplo A: afinar un Errante en 3 rondas, paso a paso", () => {
    const rng = dados()
    rng.poner(0)   // fase inicial del ciclo al instalar (la fijamos abajo)
    // A en tramo Leve para que su ritmo sea +8 exacto (en Estable la PROPUESTA lo sube ×1.25)
    const A = jugador({ nombre: "A", elemento: "Aqua" })
    A.disJugadorDatos = { dj: 50, dBase: 0, fase: null }
    const B = jugador({ nombre: "B", elemento: "Aqua" })
    const e = errante({ grado: 1 })
    const { s } = combate([A, B], [e], { rng })
    e.dis.faseIdx = 0; e.dis.cicloIniciado = false
    assert.equal(e.dis.d, 40); assert.equal(e.dis.h, 0); assert.equal(e.dis.arraigo, 0)

    // ── Ronda 1 (Señal) ──
    s.ronda = 1
    Dis.inicioRonda(s)
    assert.equal(Dis.enemigo.faseActual(e), "senal")
    Dis.inicioTurnoJugador(s, A)
    let r = Dis.cambiarMirada(s, A, { postura: "fijo", objetivoId: e.ID })
    assert.equal(r.ok, true); assert.equal(r.consumeTurno, false)
    r = Dis.actuar(s, A, "tararear")
    assert.equal(r.ok, true)
    assert.deepEqual(s.disonancia.ritmo.map(b => [b.bono, b.expira]), [[ACTUAR.RITMO.tararear, 2]])
    assert.equal(e.dis.d, 30); assert.equal(e.dis.h, 0)

    Dis.inicioTurnoJugador(s, B)
    Dis.cambiarMirada(s, B, { postura: "fijo", objetivoId: e.ID })
    rng.poner(0.9)   // 90 ≥ 45 → falla
    r = Dis.actuar(s, B, "acompanar")
    assert.equal(r.pasivo.exito, false); cerca(r.pasivo.p, 45)
    assert.equal(e.dis.h, 20)
    assert.equal(Dis.turnoEnemigo(s, e).actua, false)   // Señal: no ataca
    Dis.finRonda(s)

    // ── Ronda 2 (Acción) ──
    s.ronda = 2
    Dis.inicioRonda(s)
    assert.equal(Dis.enemigo.faseActual(e), "accion")
    Dis.inicioTurnoJugador(s, A)
    Dis.inicioTurnoJugador(s, B)
    r = Dis.actuar(s, B, "alejar")
    assert.equal(e.dis.d, 20); assert.equal(e.dis.h, 10)
    const t = Dis.turnoEnemigo(s, e)
    assert.equal(t.actua, true); assert.ok([A, B].includes(t.objetivo))   // muerde a uno
    Dis.finRonda(s)
    assert.equal(s.disonancia.ritmo.length, 0, "el ritmo expira al final de la ronda 2")

    // ── Ronda 3 (Ventana) ──
    s.ronda = 3
    Dis.inicioRonda(s)
    assert.equal(Dis.enemigo.faseActual(e), "ventana")
    assert.equal(e.dis.h, 0, "inicio de Ventana: H −10")
    Dis.inicioTurnoJugador(s, A)
    rng.poner(0.5)   // 50 < 65 → éxito
    r = Dis.actuar(s, A, "acompanar")
    cerca(r.pasivo.p, 65); assert.equal(r.pasivo.pasivo, true)
    assert.equal(e.dis.estado, "pasivo")

    Dis.inicioTurnoJugador(s, B)
    cerca(Dis.probabilidadAfinar(s, B, e), 90)
    rng.poner(0.5)
    r = Dis.afinar(s, B, e.ID)
    assert.equal(r.exito, true); cerca(r.p, 90)
    assert.equal(e.dis.estado, "afinado")
    assert.deepEqual(Dis.combateResuelto(s), { terminado: true, motivo: "enemigos_resueltos" })
})

test("Fallo de afinar: H +20 y un intento por jugador y turno; todos comparten H", () => {
    const rng = dados(); rng.poner(0)
    const A = jugador(), B = jugador()
    const e = errante()
    const { s } = combate([A, B], [e], { rng, fase: "senal" })
    Dis.inicioTurnoJugador(s, A); Dis.inicioTurnoJugador(s, B)
    const pA = Dis.probabilidadAfinar(s, A, e)
    rng.poner(0.99)
    assert.equal(Dis.afinar(s, A, e.ID).exito, false)
    assert.equal(e.dis.h, 20)
    assert.equal(Dis.afinar(s, A, e.ID).ok, false, "segundo intento en el mismo turno")
    assert.ok(Dis.probabilidadAfinar(s, B, e) < pA, "el fallo de A baja la probabilidad de B")
})

test("Clase B no se afina; tramo Alto no puede afinar", () => {
    const pj = jugador()
    const ext = criatura({ plantilla: "externo", dBase: 10 })
    const e = errante()
    const { s } = combate([pj], [ext, e])
    Dis.inicioTurnoJugador(s, pj)
    assert.match(Dis.afinar(s, pj, ext.ID).motivo, /destruir/)
    pj.disJugador.dj = 120   // 80% de 150 → Alto
    assert.match(Dis.afinar(s, pj, e.ID).motivo, /desfasado/)
})

test("Rechazo: D ≤ 25% y H < 30 → 15% de afinarse solo", () => {
    const rng = dados(); rng.poner(0)
    const pj = jugador()
    const e = errante()
    const { s } = combate([pj], [e], { rng, fase: "accion" })
    e.dis.d = 10; e.dis.h = 0
    rng.poner(0.14)
    assert.equal(Dis.turnoEnemigo(s, e).motivo, "rechazo")
    assert.equal(e.dis.estado, "afinado")
    // Con H 30 no hay Rechazo
    const e2 = errante()
    const { s: s2 } = combate([jugador()], [e2], { rng, fase: "accion" })
    e2.dis.d = 10; e2.dis.h = 30
    rng.poner(0, 0)
    assert.notEqual(Dis.turnoEnemigo(s2, e2).motivo, "rechazo")
})

test("Apoyo que deja D en 0 → se afina solo", () => {
    const pj = jugador()
    const e = errante()
    const { s } = combate([pj], [e], { fase: "senal" })
    e.dis.d = 10
    Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: e.ID })
    Dis.actuar(s, pj, "alejar")
    assert.equal(e.dis.estado, "afinado")
})

test("Gran Manso necesita 2 aciertos seguidos de Pasivo (PROPUESTA)", () => {
    const rng = dados(); rng.poner(0)
    const pj = jugador()
    const g = criatura({ plantilla: "gran_manso" })
    const { s } = combate([pj], [g], { rng, fase: "ventana" })
    Dis.cambiarMirada(s, pj, { postura: "fijo", objetivoId: g.ID })
    rng.poner(0)
    assert.equal(Dis.actuar(s, pj, "acompanar").pasivo.pasivo, false)
    assert.equal(g.dis.pasivoAciertos, 1)
    rng.poner(0)
    assert.equal(Dis.actuar(s, pj, "acompanar").pasivo.pasivo, true)
    assert.equal(g.dis.estado, "pasivo")
    assert.equal(PROPUESTAS.GRAN_MANSO_PASIVO_ACIERTOS, 2)
})

test("Pasivo dura 2 rondas o hasta recibir daño", () => {
    const pj = jugador()
    const e = errante()
    const { s } = combate([pj], [e], { fase: "senal" })
    e.dis.estado = "pasivo"; e.dis.pasivoRondas = 2
    assert.equal(Dis.turnoEnemigo(s, e).actua, false)
    Dis.finRonda(s); assert.equal(e.dis.estado, "pasivo")
    Dis.finRonda(s); assert.equal(e.dis.estado, "normal")
    e.dis.estado = "pasivo"; e.dis.pasivoRondas = 2
    e.HP -= 5
    Dis.alDaniarEnemigo(s, e, 5, pj)
    assert.equal(e.dis.estado, "normal")
})

test("Contagio: fallo con H ≥ 40 en una Manada → +15 D a otro miembro", () => {
    const rng = dados(); rng.poner(0, 0)
    const pj = jugador()
    const a = criatura({ plantilla: "manada" }), b = criatura({ plantilla: "manada" })
    const { s } = combate([pj], [a, b], { rng, fase: "senal" })
    a.dis.h = 40; b.dis.d = 10
    rng.poner(0.99, 0)
    Dis.inicioTurnoJugador(s, pj)
    Dis.afinar(s, pj, a.ID)
    assert.equal(b.dis.d, 25)
    assert.ok(textos(s).some(t => /salta/.test(t)))
})

test("Líder de la Manada: afinarlo da −15 D al resto", () => {
    const rng = dados(); rng.poner(0, 0)
    const pj = jugador()
    const lider = criatura({ plantilla: "manada", lider: true }), otro = criatura({ plantilla: "manada" })
    const { s } = combate([pj], [lider, otro], { rng, fase: "senal" })
    rng.poner(0)
    Dis.inicioTurnoJugador(s, pj)
    assert.equal(Dis.afinar(s, pj, lider.ID).exito, true)
    assert.equal(otro.dis.d, 25)
})

test("Dejar ir: solo si todos los enemigos restantes están en Pasivo; conservan su D", () => {
    const pj = jugador()
    const a = errante(), b = errante()
    const { s } = combate([pj], [a, b], { fase: "senal" })
    a.dis.estado = "pasivo"
    assert.equal(Dis.dejarIr(s).ok, false)
    b.dis.estado = "pasivo"; b.dis.d = 33
    assert.equal(Dis.dejarIr(s).ok, true)
    assert.equal(b.dis.estado, "dejado"); assert.equal(b.dis.d, 33)
    assert.equal(Dis.combateResuelto(s).terminado, true)
})

test("ACT musicales: contra clase B no dan ritmo y suben H +15; en Estable ×1.25 (PROPUESTA)", () => {
    const pj = jugador()
    const ext = criatura({ plantilla: "externo", dBase: 5 })
    const { s } = combate([pj], [ext], { fase: "senal" })
    Dis.actuar(s, pj, "tararear", ext.ID)
    assert.equal(ext.dis.h, 15)
    assert.equal(s.disonancia.ritmo.length, 0)

    const pj2 = jugador()
    const e = errante()
    const { s: s2 } = combate([pj2], [e], { fase: "senal" })
    Dis.actuar(s2, pj2, "bailar", e.ID)   // Bailar no es apoyo del Errante: solo ritmo
    assert.equal(s2.disonancia.ritmo[0].bono, ACTUAR.RITMO.bailar * PROPUESTAS.RITMO_ESTABLE_FACTOR)
    assert.equal(e.dis.d, 40)
    // El ritmo se consume en la siguiente tirada de afinar
    Dis.inicioTurnoJugador(s2, pj2)
    Dis.afinar(s2, pj2, e.ID)
    assert.equal(s2.disonancia.ritmo.length, 0)
})
