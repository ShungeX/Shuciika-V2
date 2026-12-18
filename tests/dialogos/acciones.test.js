const test = require('node:test');
const assert = require('node:assert/strict');
const { compilarGrafo, esPasoDeControl } = require('../../functions/dialogoGrafo');

// Sustituir los módulos antes de cargar el singleton evita iniciar el bot o Mongo.
function simular(ruta, exports) {
    const id = require.resolve(ruta);
    const anterior = require.cache[id];
    require.cache[id] = { id, exports, loaded: true };
    test.after(() => {
        if (anterior) require.cache[id] = anterior;
        else delete require.cache[id];
    });
}

let registro;
const objeto = { ID: 983, Nombre: 'Llave', Tipo: ['Objeto'] };
simular('../../bot', {});
simular('../../functions/eventosManager', {
    alTerminarDialogo: (contexto, id) => registro.push(['evento', id])
});
simular('../../Server', {
    db: () => ({
        collection: nombre => ({
            async findOne(filtro) {
                if (nombre === 'Personajes') return { _id: filtro._id, economia: { Inventario: [
                    { Region: 'OTRA', ID: 983, Cantidad: 6 }
                ] } };
                if (nombre === 'Objetos_globales' && filtro._id === 'TOB-01') return { _id: 'TOB-01', Objetos: [objeto] };
                return null;
            },
            aggregate: () => ({ toArray: async () => [{ _id: 'TOB-01', Objetos: objeto }] }),
            async updateOne(filtro, cambio) {
                const pila = filtro['economia.Inventario']?.$elemMatch;
                if (pila) {
                    assert.equal(pila.Region, 'TOB-01');
                    return { matchedCount: 0 };
                }
                await new Promise(resolve => setImmediate(resolve));
                const datos = cambio.$push['economia.Inventario'];
                registro.push(['objeto', filtro._id, datos.Region, datos.ID, datos.Cantidad]);
                return { matchedCount: 1 };
            }
        })
    })
});
simular('../../functions/Duelo/hechizos/adquisicion', {
    async darHechizo(personaje, id) {
        registro.push(['hechizo', personaje, id]);
        return { ok: true, hechizo: { Nombre: 'Luz' } };
    }
});
simular('../../handlers/CMDHandler/Rol/Personajes/Perfil', {
    obtenerBannerPerfil: async () => null,
    obtenerApoyoPerfil: async () => null,
    construirPerfilV2: personaje => [{ type: 10, content: personaje.Nombre }]
});

// Roles de Discord: se registra la llamada y se devuelve la lista resultante
let rolesActuales = [];
simular('../../functions/dialogoRoles', {
    rolesDelMiembro: async () => rolesActuales.slice(),
    async cambiarRol(user, rolId, dar) {
        registro.push([dar ? 'dar_rol' : 'quitar_rol', user.id, rolId]);
        rolesActuales = dar ? [...new Set([...rolesActuales, rolId])] : rolesActuales.filter(r => r !== rolId);
        return { ok: true, roles: rolesActuales.slice() };
    }
});

const motor = require('../../functions/dialogoManager');
const { ejecutarAccionDialogo, marcarPasoResuelto } = require('../../interaction/dialogoAcciones');

const inicio = { id: 'inicio', type: 'inicio' };
const premio = { id: 'premio', type: 'accion', data: { actionType: 'item', actionParam: 'TOB-01_983', cantidad: 2 } };
const hechizo = { id: 'luz', type: 'accion', data: { actionType: 'dar_hechizo', actionParam: 'luz' } };
const pregunta = { id: 'pregunta', type: 'mensaje', data: { paso: {
    content: '¿Seguimos?', esperarRespuesta: true, components: [{ type: 'BUTTON', label: 'Continuar' }]
} } };
const conectar = (source, target, sourceHandle = 'salida') => ({ source, target, sourceHandle });

