const { EmbedBuilder, ButtonBuilder, ActionRowBuilder, ButtonStyle, ChatInputCommandInteraction, ApplicationCommandOptionType, Client } = require(`discord.js`)
const clientdb = require("../../../Server")
const db = clientdb.db("Server_db")
const db2 = clientdb.db("Rol_db")
const userdb = db.collection("usuarios_server")
const character = db2.collection("Personajes")
const souls = db2.collection("Soul")
const eventosDB = db.collection("Eventos")
const version = require("../../../config")
const dialogueSystem = require('../../../functions/dialogoManager');
const { v4: uuidv4 } = require('uuid')
const { splitCustomId } = require("../../../utils/constructores/customId")

module.exports = {
    customId: "events_registers",
    buttonAuthor: false,

    /**
     * 
     * @param {Client} client 
     * @param {ChatInputCommandInteraction} interaction 
     */


    // manejarComponente llama con un objeto ({ client, interaction, ... }). Los argumentos que antes
    // llegaban posicionales se leen del customId sin convertir (manejarComponente pasa la 3ª parte a número).
    ejecutar: async ({ client, interaction }) => {
        // events_registers-<userId|null>-<idEvento>[-<accion>]
        const [, , idEvent, StaffActions] = splitCustomId(interaction.customId)

        if (StaffActions === "staff_accept") {
            return interaction.reply({ content: "Este evento ya no está disponible 〒▽〒", flags: ["Ephemeral"] })
        }

        if (idEvent === "despertar_TOB01") {
            const userData = await userdb.findOne({ _id: interaction.user.id })
            if (!userData || !userData?.nix?.personajeActivo) return interaction.reply({
                content: "No puedes registrarte porque tu personaje no es valido o no existe aún\n-# ¿Por qué no intentas registrar un personaje?",
                flags: ["Ephemeral"]
            })

            const dataExist = dialogueSystem.activeDialogues.get(interaction.user.id)

            if(dataExist) return interaction.reply({content: "Ya hay un dialogo activo", flags: ["Ephemeral"]})
            const personaje = await character.findOne({ _id: userData.nix.personajeActivo })


            const soul = await souls.findOne({ _id: userData.nix.personajeActivo })

            if (soul && soul?.isFinish) return interaction.reply({ content: "Una estrella guarda aquello que resuena en tu alma.\n-# Ya has despertado el poder de tu personaje...", flags: ["Ephemeral"] })


            if (StaffActions === "startDialogue") {
                console.log(personaje.Nombre)

                const options = {
                    context: {
                        character_Nombre: personaje.Nombre,
                        user: interaction.user,
                        user_id: interaction.user.id,
                        code: uuidv4().replace(/-/g, "")
                    }
                }

                await interaction.reply({ content: "Evento iniciado, revisa tus mensajes directos (MD) ( •̀ ω •́ )✧", flags: ["Ephemeral"] })
                await dialogueSystem.startDialogue("events", "despertar", null, interaction.user, options)
                return;
            }

            return interaction.reply({ content: "Este evento ya no está disponible 〒▽〒", flags: ["Ephemeral"] })
        }





    }
}