// utils/emojisApp.js
// Emojis de la APLICACIÓN del bot, buscados por nombre.
//
// Cada bot (Navi, Shuciika) tiene sus propios emojis de aplicación con IDs distintos. El código pide
// el emoji por su nombre («cupcake») y aquí se resuelve al del bot que corre: la misma configuración
// sirve para los dos. Se cargan una vez al arrancar (bot.js) y se pueden recargar con cargar().
// Si un emoji no existe en el bot, quien llama usa su respaldo (un emoji estándar).

let porNombre = new Map()   // nombre → { name, id, animated }

/** Lee los emojis de la aplicación del bot. @returns {Promise<Map>} */
async function cargar(client) {
    const lista = await client.application.emojis.fetch()
    const mapa = new Map()
    for (const e of lista.values()) mapa.set(e.name, { name: e.name, id: e.id, animated: Boolean(e.animated) })
    porNombre = mapa
    return porNombre
}

/** Para pruebas: fija los emojis disponibles ({ nombre: { id, animated } }). */
function usar(emojis = {}) {
    porNombre = new Map(Object.entries(emojis).map(([name, e]) => [name, { name, id: String(e.id), animated: Boolean(e.animated) }]))
}

/** Emoji para componentes ({ name, id, animated }) o null si el bot no lo tiene. */
const obtener = (nombre) => (nombre && porNombre.get(nombre)) || null

/** Emoji para texto («<a:nombre:id>») o null si el bot no lo tiene. */
function texto(nombre) {
    const e = obtener(nombre)
    return e ? `<${e.animated ? "a" : ""}:${e.name}:${e.id}>` : null
}

const cantidad = () => porNombre.size

module.exports = { cargar, usar, obtener, texto, cantidad }
