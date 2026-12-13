// interaction/eventos/campana_resonancia.js
// Botones del mensaje data/UI_ComponentsV2/eventos/campana_resonancia.js
// customId: evento---campana_resonancia-<accion>   (público: lo puede pulsar cualquiera)

const { responderEfimero, tieneEventoEnCurso, iniciarDialogoDeEvento, elegirAleatorio } = require('./_comun');
const { OBSERVACIONES } = require('./_observacionesCampana');

// Último mensaje mostrado a cada usuario, para no repetirlo dos veces seguidas
const ultimaObservacion = new Map();

module.exports = {
    id: "campana_resonancia",

    acciones: {
        observar: async ({ interaction }) => {
            const texto = elegirAleatorio(OBSERVACIONES, ultimaObservacion, interaction.user.id);
            await responderEfimero(interaction, `*${texto}*`);
        },

        tocar: async (ctx) => {
            const { interaction, character, soul } = ctx;

            if (tieneEventoEnCurso(interaction.user.id)) {
                return responderEfimero(interaction, "La campana no responde mientras tu mente está en otra parte.\n-# Ya estás viviendo otro evento. Termínalo antes de empezar uno nuevo.");
            }
            if (!character) {
                return responderEfimero(interaction, "La campana no reconoce tu presencia.\n-# Necesitas un personaje activo para tocarla. ¿Por qué no intentas registrar uno?");
            }
            if (soul?.isFinish) {
                return responderEfimero(interaction, "Una estrella guarda aquello que resuena en tu alma.\n-# Ya has despertado el poder de tu personaje...");
            }

            await iniciarDialogoDeEvento(ctx, "primer_despertar");
        }
    }
};
