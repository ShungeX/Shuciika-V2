// functions/Mascotas/pantallas.js
// Junta datos (./servicio.js) y paneles (./vista.js). Cada pantalla devuelve:
//   { components, anuncios }  → `components` reemplaza el mensaje; `anuncios` son tarjetas efímeras
//   que se mandan aparte (nacimientos) con anunciar().

const servicio = require("./servicio")
const vista = require("./vista")
const animaciones = require("./animaciones")
const C = require("../../config/configPets")
const config = require("../../config/config")

const V2_EFIMERO = ["Ephemeral", "IsComponentsV2"]

/** Roturas como texto para la cabecera del panel; nacimientos como tarjetas aparte. */
/** Tarjeta de nacimiento con su GIF. */
async function nacimiento(pet, opciones = {}) {
    return vista.mensajeNacimiento(pet, await animaciones.url(pet, C.ANIMACIONES.NACIMIENTO), opciones)
}

async function repartirAvisos(avisos, aviso, userId) {
    const lineas = aviso ? [aviso] : []
    const anuncios = []
    for (const a of avisos) {
        if (a.tipo === "roto") lineas.push(`\`[💔]\` Tu **${a.nombre}** se quedó sin cuidados y el cascarón se rompió...`)
        if (a.tipo === "nacio") {
            lineas.push(`\`[🐣]\` ¡Tu **${a.pet.nacimiento?.huevo?.Nombre || "huevo"}** ha eclosionado! Nació **${a.pet.tipo}** (${vista.rarezaTexto(a.pet.rareza)}).`)
            if (a.pet.nacimiento?.paquete) lineas.push("`[📦]` La **AIBO** te envió un paquete de cuidados: recógelo en `/rol buzon`.")
            anuncios.push(await nacimiento(a.pet, { userId }))
        }
    }
    return { aviso: lineas.length ? lineas.join("\n") : null, anuncios }
}

/**
 * Panel de mascotas de un personaje.
 * @param {Object} p
 * @param {string} p.userId - quien lo mira
 * @param {Object} p.character - personaje dueño de las mascotas
 * @param {boolean} p.puedeCuidar - true solo si es el personaje activo de quien mira
 * @param {"p"|"e"} [p.origen]
 * @param {string|null} [p.aviso]
 * @param {string|null} [p.momento] - acción recién hecha: elige su animación (C.ANIMACIONES.ACCION)
 */
async function mascotas({ userId, character, puedeCuidar, origen = "p", aviso = null, momento = null }) {
    const datos = await servicio.cargar(character._id, { reconocer: puedeCuidar })
    const r = await repartirAvisos(datos.avisos, aviso, userId)
    const comun = { userId, character, huevos: datos.huevos, puedeCuidar, aviso: r.aviso, origen }
    const components = datos.activa
        ? vista.panelMascota({
            ...comun, pet: datos.activa, mascotas: datos.mascotas,
            animacion: await animaciones.deMascota(datos.activa, momento),
        })
        : vista.panelSinMascotas(comun)
    return { components, anuncios: r.anuncios }
}

/** Panel de huevos del personaje activo (siempre lo mira su dueño). */
async function huevos({ userId, character, soul, origen = "p", aviso = null }) {
    const datos = await servicio.leer(character._id, { reconocer: true })
    const r = await repartirAvisos(datos.avisos, aviso, userId)
    const components = vista.panelHuevos({
        userId, character, origen,
        huevos: datos.huevos,
        energia: await servicio.energiaDe(soul),
        maxEnergia: config.maxEnergy,
        tieneIncubadora: servicio.tieneIncubadora(character),
        aviso: r.aviso,
    })
    return { components, anuncios: r.anuncios }
}

/** Pregunta cómo criar un huevo del inventario (todavía no se consume nada). */
async function nuevoHuevo({ userId, character, soul, def, especieId = null }) {
    // Tiempo de eclosión real: el objeto se relee de la base de datos en cada pantalla
    def = (await servicio.definicionActual(def.Region, def.ID)) || def
    const opciones = await servicio.opcionesDeCrianza({ character, soul })
    return { components: vista.panelNuevoHuevo({ userId, def, opciones, especieId }), anuncios: [] }
}

/** Tarjeta de subida de nivel o de etapa, con el GIF de la especie. */
async function cambio(r) {
    return vista.mensajeCambio({ ...r, animacion: await animaciones.url(r.pet, C.ANIMACIONES.CAMBIO) })
}

/** Manda las tarjetas pendientes de una pantalla como mensajes efímeros. */
async function anunciar(interaction, pantalla) {
    for (const components of pantalla?.anuncios || []) {
        await interaction.followUp({ components, flags: V2_EFIMERO, allowedMentions: { parse: [] } }).catch(() => { })
    }
}

module.exports = { mascotas, huevos, nuevoHuevo, cambio, nacimiento, anunciar, V2_EFIMERO }
