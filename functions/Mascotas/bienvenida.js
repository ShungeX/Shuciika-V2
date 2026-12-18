// functions/Mascotas/bienvenida.js
// Paquete de bienvenida de la AIBO (C.BIENVENIDA): con la PRIMERA mascota que nace de un personaje,
// una sola vez. La marca vive en el personaje (Personajes.aibo.paqueteBienvenida), así que no se
// repite aunque se quede sin mascotas. El paquete llega al buzón y se recibe desde /rol buzon.
const clientdb = require("../../Server")
const C = require("../../config/configPets")
const catalogoObjetos = require("../catalogoObjetos")
const buzon = require("../Buzon/buzon")

const personajes = clientdb.db("Rol_db").collection("Personajes")
const MARCA = "aibo.paqueteBienvenida"

/**
 * Envía el paquete si el personaje aún no lo recibió.
 * @returns {Promise<boolean>} true si se envió ahora
 */
async function entregar(characterId) {
    const _id = Number(characterId)
    // Reclamar la marca: solo una llamada pasa de aquí
    const r = await personajes.updateOne({ _id, [MARCA]: { $exists: false } }, { $set: { [MARCA]: new Date() } })
    if (r.modifiedCount !== 1) return false
    try {
        const B = C.BIENVENIDA
        await buzon.notificar({
            para: _id,
            tipo: "paquete",
            titulo: B.TITULO,
            texto: B.TEXTO,
            de: { nombre: B.REMITENTE },
            avatar: B.AVATAR,
            objetos: B.OBJETOS.map(o => ({
                ...o,
                Nombre: catalogoObjetos.getObjetoPorId(o.Region, o.ID)?.Nombre || `Objeto ${o.ID}`,
            })),
        })
        return true
    } catch (error) {
        // Sin paquete no hay marca: se vuelve a intentar con el próximo nacimiento
        await personajes.updateOne({ _id }, { $unset: { [MARCA]: "" } }).catch(() => { })
        throw error
    }
}

module.exports = { entregar, MARCA }
