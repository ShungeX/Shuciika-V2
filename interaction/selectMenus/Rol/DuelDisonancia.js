const { duelSystem } = require("../../../functions/Duelo/duelManager")
const TurnProcessor = require("../../../functions/Duelo/turnProcessor")
const { crearStringSelectMenu } = require("../../../utils/constructores/crearComponente")

// Disonancia en combate: selectores de Mirar, Actuar, Afinar y Proteger (combateUI.buildDisMenu).
// customId: DuelDisonancia-{userId}-{characterId}-{sessionId}-{tipo}
// value: mirar → "fijo*<id>" | "lado" | "neutral" · actuar → id de acción · afinar/proteger → id del objetivo
module.exports = crearStringSelectMenu({
    customId: "DuelDisonancia",
    soloAutor: true,
    requirements: {
        character: { obtener: true, required: true }
    },
    optionNames: ["valor"],

    ejecutar: async ({ interaction, componentData: { extras }, options: { valor } }) => {
        const [sessionId, tipo] = extras
        const sesion = duelSystem.getSesion(sessionId)
        if (!sesion || sesion.state === "FINALIZADO") {
            return interaction.reply({ content: "No se ha podido realizar la acción porque el duelo ya no es válido", flags: ["Ephemeral"] })
        }

        const actor = sesion.actorEnTurno()
        if (!actor || String(actor.ownerId) !== String(interaction.user.id)) {
            return interaction.reply({ content: "No es tu turno ＞﹏＜", flags: ["Ephemeral"] })
        }

        let accion
        if (tipo === "mirar") {
            const [postura, objetivo] = String(valor).split("*")
            accion = { tipo: "mirar", postura, targetId: objetivo ?? null }
        } else if (tipo === "actuar") {
            accion = { tipo: "actuar", accionId: valor }
        } else if (tipo === "afinar" || tipo === "proteger") {
            accion = { tipo, targetId: valor }
        } else {
            return interaction.reply({ content: "Acción desconocida.", flags: ["Ephemeral"] })
        }

        if (!duelSystem.bloquearUsuario(interaction.user.id)) return interaction.deferUpdate()
        try {
            const resultado = await TurnProcessor.resolveAction(sesion, actor.ID, accion)
            if (!resultado.success) {
                return interaction.reply({ content: resultado.message, flags: ["Ephemeral"] })
            }
            await interaction.deferUpdate()
            // Un cambio de mirada gratis no gasta el turno: solo se redibuja el panel
            if (resultado.consumeTurno) await TurnProcessor.advanceCompas(sesion, actor)
            else sesion.emit("actualizarUI")
        } catch (e) {
            console.error("[DuelDisonancia] Error:", e)
            return interaction.reply({ content: "Ocurrió un error al realizar la acción", flags: ["Ephemeral"] }).catch(() => { })
        } finally {
            duelSystem.desbloquearUsuario(interaction.user.id)
        }
    }
})
