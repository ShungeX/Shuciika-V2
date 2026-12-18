// functions/dialogoRoles.js
// Roles de Discord dentro de los diálogos:
//   - la variable del sistema $rol (los roles del miembro, para las condiciones)
//   - las acciones «Dar rol» y «Quitar rol» del nodo Acción
//
// El editor deja elegir cualquier rol, así que el límite real está aquí: nunca
// se da ni se quita un rol gestionado por una integración, @everyone, uno que
// esté por encima del bot o uno con permisos de moderación o administración.
//
// Roles de lugar: los que hay bajo el separador «Ubicación» de la lista de roles de
// Discord (hasta el primer rol de bot o el siguiente separador) y los de los
// vestíbulos. Un miembro solo lleva uno: dar uno quita los demás, también los que
// se añadan en el futuro bajo el separador. La ubicación es del personaje
// (Personajes.ubicacion): se guarda para que cambiar de personaje la respete.

const { PermissionFlagsBits } = require('discord.js');

const GUILD_ID = "716342375303217285"; // mismo servidor que functions/eventosManager.js

const PERMISOS_PROHIBIDOS = [
    'Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageWebhooks',
    'ManageMessages', 'ManageThreads', 'ManageNicknames', 'ManageEvents', 'ManageGuildExpressions',
    'KickMembers', 'BanMembers', 'ModerateMembers', 'MentionEveryone', 'ViewAuditLog',
    'MuteMembers', 'DeafenMembers', 'MoveMembers',
].map(nombre => PermissionFlagsBits[nombre]).filter(Boolean);

async function servidorDe(user, interaction) {
    if (interaction?.guild?.id === GUILD_ID) return interaction.guild;
    const client = user?.client || interaction?.client;
    if (!client) return null;
    return client.guilds.cache.get(GUILD_ID) || client.guilds.fetch(GUILD_ID).catch(() => null);
}

const idsDe = (member, guild) => [...member.roles.cache.keys()].filter(id => id !== guild.id);

const SEPARADOR_UBICACION = /ubicaci[oó]n/i;
// Un separador empieza por un símbolo o emoji («🏮 ⫶ Ubicación», «🤖 Bot»); un lugar, por letra o cifra
const esSeparador = (rol) => !/^[\p{L}\p{N}]/u.test(rol.name.trim());

/**
 * IDs de los roles de lugar. `roles`: los del servidor (Collection o array con id, name,
 * position, managed). `deVestibulos`: rolId de los vestíbulos, que también cuentan.
 */
function rolesDeLugar(roles, deVestibulos = []) {
    const lista = [...(roles?.values?.() ?? roles ?? [])].sort((a, b) => b.position - a.position);
    const ids = new Set(deVestibulos.filter(Boolean).map(String));
    const inicio = lista.findIndex(r => SEPARADOR_UBICACION.test(r.name) && esSeparador(r));
    if (inicio === -1) return ids;
    for (const rol of lista.slice(inicio + 1)) {
        if (rol.managed || esSeparador(rol)) break;
        ids.add(rol.id);
    }
    return ids;
}

/** Guarda (o borra) la ubicación del personaje tras dar o quitar un rol de lugar. */
async function guardarUbicacion(clientdb, characterId, rol, vestibulos, dar) {
    if (characterId === null || characterId === undefined) return;
    const personajes = clientdb.db('Rol_db').collection('Personajes');
    const vestibulo = vestibulos.find(d => d.vestibulo?.rolId === rol.id);
    if (dar) {
        const ubicacion = vestibulo
            ? { vestibulo: vestibulo._id, area: vestibulo.vestibulo.area, region: vestibulo.vestibulo.region || null }
            : { vestibulo: null, rolId: rol.id, area: rol.name, region: null };
        await personajes.updateOne({ _id: characterId }, { $set: { ubicacion: { ...ubicacion, desde: new Date() } } });
        return;
    }
    // Quitar el rol del sitio donde está: deja de estar ahí (al cambiar de personaje irá al punto de aparición)
    const donde = vestibulo ? { 'ubicacion.vestibulo': vestibulo._id } : { 'ubicacion.rolId': rol.id };
    await personajes.updateOne({ _id: characterId, ...donde }, { $unset: { ubicacion: '' } });
}

/** IDs de los roles del miembro en el servidor del rol. [] si no se pueden leer. */
async function rolesDelMiembro(user, interaction) {
    try {
        const guild = await servidorDe(user, interaction);
        if (!guild || !user?.id) return [];
        const member = interaction?.member?.roles?.cache && interaction.guild?.id === guild.id
            ? interaction.member
            : await guild.members.fetch(user.id);
        return idsDe(member, guild);
    } catch (err) {
        console.warn(`[dialogoRoles] No se pudieron leer los roles de ${user?.id}:`, err.message);
        return [];
    }
}

/** Motivo por el que un diálogo no puede tocar este rol, o null si puede. */
function motivoRolProhibido(rol, guild, yo) {
    if (!rol) return 'el rol no existe';
    if (rol.id === guild.id) return '@everyone no se puede dar ni quitar';
    if (rol.managed) return 'el rol lo gestiona una integración';
    if (yo && rol.position >= yo.roles.highest.position) return 'el rol está por encima del bot';
    if (PERMISOS_PROHIBIDOS.some(p => rol.permissions.has(p))) return 'el rol tiene permisos de moderación o administración';
    return null;
}

/**
 * Da o quita un rol al miembro.
 * @returns {Promise<{ ok: boolean, motivo?: string, roles?: string[] }>} roles: los del miembro tras el cambio
 */
async function cambiarRol(user, rolId, dar, motivo, { characterId = null } = {}) {
    try {
        const guild = await servidorDe(user);
        if (!guild) return { ok: false, motivo: 'no encuentro el servidor' };
        const [member, rol, yo] = await Promise.all([
            guild.members.fetch(user.id),
            guild.roles.fetch(String(rolId)).catch(() => null),
            guild.members.fetchMe(),
        ]);
        const prohibido = motivoRolProhibido(rol, guild, yo);
        if (prohibido) return { ok: false, motivo: prohibido, roles: idsDe(member, guild) };

        // Rol de lugar: un solo lugar a la vez, y la ubicación del personaje al día.
        // Imports diferidos: vestibulos arrastra eventosMensaje y la base de datos.
        const clientdb = require('../Server');
        const vestibulos = await require('./vestibulos').listarVestibulos(clientdb.db('Server_db'));
        const lugares = rolesDeLugar(guild.roles.cache, vestibulos.map(d => d.vestibulo?.rolId));
        if (lugares.has(rol.id)) {
            const actuales = idsDe(member, guild);
            const nuevos = dar
                ? [...actuales.filter(id => !lugares.has(id)), rol.id]
                : actuales.filter(id => id !== rol.id);
            const igual = nuevos.length === actuales.length && nuevos.every(id => actuales.includes(id));
            if (!igual) await member.roles.set(nuevos, motivo);
            await guardarUbicacion(clientdb, characterId, rol, vestibulos, dar);
            return { ok: true, roles: nuevos, lugar: true };
        }

        const tiene = member.roles.cache.has(rol.id);
        if (dar && !tiene) await member.roles.add(rol, motivo);
        if (!dar && tiene) await member.roles.remove(rol, motivo);

        const roles = new Set(idsDe(member, guild));
        if (dar) roles.add(rol.id); else roles.delete(rol.id);
        return { ok: true, roles: [...roles] };
    } catch (err) {
        return { ok: false, motivo: err.message };
    }
}

module.exports = { GUILD_ID, rolesDelMiembro, cambiarRol, motivoRolProhibido, rolesDeLugar };
