const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, StringSelectMenuBuilder, ButtonStyle, MessageFlagsBitField } = require('discord.js');
const { crearCustomId } = require('../utils/constructores/customId');
const { pasosDeDialogo, invalidarCache, esPasoDeControl, sanearAccion, usaDestinos } = require('./dialogoGrafo');
const rolesDialogo = require('./dialogoRoles');

// Última opción que salió en cada nodo Aleatorio con «no repetir», por personaje.
// Vive en memoria: tras un reinicio cualquier opción vuelve a valer.
const ultimaOpcionAleatoria = new Map();

/**
 * Índice de una opción según su peso. Con `excluir`, esa opción no puede salir
 * (siempre que quede alguna otra).
 */
function elegirOpcionAleatoria(opciones, excluir, azar = Math.random) {
    const candidatas = opciones
        .map((o, i) => ({ i, peso: Math.max(1, Number(o?.peso) || 1) }))
        .filter(o => opciones.length < 2 || o.i !== excluir);
    const total = candidatas.reduce((s, o) => s + o.peso, 0);
    let tirada = azar() * total;
    for (const o of candidatas) {
        tirada -= o.peso;
        if (tirada < 0) return o.i;
    }
    return candidatas[candidatas.length - 1]?.i ?? 0;
}

class DialogueSystem {

    constructor() {
        try {
            this.dialogues = {
                general: require('./../data/dialogos/generales.json'),
                missions: require('./../data/dialogos/misiones.json'),
                events: require('./../data/dialogos/eventos.json')
            };
        } catch (error) {
            console.error("Error al cargar archivos JSON estáticos de diálogos:", error.message);
            this.dialogues = { general: [], missions: [], events: [] };
        }

        // Caché en memoria de diálogos procedentes de MongoDB (Rol_db.Dialogos)
        this.dbDialogues = new Map();

        this.activeDialogues = new Map();
        this.client = null;

        // Tabla de despacho (objeto/mapa comando -> handler) para parámetros/comandos especiales de diálogos
        this.commandHandlers = new Map();

        // Registrar los handlers por defecto
        this.registerCommandHandler('show_inventory', this.handleShowInventory.bind(this));
        this.registerCommandHandler('close_inventory', this.handleCloseInventory.bind(this));
        this.registerCommandHandler('resume_exploracion', this.handleResumeExploracion.bind(this));
        this.registerCommandHandler('dar_item', async (param, contexto) => {
            await this.handleDarItem(param, contexto);
            return ''; // El resultado del inventario no forma parte del texto.
        });
        this.registerCommandHandler('dar_hechizo', this.handleDarHechizo.bind(this));
        this.registerCommandHandler('show_perfil', this.handleShowPerfil.bind(this));
        this.registerCommandHandler('show_guía_principiante', this.handleShowGuiaPrincipiante.bind(this));
        this.registerCommandHandler('show_guia_principiante', this.handleShowGuiaPrincipiante.bind(this));
        this.registerCommandHandler('boton', async () => '');
        this.registerCommandHandler('ephemeral', async () => '');
    }

    init(client) {
        this.client = client;
        console.log("💬 [DialogueSystem] Conectado al Client exitosamente.");
    }

    /**
     * Carga todos los diálogos almacenados en Rol_db.Dialogos desde MongoDB a la memoria local.
     */
    async cargarDialogosDesdeDB(dbClient) {
        if (!dbClient) return;
        try {
            const dbRol = dbClient.db("Rol_db");
            const col = dbRol.collection("Dialogos");
            const docs = await col.find({}).toArray();

            this.dbDialogues.clear();
            for (const doc of docs) {
                const idKey = String(doc._id || doc.id);
                this.dbDialogues.set(idKey, doc);
            }
        } catch (err) {
            console.error("⚠️ [DialogueSystem] Error cargando diálogos desde MongoDB:", err.message);
        }
    }

    /**
     * Refresca un diálogo en la memoria local en tiempo real cuando se guarda desde el Dashboard.
     */
    refrescarDialogoLocal(dialogoId, data) {
        if (!dialogoId) return;
        if (data) {
            const idKey = String(dialogoId);
            invalidarCache(this.dbDialogues.get(idKey));
            invalidarCache(data);
            this.dbDialogues.set(idKey, data);
            console.log(`🔄 [DialogueSystem] Diálogo local '${idKey}' actualizado dinámicamente.`);
        }
    }

    /**
     * Elimina un diálogo de la memoria local cuando se elimina en el Dashboard.
     */
    eliminarDialogoLocal(dialogoId) {
        if (!dialogoId) return;
        const idKey = String(dialogoId);
        this.dbDialogues.delete(idKey);
        console.log(`🗑️ [DialogueSystem] Diálogo local '${idKey}' eliminado dinámicamente.`);
    }

    /**
     * Busca un diálogo por su ID (dando prioridad a la caché de MongoDB).
     */
    obtenerDialogoPorId(type, dialogueId) {
        const idStr = String(dialogueId);
        if (this.dbDialogues.has(idStr)) {
            return this.dbDialogues.get(idStr);
        }
        if (type && this.dialogues[type]) {
            return this.dialogues[type].find(d => String(d.id || d._id) === idStr);
        }
        for (const cat in this.dialogues) {
            const found = this.dialogues[cat]?.find(d => String(d.id || d._id) === idStr);
            if (found) return found;
        }
        return null;
    }

    /**
     * Variables del sistema ($fecha, $apertura_abierta...) para las condiciones.
     * Se calculan en el momento de evaluar: no se guardan en el contexto del
     * jugador, así que no se pueden asignar ni se persisten.
     */
    sistemaDe(userData) {
        const apertura = require('./Apertura/apertura');
        const ts = Number(apertura.estado.timestamp) || 0;
        return {
            '$fecha': Date.now(),
            '$apertura_abierta': !apertura.preApertura(),
            '$ceremonia_pasada': ts > 0 && Date.now() / 1000 >= ts,
            '$ficha_t0': Boolean(userData?.charDoc?.registroT0),
            // Se lee del personaje al empezar: la vez en curso aún no cuenta
            '$veces_completado': Number((userData?.charDoc?.estado?.eventosDialogos || [])
                .find(e => e.ID === userData?.dialogueId)?.repetido) || 0,
            '$rol': Array.isArray(userData?.rolesMiembro) ? userData.rolesMiembro : [],
        };
    }

    contextoConSistema(userData) {
        return { ...(userData?.context || {}), ...this.sistemaDe(userData) };
    }

    registerCommandHandler(commandName, handlerFn) {
        this.commandHandlers.set(commandName, handlerFn);
    }

    // ==========================================
    // HANDLERS DE LA TABLA DE DESPACHO
    // ==========================================

    async handleDarItem(param, { user, userData, cantidad = 1 }) {
        const accion = sanearAccion({ actionType: 'item', actionParam: param, cantidad });
        if (!accion) return { success: false, messages: 'La clave del objeto o la cantidad no es válida.' };

        const clave = accion.actionParam;
        const separador = clave.lastIndexOf('_');
        const region = clave.slice(0, separador);
        const itemId = Number(clave.slice(separador + 1));
        const catalogo = require('./catalogoObjetos');
        // Los ID se repiten entre regiones. Buscar siempre dentro de la región elegida.
        const deRegion = () => catalogo.getObjetosDeRegion(region).find(o => Number(o.ID) === itemId);
        let objeto = deRegion();
        if (!objeto) {
            await catalogo.recargarRegion(null, region);
            objeto = deRegion();
        }
        if (!objeto) return { success: false, messages: 'No se encontró el objeto en esa región.' };

        const { leerPersonaje, agregarPilas } = require('./Regalos/comun');
        const { limitarEntradas } = require('./Objetos/limiteInventario');
        const personaje = userData?.charDoc || await this.obtenerPersonajeActivo(user.id, userData?.charId || userData?.soulId);
        const actual = await leerPersonaje(personaje?._id, { 'economia.Inventario': 1, 'economia.Mochila': 1 });
        if (!actual) return { success: false, messages: 'No se encontró el personaje del diálogo.' };

        const entrada = { ID: itemId, Region: region, Nombre: objeto.Nombre, Cantidad: cantidad };
        const { admitidos, aviso } = await limitarEntradas(actual, [entrada]);
        if (!admitidos.length) return { success: false, lleno: true, messages: aviso };
        await agregarPilas(actual._id, admitidos);
        return { success: true, aviso, recortado: Boolean(aviso) };
    }

    /**
     * Quita un objeto del inventario del personaje: `cantidad` unidades, o todas
     * con `todas`. Si tiene menos, se lleva lo que haya; si no tiene, no pasa nada.
     * @returns {Promise<{ success: boolean, quitadas: number, messages?: string }>}
     */
    async handleQuitarItem(param, { user, userData, cantidad = 1, todas = false }) {
        const accion = sanearAccion({ actionType: 'quitar_item', actionParam: param, cantidad, todas });
        if (!accion) return { success: false, quitadas: 0, messages: 'La clave del objeto o la cantidad no es válida.' };

        const separador = accion.actionParam.lastIndexOf('_');
        const region = accion.actionParam.slice(0, separador);
        const itemId = Number(accion.actionParam.slice(separador + 1));
        const personaje = userData?.charDoc || await this.obtenerPersonajeActivo(user.id, userData?.charId || userData?.soulId);
        if (personaje?._id === undefined) return { success: false, quitadas: 0, messages: 'No se encontró el personaje del diálogo.' };

        const personajes = require('../Server').db('Rol_db').collection('Personajes');
        const INV = 'economia.Inventario';
        // Solo pilas normales: las instancias únicas (bolsas de regalo) no se tocan
        const esPila = (i) => Number(i?.ID) === itemId && String(i?.Region) === region && i?.instanciaID === undefined;
        let pendiente = accion.todas ? Infinity : accion.cantidad;
        let quitadas = 0;

        // Pila a pila y con la cantidad leída en el filtro: si otra operación la
        // cambia entre medias, el update no coincide y se vuelve a leer.
        for (let intento = 0; intento < 5 && pendiente > 0; intento++) {
            const doc = await personajes.findOne({ _id: personaje._id }, { projection: { [INV]: 1 } });
            const pila = (doc?.economia?.Inventario || []).find(i => esPila(i) && Number(i.Cantidad) > 0);
            if (!pila) break;
            const tiene = Number(pila.Cantidad);
            const resta = Math.min(tiene, pendiente);
            const r = await personajes.updateOne(
                { _id: personaje._id, [INV]: { $elemMatch: { ID: pila.ID, Region: region, instanciaID: { $exists: false }, Cantidad: tiene } } },
                { $inc: { [`${INV}.$.Cantidad`]: -resta } }
            );
            if (r.modifiedCount !== 1) continue;
            quitadas += resta;
            pendiente -= resta;
        }
        if (quitadas > 0) {
            await personajes.updateOne({ _id: personaje._id }, { $pull: { [INV]: { Cantidad: { $lte: 0 } } } });
        }
        return { success: true, quitadas };
    }

