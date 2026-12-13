// interaction/eventos/ceremonia_apertura.js
// Botones del mensaje data/UI_ComponentsV2/eventos/ceremonia_apertura.js
// customId: evento---ceremonia_apertura-<accion>   (público: lo puede pulsar cualquiera)

const eventosManager = require('../../functions/eventosManager');
const { responderEfimero, elegirAleatorio } = require('./_comun');
const { OBSERVACIONES } = require('./_observacionesCampana');

const TEXTOS = {
    apuntado: "*Cierras los ojos. El murmullo del auditorio se apaga poco a poco…*\n-# Estás dentro. Cuando empiece la ceremonia te llegará por MD.",
    ya_dentro: "*Ya tienes los ojos cerrados.*\n-# Ya estás apuntado a la ceremonia.",
    cerrado: "*La ceremonia ya comenzó.*\n-# Ya no es posible unirse.",
    sin_personaje: "*La campana no reconoce tu presencia.*\n-# Necesitas un personaje activo para participar.",
    md_cerrado: "*Algo te impide cerrar los ojos.*\n-# Abre tus mensajes directos (MD) con el bot: la ceremonia llega por ahí.",
    ya_desperto: "*Una estrella guarda aquello que resuena en tu alma.*\n-# Ya has despertado el poder de tu personaje...",
    error: "Este evento no está disponible ahora mismo 〒▽〒"
};

// Último mensaje mostrado a cada usuario, para no repetirlo dos veces seguidas
const ultimaObservacion = new Map();

module.exports = {
    id: "ceremonia_apertura",
    TEXTOS,

    acciones: {
        observar: async ({ interaction }) => {
            const texto = elegirAleatorio(OBSERVACIONES, ultimaObservacion, interaction.user.id);
            await responderEfimero(interaction, `*${texto}*`);
        },

        cerrar_ojos: async (ctx) => {
            const { interaction, character, soul } = ctx;
            await interaction.deferReply({ flags: ["Ephemeral"] });
            // La ceremonia lanza primer_despertar: quien ya despertó no lo repite (igual que la Campana de Resonancia)
            if (soul?.isFinish) {
                return interaction.editReply({ content: TEXTOS.ya_desperto }).catch(() => { });
            }
            try {
                const { codigo } = await eventosManager.apuntarUsuario("apertura", {
                    userId: interaction.user.id,
                    usuario: interaction.user.username,
                    character
                });
                await interaction.editReply({ content: TEXTOS[codigo] ?? TEXTOS.error });
            } catch (err) {
                console.error("[ceremonia_apertura] cerrar_ojos:", err);
                await interaction.editReply({ content: TEXTOS.error }).catch(() => { });
            }
        }
    }
};