function historia() {
    return { grafo: {
        nodes: [inicio, { id: 'voz', type: 'mensaje', data: { paso: { content: 'Hola' } } }, premio, hechizo, pregunta],
        edges: [conectar('inicio', 'voz'), conectar('voz', 'premio'), conectar('premio', 'luz'),
            conectar('luz', 'pregunta'), conectar('pregunta', 'premio', 'btn:0')]
    } };
}

function preparar(t, doc) {
    registro = [];
    const enviar = async mensaje => registro.push(['md', mensaje.components]);
    const user = { id: 'jugador', createDM: async () => ({ send: enviar }), send: enviar };
    const userData = { dialogueId: 'prueba', currentStep: 0, charDoc: { _id: 42, Nombre: 'Sol' }, context: {}, savedMessages: {} };
    motor.dbDialogues.set(userData.dialogueId, doc);
    motor.activeDialogues.set(user.id, userData);
    t.after(() => {
        motor.dbDialogues.delete(userData.dialogueId);
        motor.activeDialogues.delete(user.id);
        clearTimeout(userData.skipTimeout);
    });
    t.mock.method(motor, 'sistemaDe', () => ({}));
    t.mock.method(motor, 'persistirVinculos', async () => ({}));
    t.mock.method(motor, 'recordDialogueCompletion', async (id, dialogo, paso, fin) => registro.push(['fin', id, dialogo, fin]));
    // Si se pierde la referencia al personaje del diálogo, el activo será otro.
    t.mock.method(motor, 'obtenerPersonajeActivo', async (_, id) => ({ _id: id ?? 99 }));
    t.mock.method(motor, 'sendEditMessage', async paso => registro.push(['mensaje', paso.content]));
    return { user, userData };
}

test('compila acciones encadenadas sin mensaje, componentes ni espera', () => {
    const pasos = compilarGrafo(historia());
    assert.equal(pasos.length, 4);
    const [, entrega, aprender, destino] = pasos;
    for (const paso of [entrega, aprender]) {
        assert.equal(paso.control, 'accion');
        assert.ok(esPasoDeControl(paso));
        assert.equal(paso.delay, undefined);
        assert.equal(paso.components, undefined);
    }
    assert.equal(entrega.actionType, 'item');
    assert.equal(entrega.actionParam, 'TOB-01_983');
    assert.equal(entrega.cantidad, 2);
    assert.equal(entrega.nextStep, aprender.step);
    assert.equal(aprender.nextStep, destino.step);
    assert.equal(destino.components[0].actionType, 'jump');
    assert.equal(destino.components[0].actionParam, String(entrega.step));
});

test('la compilación descarta cantidades inválidas y acciones no permitidas', () => {
    for (const datos of [{ cantidad: -1 }, { cantidad: 1.5 }, { actionParam: 'sin_id' }, { actionType: 'jump' }]) {
        const doc = historia();
        doc.grafo.nodes[2] = { ...premio, data: { ...premio.data, ...datos } };
        const paso = compilarGrafo(doc)[1];
        assert.equal(paso.actionType, undefined);
        assert.equal(paso.nextStep, 2);
    }
});

test('sin interacción entrega al personaje del diálogo antes del siguiente mensaje', async t => {
    const { user, userData } = preparar(t, historia());
    await motor.processNextStep(null, user);
    assert.deepEqual(registro, [
        ['mensaje', 'Hola'], ['objeto', 42, 'TOB-01', 983, 2], ['hechizo', 42, 'luz'], ['mensaje', '¿Seguimos?']
    ]);
    assert.equal(userData.currentStep, 3);
    assert.equal(userData.skipTimeout, undefined);
});

test('un botón puede volver a la acción sin duplicar los premios de esta ejecución', async t => {
    const doc = historia();
    const { user, userData } = preparar(t, doc);
    const boton = compilarGrafo(doc)[3].components[0];
    const interaction = { user, deferUpdate: async () => {} };
    await motor.processNextStep(null, user);
    assert.ok(marcarPasoResuelto(user.id, userData));
    await ejecutarAccionDialogo({ interaction, userData, accion: boton.actionType, param: boton.actionParam });
    assert.deepEqual(registro, [
        ['mensaje', 'Hola'], ['objeto', 42, 'TOB-01', 983, 2], ['hechizo', 42, 'luz'],
        ['mensaje', '¿Seguimos?'], ['mensaje', '¿Seguimos?']
    ]);
});