    /** {dar_hechizo:ID} — enseña un hechizo (pruebas narrativas de Cánticos, regalos de evento). */
    async handleDarHechizo(param, { user, userData }) {
        if (!param) return '';
        try {
            const charDoc = userData?.charDoc || await this.obtenerPersonajeActivo(user.id, userData?.charId || userData?.soulId);
            if (!charDoc) return '';
            const { darHechizo } = require('./Duelo/hechizos/adquisicion');
            const r = await darHechizo(charDoc._id, String(param).trim());
            if (!r.ok) {
                console.warn(`[dialogoManager] {dar_hechizo} No se pudo enseñar ${param} a ${charDoc._id}: ${r.motivo}`);
                return '';
            }
            return r.yaLoConocia ? '' : `\n-# ✨ Has aprendido **${r.hechizo.Nombre}**.`;
        } catch (err) {
            console.error('[dialogoManager] Error en handler dar_hechizo:', err);
        }
        return '';
    }

    async handleShowInventory(param, { interaction, user, userData }) {
        try {
            // Releer después de una entrega para que se vea el inventario actualizado.
            const charDoc = await this.obtenerPersonajeActivo(user.id, userData?.charDoc?._id || userData?.charId || userData?.soulId);
            const inventario = charDoc?.economia?.Inventario || charDoc?.Inventario || [];
            const itemsValidos = inventario.filter(i => Number(i.Cantidad ?? i.cantidad ?? 0) > 0);

            let descText = "";
            if (itemsValidos.length === 0) {
                descText = "🎒 **Inventario:** *(Vacío)*";
            } else {
                descText = "🎒 **Objetos en tu inventario:**\n\n" + itemsValidos.slice(0, 15).map(item => {
                    const qty = item.Cantidad ?? item.cantidad ?? 1;
                    return `• **${item.Nombre}** (x${qty}) — *[${item.Region || 'Global'} / ID: ${item.ID}]*`;
                }).join('\n');
                if (itemsValidos.length > 15) {
                    descText += `\n\n*...y ${itemsValidos.length - 15} objeto(s) más.*`;
                }
            }

            const embed = new EmbedBuilder()
                .setTitle(`📦 Inventario de ${charDoc?.Nombre || user.username}`)
                .setDescription(descText)
                .setColor('#8ee5f5')
                .setTimestamp();

            const md = await user.createDM();
            const invMsg = await md.send({ embeds: [embed] });

            if (invMsg?.id && userData) {
                userData.savedMessages['inventory_ref'] = invMsg.id;
                this.activeDialogues.set(user.id, userData);
            }
        } catch (err) {
            console.error('[dialogoManager] Error en handler show_inventory:', err);
        }
        return '';
    }

    async handleCloseInventory(param, { user, userData }) {
        try {
            const invMsgId = userData?.savedMessages?.['inventory_ref'];
            if (invMsgId) {
                const md = await user.createDM();
                try {
                    const invMsg = await md.messages.fetch(invMsgId);
                    if (invMsg) await invMsg.delete();
                } catch (e) {
                    console.error('[dialogoManager] No se pudo borrar el mensaje de inventario:', e.message);
                }
                delete userData.savedMessages['inventory_ref'];
                if (userData) {
                    this.activeDialogues.set(user.id, userData);
                }
            }
        } catch (err) {
            console.error('[dialogoManager] Error en handler close_inventory:', err);
        }
        return '';
    }

    async handleShowPerfil(param, { user, userData, messageOptions }) {
        try {
            const { construirPerfilV2, obtenerBannerPerfil, obtenerApoyoPerfil } = require('../handlers/CMDHandler/Rol/Personajes/Perfil');
            let charDoc = userData?.charDoc;
            if (!charDoc && user) {
                const targetCharId = userData?.context?.characterId || userData?.charId || userData?.soulId;
                charDoc = await this.obtenerPersonajeActivo(user.id, targetCharId);
                if (charDoc && userData) userData.charDoc = charDoc;
            }

            if (charDoc) {
                const bannerURL = await obtenerBannerPerfil(charDoc, user?.client);
                const apoyo = await obtenerApoyoPerfil(charDoc, user?.client);
                const perfilV2 = construirPerfilV2(charDoc, user.id, bannerURL, apoyo);
                if (messageOptions) {
                    messageOptions.components = perfilV2;
                    messageOptions.flags = ["IsComponentsV2", "SuppressNotifications"];
                }
            } else {
                console.warn(`[dialogoManager] {show_perfil}: No se encontró personaje para usuario ${user?.id}`);
            }
        } catch (err) {
            console.error('[dialogoManager] Error en handler show_perfil:', err);
        }
        return '';
    }

    async handleShowGuiaPrincipiante(param, options = {}) {
        const { interaction, user, userData, messageOptions } = options;
        try {
            let charDoc = userData?.charDoc;
            if (!charDoc && (user || interaction)) {
                const uId = user?.id || interaction?.user?.id;
                const targetCharId = userData?.context?.characterId || userData?.charId || userData?.soulId || (param && param.trim() ? param.trim() : null);
                charDoc = await this.obtenerPersonajeActivo(uId, targetCharId);
                if (charDoc && userData) userData.charDoc = charDoc;
            }

            const id = charDoc?._id || userData?.context?.characterId || userData?.charId || userData?.soulId || (param && param.trim() ? param.trim() : '');
            const targetUserId = user?.id || interaction?.user?.id || userData?.context?.userId || (charDoc?.ownerID ? String(charDoc.ownerID) : '');
            const perfil = charDoc?.perfil || {};
            if (!perfil.Nombre) {
                perfil.Nombre = charDoc?.Nombre || userData?.context?.nombre || user?.displayName || user?.username || 'Estudiante';
            }

            // Carta pre-apertura: ficha creada con T0 y la Campana todavía sin sonar.
            // sendEditMessage guarda dónde queda (cartaMsg) para que el trabajo de la
            // Campana la edite después con la final (functions/Apertura/cartas.js).
            const apertura = require('./Apertura/apertura');
            const { cartaFinal, cartaPreApertura } = require('./Apertura/carta');
            const esPre = Boolean(charDoc?.registroT0) && apertura.preApertura();
            const datosCarta = { nombre: perfil.Nombre, charId: id, userId: targetUserId };
            const guiaOficial = esPre
                ? cartaPreApertura({ ...datosCarta, timestamp: apertura.estado.timestamp, eventoId: apertura.estado.eventoId })
                : cartaFinal(datosCarta);

            if (esPre && userData && charDoc?._id !== undefined) {
                userData.cartaPendiente = { charId: charDoc._id };
            }

            if (messageOptions) {
                messageOptions.components = guiaOficial;
                messageOptions.flags = ["IsComponentsV2", "SuppressNotifications"];
            }
        } catch (err) {
            console.error('[dialogoManager] Error en handler show_guía_principiante:', err);
        }
        return '';
    }

    async crearMensajeExploracionSilencioso(interaction, user, areaExplorar = "TOB-001", soul = null) {
        try {
            const clientdb = require('../Server');
            const dbRol = clientdb.db("Rol_db");
            const regiones = dbRol.collection("Regiones");
            const transaccionCache = require('../utils/cache');
            const configServer = require('../config');
            const { recargarEnergia } = require('./dataCharacters.js');
            const { barrasDeEnergia } = require('../utils/utilidadesTexto.js');
            const { v4: uuidv4 } = require('uuid');

            const region = await regiones.findOne({ _id: areaExplorar }) || await regiones.findOne({});
            if (!region) return null;

            if (!soul && user) {
                const userDoc = await clientdb.db("Server_db").collection("usuarios_server").findOne({ _id: String(user.id) });
                const pId = userDoc?.usuario?.nix?.personajeActivo || userDoc?.nix?.personajeActivo;
                if (pId) {
                    soul = await dbRol.collection("Soul").findOne({ _id: Number(pId) }) || await dbRol.collection("Soul").findOne({ _id: String(pId) });
                }
            }

            const characterEnergy = soul ? await recargarEnergia(soul.nucleo?.energy ?? 0, soul) : configServer.maxEnergy;

            const components = [
                {
                    "type": 10,
                    "content": `# Sistema de exploración \n-# *Explorando la región de:  *\`${region.Nombre}\`\n-# Energia: ${barrasDeEnergia(characterEnergy, configServer.maxEnergy)}`
                },
                {
                    "type": 10,
                    "content": "-# *¿Qué zona vamos a explorar hoy?* ( •̀ ω •́ )y"
                },
                {
                    "type": 14,
                    "divider": true,
                    "spacing": 2
                }
            ];

            if (region.areas && typeof region.areas === 'object') {
                Object.keys(region.areas).forEach(key => {
                    const area = region.areas[key];
                    const isHabilitado = area.habilitado ? `(${area.energiaNecesaria} de energía)` : "[Deshabilitado]";
                    let subzonasText = "";

                    if (area.subzonas && Object.keys(area.subzonas).length > 0) {
                        const nombresZonas = Object.values(area.subzonas).map(s => s.nombre);
                        subzonasText = `-# - - *Sub-zonas: [${nombresZonas.join(", ")}]*`;
                    }

                    if (area.habilitado) {
                        components.push({
                            "type": 9,
                            "accessory": {
                                "type": 2,
                                "style": 3,
                                "label": "¡Explorar!",
                                "emoji": area.emoji ? { name: area.emoji, id: null } : null,
                                "disabled": false,
                                "custom_id": crearCustomId({
                                    action: "exOp",
                                    userId: user.id,
                                    extras: ["zona", `${key}`]
                                })
                            },
                            "components": [
                                {
                                    "type": 10,
                                    "content": `-# - ***${area.Nombre}*** ${isHabilitado}\n-# ${area.descripcion ? `*${area.descripcion}*` : ""}\n${subzonasText}`
                                }
                            ]
                        });
                    } else {
                        components.push({
                            "type": 9,
                            "accessory": {
                                "type": 2,
                                "style": 2,
                                "label": "No disponible",
                                "emoji": null,
                                "disabled": true,
                                "custom_id": `explorar_${key}`
                            },
                            "components": [
                                {
                                    "type": 10,
                                    "content": `-# - ***${area.Nombre}*** ${isHabilitado}\n${subzonasText}`
                                }
                            ]
                        });
                    }
                });
            }

            components.push(
                { "type": 14, "divider": true, "spacing": 1 },
                {
                    "type": 12,
                    "items": [{ "media": { "url": "https://c.tenor.com/OJ6jmNtTflcAAAAd/tenor.gif" }, "description": null, "spoiler": false }]
                },
                { "type": 10, "content": "-# Tu energía se actualiza antes de iniciar una exploración. (10 min > 1 punto de energía.)" }
            );

            const v2Exploracion = [{ "type": 17, "accent_color": null, "spoiler": false, "components": components }];
            const transaccionId = uuidv4().replace(/-/g, "");

            let targetChannel = interaction?.channel;
            if (!targetChannel && interaction?.channelId) {
                const clientObj = interaction?.client || require('../bot');
                try { targetChannel = await clientObj.channels.fetch(interaction.channelId); } catch (e) {}
            }

            if (!targetChannel) return null;

            const message = await targetChannel.send({ components: v2Exploracion, flags: ["IsComponentsV2", "SuppressNotifications"] });

            const charId = soul ? (soul._id ?? soul.id ?? soul.ID) : null;
            const obj = {
                regionSelect: areaExplorar,
                regionNombre: region.Nombre,
                message: message,
                messageID: message.id,
                characterId: charId
            };

            await transaccionCache.set(transaccionId, obj);
            await transaccionCache.setUser(user.id, { explorarID: transaccionId });

            return obj;
        } catch (err) {
            console.error('[dialogoManager] Error al crear mensaje de exploración silencioso:', err);
            return null;
        }
    }

