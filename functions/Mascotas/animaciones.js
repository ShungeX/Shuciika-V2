// functions/Mascotas/animaciones.js
// GIF de cada especie. Viven en una carpeta de Cloudinary por especie (C.ESPECIES[x].animaciones) con
// archivos «NN-Nombre.gif»; Cloudinary les añade un sufijo («01-Normal_ujkfiu»), así que se reconocen
// por el nombre. La carpeta se lee una vez y se cachea (mismo enfoque que functions/Clima/imagenes.js).

const C = require("../../config/configPets")
const N = require("./nucleo")

const cache = new Map()   // carpeta → { porClave, expira }
const ERROR_TTL_MS = 5 * 60 * 1000

let buscador = async (carpeta) => {
    const cloudinary = require("cloudinary").v2
    const { resources } = await cloudinary.search
        .expression(`folder:"${carpeta}"`)
        .max_results(100)
        .execute()
    return (resources || []).map(r => ({ nombre: r.filename || r.public_id, url: r.secure_url }))
}

/** Para pruebas: reemplaza la búsqueda en Cloudinary. */
function usarBuscador(fn) { buscador = fn; cache.clear() }
function limpiarCache() { cache.clear() }

/** «Rol/x/01-Normal_ujkfiu» → «normal»; «08-Baño» → «bano». */
function claveDeArchivo(nombre) {
    const base = String(nombre || "").split("/").pop()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
    const m = base.match(/^\d*-?\s*([a-z]+)/)
    return m ? m[1] : null
}

/** Mapa clave → URL de los GIF de una carpeta (cacheado). */
async function animacionesDeCarpeta(carpeta) {
    let entrada = cache.get(carpeta)
    if (entrada && entrada.expira > Date.now()) return entrada.porClave

    try {
        const archivos = await buscador(carpeta)
        const porClave = {}
        for (const a of archivos) {
            const clave = claveDeArchivo(a.nombre)
            if (clave && C.ANIMACIONES.ARCHIVOS.includes(clave) && a.url && !porClave[clave]) porClave[clave] = a.url
        }
        entrada = { porClave, expira: Date.now() + C.ANIMACIONES.CACHE_HORAS * 3_600_000 }
    } catch (error) {
        console.warn(`[Mascotas] No se pudieron leer las animaciones de ${carpeta}:`, error?.error?.message || error?.message || error)
        entrada = { porClave: entrada?.porClave || {}, expira: Date.now() + ERROR_TTL_MS }
    }
    cache.set(carpeta, entrada)
    return entrada.porClave
}

/** Carpeta de animaciones de una especie (por especieId o, en mascotas antiguas, por su tipo). */
function carpetaDe(petOEspecie) {
    const especie = C.ESPECIES[petOEspecie?.especieId] || C.ESPECIES[petOEspecie?.id]
        || Object.values(C.ESPECIES).find(e => e.tipo === petOEspecie?.tipo)
    return especie?.animaciones || null
}

/**
 * URL del GIF que toca, o null si la especie no tiene animaciones.
 * @param {Object} pet
 * @param {string} clave - clave de C.ANIMACIONES.ARCHIVOS
 */
async function url(pet, clave) {
    const carpeta = carpetaDe(pet)
    if (!carpeta) return null
    const gifs = await animacionesDeCarpeta(carpeta)
    return gifs[clave] || gifs[C.ANIMACIONES.POR_DEFECTO] || null
}

/** GIF del panel de una mascota: el de la acción recién hecha o el de su estado. */
const deMascota = (pet, momento = null) => url(pet, N.animacionDe(pet, momento))

/** ¿Tiene la especie GIF propios? (para la lista del huevo administrador) */
const tieneAnimaciones = (especie) => Boolean(especie?.animaciones)

module.exports = { url, deMascota, carpetaDe, claveDeArchivo, animacionesDeCarpeta, tieneAnimaciones, usarBuscador, limpiarCache }
