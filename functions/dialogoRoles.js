// functions/dialogoRoles.js
// Roles de Discord dentro de los diálogos:
//   - la variable del sistema $rol (los roles del miembro, para las condiciones)
//   - las acciones «Dar rol» y «Quitar rol» del nodo Acción
//
// El editor deja elegir cualquier rol, así que el límite real está aquí: nunca
// se da ni se quita un rol gestionado por una integración, @everyone, uno que
// esté por encima del bot o uno con permisos de moderación o administración.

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
async function cambiarRol(user, rolId, dar, motivo) {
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

module.exports = { GUILD_ID, rolesDelMiembro, cambiarRol, motivoRolProhibido };
