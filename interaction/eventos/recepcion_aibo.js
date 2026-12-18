// interaction/eventos/recepcion_aibo.js
// Botones del mensaje data/UI_ComponentsV2/eventos/recepcion_aibo.js
// customId: evento---recepcion_aibo-<accion>   (público: lo puede pulsar cualquiera)
//
// «Tocar timbre» abre siempre el diálogo aibo_introducción. Qué versión ve el
// jugador lo decide el propio diálogo con sus condiciones:
//   - $rol tiene ROL_CREDENCIAL       → viene a devolver la credencial (Quitar rol)
//   - $veces_completado > 0           → ya conoce a Suzuha, visita corta
//   - si no                           → presentación completa (Dar rol al final)

const { responderEfimero, tieneEventoEnCurso, iniciarDialogoDeEvento, elegirAleatorio } = require('./_comun');

const DIALOGO = "aibo_introducción";
/** Credencial de visitante: con este rol se ven las salas del AIBO. */
const ROL_CREDENCIAL = "1583361434467958804";

const OBSERVACIONES = [
    "El timbre es de latón y cabe en la palma de tu mano. Alguien le dibujó una huellita con tinta verde.",
    "Detrás del mostrador hay una montaña de carpetas que parece a punto de derrumbarse.",
    "Un cartel escrito a mano dice: «Toque una vez. Si no contestamos, toque otra vez. Con cariño».",
    "Sobre el mostrador descansa un pañuelo verde doblado con cuidado, como si su dueña fuera a volver en cualquier momento.",
    "Se oye un roce de papeles y un maullido muy bajito. No logras ver de dónde viene.",
    "En la pared cuelga un tablero con avisos de la Sala de búsqueda: un guante perdido, una linterna encontrada, un huevo «que no es mío, lo juro».",
    "Huele a té de hierbas y a tierra mojada, como si el Bosque se colara por alguna ventana.",
    "Hay una pila de credenciales de visitante sujetas con una pinza de madera. Cada una lleva un número escrito a mano."
];

// Última frase mostrada a cada usuario, para no repetirla dos veces seguidas
const ultimaObservacion = new Map();

module.exports = {
    id: "recepcion_aibo",
    DIALOGO,
    ROL_CREDENCIAL,

    acciones: {
        observar: async ({ interaction }) => {
            const texto = elegirAleatorio(OBSERVACIONES, ultimaObservacion, interaction.user.id);
            await responderEfimero(interaction, `*${texto}*`);
        },

        tocar: async (ctx) => {
            const { interaction, character } = ctx;

            if (tieneEventoEnCurso(interaction.user.id)) {
                return responderEfimero(interaction, "Tu mano se detiene sobre el timbre: tu mente sigue en otra parte.\n-# Ya estás viviendo otro evento. Termínalo antes de empezar uno nuevo.");
            }
            if (!character) {
                return responderEfimero(interaction, "Tocas el timbre, pero nadie parece notar que estás ahí.\n-# Necesitas un personaje activo para que te atiendan.");
            }

            await iniciarDialogoDeEvento(ctx, DIALOGO);
        }
    }
};
