process.env.BOT_ENTORNO = 'navi';
const test = require('node:test');
const assert = require('node:assert/strict');
const servicio = require('../../functions/eventosManager');
const nucleo = require('../../functions/EventosGrupales/nucleo');

// El servicio escribe cada entrada del log en consola: aquí se silencia.
console.log = () => {};

/* ── Colección falsa en memoria: solo entiende lo que usa el servicio ── */

function coleccionFalsa() {
    const docs = new Map();

    const coincide = (doc, filtro) => {
        let indice = -1;
        for (const [clave, cond] of Object.entries(filtro)) {
            if (clave === '_id' || clave === 'estado') {
                if (doc[clave] !== cond) return null;
            } else if (clave === 'participantes.userId') {
                const lista = doc.participantes || [];
                if (cond && typeof cond === 'object' && '$ne' in cond) {
                    if (lista.some(p => p.userId === cond.$ne)) return null;
                } else {
                    indice = lista.findIndex(p => p.userId === cond);
                    if (indice < 0) return null;
                }
            } else if (clave === 'participantes') {
                const sub = cond.$elemMatch;
                indice = (doc.participantes || []).findIndex(p => Object.entries(sub).every(([k, v]) => p[k] === v));
                if (indice < 0) return null;
            } else {
                throw new Error(`Filtro no soportado en la prueba: ${clave}`);
            }
        }
        return { indice };
    };

    const aplicar = (doc, update, indice) => {
        for (const [clave, valor] of Object.entries(update.$set || {})) {
            const ruta = clave.replace('$', String(indice)).split('.');
            let o = doc;
            ruta.slice(0, -1).forEach(k => { o = o[k]; });
            o[ruta.at(-1)] = structuredClone(valor);
        }
        for (const [clave, valor] of Object.entries(update.$push || {})) {
            if (valor && valor.$each) {
                doc[clave].push(...structuredClone(valor.$each));
                if (valor.$slice < 0) doc[clave] = doc[clave].slice(valor.$slice);
            } else {
                doc[clave].push(structuredClone(valor));
            }
        }
    };

    return {
        docs,
        async findOne(filtro) {
            const doc = [...docs.values()].find(d => coincide(d, filtro));
            return doc ? structuredClone(doc) : null;
        },
        async updateOne(filtro, update, opciones = {}) {
            // Las operaciones son síncronas dentro de la función: atómicas, como en Mongo.
            const doc = [...docs.values()].find(d => coincide(d, filtro));
            if (!doc) {
                if (opciones.upsert && update.$setOnInsert && !docs.has(filtro._id)) {
                    docs.set(filtro._id, structuredClone(update.$setOnInsert));
                    return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
                }
                return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
            }
            if (update.$setOnInsert && !update.$set && !update.$push) {
                return { matchedCount: 1, modifiedCount: 0, upsertedCount: 0 };
            }
            aplicar(doc, update, coincide(doc, filtro).indice);
            return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
        }
    };
}

const MENSAJE = () => [{
    type: 17,
    components: [
        { type: 10, content: '-# Han cerrado los ojos: {apuntados}' },
        { type: 1, components: [
            { type: 2, custom_id: 'evento---ceremonia_apertura-cerrar_ojos' },
            { type: 2, custom_id: 'evento---ceremonia_apertura-observar' }
        ] }
    ]
}];


function montar({ produccion = false, personajes = {}, activos = [], dialogo = { id: 'ceremonia' }, md = true, noUsuarios = [], dialogoId = 'ceremonia' } = {}) {
    const col = coleccionFalsa();
    const entorno = produccion ? 'shuciika' : 'navi';
    col.docs.set(`apertura:${entorno}`, nucleo.docNuevo('apertura', entorno, { dialogoId, mensajeArchivo: 'ceremonia_apertura' }));
    const llamadas = { iniciar: [], editar: [], limpiar: [], enviar: [] };
    let reloj = 1000;
    servicio._usarDependencias({
        coleccion: col,
        entorno: { nombre: produccion ? 'shuciika' : 'navi', esProduccion: produccion },
        ahora: () => reloj++,
        personajeActivo: async (userId) => (userId in personajes ? personajes[userId] : { _id: `c${userId}`, Nombre: `PJ${userId}` }),
        dialogos: {
            buscar: async () => dialogo,
            activo: (userId) => activos.includes(userId),
            iniciar: async (dialogoId, user, opciones) => { llamadas.iniciar.push({ dialogoId, user, opciones }); return true; },
            limpiarMarca: async (charIds, dialogoId) => { llamadas.limpiar.push({ charIds, dialogoId }); }
        },
        usuarios: {
            obtener: async (userId) => {
                if (noUsuarios.includes(userId)) throw new Error('no existe');
                return { id: userId };
            }
        },
        mensajes: {
            componentes: () => MENSAJE(),
            enviar: async (canalId, components) => { llamadas.enviar.push({ canalId, components }); return { channelId: canalId, messageId: '999999999999999999' }; },
            editar: async (mensaje, components) => { llamadas.editar.push({ mensaje, components }); },
            probarMD: async () => md
        }
    });
    return { col, llamadas, doc: () => col.docs.get(`apertura:${entorno}`) };
}

