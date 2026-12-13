// functions/eventosManager.js
// Servicio de los eventos grupales (el primero: la ceremonia de apertura).
// Las reglas sin estado viven en EventosGrupales/nucleo.js; aquí está lo que toca
// Mongo y Discord. Todo llega inyectado (ver _usarDependencias) para poder probarlo.
// Documento: Server_db.eventos_grupales, _id "<eventoId>:<entorno>".

const nucleo = require('./EventosGrupales/nucleo');
const { enTandas } = require('./Apertura/tandas');

const GUILD_ID = "716342375303217285";
const RE_ID = /^\d{17,20}$/;
const CONTADOR_MS = 10 * 1000;

const EVENTOS = { apertura: { mensajeArchivo: "ceremonia_apertura", dialogoId: "primer_despertar" } };

const deps = {
    coleccion: null,
    entorno: null,
    ahora: () => Math.floor(Date.now() / 1000),
    personajeActivo: null,
    dialogos: null,
    usuarios: null,
    mensajes: null
};

const contadoresPendientes = new Map();

/** Arma las dependencias reales. Se llama una vez desde bot.js. */
function iniciar(client, clientdb) {
    const dialogoManager = require('./dialogoManager');
    const { obtenerComponentesDeEvento, enviarEventoMensaje, limpiarParaEnvio } = require('./eventosMensaje');
    const { MessageFlags } = require('discord.js');

    Object.assign(deps, {
        coleccion: clientdb.db("Server_db").collection("eventos_grupales"),
        entorno: require('../config/entorno'),
        personajeActivo: (userId) => dialogoManager.obtenerPersonajeActivo(userId),
        dialogos: {
            buscar: async (dialogoId) => {
                const enCache = dialogoManager.obtenerDialogoPorId("events", dialogoId);
                if (enCache) return enCache;
                return clientdb.db("Rol_db").collection("Dialogos").findOne({
                    $or: [{ _id: dialogoId }, { id: dialogoId }, { _id: String(dialogoId) }]
                });
            },
            activo: (userId) => dialogoManager.activeDialogues.has(userId),
            iniciar: (dialogoId, user, opciones) => dialogoManager.startDialogue("events", dialogoId, null, user, opciones),
            limpiarMarca: (charIds, dialogoId) => clientdb.db("Rol_db").collection("Personajes").updateMany(
                { _id: { $in: charIds } },
                { $pull: { "estado.eventosDialogos": { ID: dialogoId } } }
            )
        },
        usuarios: { obtener: (userId) => client.users.fetch(userId) },
        mensajes: {
            componentes: (archivo) => obtenerComponentesDeEvento(archivo),
            enviar: (canalId, components) => enviarEventoMensaje(client, GUILD_ID, { canalId, components }),
            editar: async (mensaje, components) => {
                const canal = await client.channels.fetch(mensaje.canalId);
                const original = await canal.messages.fetch(mensaje.mensajeId);
                await original.edit({ components: limpiarParaEnvio(components), flags: MessageFlags.IsComponentsV2 });
            },
            probarMD: async (userId) => {
                try {
                    const user = await client.users.fetch(userId);
                    const md = await user.createDM();
                    const m = await md.send({ content: "-# Verificación de mensajes al MD... (Se borra automaticamente en unos segundos)" });
                    setTimeout(() => m.delete().catch(() => {}), 3000);
                    return true;
                } catch (err) {
                    console.error("[EventoGrupal] No se pudo mandar el MD de prueba:", err.message);
                    return false;
                }
            }
        }
    });
}

/** Solo para pruebas: reemplaza cualquier subconjunto de dependencias. */
function _usarDependencias(nuevas = {}) {
    Object.assign(deps, nuevas);
}

function coleccion() {
    if (!deps.coleccion) {
        const err = new Error("eventosManager no está iniciado.");
        err.code = "EVENTOS_SIN_INICIAR";
        throw err;
    }
    return deps.coleccion;
}

const idDe = (eventoId) => nucleo.idDoc(eventoId, deps.entorno.nombre);

async function obtener(eventoId = "apertura") {
    const col = coleccion();
    const _id = idDe(eventoId);
    await col.updateOne(
        { _id },
        { $setOnInsert: nucleo.docNuevo(eventoId, deps.entorno.nombre, { mensajeArchivo: EVENTOS[eventoId]?.mensajeArchivo ?? null, dialogoId: EVENTOS[eventoId]?.dialogoId ?? null }) },
        { upsert: true }
    );
    return col.findOne({ _id });
}

async function log(eventoId = "apertura", tipo, texto, { userId = null, nombre = null } = {}) {
    const entrada = nucleo.entradaLog({ t: deps.ahora(), tipo, texto, userId, nombre });
    await coleccion().updateOne(
        { _id: idDe(eventoId) },
        { $push: { log: { $each: [entrada], $slice: -nucleo.TOPE_LOG } } }
    );
    console.log(nucleo.lineaConsola(eventoId, entrada));
}