test('un botón anterior no otorga objetos ni consume la respuesta pendiente', async t => {
    const { user, userData } = preparar(t, historia());
    const boton = require('../../interaction/buttons/Rol/dialogue_act');
    userData.currentStep = 3;
    userData.stepResolved = false;
    userData.stepMessageId = 'vigente';
    const reply = t.mock.fn(async () => {});
    for (const id of ['anterior', 'vigente']) {
        await boton.ejecutar({ interaction: { user, message: { id }, reply }, componentData: { extras: ['item', 'TOB-01', '983'] } });
    }
    assert.equal(reply.mock.callCount(), 2);
    assert.equal(userData.stepResolved, false);
    assert.deepEqual(registro, []);
});

test('la cantidad respeta el máximo de la región seleccionada', async t => {
    const contexto = preparar(t, historia());
    objeto.max_inventario = 2;
    t.after(() => { delete objeto.max_inventario; });
    const resultado = await motor.handleDarItem('TOB-01_983', { ...contexto, cantidad: 4 });
    assert.ok(resultado.recortado);
    assert.deepEqual(registro, [['objeto', 42, 'TOB-01', 983, 2]]);
});

test('la etiqueta de texto conserva la cantidad por defecto e ignora objetos inexistentes', async t => {
    const contexto = preparar(t, historia());
    const texto = await motor.parseTextAsync('Hola{dar_item:TOB-01_983}{dar_item:TOB-01_999}', contexto);
    assert.equal(texto, 'Hola');
    assert.deepEqual(registro, [['objeto', 42, 'TOB-01', 983, 1]]);
});

test('perfil envía un MD y avanza sin exigir una interacción', async t => {
    const perfil = { id: 'perfil', type: 'accion', data: { actionType: 'perfil' } };
    const { user } = preparar(t, { grafo: {
        nodes: [inicio, perfil, pregunta],
        edges: [conectar('inicio', 'perfil'), conectar('perfil', 'pregunta')]
    } });
    await motor.processNextStep(null, user);
    assert.deepEqual(registro, [['md', [{ type: 10, content: 'Sol' }]], ['mensaje', '¿Seguimos?']]);
});

test('abre el inventario, borra ese mismo MD y continúa con el mensaje', async t => {
    const abrir = { id: 'abrir', type: 'accion', data: { actionType: 'inventory' } };
    const cerrar = { id: 'cerrar', type: 'accion', data: { actionType: 'close_inventory' } };
    const { user, userData } = preparar(t, { grafo: {
        nodes: [inicio, abrir, cerrar, pregunta],
        edges: [conectar('inicio', 'abrir'), conectar('abrir', 'cerrar'), conectar('cerrar', 'pregunta')]
    } });
    user.createDM = async () => ({
        async send({ embeds }) {
            registro.push(['inventario', embeds.length]);
            return { id: 'md-1' };
        },
        messages: { fetch: async id => ({ delete: async () => registro.push(['borrar', id]) }) }
    });
    await motor.processNextStep(null, user);
    assert.deepEqual(registro, [['inventario', 1], ['borrar', 'md-1'], ['mensaje', '¿Seguimos?']]);
    assert.equal(userData.savedMessages.inventory_ref, undefined);
});

