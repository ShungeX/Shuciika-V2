const test = require('node:test');
const assert = require('node:assert/strict');

// Base de datos y vestíbulos falsos antes de cargar dialogoRoles
const cambios = [];
const simular = (ruta, exports) => { const id = require.resolve(ruta); require.cache[id] = { id, exports, loaded: true }; };
simular('../../Server', { db: () => ({ collection: () => ({ updateOne: async (f, c) => cambios.push([f, c]) }) }) });
simular('../../functions/vestibulos', {
    listarVestibulos: async () => [{ _id: 'pasillo_pb', vestibulo: { rolId: 'pb', area: 'Pasillo planta baja', region: 'TOB' } }]
});
const { rolesDeLugar, cambiarRol } = require('../../functions/dialogoRoles');

const rol = (position, id, name, managed = false) => ({ position, id, name, managed, permissions: { has: () => false } });
const ROLES = [rol(40, 'yo', 'Bot del rol'), rol(32, 'busca', '🔎 ◆ Busca rol'), rol(31, 'sep', '🏮 ⫶ Ubicación ⫶ ピン'),
    rol(30, 'pb', 'Pasillos PB'), rol(26, 'azotea', 'Azotea'), rol(18, 'aibo', 'Acceso AIBO L1'), rol(17, 'afueras', 'Afueras'),
    rol(16, 'lara', 'Lara✨', true), rol(15, 'sep2', '🤖  Bot𓆪'), rol(4, 'dm', 'Dm verificado')];

function servidorFalso(rolesMiembro) {
    const guild = { id: 'g', roles: { cache: new Map(ROLES.map(r => [r.id, r])), fetch: async id => ROLES.find(r => r.id === id) } };
    const member = {
        roles: {
            cache: new Map(rolesMiembro.map(id => [id, true])),
            async set(ids) { cambios.push(['set', ids]); this.cache = new Map(ids.map(id => [id, true])); },
            async add(r) { cambios.push(['add', r.id]); },
            async remove(r) { cambios.push(['remove', r.id]); }
        }
    };
    guild.members = { fetch: async () => member, fetchMe: async () => ({ roles: { highest: { position: 40 } } }) };
    return { guilds: { cache: new Map([['716342375303217285', guild]]) } };
}

test('son de lugar los roles bajo «Ubicación» hasta el primer rol de bot o separador, más los de vestíbulos', () => {
    assert.deepEqual([...rolesDeLugar(ROLES, ['vest'])], ['vest', 'pb', 'azotea', 'aibo', 'afueras']);
    assert.deepEqual([...rolesDeLugar(ROLES.filter(r => r.id !== 'sep'))], []);
});

test('dar un rol de lugar quita los demás lugares y guarda la ubicación del personaje', async () => {
    cambios.length = 0;
    const client = servidorFalso(['pb', 'dm', 'busca']);
    const r = await cambiarRol({ id: 'u', client }, 'aibo', true, 'prueba', { characterId: 7 });
    assert.deepEqual(r, { ok: true, roles: ['dm', 'busca', 'aibo'], lugar: true });
    assert.deepEqual(cambios[0], ['set', ['dm', 'busca', 'aibo']]);
    assert.equal(cambios[1][0]._id, 7);
    assert.equal(cambios[1][1].$set.ubicacion.rolId, 'aibo');
    assert.equal(cambios[1][1].$set.ubicacion.vestibulo, null);
});

test('dar el rol de un vestíbulo guarda ese vestíbulo; quitar el lugar borra la ubicación si era esa', async () => {
    cambios.length = 0;
    await cambiarRol({ id: 'u', client: servidorFalso(['aibo']) }, 'pb', true, 'prueba', { characterId: 7 });
    assert.deepEqual(cambios[0], ['set', ['pb']]);
    assert.equal(cambios[1][1].$set.ubicacion.vestibulo, 'pasillo_pb');

    cambios.length = 0;
    const r = await cambiarRol({ id: 'u', client: servidorFalso(['aibo', 'dm']) }, 'aibo', false, 'prueba', { characterId: 7 });
    assert.deepEqual(r.roles, ['dm']);
    assert.deepEqual(cambios[1], [{ _id: 7, 'ubicacion.rolId': 'aibo' }, { $unset: { ubicacion: '' } }]);
});

test('un rol que no es de lugar se da sin tocar los demás', async () => {
    cambios.length = 0;
    await cambiarRol({ id: 'u', client: servidorFalso(['pb']) }, 'dm', true, 'prueba', { characterId: 7 });
    assert.deepEqual(cambios, [['add', 'dm']]);
});