const apuntar = (userId, extra = {}) => servicio.apuntarUsuario('apertura', {
    userId, usuario: `u${userId}`, character: { _id: `c${userId}`, Nombre: `PJ${userId}` }, ...extra
});

const textos = (comps) => JSON.stringify(comps);

test.afterEach(() => servicio._usarDependencias({}));

/* ── apuntarUsuario ── */

test('apuntarUsuario: camino feliz apunta y deja log', async () => {
    const { doc } = montar();
    const r = await apuntar('1');
    assert.equal(r.codigo, 'apuntado');
    assert.equal(doc().participantes.length, 1);
    assert.equal(doc().participantes[0].estado, 'apuntado');
    assert.equal(doc().log.filter(l => l.tipo === 'apuntado').length, 1);
});

test('apuntarUsuario: sin personaje', async () => {
    const { doc } = montar();
    const r = await apuntar('1', { character: null });
    assert.equal(r.codigo, 'sin_personaje');
    assert.equal(doc().participantes.length, 0);
    assert.equal(doc().log.at(-1).tipo, 'rechazado');
});

test('apuntarUsuario: MD cerrado', async () => {
    const { doc } = montar({ md: false });
    const r = await apuntar('1');
    assert.equal(r.codigo, 'md_cerrado');
    assert.equal(doc().participantes.length, 0);
});

test('apuntarUsuario: la segunda vez es ya_dentro', async () => {
    const { doc } = montar();
    await apuntar('1');
    const r = await apuntar('1');
    assert.equal(r.codigo, 'ya_dentro');
    assert.equal(doc().participantes.length, 1);
});

test('apuntarUsuario: clic simultáneo deja un solo participante', async () => {
    const { doc } = montar();
    const [a, b] = await Promise.all([apuntar('1'), apuntar('1')]);
    assert.deepEqual([a.codigo, b.codigo].sort(), ['apuntado', 'ya_dentro']);
    assert.equal(doc().participantes.length, 1);
});

test('apuntarUsuario: después de lanzar responde cerrado y no apunta', async () => {
    const { doc, col } = montar();
    await apuntar('1');
    await servicio.lanzar('apertura');
    const r = await apuntar('2');
    assert.equal(r.codigo, 'cerrado');
    assert.equal(doc().participantes.length, 1);
    // Aunque la lectura previa viera el evento abierto, el filtro atómico lo frena.
    const original = col.findOne;
    let primera = true;
    col.findOne = async (f) => {
        const d = await original(f);
        if (primera && d) { primera = false; d.estado = 'abierto'; }
        return d;
    };
    const r2 = await apuntar('3');
    assert.equal(r2.codigo, 'cerrado');
    assert.equal(doc().participantes.length, 1);
});

/* ── lanzar ── */

test('lanzar: resultados por persona, contexto y mensaje editado', async () => {
    const { doc, llamadas } = montar({ personajes: { 2: null }, activos: ['3'] });
    await servicio.publicarMensaje('apertura', '123456789012345678');
    await apuntar('1');
    await apuntar('2');
    await apuntar('3');
    // El personaje de la 2 desaparece entre el apuntado y el lanzamiento.
    const r = await servicio.lanzar('apertura');
    assert.equal(r.ok, true);
    assert.equal(r.enviados, 1);
    assert.equal(r.fallos, 2);

    const por = Object.fromEntries(doc().participantes.map(p => [p.userId, p]));
    assert.equal(por['1'].estado, 'enviado');
    assert.equal(por['2'].estado, 'fallo');
    assert.equal(por['2'].motivo, 'sin personaje activo');
    assert.equal(por['3'].estado, 'fallo');
    assert.equal(por['3'].motivo, 'estaba en otro diálogo');

    assert.equal(llamadas.iniciar.length, 1);
    assert.equal(llamadas.iniciar[0].opciones.context.eventoGrupal, 'apertura');
    assert.equal(llamadas.iniciar[0].opciones.charId, 'c1');
    assert.equal(llamadas.iniciar[0].opciones.context.character_Nombre, 'PJ1');
    assert.equal(doc().estado, 'lanzado');

    assert.equal(llamadas.editar.length, 1);
    assert.ok(!textos(llamadas.editar[0].components).includes('-cerrar_ojos'));
    assert.ok(doc().log.some(l => l.tipo === 'lanzado' && l.texto === '1 enviados, 2 fallos'));
});