test('Condición → Acción → Fin entrega y registra el final sin enviar mensajes', async t => {
    const condicion = { id: 'si', type: 'condicion', data: {
        condicion: { tipo: 'cond', variable: 'acceso', operador: '=', valor: true }
    } };
    const { user, userData } = preparar(t, { variables: [{ name: 'acceso', type: 'boolean' }], grafo: {
        nodes: [inicio, condicion, premio, { id: 'fin', type: 'fin' }],
        edges: [conectar('inicio', 'si'), conectar('si', 'premio', 'si'), conectar('premio', 'fin')]
    } });
    userData.context.acceso = true;
    await motor.processNextStep(null, user);
    assert.deepEqual(registro, [
        ['objeto', 42, 'TOB-01', 983, 2], ['fin', user.id, 'prueba', true], ['evento', user.id]
    ]);
    assert.equal(userData.finHook, null);
    assert.ok(!motor.activeDialogues.has(user.id));
});

test('corta el ciclo Acción → Variable → Acción sin volver a entregar el premio', async t => {
    const { user } = preparar(t, { grafo: {
        nodes: [inicio, premio, { id: 'v', type: 'variable' }],
        edges: [conectar('inicio', 'premio'), conectar('premio', 'v'), conectar('v', 'premio')]
    } });
    const ejecutar = t.mock.method(motor, 'ejecutarAccionAutomatica');
    t.mock.method(console, 'error', () => {});
    await motor.processNextStep(null, user);
    assert.equal(ejecutar.mock.callCount(), 1);
    assert.deepEqual(registro.filter(r => r[0] === 'objeto'), [['objeto', 42, 'TOB-01', 983, 2]]);
    assert.ok(!motor.activeDialogues.has(user.id));
});

/* ── Aleatorio, roles y variables del sistema nuevas ── */

const { evaluarCondicion } = require('../../functions/dialogoCondiciones');
const { sanearAccion } = require('../../functions/dialogoGrafo');
const ROL = '1583361434467958804';

function azar(...tiradas) {
    return () => tiradas.shift();
}

test('Aleatorio compila una salida por opción con su peso', () => {
    const pasos = compilarGrafo({ grafo: {
        nodes: [inicio, { id: 'dado', type: 'aleatorio', data: { opciones: [{ peso: 3 }, { peso: 500 }, { peso: 'x' }], noRepetir: true } },
            { id: 'a', type: 'mensaje', data: { paso: { content: 'A' } } }, { id: 'b', type: 'mensaje', data: { paso: { content: 'B' } } }],
        edges: [conectar('inicio', 'dado'), conectar('dado', 'a', 'op:0'), conectar('dado', 'b', 'op:1')]
    } });
    const [dado] = pasos;
    assert.equal(dado.control, 'aleatorio');
    assert.ok(esPasoDeControl(dado));
    assert.equal(dado.noRepetir, true);
    assert.deepEqual(dado.opciones.map(o => o.peso), [3, 100, 1]);
    assert.equal(pasos[dado.opciones[0].step].content, 'A');
    assert.equal(pasos[dado.opciones[1].step].content, 'B');
    // Opción sin conexión: termina el diálogo
    assert.equal(dado.opciones[2].step, pasos.length);
});

test('un Aleatorio con menos de dos opciones se compila como Fin', () => {
    const [paso] = compilarGrafo({ grafo: {
        nodes: [inicio, { id: 'dado', type: 'aleatorio', data: { opciones: [{ peso: 1 }] } }],
        edges: [conectar('inicio', 'dado')]
    } });
    assert.equal(paso.control, 'fin');
});

test('elegirOpcionAleatoria respeta los pesos y la opción excluida', () => {
    const opciones = [{ peso: 1 }, { peso: 3 }];
    assert.equal(motor.elegirOpcionAleatoria(opciones, undefined, () => 0.2), 0);
    assert.equal(motor.elegirOpcionAleatoria(opciones, undefined, () => 0.3), 1);
    assert.equal(motor.elegirOpcionAleatoria(opciones, 1, () => 0.99), 0);
    assert.equal(motor.elegirOpcionAleatoria(opciones, 0, () => 0), 1);
});

