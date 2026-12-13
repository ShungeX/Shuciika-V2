process.env.BOT_ENTORNO = 'navi';
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

// Cartas falsas: registran si las llaman.
let llamadasCartas = 0;
const rutaCartas = require.resolve('../../functions/Apertura/cartas');
require.cache[rutaCartas] = {
    id: rutaCartas, filename: rutaCartas, loaded: true,
    exports: { actualizarCartas: async () => { llamadasCartas++; } }
};

const apertura = require('../../functions/Apertura/apertura');
const accesoComandos = require('../../config/accesoComandos');

const bloquearRol = () => accesoComandos.refrescar({ categorias: { rol: { bloqueado: true } } });

test.beforeEach(async () => {
    apertura.estado.campanaSonada = false;
    await apertura.reiniciarCampana();
    llamadasCartas = 0;
    bloquearRol();
});

test('Navi: la Campana de prueba abre comandos sin tocar la base', async () => {
    assert.equal(accesoComandos.puedeUsar('111', 'rol', null), false);
    const r = await apertura.sonarCampana({ origen: 'test' });
    assert.equal(r.ok, true);
    assert.equal(r.prueba, true);
    assert.equal(accesoComandos.puedeUsar('111', 'rol', null), true);
    assert.equal(apertura.estado.campanaSonada, false);
    await new Promise(res => setImmediate(res));
    assert.equal(llamadasCartas, 0);
});

test('Navi: sonar dos veces da yaSonada', async () => {
    await apertura.sonarCampana({ origen: 'test' });
    const r = await apertura.sonarCampana({ origen: 'test' });
    assert.equal(r.ok, false);
    assert.equal(r.yaSonada, true);
});

test('Navi: reiniciar vuelve a bloquear', async () => {
    await apertura.sonarCampana({ origen: 'test' });
    const r = await apertura.reiniciarCampana();
    assert.equal(r.ok, true);
    assert.equal(accesoComandos.puedeUsar('111', 'rol', null), false);
});

test('Navi: reiniciar no deshace una Campana real', async () => {
    apertura.estado.campanaSonada = true;
    await apertura.reiniciarCampana();
    assert.equal(apertura.estado.campanaSonada, true);
    assert.equal(apertura.comandosAbiertos(), true);
});

test('esT0 no cambia con la Campana', async () => {
    accesoComandos.refrescar({ categorias: { rol: { bloqueado: true, t0: true } } });
    assert.equal(accesoComandos.esT0('rol', null), true);
    await apertura.sonarCampana({ origen: 'test' });
    assert.equal(accesoComandos.esT0('rol', null), true);
    assert.equal(accesoComandos.esT0('otra', null), false);
});
