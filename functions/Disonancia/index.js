// ─── Disonancia en combate: API pública ─────────────────────────────────────
// Mecanicas_Disonancia_Combate.md v3.2. Módulo de reglas puro (sin Discord ni Mongo): el
// combate existente lo llama a través de estos ganchos. Ver README en el reporte de entrega.

const config = require("./config")
const plantillas = require("./plantillas")
const azar = require("./azar")
const enemigo = require("./enemigo")
const jugador = require("./jugador")
const recelo = require("./recelo")
const sesion = require("./sesion")
const mirar = require("./mirar")
const afinar = require("./afinar")
const actuar = require("./actuar")
const proteger = require("./proteger")
const ronda = require("./ronda")
const huir = require("./huir")

module.exports = {
    config, plantillas, azar, enemigo, jugador, recelo,
    // Ciclo de vida
    instalar: sesion.instalar,
    activo: sesion.activo,
    inicioRonda: ronda.inicioRonda,
    inicioTurnoJugador: ronda.inicioTurnoJugador,
    turnoEnemigo: ronda.turnoEnemigo,
    finRonda: ronda.finRonda,
    combateResuelto: ronda.combateResuelto,
    // Comandos del jugador
    cambiarMirada: mirar.cambiarMirada,
    infoObjetivo: mirar.infoObjetivo,
    pista: mirar.pista,
    accionesDisponibles: mirar.accionesDisponibles,
    actuar: actuar.actuar,
    afinar: afinar.afinar,
    probabilidadAfinar: afinar.probabilidadAfinar,
    proteger: proteger.proteger,
    dejarProteger: proteger.dejarProteger,
    dejarIr: afinar.dejarIr,
    puedeDejarIr: afinar.puedeDejarIr,
    huir: huir.huir,
    alDefender: ronda.alDefender,
    // Ganchos de daño
    motivoBloqueoProtegiendo: proteger.motivoBloqueoProtegiendo,
    multiplicadorDanioRecibido: proteger.multiplicadorDanioRecibido,
    multiplicadorDanioInfligido: ronda.multiplicadorDanioInfligido,
    modificadorEvasion: mirar.modificadorEvasion,
    ignoraEvasion: mirar.ignoraEvasion,
    seleccionarObjetivo: ronda.seleccionarObjetivo,
    redirigir: ronda.redirigir,
    alDaniarEnemigo: ronda.alDaniarEnemigo,
    alGolpearJugador: ronda.alGolpearJugador,
    activarFalsoPasivo: ronda.activarFalsoPasivo,
    aplicarDisonanciaJugador: sesion.aplicarDisonanciaJugador,
    // Internos útiles
    sesion, mirarMod: mirar, afinarMod: afinar, actuarMod: actuar, protegerMod: proteger, rondaMod: ronda,
}