test('«no repetir» evita la última opción del mismo personaje', async t => {
    const doc = { grafo: {
        nodes: [inicio, { id: 'dado', type: 'aleatorio', data: { opciones: [{ peso: 1 }, { peso: 1 }], noRepetir: true } },
            { id: 'a', type: 'mensaje', data: { paso: { content: 'A' } } }, { id: 'b', type: 'mensaje', data: { paso: { content: 'B' } } }],
        edges: [conectar('inicio', 'dado'), conectar('dado', 'a', 'op:0'), conectar('dado', 'b', 'op:1')]
    } };
    t.mock.method(Math, 'random', azar(0, 0));
    const primero = preparar(t, doc);
    await motor.processNextStep(null, primero.user);
    motor.activeDialogues.set(primero.user.id, { ...primero.userData, currentStep: 0 });
    await motor.processNextStep(null, primero.user);
    assert.deepEqual(registro.filter(r => r[0] === 'mensaje'), [['mensaje', 'A'], ['mensaje', 'B']]);
});

test('Dar rol y Quitar rol solo aceptan un ID de rol', () => {
    assert.deepEqual(sanearAccion({ actionType: 'dar_rol', actionParam: ROL }), { actionType: 'dar_rol', actionParam: ROL });
    assert.deepEqual(sanearAccion({ actionType: 'quitar_rol', actionParam: ` ${ROL} ` }), { actionType: 'quitar_rol', actionParam: ROL });
    assert.equal(sanearAccion({ actionType: 'dar_rol', actionParam: 'Admin' }), null);
    assert.equal(sanearAccion({ actionType: 'dar_rol', actionParam: '' }), null);
});

test('condición de $rol: «=» tiene el rol y «!=» no lo tiene', () => {
    const tiene = { tipo: 'cond', variable: '$rol', operador: '=', valor: ROL };
    const noTiene = { ...tiene, operador: '!=' };
    assert.equal(evaluarCondicion(tiene, { $rol: [ROL] }), true);
    assert.equal(evaluarCondicion(tiene, { $rol: [] }), false);
    assert.equal(evaluarCondicion(noTiene, { $rol: [] }), true);
    assert.equal(evaluarCondicion({ ...tiene, valor: '' }, { $rol: [ROL] }), false);
    assert.equal(evaluarCondicion({ ...tiene, operador: '>' }, { $rol: [ROL] }), false);
});

test('$veces_completado cuenta las veces que el personaje terminó este diálogo', () => {
    const sistema = motor.sistemaDe({
        dialogueId: 'aibo', rolesMiembro: [ROL],
        charDoc: { estado: { eventosDialogos: [{ ID: 'otro', repetido: 5 }, { ID: 'aibo', repetido: 2 }] } }
    });
    assert.equal(sistema.$veces_completado, 2);
    assert.deepEqual(sistema.$rol, [ROL]);
    assert.equal(motor.sistemaDe({ dialogueId: 'nuevo', charDoc: {} }).$veces_completado, 0);
});

test('Condición $rol → Quitar rol: devolver la credencial cambia la rama siguiente', async t => {
    const tieneCredencial = { id: 'cred', type: 'condicion', data: {
        condicion: { tipo: 'cond', variable: '$rol', operador: '=', valor: ROL }
    } };
    const doc = { grafo: {
        nodes: [inicio, tieneCredencial,
            { id: 'quitar', type: 'accion', data: { actionType: 'quitar_rol', actionParam: ROL } },
            { id: 'dar', type: 'accion', data: { actionType: 'dar_rol', actionParam: ROL } },
            { id: 'adios', type: 'mensaje', data: { paso: { content: 'Gracias por devolverla' } } },
            { id: 'hola', type: 'mensaje', data: { paso: { content: 'Toma tu credencial' } } }],
        edges: [conectar('inicio', 'cred'), conectar('cred', 'quitar', 'si'), conectar('cred', 'dar', 'no'),
            conectar('quitar', 'adios'), conectar('dar', 'hola')]
    } };
    rolesActuales = [ROL];
    const { user, userData } = preparar(t, doc);
    // sistemaDe real: preparar() lo sustituye por {}
    t.mock.method(motor, 'sistemaDe', u => Object.getPrototypeOf(motor).sistemaDe.call(motor, u));
    userData.rolesMiembro = [ROL];
    await motor.processNextStep(null, user);
    assert.deepEqual(registro.filter(r => r[0] !== 'fin' && r[0] !== 'evento'),
        [['quitar_rol', user.id, ROL], ['mensaje', 'Gracias por devolverla']]);
    assert.deepEqual(userData.rolesMiembro, []);
});