test('lanzar: fallos de MD y de arranque con su motivo', async () => {
    const { doc, llamadas } = montar({ noUsuarios: ['2'] });
    await apuntar('1');
    await apuntar('2');
    servicio._usarDependencias({
        dialogos: {
            buscar: async () => ({ id: 'ceremonia' }),
            activo: () => false,
            iniciar: async (_d, user) => { llamadas.iniciar.push(user.id); return { success: false, error: 'Límite alcanzado' }; },
            limpiarMarca: async () => {}
        }
    });
    const r = await servicio.lanzar('apertura');
    assert.equal(r.fallos, 2);
    const por = Object.fromEntries(doc().participantes.map(p => [p.userId, p]));
    assert.equal(por['2'].motivo, 'no se pudo abrir su MD');
    assert.equal(por['1'].motivo, 'el diálogo no arrancó: Límite alcanzado');
});

test('lanzar: doble lanzamiento solo envía una vez', async () => {
    const { llamadas } = montar();
    await apuntar('1');
    await apuntar('2');
    const [a, b] = await Promise.all([servicio.lanzar('apertura'), servicio.lanzar('apertura')]);
    const resultados = [a, b];
    assert.equal(resultados.filter(r => r.ok).length, 1);
    assert.equal(resultados.find(r => !r.ok).error, 'Ya se lanzó.');
    assert.equal(llamadas.iniciar.length, 2);
});

test('lanzar: sin diálogo', async () => {
    montar({ dialogoId: null });
    await apuntar('1');
    const r = await servicio.lanzar('apertura');
    assert.deepEqual([r.ok, r.error], [false, 'Falta elegir el diálogo.']);
});

test('lanzar: sin apuntados', async () => {
    montar();
    const r = await servicio.lanzar('apertura');
    assert.deepEqual([r.ok, r.error], [false, 'No hay nadie apuntado.']);
});

/* ── marcarTerminado ── */

test('marcarTerminado: pasa de enviado a terminado y solo registra una vez', async () => {
    const { doc } = montar();
    await apuntar('1');
    await servicio.lanzar('apertura');
    await servicio.marcarTerminado('apertura', '1');
    assert.equal(doc().participantes[0].estado, 'terminado');
    const entradas = doc().log.length;
    assert.equal(doc().log.at(-1).tipo, 'terminado');
    await servicio.marcarTerminado('apertura', '1');
    assert.equal(doc().log.length, entradas);
});

/* ── reiniciar ── */

test('reiniciar en Navi: abre, vacía y limpia la marca de los participantes', async () => {
    const { doc, llamadas } = montar();
    await apuntar('1');
    await apuntar('2');
    await servicio.lanzar('apertura');
    const r = await servicio.reiniciar('apertura');
    assert.equal(r.ok, true);
    assert.equal(doc().estado, 'abierto');
    assert.deepEqual(doc().participantes, []);
    assert.equal(doc().lanzadoEn, null);
    assert.deepEqual(llamadas.limpiar, [{ charIds: ['c1', 'c2'], dialogoId: doc().dialogoId }]);
    assert.ok(doc().log.some(l => l.tipo === 'reinicio'));
});

test('reiniciar en producción lanzado: no deja', async () => {
    const { doc } = montar({ produccion: true });
    await apuntar('1');
    await servicio.lanzar('apertura');
    const r = await servicio.reiniciar('apertura');
    assert.deepEqual([r.ok, r.error], [false, 'En Shuciika solo se puede reiniciar antes de lanzar.']);
    assert.equal(doc().estado, 'lanzado');
});

/* ── log ── */

test('log: con 505 entradas deja 500', async () => {
    const { doc } = montar();
    await servicio.obtener('apertura');
    for (let i = 0; i < 505; i++) await servicio.log('apertura', 'prueba', `n${i}`);
    assert.equal(doc().log.length, 500);
    assert.equal(doc().log.at(-1).texto, 'n504');
});

/* ── alTerminarDialogo ── */

const esperarMicrotareas = () => new Promise(r => setImmediate(r));

test('alTerminarDialogo: pasa a terminado a quien estaba enviado', async () => {
    const { doc } = montar();
    await apuntar('1');
    await servicio.lanzar('apertura');
    servicio.alTerminarDialogo({ eventoGrupal: 'apertura' }, '1');
    await esperarMicrotareas();
    assert.equal(doc().participantes[0].estado, 'terminado');
});

