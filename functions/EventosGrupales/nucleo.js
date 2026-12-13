// functions/EventosGrupales/nucleo.js
// Reglas puras de los eventos grupales (sin base de datos ni Discord).
// Documento: Server_db.eventos_grupales, _id "<eventoId>:<entorno>" (p. ej. "apertura:navi").

const MARCADOR = '{apuntados}';
const TOPE_LOG = 500;
const LOG_PUBLICO = 100;

const idDoc = (eventoId, entorno) => `${eventoId}:${entorno}`;

function docNuevo(eventoId, entorno, { dialogoId = null, mensajeArchivo = null } = {}) {
    return {
        _id: idDoc(eventoId, entorno),
        eventoId,
        entorno,
        dialogoId,
        mensajeArchivo,
        estado: 'abierto',
        mensaje: null,
        lanzadoEn: null,
        participantes: [],
        log: []
    };
}

const participanteNuevo = ({ userId, usuario, charId, nombre, ahora }) => ({
    userId, usuario, charId, nombre, apuntadoEn: ahora, estado: 'apuntado', motivo: null
});

const entradaLog = ({ t, tipo, texto, userId = null, nombre = null }) => ({ t, tipo, texto, userId, nombre });

function lineaConsola(eventoId, entrada) {
    const quien = entrada.userId ? ` · ${entrada.nombre ?? '?'} (${entrada.userId})` : '';
    return `[EventoGrupal:${eventoId}] ${entrada.tipo}${quien} · ${entrada.texto}`;
}

function conteos(doc) {
    const lista = doc.participantes || [];
    const cuenta = (estado) => lista.filter(p => p.estado === estado).length;
    return {
        apuntados: lista.length,
        recibieron: cuenta('enviado') + cuenta('terminado'),
        fallaron: cuenta('fallo'),
        terminaron: cuenta('terminado')
    };
}

const filtroApuntar = (id, userId) => ({
    _id: id,
    estado: 'abierto',
    'participantes.userId': { $ne: userId }
});

function rellenarMensaje(components, { apuntados, lanzado = false }) {
    const copia = JSON.parse(JSON.stringify(components));

    const recorrer = (lista) => {
        const salida = [];
        for (const c of lista) {
            if (lanzado && c.type === 2 && String(c.custom_id || '').endsWith('-cerrar_ojos')) continue;
            if (Array.isArray(c.components)) {
                c.components = recorrer(c.components);
                if (lanzado && c.type === 1 && c.components.length === 0) continue;
            }
            if (typeof c.content === 'string' && c.content.includes(MARCADOR)) {
                c.content = lanzado
                    ? `-# La ceremonia ha comenzado · ${apuntados} asistentes`
                    : c.content.split(MARCADOR).join(String(apuntados));
            }
            salida.push(c);
        }
        return salida;
    };

    return recorrer(copia);
}

function validarDialogo(dialogo) {
    if (!dialogo) return 'No existe ese diálogo.';
    if (dialogo.modo === 'servidor') return 'Es un diálogo de servidor; hace falta uno MD.';
    if (dialogo.estado === 'borrador') return 'El diálogo está en borrador.';
    const canal = typeof dialogo.canal === 'object' ? (dialogo.canal?.Objetivo || 'MD') : (dialogo.canal || 'MD');
    if (canal !== 'MD') return 'El diálogo se publica en un canal; hace falta uno por MD.';
    return null;
}

const motivoNoReiniciar = (doc, esProduccion) =>
    esProduccion && doc.estado === 'lanzado' ? 'En Shuciika solo se puede reiniciar antes de lanzar.' : null;

function publico(doc) {
    return {
        eventoId: doc.eventoId,
        entorno: doc.entorno,
        dialogoId: doc.dialogoId,
        estado: doc.estado,
        mensaje: doc.mensaje,
        lanzadoEn: doc.lanzadoEn,
        conteos: conteos(doc),
        participantes: doc.participantes,
        log: (doc.log || []).slice(-LOG_PUBLICO).reverse()
    };
}

module.exports = {
    MARCADOR, TOPE_LOG, idDoc, docNuevo, participanteNuevo, entradaLog, lineaConsola,
    conteos, filtroApuntar, rellenarMensaje, validarDialogo, motivoNoReiniciar, publico
};
