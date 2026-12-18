// Cola de redibujado del combate (CombatUI.update): ningún pedido de redibujo puede perderse.
// Bug: a veces el jugador en turno se quedaba sin botones hasta el AFK. Un update() que llegaba
// justo después de la última vuelta del bucle (pero antes de que se liberara la cola) solo marcaba
// _uiPendiente, y nadie lo atendía.
const test = require("node:test")
const assert = require("node:assert/strict")
require("./_entorno")
const CombatUI = require("../../functions/Duelo/combateUI")

/** Espera a que se vacíe la cola de microtareas y timers cortos. */
const asentar = () => new Promise(r => setTimeout(r, 30))

test("Un update() que llega en cualquier microtarea tras el último dibujo nunca se pierde", async () => {
    const original = CombatUI._actualizarAhora
    try {
        // Prueba el pedido tardío a distintas profundidades de microtarea: alguna cae en el hueco
        for (let profundidad = 0; profundidad <= 8; profundidad++) {
            const sesion = { sessionId: `cola-${profundidad}` }
            let dibujos = 0
            let pedido = false
            CombatUI._actualizarAhora = async () => {
                dibujos++
                if (pedido) return
                pedido = true
                // Al terminar este dibujo, alguien pide otro redibujo (p. ej. empieza el turno del jugador)
                let paso = 0
                const encadenar = () => (paso++ < profundidad ? queueMicrotask(encadenar) : CombatUI.update(sesion, null))
                queueMicrotask(encadenar)
            }
            await CombatUI.update(sesion, null)
            await asentar()
            assert.equal(dibujos, 2, `profundidad ${profundidad}: el redibujo pedido al final se perdió`)
            assert.equal(sesion._uiEnCurso, null)
        }
    } finally {
        CombatUI._actualizarAhora = original
    }
})

test("Si un dibujo falla, la cola se libera y el siguiente update() vuelve a dibujar", async () => {
    const original = CombatUI._actualizarAhora
    try {
        const sesion = { sessionId: "cola-error" }
        let dibujos = 0
        CombatUI._actualizarAhora = async () => { dibujos++; if (dibujos === 1) throw new Error("Discord caído") }
        await CombatUI.update(sesion, null).catch(() => { })
        await asentar()
        await CombatUI.update(sesion, null)
        await asentar()
        assert.ok(dibujos >= 2)
        assert.equal(sesion._uiEnCurso, null)
    } finally {
        CombatUI._actualizarAhora = original
    }
})

// ─── Vista del espectador y log ───────────────────────────────────────────────
const { jugador, criatura, combate, sesion: sesionPvP, npc } = require("./_entorno")
const { asciiText } = require("../../utils/utilidadesTexto")

test("Espectador con Disonancia: del NPC solo la pista (sin vida, maná ni efectos)", () => {
    const pj = jugador({ nombre: "Ana" })
    const e = criatura({ plantilla: "errante" }, { nombre: "Zorro", hp: 100 })
    const { s } = combate([pj], [e])
    e.HP = 40
    const texto = JSON.stringify(CombatUI.buildEspectador(s, pj))
    assert.match(texto, /Zorro/)
    assert.match(texto, /Respira con dificultad/)
    const bloqueZorro = texto.slice(texto.indexOf("Zorro"))
    assert.doesNotMatch(bloqueZorro.slice(0, bloqueZorro.indexOf("Respira") + 40), /HP:|Mana:|Efectos:/)
    assert.match(texto, /Ana[\s\S]*HP:/, "los jugadores se siguen viendo")
})

test("Espectador sin Disonancia: se ve todo como siempre", () => {
    const a = jugador({ nombre: "Ana" })
    const b = npc({ nombre: "Bestia" })
    const s = sesionPvP([a], [b], { type: "pve" })
    const texto = JSON.stringify(CombatUI.buildEspectador(s, a))
    assert.match(texto.slice(texto.indexOf("Bestia")), /HP:/)
})

test("Log: Rendirse ya no sale como «Acción desconocida»", () => {
    const linea = asciiText({ tipo: "surrender", data: { combatiente: "Ana" } })
    assert.doesNotMatch(String(linea), /desconocida/)
    assert.match(String(linea), /Ana/)
    assert.match(String(asciiText({ tipo: "otro", data: { textoLog: "Ana huye hacia el último Faro." } })), /Faro/)
})