test('Quitar objeto acepta cantidad o «todas», con la misma clave que Entregar', () => {
    assert.deepEqual(sanearAccion({ actionType: 'quitar_item', actionParam: 'SKY-02_483', cantidad: 2 }),
        { actionType: 'quitar_item', actionParam: 'SKY-02_483', cantidad: 2 });
    assert.deepEqual(sanearAccion({ actionType: 'quitar_item', actionParam: 'SKY-02_483', cantidad: 'x', todas: true }),
        { actionType: 'quitar_item', actionParam: 'SKY-02_483', cantidad: 1, todas: true });
    assert.equal(sanearAccion({ actionType: 'quitar_item', actionParam: 'SKY-02_483', cantidad: 0 }), null);
    assert.equal(sanearAccion({ actionType: 'quitar_item', actionParam: 'sin_clave' }), null);
    // «todas» solo existe para quitar
    assert.equal(sanearAccion({ actionType: 'item', actionParam: 'SKY-02_483', todas: true }).todas, undefined);
});

// ── Destino por ramas: MD o efímero ───────────────────────────────────────────

/** Interacción falsa: registra lo que se responde y falla como Discord con un efímero descartado. */
function interaccionFalsa(id, user, { descartados = new Set(), message } = {}) {
    let n = 0;
    const fallar = mid => { if (descartados.has(mid)) throw Object.assign(new Error('Unknown Message'), { code: 10008 }); };
    return {
        id, user, guildId: 'servidor', replied: false, deferred: false, message,
        async deferReply() { this.deferred = true; },
        async reply(o) { this.replied = true; registro.push(['reply', id, o.content, o.flags]); },
        async fetchReply() { return { id: `${id}-original` }; },
        async editReply(o) {
            const mid = this.message?.id ?? `${id}-original`;
            fallar(mid);
            registro.push(['editReply', id, o.content]);
            return { id: mid };
        },
        async followUp(o) { registro.push(['followUp', id, o.content, o.flags]); return { id: `${id}-f${++n}` }; },
        async deleteReply() { registro.push(['deleteReply', id]); },
        webhook: {
            async editMessage(mid, o) { fallar(mid); registro.push(['editMessage', id, mid, o.content]); return { id: mid }; },
            async deleteMessage(mid) { registro.push(['deleteMessage', id, mid]); }
        }
    };
}

function prepararDestinos(t, doc) {
    const { user, userData } = preparar(t, doc);
    motor.sendEditMessage.mock.restore();
    t.mock.method(motor, 'buildMessageOptions', async paso => ({ content: paso.content }));
    t.mock.method(motor, 'parseTextAsync', async texto => texto);
    let n = 0;
    const md = {
        id: 'canal-md',
        async send(o) { const mid = `md-${++n}`; registro.push(['md', mid, o.content]); return { id: mid }; },
        messages: { fetch: async mid => {
            assert.ok(mid, 'nunca se busca un mensaje sin ID');
            return { content: '', edit: async o => registro.push(['md-edit', mid, o.content]) };
        } }
    };
    user.createDM = async () => md;
    userData.messageIds = [];
    userData.targetObj = 'MD';
    userData.usaDestinos = true;
    return { user, userData };
}

const msj = (id, content, action) => ({ id, type: 'mensaje', data: { paso: { content, action } } });
const destino = (id, valor) => ({ id, type: 'destino', data: { destino: valor } });