    async handleResumeExploracion(param, { interaction, user, userData, context }) {
        try {
            const transaccionCache = require('../utils/cache');
            let userCache = transaccionCache.getUser(user.id);
            let messageData = userCache?.explorarID ? transaccionCache.get(userCache.explorarID) : null;

            if (!messageData && user) {
                const areaSelect = context?.areaExplorar || "TOB-001";
                const created = await this.crearMensajeExploracionSilencioso(interaction, user, areaSelect, context?.soul);
                if (created) {
                    messageData = created;
                }
            }

            if (messageData && messageData.message && messageData.message.id && messageData.message.channelId) {
                const guildId = messageData.message.guildId || interaction?.guildId || '@me';
                const channelId = messageData.message.channelId;
                const messageId = messageData.message.id;
                const link = `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
                return `Puedes continuar la exploración. [Haz click aquí para ir al mensaje de exploración](${link})`;
            }
        } catch (err) {
            console.error('[dialogoManager] Error en handler resume_exploracion:', err);
        }
        return "Usa /rol exploracion para iniciar una nueva exploración";
    }

    /**
     * Obtiene el personaje activo del usuario desde Server_db.usuarios_server (usuario.nix.personajeActivo).
     * Si no existe o no se encuentra, utiliza fallback por ownerID.
     */
    async obtenerPersonajeActivo(userId, explicitCharId = null) {
        try {
            const clientdb = require('../Server');
            const dbServer = clientdb.db("Server_db");
            const dbRol = clientdb.db("Rol_db");

            if (explicitCharId) {
                const numId = Number(explicitCharId);
                const query = isNaN(numId) ? { _id: String(explicitCharId) } : { $or: [{ _id: numId }, { _id: String(explicitCharId) }] };
                const charExplicit = await dbRol.collection("Personajes").findOne(query);
                if (charExplicit) return charExplicit;
            }

            const userDoc = await dbServer.collection("usuarios_server").findOne({ _id: String(userId) });

            const pId = userDoc?.usuario?.nix?.personajeActivo || userDoc?.nix?.personajeActivo;
            if (pId) {
                const numPId = Number(pId);
                const charActive = await dbRol.collection("Personajes").findOne({ _id: isNaN(numPId) ? String(pId) : numPId });
                if (charActive) return charActive;
            }

            const numUserId = Number(userId);
            const queryOwner = isNaN(numUserId) ? { ownerID: String(userId) } : { $or: [{ ownerID: String(userId) }, { ownerID: numUserId }] };
            const fallbackChar = await dbRol.collection("Personajes").findOne(queryOwner);
            return fallbackChar;
        } catch (err) {
            console.error('[dialogoManager] Error en obtenerPersonajeActivo:', err);
            return null;
        }
    }

    async checkFirstExploracion(interaction, soul, member, options = {}) {
        const user = interaction?.user || member;
        if (!soul || !user) return false;

        const clientdb = require('../Server');
        const dbRol = clientdb.db("Rol_db");
        const soulId = soul._id || soul.id || soul.ID;

        const numSoulId = Number(soulId);
        const soulQuery = isNaN(numSoulId) ? { _id: String(soulId) } : { $or: [{ _id: numSoulId }, { _id: String(soulId) }] };
        const soulDoc = await dbRol.collection("Soul").findOne(soulQuery);
        const isApplied = soulDoc?.registros?.firstExploracion?.aplicado ?? soul?.registros?.firstExploracion?.aplicado;

        if (isApplied === true) {
            return false;
        }

        // Iniciar el diálogo de primera exploración.
        // NOTA IMPORTANTE: 'aplicado: true' se establecerá SOLAMENTE al FINALIZAR el diálogo completamente.
        await this.startDialogue("general", "first_exploracion", interaction, member, {
            ...options,
            isFirstExploracion: true,
            soulId: soulId,
            charId: soulId
        });

        return true;
    }

    async recordDialogueCompletion(userId, dialogueId, progreso = 0, finalizado = true, explicitCharId = null) {
        try {
            const char = await this.obtenerPersonajeActivo(userId, explicitCharId);
            if (!char) return;

            const clientdb = require('../Server');
            const dbRol = clientdb.db("Rol_db");
            const personajes = dbRol.collection("Personajes");

            const fechaActual = new Date();
            const eventosArray = char.estado?.eventosDialogos || [];
            const existingEntry = eventosArray.find(e => e.ID === dialogueId);
            const existingIndex = eventosArray.findIndex(e => e.ID === dialogueId);

            const currentRepetido = Number(existingEntry?.repetido || 0);
            const newRepetido = finalizado ? currentRepetido + 1 : currentRepetido;

            if (existingIndex !== -1) {
                await personajes.updateOne(
                    { _id: char._id, "estado.eventosDialogos.ID": dialogueId },
                    {
                        $set: {
                            "estado.eventosDialogos.$.fecha": fechaActual,
                            "estado.eventosDialogos.$.finalizado": Boolean(finalizado),
                            "estado.eventosDialogos.$.progreso": Number(progreso || 0),
                            "estado.eventosDialogos.$.repetido": Number(newRepetido)
                        }
                    }
                );
            } else {
                const entry = {
                    ID: dialogueId,
                    fecha: fechaActual,
                    finalizado: Boolean(finalizado),
                    progreso: Number(progreso || 0),
                    repetido: finalizado ? 1 : 0
                };
                await personajes.updateOne(
                    { _id: char._id },
                    {
                        $push: {
                            "estado.eventosDialogos": entry
                        }
                    }
                );
            }
            console.log(`[dialogoManager] Diálogo '${dialogueId}' registrado en personaje ${char._id} (finalizado: ${finalizado}, repetido: ${newRepetido})`);
        } catch (err) {
            console.error('[dialogoManager] Error al registrar diálogo finalizado en Personajes:', err);
        }
    }

    // ==========================================
    // PROCESAMIENTO Y PARSEADO DE DIÁLOGOS
    // ==========================================

    async startDialogue(type, dialogueId, interaction, member, options = {}) {
        const user = interaction?.user || member;
        let dialogue = this.obtenerDialogoPorId(type, dialogueId);

        if (!dialogue) {
            try {
                const clientdb = require('../Server');
                const dbRol = clientdb.db("Rol_db");
                const doc = await dbRol.collection("Dialogos").findOne({
                    $or: [{ _id: dialogueId }, { id: dialogueId }, { _id: String(dialogueId) }]
                });
                if (doc) {
                    this.dbDialogues.set(String(doc._id || doc.id), doc);
                    dialogue = doc;
                }
            } catch (err) {
                console.error('[dialogoManager] Fallback consulta DB diálogo error:', err);
            }
        }

        if (!dialogue) {
            console.error(`Diálogo no encontrado: ${dialogueId} en ${type}`);
            return false;
        }

        // Los diálogos de servidor no los inicia un jugador: se lanzan desde el
        // dashboard o a su hora programada (functions/dialogoServidor.js)
        if (dialogue.modo === 'servidor') {
            console.warn(`[dialogoManager] '${dialogueId}' es un diálogo de servidor: no se inicia por jugador.`);
            return { success: false, error: "Diálogo de servidor" };
        }

        // Un evento en borrador se puede editar y previsualizar en el dashboard,
        // pero no se ejecuta: solo los publicados llegan al jugador.
        if (dialogue.estado === 'borrador') {
            console.warn(`[dialogoManager] El evento '${dialogueId}' está en borrador: no se ejecuta.`);
            if (interaction && !interaction.replied && !interaction.deferred) {
                await interaction.reply({ content: "Este evento todavía está en borrador 〒▽〒", flags: ["Ephemeral"] }).catch(() => {});
            }
            return { success: false, error: "Diálogo en borrador" };
        }

        // 1. Verificar límite de ejecuciones (limite) vs repetido en personaje activo
        const charDoc = await this.obtenerPersonajeActivo(user.id, options.charId || options.soulId);

        if (charDoc) {
            const eventosArray = charDoc.estado?.eventosDialogos || [];
            const existingEntry = eventosArray.find(e => e.ID === dialogueId);
            const repetido = existingEntry?.repetido || 0;
            const limite = dialogue.limite;

            if (limite !== null && limite !== undefined && Number(limite) > 0 && repetido >= Number(limite)) {
                if (interaction) {
                    if (!interaction.replied && !interaction.deferred) {
                        await interaction.reply({ content: "Has alcanzado el límite de ejecuciones para este diálogo.", flags: ["Ephemeral"] });
                    } else {
                        await interaction.followUp({ content: "Has alcanzado el límite de ejecuciones para este diálogo.", flags: ["Ephemeral"] });
                    }
                }
                return { success: false, error: "Límite alcanzado" };
            }
        }

        if (this.activeDialogues.get(user.id)) {
            if (!interaction) {
                return { success: false, error: "Ya hay un dialogo activo" };
            }
            return interaction.reply({ content: "Ya hay un dialogo activo", flags: ["Ephemeral"] });
        }

        if (dialogue?.requisitos && !this.checkRequirements(dialogue?.requisitos, user.id, options)) {
            return false;
        }

        const targetObj = typeof dialogue.canal === 'object' ? (dialogue.canal?.Objetivo || "MD") : (dialogue.canal || "MD");
        const channelId = typeof dialogue.canal === 'object' ? (dialogue.canal?.ID || null) : null;

        this.activeDialogues.set(user.id, {
            type,
            dialogueId,
            currentStep: 0,
            stepResolved: true, // Un botón anterior no puede saltar a acciones antes de la primera pregunta.
            messageIds: [],
            context: options.context || {},
            datems: options.context?.code,
            savedMessages: {},
            messageQueue: [],
            targetObj,
            channelId,
            limite: dialogue.limite ?? null,
            isFirstExploracion: Boolean(options.isFirstExploracion || dialogueId === 'first_exploracion'),
            soulId: options.soulId || null,
            charId: charDoc?._id ?? options.charId ?? null,
            charDoc: charDoc || null,
            // Roles del miembro para las condiciones de $rol. Los nodos de rol los actualizan.
            rolesMiembro: await rolesDialogo.rolesDelMiembro(user, interaction)
        });

        // Con nodos Destino cada rama elige MD o efímero: sin «la magia se acomoda» ni
        // «revisa tus MD» al empezar. Se responde en efímero ya (Discord da 3 s) y el
        // primer mensaje, o el aviso de MD si la rama va por MD, ocupa esa respuesta.
        if (interaction && usaDestinos(dialogue)) {
            const datos = this.activeDialogues.get(user.id);
            datos.usaDestinos = true;
            if (!interaction.replied && !interaction.deferred) {
                await interaction.deferReply({ flags: ['Ephemeral'] }).catch(() => {});
                if (interaction.deferred) datos.respuestaPendiente = interaction.id;
            }
            await this.processNextStep(interaction, user);
            return true;
        }

        // Si el objetivo es MD y viene de una interacción en un canal
        if (targetObj === "MD" && interaction) {
            const isAlreadyInDM = !interaction.guildId || Boolean(interaction.channel?.isDMBased?.());

            // El MD se abre ANTES de responder en el canal: así el aviso puede enlazar a
            // él, y si el usuario tiene los MD cerrados se le avisa en vez de dejarle
            // esperando un mensaje que nunca llegará.
            let md, waitMsg;
            try {
                md = await user.createDM();
                waitMsg = await md.send({ content: "-# Dale un instante a la magia para acomodarse." });
            } catch (errMD) {
                console.warn(`[dialogoManager] No se pudo abrir el MD de ${user.id}:`, errMD.message);
                this.activeDialogues.delete(user.id);
                const aviso = { content: "No puedo enviarte mensajes directos 〒▽〒. Activa los MD de este servidor e inténtalo de nuevo.", flags: ["Ephemeral"] };
                if (!interaction.replied && !interaction.deferred) await interaction.reply(aviso).catch(() => {});
                else await interaction.followUp(aviso).catch(() => {});
                return false;
            }

            if (!isAlreadyInDM) {
                const plantillaAviso = dialogue.mensajeMDPersonalizado
                    || "Revisa tus mensajes directos. Alguien tiene algo que decirte. [Haz click aquí para ir al mensaje].md";
                // Se enlaza al CANAL del MD, no al mensaje de espera: ese se borra tras el
                // cooldown y el enlace acabaría apuntando a un mensaje inexistente.
                const conEnlaces = this.convertirEnlacesMD(plantillaAviso, `https://discord.com/channels/@me/${md.id}`);
                const contextData = { interaction, user, userData: this.activeDialogues.get(user.id), context: options.context || {} };
                const replyContent = await this.parseTextAsync(conEnlaces, contextData);

                if (!interaction.replied && !interaction.deferred) {
                    await interaction.reply({ content: replyContent, flags: ["Ephemeral"] });
                } else {
                    await interaction.followUp({ content: replyContent, flags: ["Ephemeral"] });
                }
            } else {
                if (!interaction.replied && !interaction.deferred) {
                    await interaction.deferUpdate().catch(() => {});
                }
            }

            const waitSeconds = Number(dialogue.cooldownEspera) > 0 ? Number(dialogue.cooldownEspera) : 5;

            if (waitMsg?.id) {
                const currentActive = this.activeDialogues.get(user.id);
                if (currentActive) {
                    currentActive.savedMessages['cooldownWaitMsg'] = waitMsg.id;
                    this.activeDialogues.set(user.id, currentActive);
                }
            }

            setTimeout(async () => {
                const activeData = this.activeDialogues.get(user.id);
                if (activeData?.savedMessages?.['cooldownWaitMsg']) {
                    try {
                        const cWaitMsg = await md.messages.fetch(activeData.savedMessages['cooldownWaitMsg']);
                        if (cWaitMsg) await cWaitMsg.delete();
                    } catch (e) {
                        console.error('[dialogoManager] Error borrando mensaje de espera cooldown:', e.message);
                    }
                    delete activeData.savedMessages['cooldownWaitMsg'];
                }
                await this.processNextStep(interaction, user);
            }, waitSeconds * 1000);

            return true;
        }

        // Eventos grupales: sin interacción y con sinEsperar, el primer tramo del diálogo
        // corre en segundo plano para que todos los participantes arranquen a la vez.
        if (!interaction && options.sinEsperar) {
            this.processNextStep(null, user).catch(err => console.error(`[dialogoManager] Error en '${dialogueId}' para ${user.id}:`, err));
            return true;
        }

        await this.processNextStep(interaction, user);
        return true;
    }

