// Botones del buzón.
// customId: buzonBtn-{userId}--lista-{vista}-{tipo}-{pagina} | buzonBtn-{userId}--borrar-{id}
//           buzonBtn-{userId}--recibir-{id}   (recoger los objetos de un paquete)
const { crearBoton } = require("../../../../utils/constructores/crearComponente")
const datosBuzon = require("../../../../functions/Buzon/buzon")
const P = require("../../../../functions/Regalos/pantallas")

const MOTIVOS = {
    YA_RECIBIDO: "Ya recogiste este paquete ♡",
    OCUPADO: "Termina primero lo que estás haciendo (combate, exploración o evento) para recoger el paquete.",
    NO_EXISTE: "Ese paquete ya no está en tu buzón (・・ ) ?",
}

/** Resultado de recoger un paquete, para el aviso del detalle. */
function textoRecibir(r) {
    if (!r.ok) {
        if (r.codigo === "INVENTARIO_LLENO") return `No cabe nada más en tu inventario por ahora:\n${r.aviso || ""}`.trim()
        return MOTIVOS[r.codigo] || "No pude recoger el paquete. Inténtalo de nuevo en un momento."
    }
    const recibidos = r.entregados.map(o => `${o.Cantidad}× ${o.Nombre}`).join(", ")
    return r.pendientes.length
        ? `Recogiste ${recibidos}.\n${r.aviso}\nLo demás se queda en el paquete hasta que tengas espacio.`
        : `Recogiste ${recibidos}. ¡Todo está en tu inventario! ♡`
}

module.exports = crearBoton({
    customId: "buzonBtn",
    soloAutor: true,
    requirements: { character: { obtener: true, required: true } },

    ejecutar: async ({ interaction, character, componentData: { extras } }) => {
        const [accion, a, b, c] = extras
        const userId = interaction.user.id

        if (accion === "recibir") {
            const r = await datosBuzon.recibirPaquete({ personaje: character, id: a })
            return P.responder(interaction, await P.verNotificacion({ userId, personaje: character, id: a, aviso: textoRecibir(r) }))
        }

        if (accion === "borrar") {
            const ok = await datosBuzon.borrar({ personaje: character, id: a })
            return P.responder(interaction, await P.buzon({
                userId, personaje: character,
                aviso: ok ? "Listo, lo borré de tu buzón ♡" : "No pude borrarlo; quizá ya no estaba (・・ ) ?",
            }))
        }
        return P.responder(interaction, await P.buzon({ userId, personaje: character, vista: a, tipo: b || "todos", pagina: Number(c) || 0 }))
    }
})