test('alTerminarDialogo: sin eventoGrupal no toca la colección', async () => {
    const { col } = montar();
    let llamadas = 0;
    const original = col.updateOne;
    col.updateOne = async (...args) => { llamadas++; return original(...args); };
    servicio.alTerminarDialogo({}, '1');
    servicio.alTerminarDialogo(undefined, '1');
    await esperarMicrotareas();
    assert.equal(llamadas, 0);
});

test('alTerminarDialogo: quien está en fallo no cambia', async () => {
    const { doc } = montar({ personajes: { 1: null } });
    await apuntar('1');
    await servicio.lanzar('apertura');
    assert.equal(doc().participantes[0].estado, 'fallo');
    const logAntes = doc().log.length;
    servicio.alTerminarDialogo({ eventoGrupal: 'apertura' }, '1');
    await esperarMicrotareas();
    assert.equal(doc().participantes[0].estado, 'fallo');
    assert.equal(doc().log.length, logAntes);
});

test('alTerminarDialogo: si marcarTerminado rechaza, no lanza ni deja rechazos sin capturar', async () => {
    const { col } = montar();
    const errores = [];
    const original = console.error;
    console.error = (...args) => errores.push(args);
    col.updateOne = async () => { throw new Error('base caída'); };
    const sinCapturar = [];
    const alRechazar = (err) => sinCapturar.push(err);
    process.on('unhandledRejection', alRechazar);
    try {
        assert.doesNotThrow(() => servicio.alTerminarDialogo({ eventoGrupal: 'apertura' }, '1'));
        await esperarMicrotareas();
        await esperarMicrotareas();
    } finally {
        console.error = original;
        process.off('unhandledRejection', alRechazar);
    }
    assert.equal(sinCapturar.length, 0);
    assert.equal(errores.length, 1);
    assert.match(String(errores[0][0]), /EventoGrupal/);
});

/* ── lanzar: errores inesperados dentro de la tanda ── */

test('lanzar: si personajeActivo lanza, esa persona queda en fallo con error interno', async () => {
    const { doc } = montar();
    await apuntar('1');
    await apuntar('2');
    servicio._usarDependencias({
        personajeActivo: async (userId) => {
            if (userId === '1') throw new Error('base caída');
            return { _id: `c${userId}`, Nombre: `PJ${userId}` };
        }
    });
    const r = await servicio.lanzar('apertura');
    assert.equal(r.enviados, 1);
    assert.equal(r.fallos, 1);
    const por = Object.fromEntries(doc().participantes.map(p => [p.userId, p]));
    assert.equal(por['1'].estado, 'fallo');
    assert.match(por['1'].motivo, /^error interno/);
    assert.equal(por['2'].estado, 'enviado');
});

test('lanzar: si guardar "enviado" falla no se inicia el diálogo y queda en fallo con error interno', async () => {
    const { col, doc, llamadas } = montar();
    await apuntar('1');
    const original = col.updateOne;
    col.updateOne = async (filtro, update, op) => {
        if (update.$set?.['participantes.$.estado'] === 'enviado') throw new Error('se cayó');
        return original(filtro, update, op);
    };
    const r = await servicio.lanzar('apertura');
    assert.equal(llamadas.iniciar.length, 0);
    assert.equal(r.enviados, 0);
    assert.equal(r.fallos, 1);
    assert.equal(doc().participantes[0].estado, 'fallo');
    assert.match(doc().participantes[0].motivo, /^error interno: se cayó/);
});

test('lanzar: un diálogo sin botones que termina dentro de iniciar() acaba en terminado', async () => {
    const { doc } = montar();
    await apuntar('1');
    servicio._usarDependencias({
        dialogos: {
            buscar: async () => ({ id: 'ceremonia' }),
            activo: () => false,
            limpiarMarca: async () => {},
            iniciar: async (dialogoId, user) => {
                servicio.alTerminarDialogo({ eventoGrupal: 'apertura' }, user.id);
                await esperarMicrotareas();
                await esperarMicrotareas();
                return true;
            }
        }
    });
    const r = await servicio.lanzar('apertura');
    assert.equal(r.enviados, 1);
    assert.equal(doc().participantes[0].estado, 'terminado');
    const entrada = doc().log.find(l => l.tipo === 'terminado');
    assert.equal(entrada.nombre, 'PJ1');
});

test('lanzar: si iniciar devuelve fallo, "enviado" se sobrescribe a fallo', async () => {
    const { doc } = montar();
    await apuntar('1');
    servicio._usarDependencias({
        dialogos: {
            buscar: async () => ({ id: 'ceremonia' }),
            activo: () => false,
            limpiarMarca: async () => {},
            iniciar: async () => ({ success: false, error: 'boom' })
        }
    });
    const r = await servicio.lanzar('apertura');
    assert.equal(r.fallos, 1);
    assert.equal(doc().participantes[0].estado, 'fallo');
});