async function configurar(eventoId = "apertura", { dialogoId } = {}) {
    const id = String(dialogoId ?? "").trim();
    const dialogo = id ? await deps.dialogos.buscar(id) : null;
    const error = nucleo.validarDialogo(dialogo);
    if (error) return { ok: false, error };

    await obtener(eventoId);
    await coleccion().updateOne({ _id: idDe(eventoId) }, { $set: { dialogoId: id } });
    await log(eventoId, "configurado", id);
    return { ok: true };
}

const componentesDe = (eventoId, doc) => deps.mensajes.componentes(doc.mensajeArchivo || EVENTOS[eventoId].mensajeArchivo);

async function publicarMensaje(eventoId = "apertura", canalId) {
    const canal = String(canalId ?? "").trim();
    if (!RE_ID.test(canal)) return { ok: false, error: "El ID del canal debe ser un número de Discord (17 a 20 cifras)." };

    try {
        const doc = await obtener(eventoId);
        const components = nucleo.rellenarMensaje(componentesDe(eventoId, doc), {
            apuntados: doc.participantes.length,
            lanzado: doc.estado === "lanzado"
        });
        const { channelId, messageId } = await deps.mensajes.enviar(canal, components);
        const mensaje = { canalId: channelId, mensajeId: messageId };
        await coleccion().updateOne({ _id: doc._id }, { $set: { mensaje } });
        await log(eventoId, "publicado", canal);
        return { ok: true, mensaje };
    } catch (err) {
        return { ok: false, error: err.message };
    }
}

async function apuntarUsuario(eventoId = "apertura", { userId, usuario, character } = {}) {
    const nombre = character?.Nombre ?? usuario ?? null;
    const rechazar = async (codigo, motivo) => {
        await log(eventoId, "rechazado", motivo, { userId, nombre });
        return { codigo };
    };

    const doc = await obtener(eventoId);
    if (doc.estado !== "abierto") return rechazar("cerrado", "la ceremonia ya comenzó");
    if (!character) return rechazar("sin_personaje", "sin personaje activo");
    if (doc.participantes.some(p => p.userId === userId)) return rechazar("ya_dentro", "ya estaba apuntado");
    if (!(await deps.mensajes.probarMD(userId))) return rechazar("md_cerrado", "MD cerrado");

    const ahora = deps.ahora();
    const participante = nucleo.participanteNuevo({ userId, usuario, charId: character._id, nombre: character.Nombre, ahora });
    const entrada = nucleo.entradaLog({ t: ahora, tipo: "apuntado", texto: "se apuntó a la ceremonia", userId, nombre: character.Nombre });

    // Atómico: solo entra si sigue abierto y la persona no está ya.
    const res = await coleccion().updateOne(nucleo.filtroApuntar(doc._id, userId), {
        $push: {
            participantes: participante,
            log: { $each: [entrada], $slice: -nucleo.TOPE_LOG }
        }
    });

    if (res.modifiedCount === 0) {
        const actual = await coleccion().findOne({ _id: doc._id });
        if (actual?.estado !== "abierto") return rechazar("cerrado", "la ceremonia ya comenzó");
        return rechazar("ya_dentro", "ya estaba apuntado");
    }

    console.log(nucleo.lineaConsola(eventoId, entrada));
    programarContador(eventoId);
    return { codigo: "apuntado" };
}

async function actualizarContador(eventoId = "apertura") {
    const doc = await obtener(eventoId);
    if (!doc.mensaje) return;
    const components = nucleo.rellenarMensaje(componentesDe(eventoId, doc), {
        apuntados: doc.participantes.length,
        lanzado: doc.estado === "lanzado"
    });
    await deps.mensajes.editar(doc.mensaje, components);
}

/** Junta las ediciones del contador: como mucho una cada 10 s por evento. */
function programarContador(eventoId = "apertura") {
    if (contadoresPendientes.has(eventoId)) return;
    const temporizador = setTimeout(() => {
        contadoresPendientes.delete(eventoId);
        actualizarContador(eventoId).catch(err => console.error(`[EventoGrupal:${eventoId}] No se pudo actualizar el contador:`, err.message));
    }, CONTADOR_MS);
    temporizador.unref?.();
    contadoresPendientes.set(eventoId, temporizador);
}

