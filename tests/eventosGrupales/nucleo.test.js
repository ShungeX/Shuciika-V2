const test = require('node:test');
const assert = require('node:assert/strict');
const nucleo = require('../../functions/EventosGrupales/nucleo');

const doc4 = () => {
    const d = nucleo.docNuevo('apertura', 'navi');
    d.participantes = ['apuntado', 'enviado', 'terminado', 'fallo'].map((estado, i) => ({
        ...nucleo.participanteNuevo({ userId: String(i), usuario: 'u', charId: 'c', nombre: 'n', ahora: 1 }),
        estado
    }));
    return d;
};

const mensaje = () => [{
    type: 17,
    components: [
        { type: 10, content: '-# Han cerrado los ojos: {apuntados}' },
        {
            type: 1,
            components: [
                { type: 2, custom_id: 'evento---ceremonia_apertura-cerrar_ojos' },
                { type: 2, custom_id: 'evento---ceremonia_apertura-observar' }
            ]
        }
    ]
}];

test('idDoc une evento y entorno', () => {
    assert.equal(nucleo.idDoc('apertura', 'navi'), 'apertura:navi');
});

test('docNuevo empieza abierto y vacío', () => {
    const d = nucleo.docNuevo('apertura', 'navi');
    assert.equal(d._id, 'apertura:navi');
    assert.equal(d.estado, 'abierto');
    assert.deepEqual(d.participantes, []);
    assert.deepEqual(d.log, []);
    assert.equal(d.dialogoId, null);
});

test('conteos', () => {
    assert.deepEqual(nucleo.conteos(doc4()), { apuntados: 4, recibieron: 2, fallaron: 1, terminaron: 1 });
});

test('filtroApuntar', () => {
    assert.deepEqual(nucleo.filtroApuntar('apertura:navi', '1'), {
        _id: 'apertura:navi', estado: 'abierto', 'participantes.userId': { $ne: '1' }
    });
});

test('rellenarMensaje sin lanzar', () => {
    const orig = mensaje();
    const copia = JSON.parse(JSON.stringify(orig));
    const r = nucleo.rellenarMensaje(orig, { apuntados: 3 });
    assert.equal(r[0].components[0].content, '-# Han cerrado los ojos: 3');
    assert.equal(r[0].components[1].components.length, 2);
    assert.deepEqual(orig, copia);
});

test('rellenarMensaje lanzado', () => {
    const orig = mensaje();
    const copia = JSON.parse(JSON.stringify(orig));
    const r = nucleo.rellenarMensaje(orig, { apuntados: 3, lanzado: true });
    assert.equal(r[0].components[0].content, '-# La ceremonia ha comenzado · 3 asistentes');
    assert.equal(r[0].components[1].components.length, 1);
    assert.equal(r[0].components[1].components[0].custom_id, 'evento---ceremonia_apertura-observar');
    assert.deepEqual(orig, copia);
});

test('rellenarMensaje lanzado quita filas vacías', () => {
    const m = mensaje();
    m[0].components[1].components.pop();
    const r = nucleo.rellenarMensaje(m, { apuntados: 1, lanzado: true });
    assert.equal(r[0].components.length, 1);
});

test('validarDialogo', () => {
    assert.equal(nucleo.validarDialogo(null), 'No existe ese diálogo.');
    assert.equal(nucleo.validarDialogo({ modo: 'servidor' }), 'Es un diálogo de servidor; hace falta uno MD.');
    assert.equal(nucleo.validarDialogo({ estado: 'borrador' }), 'El diálogo está en borrador.');
    assert.equal(nucleo.validarDialogo({ modo: 'md', estado: 'publicado' }), null);
    const deCanal = 'El diálogo se publica en un canal; hace falta uno por MD.';
    assert.equal(nucleo.validarDialogo({ modo: 'md', canal: '123' }), deCanal);
    assert.equal(nucleo.validarDialogo({ modo: 'md', canal: { Objetivo: '123' } }), deCanal);
    assert.equal(nucleo.validarDialogo({ modo: 'md', canal: 'MD' }), null);
    assert.equal(nucleo.validarDialogo({ modo: 'md', canal: { Objetivo: 'MD' } }), null);
    assert.equal(nucleo.validarDialogo({ modo: 'md', canal: {} }), null);
});

test('motivoNoReiniciar', () => {
    assert.equal(nucleo.motivoNoReiniciar({ estado: 'lanzado' }, true), 'En Shuciika solo se puede reiniciar antes de lanzar.');
    assert.equal(nucleo.motivoNoReiniciar({ estado: 'lanzado' }, false), null);
    assert.equal(nucleo.motivoNoReiniciar({ estado: 'abierto' }, true), null);
});

test('publico recorta el log a 100, el más nuevo primero', () => {
    const d = nucleo.docNuevo('apertura', 'navi');
    d.log = Array.from({ length: 120 }, (_, i) => nucleo.entradaLog({ t: i, tipo: 'x', texto: `e${i}` }));
    const p = nucleo.publico(d);
    assert.equal(p.log.length, 100);
    assert.equal(p.log[0].texto, 'e119');
    assert.equal(p.eventoId, 'apertura');
    assert.deepEqual(p.conteos, nucleo.conteos(d));
});

test('lineaConsola', () => {
    const con = nucleo.entradaLog({ t: 1, tipo: 'apuntado', texto: 'texto', userId: '123', nombre: 'Ana' });
    assert.equal(nucleo.lineaConsola('apertura', con), '[EventoGrupal:apertura] apuntado · Ana (123) · texto');
    const sinNombre = nucleo.entradaLog({ t: 1, tipo: 'terminado', texto: 'texto', userId: '123' });
    assert.equal(nucleo.lineaConsola('apertura', sinNombre), '[EventoGrupal:apertura] terminado · ? (123) · texto');
    const sin = nucleo.entradaLog({ t: 1, tipo: 'lanzado', texto: 'texto' });
    assert.equal(nucleo.lineaConsola('apertura', sin), '[EventoGrupal:apertura] lanzado · texto');
});