    /**
     * Convierte la sintaxis [texto].md del mensaje de inicio en un enlace markdown al
     * MD del usuario. Se aplica ANTES de resolver los {tags}, para que solo cuenten los
     * enlaces que escribe el admin y no lo que pueda aportar un jugador en una variable.
     * Un [texto](url) normal no lleva ".md" detrás, así que se respeta tal cual.
     */
    convertirEnlacesMD(texto, url) {
        if (!texto || typeof texto !== 'string' || !url) return texto || '';
        return texto.replace(/\[([^\]\n]+)\]\.md\b/g, (_, etiqueta) => `[${etiqueta}](${url})`);
    }

    // Se ejecuta también al iniciar sin interacción (por ejemplo en un evento grupal).
    async ejecutarAccionAutomatica(paso, { interaction, user, userData }) {
        const { actionType, actionParam, cantidad } = paso;
        if (actionType === 'item' || actionType === 'dar_hechizo' || actionType === 'quitar_item') {
            // Marcar antes de la primera espera. Volver atrás no duplica un premio.
            const premios = userData.premiosEntregados ??= new Set();
            const clave = paso.nodoId ?? paso.step;
            if (premios.has(clave)) return;
            premios.add(clave);
        }

        const contexto = { interaction, user, userData };
        switch (actionType) {
            case 'item': {
                const resultado = await this.handleDarItem(actionParam, { ...contexto, cantidad });
                if (!resultado.success || resultado.recortado) {
                    const aviso = resultado.aviso || resultado.messages;
                    console.warn('[dialogoManager] Entrega de objeto incompleta:', actionParam, aviso);
                    if (resultado.lleno || resultado.recortado) {
                        await user.send({ content: aviso, allowedMentions: { parse: [] } });
                    }
                }
                break;
            }
            case 'dar_hechizo':
                await this.handleDarHechizo(actionParam, contexto);
                break;
            case 'quitar_item': {
                const r = await this.handleQuitarItem(actionParam, { ...contexto, cantidad, todas: paso.todas === true });
                if (!r.success) console.warn('[dialogoManager] No se pudo quitar el objeto:', actionParam, r.messages);
                break;
            }
            case 'dar_rol':
            case 'quitar_rol': {
                const r = await rolesDialogo.cambiarRol(user, actionParam, actionType === 'dar_rol', `Diálogo ${userData.dialogueId}`, {
                    characterId: userData.charId ?? userData.charDoc?._id ?? null
                });
                if (!r.ok) console.warn(`[dialogoManager] {${actionType}} ${actionParam} en '${userData.dialogueId}' para ${user.id}: ${r.motivo}`);
                if (r.roles) userData.rolesMiembro = r.roles;
                break;
            }
            case 'inventory':
                await this.handleShowInventory(null, contexto);
                break;
            case 'close_inventory':
                await this.handleCloseInventory(null, contexto);
                break;
            case 'perfil': {
                const messageOptions = {};
                await this.handleShowPerfil(null, { ...contexto, messageOptions });
                if (messageOptions.components?.length) await user.send(messageOptions);
                break;
            }
        }
    }

    async processNextStep(interaction, member) {
        const user = interaction?.user || member;
        const userData = this.activeDialogues.get(user.id);

        if (!userData) return false;

        if (userData.skipTimeout) {
            clearTimeout(userData.skipTimeout);
            delete userData.skipTimeout;
        }

        const dialogue = this.obtenerDialogoPorId(userData.type, userData.dialogueId);
        const stepsList = pasosDeDialogo(dialogue);
        let currentDialogue = stepsList[userData.currentStep];

        // Los controles avanzan en orden sin temporizador ni mensaje de relleno.
        let saltosDeControl = 0;
        const accionesDelTramo = new Set();
        while (esPasoDeControl(currentDialogue)) {
            if (++saltosDeControl > 100 || accionesDelTramo.has(userData.currentStep)) {
                console.error(`[dialogoManager] Bucle de nodos de control en '${userData.dialogueId}': se corta el diálogo.`);
                userData.currentStep = stepsList.length;
                currentDialogue = undefined;
                break;
            }

            if (currentDialogue.control === 'accion') {
                accionesDelTramo.add(userData.currentStep);
                try {
                    await this.ejecutarAccionAutomatica(currentDialogue, { interaction, user, userData });
                } catch (err) {
                    console.error('[dialogoManager] Error en acción del diálogo:', userData.dialogueId, currentDialogue.nodoId, err);
                }
                if (this.activeDialogues.get(user.id) !== userData) return false;
                userData.currentStep = Number(currentDialogue.nextStep);
            } else if (currentDialogue.control === 'variable') {
                const { aplicarSetVar } = require('../interaction/dialogoAcciones');
                for (const setVar of currentDialogue.setVars || []) {
                    aplicarSetVar(userData, dialogue, setVar);
                }
                userData.currentStep = Number(currentDialogue.nextStep);
            } else if (currentDialogue.control === 'aleatorio') {
                const clave = `${userData.dialogueId}|${currentDialogue.nodoId}|${userData.charId ?? user.id}`;
                const anterior = currentDialogue.noRepetir ? ultimaOpcionAleatoria.get(clave) : undefined;
                const indice = elegirOpcionAleatoria(currentDialogue.opciones, anterior);
                if (currentDialogue.noRepetir) ultimaOpcionAleatoria.set(clave, indice);
                userData.currentStep = Number(currentDialogue.opciones[indice]?.step ?? stepsList.length);
            } else if (currentDialogue.control === 'destino') {
                // Sin interacción no hay efímero posible (eventos lanzados por el bot): MD
                userData.targetObj = currentDialogue.destino === 'efimero' && interaction ? 'Efimero' : 'MD';
                userData.currentStep = Number(currentDialogue.nextStep);
            } else if (currentDialogue.control === 'condicion') {
                const { evaluarCondicion } = require('./dialogoCondiciones');
                const cumple = evaluarCondicion(currentDialogue.condicion, this.contextoConSistema(userData), dialogue?.variables);
                userData.currentStep = Number(cumple ? currentDialogue.siStep : currentDialogue.noStep);
            } else {
                // Fin: su hook es el que se ejecuta, no el del evento entero
                userData.finHook = currentDialogue.onComplete || null;
                userData.currentStep = stepsList.length;
            }

            this.activeDialogues.set(user.id, userData);
            currentDialogue = stepsList[userData.currentStep];
        }

        if (!currentDialogue) {
            console.log(`[dialogoManager] Finalizando diálogo '${userData.dialogueId}' para usuario ${user.id}`);
            
            // Si era la primera exploración, marcar en la base de datos Soul 'aplicado = true' AHORA que terminó el diálogo
            if (userData.isFirstExploracion || userData.dialogueId === "first_exploracion") {
                try {
                    const clientdb = require('../Server');
                    const dbRol = clientdb.db("Rol_db");
                    let sId = userData.soulId || userData.charId;
                    if (!sId) {
                        const activeChar = await this.obtenerPersonajeActivo(user.id);
                        sId = activeChar?._id;
                    }
                    if (sId) {
                        const numSId = Number(sId);
                        const sQuery = isNaN(numSId) ? { _id: String(sId) } : { $or: [{ _id: numSId }, { _id: String(sId) }] };
                        await dbRol.collection("Soul").updateOne(
                            sQuery,
                            {
                                $set: {
                                    "registros.firstExploracion.aplicado": true,
                                    "registros.firstExploracion.fecha": new Date()
                                }
                            }
                        );
                        console.log(`✨ [dialogoManager] Primera exploración completada exitosamente. Registrado 'firstExploracion.aplicado = true' en Soul ${sId}.`);
                    }
                } catch (e) {
                    console.error('[dialogoManager] Error actualizando primeraExploracion en Soul:', e);
                }
            }

            this.activeDialogues.delete(user.id);
            if (interaction && userData.respuestaPendiente === interaction.id) {
                await interaction.deleteReply().catch(() => {});
            }
            const hookFinal = userData.finHook !== undefined ? userData.finHook : dialogue?.onComplete;

            const charDoc = userData.charDoc || await this.obtenerPersonajeActivo(
                user.id,
                userData.context?.characterId || userData.charId || userData.soulId
            );
            const vinculos = await this.persistirVinculos(dialogue, userData, charDoc, hookFinal);

            if (hookFinal) {
                this.executeActions(hookFinal, interaction, userData.context, user, { charDoc, vinculos });
            }
            await this.recordDialogueCompletion(user.id, userData.dialogueId, userData.currentStep, true, userData.charId || userData.soulId);
            require('./eventosManager').alTerminarDialogo(userData.context, user.id);
            return true;
        }

        // Variantes condicionales: se elige UNA vez, al renderizar, y se guarda el índice.
        // Al hacer clic el handler relee el paso, y para entonces el contexto puede haber
        // cambiado (el setVar se aplica en el propio clic); reevaluar podría escoger otra
        // variante y desviar su nextStep. Con el índice, render y clic ven el mismo paso.
        const { resolverVariante, pasoConVariante } = require('./dialogoCondiciones');
        userData.varianteActiva = resolverVariante(currentDialogue.variantes, this.contextoConSistema(userData), dialogue?.variables);
        currentDialogue = pasoConVariante(currentDialogue, userData.varianteActiva);
        this.activeDialogues.set(user.id, userData);

        // Guardar el mensaje de la pregunta, independientemente de la clave de edición.
        let mensajeDelPaso;
        if (currentDialogue.multipleMessages) {
            await this.processMultipleMessages(currentDialogue.multipleMessages, interaction, userData, user);
        } else {
            mensajeDelPaso = await this.sendEditMessage(currentDialogue, interaction, userData, 0, user);
        }

        const hasComponents = (Array.isArray(currentDialogue.components) && currentDialogue.components.length > 0) || (Array.isArray(currentDialogue.buttons) && currentDialogue.buttons.length > 0);

        // Si el paso tiene componentes (botones)
        if (hasComponents) {
            const stepToken = Date.now() + "_" + Math.random().toString(36).substring(2, 8);
            userData.stepLockToken = stepToken;
            userData.stepMessageId = mensajeDelPaso?.id;
            userData.stepResolved = false;

            // Si esperarRespuesta es true: ignora pause/delay y espera indefinidamente al usuario
            if (currentDialogue.esperarRespuesta === true) {
                this.activeDialogues.set(user.id, userData);
                return true;
            }

            // Si esperarRespuesta es false: toma el pause/delay de respuesta como timeout
            const timeoutMs = Number(currentDialogue.delay) || Number(currentDialogue.skip) || 10000;
            const timeoutId = setTimeout(async () => {
                const active = this.activeDialogues.get(user.id);
                if (!active || active.stepLockToken !== stepToken || active.stepResolved) {
                    return;
                }
                active.stepResolved = true;
                delete active.skipTimeout;
                this.activeDialogues.set(user.id, active);

                console.log(`[dialogoManager] Timeout expirado de forma atómica para paso ${active.currentStep} en '${active.dialogueId}'`);

                const tAction = currentDialogue.timeoutAction || 'next';
                if (tAction === 'jump' && currentDialogue.timeoutTarget !== undefined) {
                    await this.jumpToStep(user.id, Number(currentDialogue.timeoutTarget), interaction);
                } else if (tAction === 'next') {
                    if (currentDialogue.nextStep !== undefined && currentDialogue.nextStep !== null && currentDialogue.nextStep !== '') {
                        active.currentStep = Number(currentDialogue.nextStep);
                    } else {
                        active.currentStep++;
                    }
                    this.activeDialogues.set(user.id, active);
                    await this.processNextStep(interaction, user);
                } else {
                    // 'none': se queda sin avanzar
                }
            }, timeoutMs);

            userData.skipTimeout = timeoutId;
            this.activeDialogues.set(user.id, userData);
            return true;
        }

        // Si el paso NO tiene componentes: flujo normal con delay
        const currentDelay = Number(currentDialogue.delay) || 0;
        if (currentDelay > 0) {
            await new Promise(resolve => setTimeout(resolve, currentDelay));
        }

        if (currentDialogue.nextStep !== undefined && currentDialogue.nextStep !== null && currentDialogue.nextStep !== '') {
            userData.currentStep = Number(currentDialogue.nextStep);
        } else {
            userData.currentStep++;
        }
        this.activeDialogues.set(user.id, userData);

        await this.processNextStep(interaction, user);

        return true;
    }

    async processMultipleMessages(messages, interaction, userData, member) {
        const user = interaction || member;
        const processPromises = messages.map((msg, index) => {
            return this.sendEditMessage(msg, interaction, userData, index, user);
        });
        await Promise.all(processPromises);
    }

    async sendEditMessage(dialogueData, interaction, userData, messageIndex = 0, member) {
        const user = interaction?.user || member;

        // Rama en efímero: solo la ve el jugador, en el canal donde pulsó
        if (userData?.targetObj === "Efimero") {
            if (interaction) {
                const opciones = await this.buildMessageOptions(dialogueData, userData, interaction, user);
                return this.enviarEfimero(dialogueData, opciones, interaction, userData, messageIndex, user);
            }
            console.warn(`[dialogoManager] '${userData.dialogueId}': rama en efímero sin interacción, se envía por MD.`);
        }

        // Primera vez que una rama va por MD: se avisa al jugador en el canal
        if (userData?.usaDestinos && userData.targetObj !== "Canal") {
            await this.avisarMD(interaction, userData, user);
        }

        let targetChannel;
        if (userData?.targetObj === "Canal") {
            if (userData?.channelId) {
                const clientObj = this.client || interaction?.client || require('../bot');
                try {
                    targetChannel = await clientObj.channels.fetch(userData.channelId);
                } catch (e) {
                    console.error('[dialogoManager] No se pudo obtener canal especificado:', e);
                }
            }
            if (!targetChannel && interaction?.channel) {
                targetChannel = interaction.channel;
            }
            if (!targetChannel) {
                targetChannel = await user.createDM();
            }
        } else {
            targetChannel = await user.createDM();
        }

        const { savedMessages } = userData;
        const messageOptions = await this.buildMessageOptions(dialogueData, userData, interaction, user);

        const isEphemeral = Boolean(dialogueData.ephemeral) || 
            Boolean(dialogueData.action?.ephemeral) ||
            (dialogueData.content && dialogueData.content.includes('{ephemeral}')) ||
            (dialogueData.embeds && dialogueData.embeds.some(e => e.description?.includes('{ephemeral}') || e.title?.includes('{ephemeral}')));

        if (isEphemeral) {
            let message;
            if (interaction) {
                message = await interaction.followUp({ ...messageOptions, flags: ["Ephemeral"] });
            } else {
                message = await targetChannel.send(messageOptions);
            }
            return message;
        }

        const actionObj = dialogueData.action || (dialogueData.type ? { type: dialogueData.type } : null);
        if (!actionObj) return;

        let { type, guardar, target } = actionObj;

        let messageId = target ? savedMessages[target] : userData.messageIds[messageIndex];
        let message;

        // Editar sin mensaje que editar (nadie guardó `target`, o el que hay es un efímero
        // de otra rama): se manda uno nuevo y se guarda donde lo buscará la siguiente
        // edición. Sin esto messages.fetch(undefined) devuelve una colección y cada paso
        // acababa en un mensaje público nuevo.
        if (type === "edit" && (!messageId || userData.efimeros?.has(messageId))) {
            type = "send";
            guardar = target || guardar;
        }

        try {
            switch (type) {
                case "edit":
                    try {
                        message = await targetChannel.messages.fetch(messageId);

                        // Si el paso de edición no tiene embeds, enviar array vacío [] para que Discord los elimine del mensaje
                        if (!messageOptions.embeds || messageOptions.embeds.length === 0) {
                            messageOptions.embeds = [];
                        }

                        // Si el paso de edición no tiene componentes (y no es IsComponentsV2), enviar array vacío [] para que Discord elimine los botones existentes
                        if (!messageOptions.flags?.includes("IsComponentsV2") && (!messageOptions.components || messageOptions.components.length === 0)) {
                            messageOptions.components = [];
                        }

                        // Verificar que no se intente editar un mensaje dejándolo completamente vacío (DiscordAPIError 50006)
                        const hasContent = typeof messageOptions.content === 'string' && messageOptions.content.trim().length > 0;
                        const hasEmbeds = Array.isArray(messageOptions.embeds) && messageOptions.embeds.length > 0;
                        const hasComponents = Array.isArray(messageOptions.components) && messageOptions.components.length > 0;
                        const hasFiles = Array.isArray(messageOptions.files) && messageOptions.files.length > 0;

                        if (!hasContent && !hasEmbeds && !hasComponents && !hasFiles) {
                            if (message.content && message.content.trim().length > 0) {
                                messageOptions.content = message.content;
                            } else {
                                messageOptions.content = "\u200B";
                            }
                        }

                        await message.edit(messageOptions);
                    } catch (error) {
                        console.error(`[dialogoManager] No se pudo editar el mensaje (${error.message || error}): se manda uno nuevo.`);
                        // Nunca un mensaje público de relleno: en un canal, efímero; en MD, en el MD
                        if (interaction && userData?.targetObj === "Canal") {
                            message = await this.enviarEfimero({ action: { type: "send", guardar: target } }, messageOptions, interaction, userData, messageIndex, user);
                        } else {
                            message = await targetChannel.send({ ...messageOptions });
                            if (target) userData.savedMessages[target] = message.id;
                            else userData.messageIds[messageIndex] = message.id;
                            this.activeDialogues.set(user.id, userData);
                        }
                    }
                    break;
                case "send":
                    if (interaction && userData?.targetObj === "Canal") {
                        if (interaction.replied || interaction.deferred) {
                            message = await interaction.followUp({ ...messageOptions, fetchReply: true });
                        } else {
                            await interaction.deferReply({ flags: [dialogueData.ephemeral ? "Ephemeral" : ''] });
                            message = await interaction.editReply(messageOptions);
                        }
                    } else {
                        try {
                            message = await targetChannel.send({ ...messageOptions });
                        } catch (errEnvio) {
                            // MD cerrados en un diálogo por ramas: la rama sigue en efímero
                            if (!(userData?.usaDestinos && interaction)) throw errEnvio;
                            console.warn(`[dialogoManager] MD cerrado de ${user.id}, la rama sigue en efímero:`, errEnvio.message);
                            userData.targetObj = "Efimero";
                            return this.enviarEfimero({ action: { type: "send", guardar } }, messageOptions, interaction, userData, messageIndex, user);
                        }
                    }

                    if (guardar) {
                        userData.savedMessages[guardar] = message.id;
                    } else {
                        userData.messageIds[messageIndex] = message.id;
                    }

                    this.activeDialogues.set(user.id, userData);
                    break;
                case "delete":
                    try {
                        message = await targetChannel.messages.fetch(messageId);
                        await message.delete(messageOptions);
                        if (messageId) {
                            delete userData.savedMessages[target];
                        }
                    } catch (error) {
                        console.error(`Error al intentar borrar el mensaje: ${error}`);
                        if (interaction) {
                            await interaction.followUp({ content: "-# Se supone que se debería borrar el mensaje, pero no puedo.\n-# Shh, no le digas a nadie (>ᴗ•)", flags: ["Ephemeral"] });
                        }
                    }
                    break;
                default:
                    break;
            }
        } catch (error) {
            console.error(`Error en la acción de mensaje '${type}':`, error);
        }

        await this.guardarCartaPendiente(userData, message);
        return message;
    }

    /**
     * Envía, edita o borra un mensaje efímero de una rama en efímero.
     *
     * Un efímero solo se puede editar con el token de una interacción (15 min): la
     * del botón que está en ese mensaje, o la que lo creó. Si ninguna sirve (el
     * jugador lo descartó o el token caducó), se vuelve a mandar como efímero nuevo.
     */
    async enviarEfimero(dialogueData, messageOptions, interaction, userData, messageIndex, user) {
        const actionObj = dialogueData.action || (dialogueData.type ? { type: dialogueData.type } : { type: "send" });
        const { type, guardar, target } = actionObj;
        userData.efimeros ??= new Map();
        userData.savedMessages ??= {};
        const messageId = target ? userData.savedMessages[target] : userData.messageIds[messageIndex];

        if (type === "delete") {
            if (messageId && userData.efimeros.has(messageId)) await this.borrarEfimero(messageId, interaction, userData);
            if (target) delete userData.savedMessages[target];
            return undefined;
        }

        let message = null;
        if (type === "edit" && messageId && userData.efimeros.has(messageId)) {
            message = await this.editarEfimero(messageId, this.opcionesDeEdicion(messageOptions), interaction, userData);
        }
        if (!message) {
            try {
                message = await this.responderEfimero(interaction, userData, messageOptions);
            } catch (err) {
                console.error(`[dialogoManager] No se pudo enviar el efímero de '${userData.dialogueId}':`, err.message);
                return undefined;
            }
            const clave = guardar || (type === "edit" ? target : null);
            if (clave) userData.savedMessages[clave] = message.id;
            else userData.messageIds[messageIndex] = message.id;
        }
        this.activeDialogues.set(user.id, userData);
        return message;
    }

    /** reply, editReply de la respuesta en espera o followUp: siempre efímero. */
    async responderEfimero(interaction, userData, opciones) {
        userData.efimeros ??= new Map();
        const flags = new MessageFlagsBitField(opciones.flags ?? 0);
        let message;
        let original = false;
        if (userData.respuestaPendiente && userData.respuestaPendiente === interaction.id) {
            // La respuesta en espera ya es efímera; editReply no acepta ese flag
            delete userData.respuestaPendiente;
            message = await interaction.editReply(this.conFlags(opciones, flags.remove("Ephemeral")));
            original = true;
        } else if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({ ...opciones, flags: flags.add("Ephemeral").bitfield });
            message = await interaction.fetchReply();
            original = true;
        } else {
            message = await interaction.followUp({ ...opciones, flags: flags.add("Ephemeral").bitfield });
        }
        userData.efimeros.set(message.id, { interaccion: interaction, original });
        return message;
    }

    /** Edita un efímero con el token que pueda. null si ya no existe o no se puede. */
    async editarEfimero(messageId, opciones, interaction, userData) {
        const creado = userData.efimeros.get(messageId);
        const intentos = [];
        // El botón pulsado está en ese mensaje: su interacción lo edita (tras deferUpdate)
        if (interaction?.message?.id === messageId && (interaction.deferred || interaction.replied)) {
            intentos.push(() => interaction.editReply(opciones));
        }
        if (creado?.interaccion) {
            intentos.push(creado.original
                ? () => creado.interaccion.editReply(opciones)
                : () => creado.interaccion.webhook.editMessage(messageId, opciones));
        }
        for (const intento of intentos) {
            try {
                const editado = await intento();
                if (editado?.id) return editado;
            } catch (err) {
                // 10008: el jugador lo descartó. 50027: token caducado. Se prueba el siguiente.
            }
        }
        userData.efimeros.delete(messageId);
        return null;
    }

    async borrarEfimero(messageId, interaction, userData) {
        const creado = userData.efimeros.get(messageId);
        userData.efimeros.delete(messageId);
        try {
            if (interaction?.message?.id === messageId && (interaction.deferred || interaction.replied)) {
                await interaction.deleteReply();
            } else if (creado?.original) {
                await creado.interaccion.deleteReply();
            } else if (creado?.interaccion) {
                await creado.interaccion.webhook.deleteMessage(messageId);
            }
        } catch {
            // Ya no estaba: no hay nada que borrar
        }
    }

    /** Copia de las opciones con esos flags; sin la clave si no queda ninguno (al editar no se tocan). */
    conFlags(opciones, flags) {
        const copia = { ...opciones };
        if (flags.bitfield) copia.flags = flags.bitfield;
        else delete copia.flags;
        return copia;
    }

    /** Al editar, lo que el paso no trae se vacía (embeds, botones) y nunca queda vacío. */
    opcionesDeEdicion(messageOptions) {
        const flags = new MessageFlagsBitField(messageOptions.flags ?? 0).remove("Ephemeral");
        const opciones = this.conFlags(messageOptions, flags);
        const esV2 = flags.has("IsComponentsV2");
        if (!esV2 && (!opciones.embeds || opciones.embeds.length === 0)) opciones.embeds = [];
        if (!esV2 && (!opciones.components || opciones.components.length === 0)) opciones.components = [];
        const vacio = !(typeof opciones.content === "string" && opciones.content.trim())
            && !opciones.embeds?.length && !opciones.components?.length && !opciones.files?.length;
        if (vacio) opciones.content = "\u200B";
        return opciones;
    }

    /**
     * Diálogos por ramas: la primera vez que una rama va por MD y el jugador está en
     * un canal del servidor, se le avisa allí (efímero) con el enlace a su MD.
     */
    async avisarMD(interaction, userData, user) {
        if (userData.avisoMD || userData.targetObj === "Efimero") return;
        userData.avisoMD = true;
        if (!interaction) return;
        if (!interaction.guildId) {
            // Ya está en el MD: la respuesta en espera no hace falta
            if (userData.respuestaPendiente === interaction.id) {
                delete userData.respuestaPendiente;
                await interaction.deleteReply().catch(() => {});
            }
            return;
        }
        try {
            const md = await user.createDM();
            const dialogue = this.obtenerDialogoPorId(userData.type, userData.dialogueId);
            const plantilla = dialogue?.mensajeMDPersonalizado
                || "Revisa tus mensajes directos. Alguien tiene algo que decirte. [Haz click aquí para ir al mensaje].md";
            const conEnlaces = this.convertirEnlacesMD(plantilla, `https://discord.com/channels/@me/${md.id}`);
            const content = await this.parseTextAsync(conEnlaces, { interaction, user, userData, context: userData.context || {} });
            await this.responderEfimero(interaction, userData, { content });
        } catch (err) {
            console.warn(`[dialogoManager] No se pudo avisar del MD a ${user.id}:`, err.message);
        }
    }

    /**
     * Si este paso pintó la carta pre-apertura ({show_guia_principiante}), guarda en
     * el personaje dónde quedó: el trabajo de la Campana la editará con la final.
     */
    async guardarCartaPendiente(userData, message) {
        const pendiente = userData?.cartaPendiente;
        if (!pendiente) return;
        delete userData.cartaPendiente;
        if (!message?.id || !message?.channelId) return;
        try {
            const clientdb = require('../Server');
            await clientdb.db("Rol_db").collection("Personajes").updateOne(
                { _id: pendiente.charId },
                {
                    $set: { cartaMsg: { canalId: message.channelId, mensajeId: message.id }, cartaActualizada: false },
                    $unset: { cartaFallida: "", cartaReenviada: "", cartaError: "" }
                }
            );
        } catch (err) {
            console.error('[dialogoManager] No se pudo guardar cartaMsg:', err.message);
        }
    }

    async buildMessageOptions(dialogueData, userData, interaction, user) {
        const messageOptions = {};
        const contextData = { interaction, user, userData, context: userData?.context || {}, messageOptions };

        if (dialogueData.content) {
            messageOptions.content = await this.parseTextAsync(dialogueData.content, contextData);
        }

        if (dialogueData.embeds && Array.isArray(dialogueData.embeds) && dialogueData.embeds.length > 0) {
            messageOptions.embeds = await Promise.all(dialogueData.embeds.map(async embed => {
                const embedBuilder = new EmbedBuilder();

                if (embed.title) {
                    const titleStr = await this.parseTextAsync(embed.title, contextData);
                    if (titleStr && titleStr.trim()) embedBuilder.setTitle(titleStr);
                }
                if (embed.description) {
                    const descStr = await this.parseTextAsync(embed.description, contextData);
                    if (descStr && descStr.trim()) embedBuilder.setDescription(descStr);
                }
                if (embed.color) {
                    try { embedBuilder.setColor(embed.color); } catch (e) {}
                }
                if (embed.footer) {
                    const fTextRaw = typeof embed.footer === 'string' ? embed.footer : (embed.footer.text || '');
                    const fTextParsed = await this.parseTextAsync(fTextRaw, contextData);
                    if (fTextParsed && fTextParsed.trim()) {
                        const fIconRaw = typeof embed.footer === 'object' ? (embed.footer.icon_url || embed.footer.iconURL) : undefined;
                        const fIconParsed = fIconRaw ? await this.parseTextAsync(fIconRaw, contextData) : undefined;
                        embedBuilder.setFooter({
                            text: fTextParsed,
                            iconURL: (fIconParsed && fIconParsed.trim()) ? fIconParsed : undefined
                        });
                    }
                }
                if (embed.thumbnail) {
                    const thumbUrlRaw = typeof embed.thumbnail === 'string' ? embed.thumbnail : (embed.thumbnail.url || '');
                    const thumbUrlParsed = thumbUrlRaw ? await this.parseTextAsync(thumbUrlRaw, contextData) : '';
                    if (thumbUrlParsed && thumbUrlParsed.trim() && (thumbUrlParsed.startsWith('http://') || thumbUrlParsed.startsWith('https://'))) {
                        embedBuilder.setThumbnail(thumbUrlParsed);
                    }
                }
                if (embed.image) {
                    const imgUrlRaw = typeof embed.image === 'string' ? embed.image : (embed.image.url || '');
                    const imgUrlParsed = imgUrlRaw ? await this.parseTextAsync(imgUrlRaw, contextData) : '';
                    if (imgUrlParsed && imgUrlParsed.trim() && (imgUrlParsed.startsWith('http://') || imgUrlParsed.startsWith('https://'))) {
                        embedBuilder.setImage(imgUrlParsed);
                    }
                }
                if (embed.author) {
                    const authNameRaw = typeof embed.author === 'string' ? embed.author : (embed.author.name || '');
                    const authNameParsed = await this.parseTextAsync(authNameRaw, contextData);
                    if (authNameParsed && authNameParsed.trim()) {
                        const authIconRaw = typeof embed.author === 'object' ? (embed.author.icon_url || embed.author.iconURL) : undefined;
                        const authIconParsed = authIconRaw ? await this.parseTextAsync(authIconRaw, contextData) : undefined;
                        const authUrlRaw = typeof embed.author === 'object' ? embed.author.url : undefined;
                        const authUrlParsed = authUrlRaw ? await this.parseTextAsync(authUrlRaw, contextData) : undefined;
                        embedBuilder.setAuthor({
                            name: authNameParsed,
                            iconURL: (authIconParsed && authIconParsed.trim()) ? authIconParsed : undefined,
                            url: (authUrlParsed && authUrlParsed.trim()) ? authUrlParsed : undefined
                        });
                    }
                }

                if (embed.fields && Array.isArray(embed.fields) && embed.fields.length > 0) {
                    const validFields = [];
                    for (const field of embed.fields) {
                        const fName = await this.parseTextAsync(field.name || '', contextData);
                        const fVal = await this.parseTextAsync(field.value || '', contextData);
                        if ((fName && fName.trim()) || (fVal && fVal.trim())) {
                            validFields.push({
                                name: (fName && fName.trim()) ? fName : '\u200B',
                                value: (fVal && fVal.trim()) ? fVal : '\u200B',
                                inline: Boolean(field.inline)
                            });
                        }
                    }
                    if (validFields.length > 0) {
                        embedBuilder.addFields(validFields);
                    }
                }

                return embedBuilder;
            }));
        } else if (dialogueData.action?.type === 'edit' || dialogueData.type === 'edit') {
            messageOptions.embeds = [];
        }

        const comps = (Array.isArray(dialogueData.components) && dialogueData.components.length > 0)
            ? dialogueData.components
            : ((Array.isArray(dialogueData.buttons) && dialogueData.buttons.length > 0) ? dialogueData.buttons : null);

        if (comps && comps.length > 0) {
            messageOptions.components = await this.buildComponentsAsync(comps, contextData);
        } else if (dialogueData.action?.type === 'edit' || dialogueData.type === 'edit') {
            if (!messageOptions.flags?.includes("IsComponentsV2") && !messageOptions.components) {
                messageOptions.components = [];
            }
        }

        if (dialogueData.files) {
            messageOptions.files = dialogueData.files;
        }

        if (messageOptions.content === "" && messageOptions.components?.length > 0) {
            delete messageOptions.content;
        }

        return messageOptions;
    }

    async buildComponentsAsync(components, contextData) {
        const rows = [];
        let currentRow = new ActionRowBuilder();
        let currentComponents = 0;

        for (const component of components) {
            if (currentComponents >= 5) {
                rows.push(currentRow);
                currentRow = new ActionRowBuilder();
                currentComponents = 0;
            }

            const isButton = component.type === 'BUTTON' || component.type === 'button' || !component.type || component.type === 2;
            if (isButton) {
                const rawCustomId = component.customId || component.custom_id || '';
                const rawLabel = component.label || component.text || 'Botón';

                const button = new ButtonBuilder()
                    .setCustomId(await this.parseTextAsync(rawCustomId, contextData))
                    .setLabel(await this.parseTextAsync(rawLabel, contextData));

                let btnStyle = ButtonStyle.Secondary;
                const rawStyle = component.style;
                if (rawStyle === 1 || rawStyle === '1' || rawStyle === 'primary' || rawStyle === 'Primary') {
                    btnStyle = ButtonStyle.Primary;
                } else if (rawStyle === 2 || rawStyle === '2' || rawStyle === 'secondary' || rawStyle === 'Secondary') {
                    btnStyle = ButtonStyle.Secondary;
                } else if (rawStyle === 3 || rawStyle === '3' || rawStyle === 'success' || rawStyle === 'Success') {
                    btnStyle = ButtonStyle.Success;
                } else if (rawStyle === 4 || rawStyle === '4' || rawStyle === 'danger' || rawStyle === 'Danger') {
                    btnStyle = ButtonStyle.Danger;
                } else if (rawStyle === 5 || rawStyle === '5' || rawStyle === 'link' || rawStyle === 'Link') {
                    btnStyle = ButtonStyle.Link;
                }
                button.setStyle(btnStyle);

                if (component.emoji) button.setEmoji(component.emoji);
                if (component.disabled) button.setDisabled(true);
                if (component.url) {
                    button.setURL(component.url);
                    button.setStyle(ButtonStyle.Link);
                }

                currentRow.addComponents(button);
                currentComponents++;
            } else if (component.type === 'SELECT_MENU' || component.type === 'selectMenu') {
                const selectMenu = new StringSelectMenuBuilder()
                    .setCustomId(await this.parseTextAsync(component.customId, contextData))
                    .setPlaceholder(await this.parseTextAsync(component.placeholder, contextData))
                    .setMinValues(component.minValues || 1)
                    .setMaxValues(component.maxValues || 1)
                    .setDisabled(component.disabled || false);

                if (component.options) {
                    // Los campos opcionales solo se incluyen si tienen contenido: el builder
                    // rechaza `emoji: null` / `''` y una descripción vacía tumba el select entero
                    const options = await Promise.all(component.options.map(async option => {
                        const label = String(await this.parseTextAsync(option.label, contextData) || '').trim();
                        const opcion = {
                            label: (label || String(option.value || 'Opción')).slice(0, 100),
                            value: option.value,
                            default: option.default || false
                        };
                        const description = option.description ? String(await this.parseTextAsync(option.description, contextData) || '').trim() : '';
                        if (description) opcion.description = description.slice(0, 100);
                        const emoji = typeof option.emoji === 'string' ? option.emoji.trim() : option.emoji;
                        if (emoji && (typeof emoji === 'string' || emoji.id || emoji.name)) opcion.emoji = emoji;
                        return opcion;
                    }));
                    selectMenu.addOptions(options);
                }

                currentRow.addComponents(selectMenu);
                rows.push(currentRow);
                currentRow = new ActionRowBuilder();
                currentComponents = 0;
            }
        }

        if (currentComponents > 0) {
            rows.push(currentRow);
        }

        return rows;
    }

    async parseTextAsync(text, contextData) {
        if (!text || typeof text !== 'string') return '';
        const { interaction, user, userData } = contextData || {};
        const context = userData?.context || {};

        // Función de seguridad: sanea cualquier valor proveniente del usuario o personaje
        // eliminando llaves {} para garantizar que nunca sea interpretado como comando o tag
        const sanitizePlayerPlainValue = (val) => {
            if (val === null || val === undefined) return '';
            return String(val).replace(/[{}]/g, '');
        };

        const regex = /\{([^}]+)\}/g;
        const matches = [];
        let match;
        while ((match = regex.exec(text)) !== null) {
            matches.push({
                fullTag: match[0],
                tagContent: match[1],
                start: match.index,
                end: regex.lastIndex
            });
        }

        if (matches.length === 0) return text;

        // Evaluar cada tag una sola vez de forma lineal y segura
        for (const item of matches) {
            const parts = item.tagContent.split(':');
            const cmdName = parts[0].trim();
            const cmdParam = parts.slice(1).join(':').trim();

            if (this.commandHandlers.has(cmdName)) {
                try {
                    const handler = this.commandHandlers.get(cmdName);
                    const rep = await handler(cmdParam, { interaction, user, userData, context, messageOptions: contextData.messageOptions });
                    item.replacement = rep !== undefined && rep !== null ? String(rep) : '';
                } catch (errCmd) {
                    console.error(`[dialogoManager] Error en comando {${cmdName}}:`, errCmd);
                    item.replacement = '';
                }
            } else if (context[cmdName] !== undefined) {
                // Variables de contexto sanitizadas como texto plano
                item.replacement = sanitizePlayerPlainValue(context[cmdName]);
            } else if (cmdName === 'user_name') {
                item.replacement = sanitizePlayerPlainValue(user?.displayName || user?.username || 'Viajero');
            } else if (cmdName === 'user') {
                item.replacement = user?.id ? `<@${sanitizePlayerPlainValue(user.id)}>` : '@Viajero';
            } else if (cmdName === 'user_id') {
                item.replacement = sanitizePlayerPlainValue(user?.id);
            } else if (cmdName === 'character_id' || cmdName === 'char_id') {
                try {
                    let charDoc = userData?.charDoc;
                    if (!charDoc && user) {
                        const targetCharId = userData?.context?.characterId || userData?.charId || userData?.soulId;
                        charDoc = await this.obtenerPersonajeActivo(user.id, targetCharId);
                        if (userData && charDoc) userData.charDoc = charDoc;
                    }
                    const cId = charDoc ? charDoc._id : (userData?.charId || userData?.soulId || '');
                    item.replacement = sanitizePlayerPlainValue(cId);
                } catch (e) {
                    item.replacement = '';
                }
            } else if (cmdName === 'user_avatar') {
                const avatar = user?.displayAvatarURL?.() || '';
                item.replacement = sanitizePlayerPlainValue(avatar);
            } else if (cmdName === 'client_name') {
                const clientObj = this.client || interaction?.client;
                item.replacement = sanitizePlayerPlainValue(clientObj?.user?.username || 'Shuciika');
            } else if (cmdName === 'client') {
                const clientObj = this.client || interaction?.client;
                item.replacement = clientObj?.user?.id ? `<@${sanitizePlayerPlainValue(clientObj.user.id)}>` : '@Shuciika';
            } else if (cmdName === 'client_id') {
                const clientObj = this.client || interaction?.client;
                item.replacement = sanitizePlayerPlainValue(clientObj?.user?.id);
            } else if (cmdName === 'client_avatar') {
                const clientObj = this.client || interaction?.client;
                const avatar = clientObj?.user?.displayAvatarURL?.() || '';
                item.replacement = sanitizePlayerPlainValue(avatar);
            } else if (cmdName.startsWith('ch_')) {
                const pathKey = cmdName.slice(3);
                try {
                    let charDoc = userData?.charDoc;
                    if (!charDoc && user) {
                        const targetCharId = userData?.context?.characterId || userData?.charId || userData?.soulId;
                        charDoc = await this.obtenerPersonajeActivo(user.id, targetCharId);
                        if (userData && charDoc) userData.charDoc = charDoc;
                    }
                    if (charDoc) {
                        let val = undefined;
                        const perfil = charDoc.perfil || {};

                        if (pathKey.toLowerCase() === 'avatar' || pathKey.toLowerCase() === 'foto') {
                            val = perfil.avatarURL || charDoc.avatarURL;
                        } else if (pathKey.toLowerCase() === 'nombre') {
                            val = perfil.Nombre || charDoc.Nombre;
                        } else if (perfil[pathKey] !== undefined) {
                            val = perfil[pathKey];
                        } else {
                            const matchedKey = Object.keys(perfil).find(k => k.toLowerCase() === pathKey.toLowerCase());
                            if (matchedKey) {
                                val = perfil[matchedKey];
                            } else if (pathKey.includes('.')) {
                                const pParts = pathKey.split('.');
                                val = pParts.reduce((o, i) => (o ? o[i] : undefined), charDoc);
                            } else {
                                val = charDoc[pathKey];
                            }
                        }

                        item.replacement = sanitizePlayerPlainValue(val);
                    } else {
                        item.replacement = '';
                    }
                } catch (e) {
                    console.error('[dialogoManager] Error parseando tag de personaje:', e);
                    item.replacement = '';
                }
            } else {
                // Tag no reconocido: mantener intacto sin evaluar
                item.replacement = item.fullTag;
            }
        }

        // Construcción segura en un solo paso:
        // Los reemplazos se concatenan directamente por sus índices originales,
        // garantizando que NUNCA se vuelvan a evaluar o escanear como comandos
        let resultText = '';
        let cursor = 0;
        for (const item of matches) {
            resultText += text.slice(cursor, item.start);
            resultText += (item.replacement !== undefined ? item.replacement : '');
            cursor = item.end;
        }
        resultText += text.slice(cursor);

        return resultText;
    }

    /** IDs de los hooks de un onComplete (string, objeto o lista de ambos) */
    idsDeHooks(actions) {
        if (!actions) return [];
        const dialogoHooks = require('./dialogoHooks');

        return (Array.isArray(actions) ? actions : [actions])
            .map(act => typeof act === 'string' ? act : (act?.hookId || act?.code || null))
            .filter(Boolean)
            // Compatibilidad retroactiva si se especificó 'despertar'
            .map(hookId => (hookId === 'despertar' && !dialogoHooks.existe('despertar') && dialogoHooks.existe('despertar_alma')) ? 'despertar_alma' : hookId);
    }

    /**
     * @param {Object} [extra]
     * @param {Object} [extra.charDoc] - Personaje del diálogo (el diálogo ya no está en activeDialogues al terminar)
     * @param {{ aplicados: object[], pendientes: object[] }} [extra.vinculos] - Resultado de persistirVinculos
     */
    async executeActions(actions, interaction, context, user, extra = {}) {
        const dialogoHooks = require('./dialogoHooks');

        for (const hookId of this.idsDeHooks(actions)) {
            const payload = {
                client: this.client || interaction?.client,
                interaction,
                context: context || {},
                user: user || interaction?.user,
                charDoc: extra.charDoc || this.activeDialogues.get(user?.id)?.charDoc || null,
                vinculos: extra.vinculos || { aplicados: [], pendientes: [] },
                dialogueSystem: this
            };

            await dialogoHooks.ejecutar(hookId, payload);
        }
    }

    /**
     * Vínculos de variables (ver dialogoVinculos): lleva el valor final de las
     * variables aprobadas por staff al Soul del jugador. Si algún hook del final
     * declara `gestionaVinculos`, aquí no se aplican: le llegan como pendientes
     * para que los escriba él (p. ej. cuando el Soul aún no existe).
     */
    async persistirVinculos(dialogue, userData, charDoc, hookFinal) {
        const { resolverVinculos, aplicarVinculos } = require('./dialogoVinculos');
        const dialogoHooks = require('./dialogoHooks');

        const vinculos = resolverVinculos(dialogue, userData.context);
        if (vinculos.length === 0) return { aplicados: [], pendientes: [] };

        if (this.idsDeHooks(hookFinal).some(id => dialogoHooks.gestionaVinculos(id))) {
            return { aplicados: [], pendientes: vinculos };
        }

        try {
            return await aplicarVinculos(vinculos, charDoc?._id);
        } catch (err) {
            console.error(`[dialogoManager] Error aplicando los vínculos de '${userData.dialogueId}':`, err);
            return { aplicados: [], pendientes: vinculos };
        }
    }

    checkRequirements(requirements, userId, options = {}) {
        return true;
    }

    async jumpToStep(userId, step, interaction) {
        const userData = this.activeDialogues.get(userId);

        if (!userData) {
            console.error(`No hay diálogo activo para el usuario: ${userId}`);
            return false;
        }

        const dialogue = this.obtenerDialogoPorId(userData.type, userData.dialogueId);
        const stepsList = pasosDeDialogo(dialogue);
        if (!dialogue || step >= stepsList.length || step < 0) {
            console.error(`Paso inválido: ${step} para diálogo: ${userData.dialogueId}`);
            return false;
        }

        userData.currentStep = step;
        this.activeDialogues.set(userId, userData);

        if (interaction) {
            await this.processNextStep(interaction);
        }

        return true;
    }

    parseText(text, context) {
        if (!text) return '';
        return text.replace(/\{(\w+)\}/g, (match, variable) => {
            return context[variable] !== undefined ? context[variable] : match;
        });
    }

    parseValue(value, context) {
        if (typeof value === 'string' && value.startsWith('{') && value.endsWith('}')) {
            const variable = value.slice(1, -1);
            return context[variable] !== undefined ? context[variable] : value;
        }
        return value;
    }

    async endDialogue(userId) {
        const data = this.activeDialogues.get(userId);
        if (data) {
            await this.recordDialogueCompletion(userId, data.dialogueId, data.currentStep, false);
            data.savedMessages = {};
            data.messageQueue = [];
            this.activeDialogues.delete(userId);
        }
    }
}

module.exports = new DialogueSystem();module.exports.elegirOpcionAleatoria = elegirOpcionAleatoria;
