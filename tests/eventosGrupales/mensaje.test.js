process.env.BOT_ENTORNO = 'navi';
const test = require('node:test');
const assert = require('node:assert/strict');

const eventosMensaje = require('../../functions/eventosMensaje');
const eventosManager = require('../../functions/eventosManager');
const { MARCADOR } = require('../../functions/EventosGrupales/nucleo');
const ceremonia = require('../../interaction/eventos/ceremonia_apertura');
const campana = require('../../interaction/eventos/campana_resonancia');
const { OBSERVACIONES } = require('../../interaction/eventos/_observacionesCampana');

const recolectar = (nodo, salida = []) => {
    if (Array.isArray(nodo)) nodo.forEach(n => recolectar(n, salida));
    else if (nodo && typeof nodo === 'object') {
        if (nodo.custom_id) salida.push(nodo.custom_id);
        Object.values(nodo).forEach(v => recolectar(v, salida));
    }
    return salida;
};

const interaccionFalsa = () => {
    const llamadas = [];
    return {
        llamadas,
        user: { id: '111', username: 'tester' },
        replied: false,
        deferred: false,
        deferReply: async (p) => { llamadas.push(['deferReply', p]); },
        editReply: async (p) => { llamadas.push(['editReply', p]); },
        reply: async (p) => { llamadas.push(['reply', p]); },
        followUp: async (p) => { llamadas.push(['followUp', p]); }
    };
};

test('el mensaje de la ceremonia carga, trae el marcador y los dos botones', () => {
    const componentes = eventosMensaje.obtenerComponentesDeEvento('ceremonia_apertura');
    assert.ok(JSON.stringify(componentes).includes(MARCADOR));
    assert.deepEqual(recolectar(componentes), [
        'evento---ceremonia_apertura-cerrar_ojos',
        'evento---ceremonia_apertura-observar'
    ]);
    assert.deepEqual(eventosMensaje.validarComponentesV2(componentes), []);
});

test('cerrar_ojos responde con el texto de cada código', async () => {
    const original = eventosManager.apuntarUsuario;
    try {
        for (const codigo of ['apuntado', 'ya_dentro', 'cerrado', 'sin_personaje', 'md_cerrado']) {
            eventosManager.apuntarUsuario = async () => ({ codigo });
            const interaction = interaccionFalsa();
            await ceremonia.acciones.cerrar_ojos({ interaction, character: { Nombre: 'X' } });
            assert.equal(interaction.llamadas[0][0], 'deferReply');
            assert.equal(interaction.llamadas[1][0], 'editReply');
            assert.equal(interaction.llamadas[1][1].content, ceremonia.TEXTOS[codigo]);
        }
    } finally {
        eventosManager.apuntarUsuario = original;
    }
});

test('cerrar_ojos responde TEXTOS.error si apuntarUsuario lanza', async () => {
    const original = eventosManager.apuntarUsuario;
    eventosManager.apuntarUsuario = async () => { throw new Error('fallo'); };
    const silenciar = console.error;
    console.error = () => { };
    try {
        const interaction = interaccionFalsa();
        await ceremonia.acciones.cerrar_ojos({ interaction, character: null });
        assert.equal(interaction.llamadas.at(-1)[1].content, ceremonia.TEXTOS.error);
    } finally {
        eventosManager.apuntarUsuario = original;
        console.error = silenciar;
    }
});

test('observar (ceremonia y campana) responde una de las OBSERVACIONES', async () => {
    for (const evento of [ceremonia, campana]) {
        const interaction = interaccionFalsa();
        await evento.acciones.observar({ interaction });
        const contenido = interaction.llamadas[0][1].content;
        assert.ok(OBSERVACIONES.some(o => contenido === `*${o}*`), contenido);
    }
});