test('Destino compila a un control y solo admite md o efímero', () => {
    const pasos = compilarGrafo({ grafo: {
        nodes: [inicio, destino('d', 'efimero'), destino('d2', 'raro'), msj('m', 'Hola')],
        edges: [conectar('inicio', 'd'), conectar('d', 'd2'), conectar('d2', 'm')]
    } });
    assert.deepEqual(pasos[0], { step: 0, control: 'destino', destino: 'efimero', nextStep: 1 });
    assert.equal(pasos[1].destino, 'md');
    assert.ok(esPasoDeControl(pasos[0]));
});

test('rama efímera ocupa la respuesta en espera, edita con su token y luego pasa a MD con aviso', async t => {
    const { user, userData } = prepararDestinos(t, { grafo: {
        nodes: [inicio, destino('d1', 'efimero'),
            msj('m1', 'Uno', { type: 'send', guardar: 'main' }),
            msj('m2', 'Dos', { type: 'edit', target: 'main' }),
            destino('d2', 'md'),
            msj('m3', 'Tres', { type: 'edit', target: 'main' }),
            msj('m4', 'Cuatro', { type: 'edit', target: 'main' })],
        edges: [conectar('inicio', 'd1'), conectar('d1', 'm1'), conectar('m1', 'm2'), conectar('m2', 'd2'),
            conectar('d2', 'm3'), conectar('m3', 'm4')]
    } });
    const inter = interaccionFalsa('i1', user);
    inter.deferred = true;
    userData.respuestaPendiente = 'i1';

    await motor.processNextStep(inter, user);
    const sinFin = registro.filter(r => r[0] !== 'fin' && r[0] !== 'evento');
    assert.deepEqual(sinFin.slice(0, 2), [['editReply', 'i1', 'Uno'], ['editReply', 'i1', 'Dos']]);
    // Aviso de MD en efímero (64 = Ephemeral) y el «edit» de main, que era efímero, se manda nuevo en el MD
    assert.equal(sinFin[2][0], 'followUp');
    assert.match(sinFin[2][2], /Revisa tus mensajes directos/);
    assert.equal(sinFin[2][3] & 64, 64);
    assert.deepEqual(sinFin.slice(3), [['md', 'md-1', 'Tres'], ['md-edit', 'md-1', 'Cuatro']]);
});

test('si el jugador descartó el efímero, se vuelve a mandar como efímero', async t => {
    const { user, userData } = prepararDestinos(t, { grafo: { nodes: [inicio], edges: [] } });
    userData.targetObj = 'Efimero';
    const descartados = new Set(['viejo']);
    const creadora = interaccionFalsa('i0', user, { descartados });
    userData.efimeros = new Map([['viejo', { interaccion: creadora, original: false }]]);
    userData.savedMessages.main = 'viejo';
    const inter = interaccionFalsa('i2', user, { descartados });
    inter.deferred = true;

    const m = await motor.sendEditMessage({ content: 'Otra vez', action: { type: 'edit', target: 'main' } }, inter, userData, 0, user);
    assert.deepEqual(registro, [['followUp', 'i2', 'Otra vez', 64]]);
    assert.equal(userData.savedMessages.main, m.id);
    assert.ok(userData.efimeros.has(m.id) && !userData.efimeros.has('viejo'));
});

test('editar un mensaje que nadie guardó lo manda nuevo en el MD, no en el canal', async t => {
    const { user, userData } = prepararDestinos(t, { grafo: { nodes: [inicio], edges: [] } });
    userData.usaDestinos = false;
    const inter = interaccionFalsa('i3', user);
    inter.deferred = true;
    await motor.sendEditMessage({ content: 'A', action: { type: 'edit', target: 'main_two' } }, inter, userData, 0, user);
    await motor.sendEditMessage({ content: 'B', action: { type: 'edit', target: 'main_two' } }, inter, userData, 0, user);
    assert.deepEqual(registro, [['md', 'md-1', 'A'], ['md-edit', 'md-1', 'B']]);
});