async function lanzar(eventoId = "apertura") {
    const doc = await obtener(eventoId);
    if (!doc.dialogoId) return { ok: false, error: "Falta elegir el diálogo." };

    const errorDialogo = nucleo.validarDialogo(await deps.dialogos.buscar(doc.dialogoId));
    if (errorDialogo) return { ok: false, error: errorDialogo };
    if (doc.participantes.length === 0) return { ok: false, error: "No hay nadie apuntado." };

    // Quien gana este cambio es el único que lanza.
    const res = await coleccion().updateOne(
        { _id: doc._id, estado: "abierto" },
        { $set: { estado: "lanzado", lanzadoEn: deps.ahora() } }
    );
    if (res.modifiedCount === 0) return { ok: false, error: "Ya se lanzó." };

    const lanzado = await coleccion().findOne({ _id: doc._id });
    const apuntados = lanzado.participantes.filter(p => p.estado === "apuntado");
    let enviados = 0;
    let fallos = 0;

    const guardar = (userId, estado, motivo = null) => coleccion().updateOne(
        { _id: doc._id, "participantes.userId": userId },
        { $set: { "participantes.$.estado": estado, "participantes.$.motivo": motivo } }
    );
    const fallar = async (userId, motivo) => {
        fallos++;
        await guardar(userId, "fallo", motivo);
    };

    // Intenta el diálogo; devuelve null si arrancó o el motivo del fallo.
    const intentar = async (p) => {
        const personaje = await deps.personajeActivo(p.userId);
        if (!personaje) return "sin personaje activo";
        if (deps.dialogos.activo(p.userId)) return "estaba en otro diálogo";

        let user;
        try {
            user = await deps.usuarios.obtener(p.userId);
        } catch {
            return "no se pudo abrir su MD";
        }

        // "enviado" va ANTES de iniciar: un diálogo sin botones puede terminar dentro de
        // iniciar() y alTerminarDialogo solo avanza a quien ya está en "enviado".
        // Si iniciar falla, fallar() lo sobrescribe a "fallo"; si este guardado falla, no se inicia.
        await guardar(p.userId, "enviado");

        let resultado;
        try {
            resultado = await deps.dialogos.iniciar(doc.dialogoId, user, {
                charId: personaje._id,
                sinEsperar: true,
                context: { characterId: personaje._id, user_id: p.userId, character_Nombre: personaje.Nombre, eventoGrupal: eventoId }
            });
        } catch (err) {
            resultado = { success: false, error: err.message };
        }
        if (resultado === false || resultado?.success === false) {
            return `el diálogo no arrancó: ${resultado?.error ?? "desconocido"}`;
        }
        return null;
    };

    await enTandas(apuntados, async (p) => {
        let motivo;
        try {
            motivo = await intentar(p);
        } catch (err) {
            motivo = `error interno: ${err.message}`;
        }
        if (motivo) {
            try {
                return await fallar(p.userId, motivo);
            } catch (err) {
                console.error(`[EventoGrupal:${eventoId}] No se pudo guardar el fallo de ${p.userId}:`, err.message);
                return;
            }
        }

        enviados++;
    }, { porSegundo: 10 });

    if (lanzado.mensaje) {
        try {
            await deps.mensajes.editar(lanzado.mensaje, nucleo.rellenarMensaje(componentesDe(eventoId, lanzado), {
                apuntados: lanzado.participantes.length,
                lanzado: true
            }));
        } catch (err) {
            console.error(`[EventoGrupal:${eventoId}] No se pudo editar el mensaje:`, err.message);
        }
    }

    await log(eventoId, "lanzado", `${enviados} enviados, ${fallos} fallos`);
    return { ok: true, enviados, fallos };
}

async function marcarTerminado(eventoId = "apertura", userId) {
    const _id = idDe(eventoId);
    const res = await coleccion().updateOne(
        { _id, participantes: { $elemMatch: { userId, estado: "enviado" } } },
        { $set: { "participantes.$.estado": "terminado" } }
    );
    if (res.modifiedCount > 0) {
        const doc = await coleccion().findOne({ _id });
        const nombre = doc?.participantes?.find(p => p.userId === userId)?.nombre ?? null;
        await log(eventoId, "terminado", "terminó el diálogo", { userId, nombre });
    }
}

/** El diálogo avisa aquí al terminar. No se espera y nunca lanza. */
function alTerminarDialogo(context, userId) {
    const eventoId = context?.eventoGrupal;
    if (!eventoId) return;
    marcarTerminado(eventoId, userId)
        .catch(err => console.error(`[EventoGrupal] No se pudo marcar como terminado a ${userId}:`, err));
}

async function reiniciar(eventoId = "apertura") {
    const doc = await obtener(eventoId);
    const motivo = nucleo.motivoNoReiniciar(doc, deps.entorno.esProduccion);
    if (motivo) return { ok: false, error: motivo };

    if (doc.dialogoId && doc.participantes.length) {
        await deps.dialogos.limpiarMarca(doc.participantes.map(p => p.charId), doc.dialogoId);
    }
    await coleccion().updateOne({ _id: doc._id }, { $set: { estado: "abierto", participantes: [], lanzadoEn: null } });
    await log(eventoId, "reinicio", "evento reiniciado");

    if (doc.mensaje) {
        await actualizarContador(eventoId).catch(err => console.error(`[EventoGrupal:${eventoId}] No se pudo restaurar el mensaje:`, err.message));
    }
    if (!deps.entorno.esProduccion) await require('./Apertura/apertura').reiniciarCampana();
    return { ok: true };
}

async function publicoDe(eventoId = "apertura") {
    return nucleo.publico(await obtener(eventoId));
}

module.exports = {
    EVENTOS,
    iniciar,
    _usarDependencias,
    obtener,
    log,
    configurar,
    publicarMensaje,
    apuntarUsuario,
    actualizarContador,
    programarContador,
    lanzar,
    marcarTerminado,
    alTerminarDialogo,
    reiniciar,
    publicoDe
};
