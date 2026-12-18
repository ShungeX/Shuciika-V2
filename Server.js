const { MongoClient, ServerApiVersion, Int32, Double } = require("mongodb")
const config = require("./config/config.js")
const entorno = require("./config/entorno.js")



require("dotenv").config();
const express = require("express");
const axios = require("axios");
const url = require("url");
const session = require('express-session');
const connectMongo = require('connect-mongo');
const MongoStore = connectMongo.default || connectMongo;
const cors = require('cors');
const cloudinary = require("cloudinary").v2;
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const { evaluarPermisoPrivacidad } = require('./functions/privacidad.js');
const premium = require('./functions/Premium/premium.js');
const apoyoEtiqueta = require('./functions/Premium/apoyo.js');
const apoyoEstilos = require('./functions/Premium/apoyoEstilo.js');

cloudinary.config({
    cloud_name: process.env.CLOUD_NAME,
    api_key: process.env.API_KEY,
    api_secret: process.env.API_SECRET
});

const GUILD_ID = "716342375303217285"; // ID del servidor de Discord
const ROLES_ADMIN_IDS = ['737058095599058995', '746581152717865041'];
const PERSONAS_AUTORIZADAS = ["665421882694041630"];
const ROLES_STAFF_NAMES = ['ADMIN-CREADOR', 'Director', 'Subdirector', 'Administrador', 'Administradores', 'Moderador', 'Vigilantes', 'Ayudantes'];
const personas_autorizadas = PERSONAS_AUTORIZADAS; // Compatibilidad con referencias de archivo

async function esUsuarioAdminOMod(discordID) {
    if (!discordID) return false;
    const strId = String(discordID);
    if (PERSONAS_AUTORIZADAS.includes(strId)) return true;
    if (!client) return false;

    try {
        const guild = client.guilds.cache.get(GUILD_ID) || (await client.guilds.fetch(GUILD_ID).catch(() => null));
        if (!guild) return false;
        const member = await guild.members.fetch(strId).catch(() => null);
        if (!member) return false;
        const hasAdminRole = member.roles.cache.some(r => ROLES_ADMIN_IDS.includes(r.id) || ROLES_STAFF_NAMES.includes(r.name));
        return Boolean(hasAdminRole);
    } catch {
        return false;
    }
}

/**
 * Puerta T0 del dashboard (pre-lanzamiento).
 * Mientras /rol crear_ficha esté marcado como T0 en "Acceso a comandos",
 * el dashboard queda cerrado y muestra una cuenta regresiva. Pasan el
 * creador, los devs de configslash.json y el staff (admins/mods).
 */
const APERTURA_DASHBOARD = '2026-12-13T01:00:00.000Z'; // 12/12/2026 19:00, hora del centro de México (UTC-6)

async function puertaT0Dashboard(discordID) {
    const accesoComandos = require('./config/accesoComandos');
    if (!accesoComandos.esT0('rol', 'crear_ficha')) return null;
    // Cuando suena la Campana el instituto abre: el dashboard también.
    if (require('./functions/Apertura/apertura').comandosAbiertos()) return null;

    const id = String(discordID ?? '');
    if (id === accesoComandos.CREADOR) return null;

    const { devs } = require('./config/configslash.json');
    const listaDevs = [].concat(devs || []).join(' ').split(/[\s,]+/).filter(Boolean);
    if (listaDevs.includes(id)) return null;

    if (await esUsuarioAdminOMod(id)) return null;
    return { motivo: 't0', apertura: APERTURA_DASHBOARD };
}

/**
 * ¿El usuario pertenece al servidor del Instituto?
 * Se le pregunta al bot, que ya vive dentro del gremio: así el dato sigue
 * siendo cierto aunque alguien se salga después de iniciar sesión.
 * Devuelve null cuando no se puede saber (bot aún sin arrancar), para no
 * echar a nadie por un fallo nuestro.
 * @returns {Promise<boolean|null>}
 */
async function esMiembroDelServidor(discordID) {
    if (!discordID || !client) return null;

    try {
        const guild = client.guilds.cache.get(GUILD_ID) || (await client.guilds.fetch(GUILD_ID).catch(() => null));
        if (!guild) return null;
        const member = await guild.members.fetch(String(discordID)).catch(() => null);
        return Boolean(member);
    } catch {
        return null;
    }
}

/**
 * Lo mismo, pero leyendo la lista de gremios del propio OAuth (scope `guilds`).
 * Sirve de respaldo en el login si el bot todavía no está listo.
 * @returns {Promise<boolean|null>}
 */
async function estaEnGuildSegunOAuth(accessToken) {
    try {
        const { data } = await axios.get('https://discord.com/api/v10/users/@me/guilds', {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        return Array.isArray(data) && data.some(g => String(g.id) === GUILD_ID);
    } catch (err) {
        console.warn('[Auth] No se pudo leer la lista de servidores del usuario:', err.response?.data || err.message);
        return null;
    }
}

async function requireAdminOrMod(req, res, next) {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    const esAdmin = await esUsuarioAdminOMod(req.session.user.id);
    if (!esAdmin) {
        return res.status(403).json({ error: 'Acceso denegado: se requieren permisos de moderador o administrador.' });
    }
    next();
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB máximo

function esUrlSeguraParaDescarga(urlStr) {
    try {
        const parsed = new URL(urlStr);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
        const host = parsed.hostname.toLowerCase();
        if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') return false;
        if (host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('169.254.')) return false;
        if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host)) return false;
        return true;
    } catch {
        return false;
    }
}

function validarBufferImagen(buffer, maxBytes = MAX_IMAGE_BYTES) {
    if (!Buffer.isBuffer(buffer)) {
        throw new Error("El archivo no es un buffer válido.");
    }
    if (buffer.length === 0) {
        throw new Error("El archivo de imagen está vacío.");
    }
    if (buffer.length > maxBytes) {
        throw new Error(`El archivo excede el tamaño máximo permitido (${Math.round(maxBytes / (1024 * 1024))} MB).`);
    }

    const isPng = buffer.length > 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
    const isJpeg = buffer.length > 3 && buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
    const isGif = buffer.length > 6 && buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38;
    const isWebp = buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';

    if (!isPng && !isJpeg && !isGif && !isWebp) {
        throw new Error("Formato de imagen inválido o no permitido. Solo se aceptan PNG, JPEG, GIF o WEBP.");
    }

    return true;
}

async function obtenerYValidarBufferImagen(input, maxBytes = MAX_IMAGE_BYTES) {
    if (!input || typeof input !== 'string') {
        throw new Error("No se proporcionó imagen válida.");
    }

    let buffer = null;
    if (input.startsWith('http://') || input.startsWith('https://')) {
        if (!esUrlSeguraParaDescarga(input)) {
            throw new Error("La URL proporcionada no está permitida o apunta a un recurso privado.");
        }
        const resp = await fetch(input, { signal: AbortSignal.timeout(10000) });
        if (!resp.ok) throw new Error("No se pudo descargar la imagen desde la URL remota.");
        const arrBuff = await resp.arrayBuffer();
        buffer = Buffer.from(arrBuff);
    } else if (input.startsWith('data:')) {
        const matches = input.match(/^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/);
        if (!matches || !matches[1]) {
            throw new Error("Formato Data URL inválido. Debe ser una imagen en base64.");
        }
        buffer = Buffer.from(matches[1], 'base64');
    } else {
        buffer = Buffer.from(input, 'base64');
    }

    validarBufferImagen(buffer, maxBytes);
    return buffer;
}

function extraerPublicIdCloudinary(urlStr) {
    if (!urlStr || typeof urlStr !== 'string' || !urlStr.includes('cloudinary.com')) return null;
    try {
        const parts = urlStr.split('/upload/');
        if (parts.length < 2) return null;
        let pathPart = parts[1];

        // Identificar rutas específicas del proyecto en Rol/ o Resources/
        const matchRol = pathPart.match(/(Rol\/[^.?#]+)/i);
        if (matchRol) {
            return matchRol[1];
        }

        const vIndex = pathPart.search(/v\d+\//);
        if (vIndex !== -1) {
            pathPart = pathPart.substring(vIndex).replace(/^v\d+\//, '');
        } else {
            const slashIndex = pathPart.indexOf('/');
            if (slashIndex !== -1 && !pathPart.startsWith('Rol/') && !pathPart.startsWith('Resources/')) {
                pathPart = pathPart.substring(slashIndex + 1);
            }
        }
        const dotIndex = pathPart.lastIndexOf('.');
        if (dotIndex !== -1) {
            pathPart = pathPart.substring(0, dotIndex);
        }
        return decodeURIComponent(pathPart);
    } catch {
        return null;
    }
}

async function procesarBanner(targetId, bannerInput, prevBannerUrl = null) {
    if (!targetId || !bannerInput) return null;

    const bannerPublicId = `${targetId}_BannerRol`;
    const fullPublicId = `Rol/Banners/${bannerPublicId}`;

    // 1. Identificar y eliminar la foto anterior en Cloudinary para evitar acumular fotos huérfanas
    if (prevBannerUrl && typeof prevBannerUrl === 'string' && prevBannerUrl.includes('cloudinary.com')) {
        const prevPublicId = extraerPublicIdCloudinary(prevBannerUrl);
        if (prevPublicId) {
            await cloudinary.uploader.destroy(prevPublicId, { invalidate: true }).catch(err => {
                console.warn("Aviso al eliminar banner previo de Cloudinary:", err?.message || err);
            });
        }
    }
    // También destruir el public_id específico para asegurar que se limpie cualquier caché o variante anterior
    await cloudinary.uploader.destroy(fullPublicId, { invalidate: true }).catch(() => {});

    // 2. Preparar el buffer de subida con validación estricta de tamaño, magic bytes y anti-SSRF
    const resourceBuffer = await obtenerYValidarBufferImagen(bannerInput, MAX_IMAGE_BYTES);

    // 3. Subir a Cloudinary vía upload_stream en la carpeta Rol/Banners con el nombre `${targetId}_BannerRol`
    const uploadCloudinary = await new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
            {
                resource_type: "image",
                folder: "Rol/Banners",
                public_id: bannerPublicId,
                overwrite: true,
                invalidate: true
            },
            (error, result) => {
                if (error) return reject(error);
                resolve(result);
            }
        );
        uploadStream.end(resourceBuffer);
    });

    return uploadCloudinary?.secure_url || null;
}

// Mismo cooldown que el bot (/rol configuracion, Config Foto, ActualizarFoto): 5 min por usuario de Discord en usuarios_server.time.pjFoto
const AVATAR_COOLDOWN_MS = 300000;

/**
 * Sube la foto de perfil de un personaje a Cloudinary (Rol/Avatars/<pjId>_AvatarRol), sobrescribiendo la
 * anterior, y elimina la foto previa si vivía en otro public_id de Rol/Avatars que ningún otro personaje use.
 */
async function procesarAvatar(targetId, avatarInput, prevAvatarUrl = null) {
    if (!targetId || !avatarInput) return null;

    const avatarPublicId = `${targetId}_AvatarRol`;
    const fullPublicId = `Rol/Avatars/${avatarPublicId}`;

    // Validar antes de tocar Cloudinary: si la imagen es inválida no se borra nada
    const resourceBuffer = await obtenerYValidarBufferImagen(avatarInput, MAX_IMAGE_BYTES);

    const uploadCloudinary = await new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
            {
                resource_type: "image",
                folder: "Rol/Avatars",
                public_id: avatarPublicId,
                overwrite: true,
                invalidate: true
            },
            (error, result) => {
                if (error) return reject(error);
                resolve(result);
            }
        );
        uploadStream.end(resourceBuffer);
    });

    const nuevaUrl = uploadCloudinary?.secure_url || null;

    // Limpiar la foto anterior solo si estaba en otro public_id dentro de Rol/Avatars (p.ej. las antiguas
    // `<discordId>_AvatarRol` del bot) y ningún otro personaje la sigue referenciando.
    if (nuevaUrl && prevAvatarUrl && typeof prevAvatarUrl === 'string' && prevAvatarUrl.includes('cloudinary.com')) {
        const prevPublicId = extraerPublicIdCloudinary(prevAvatarUrl);
        if (prevPublicId && prevPublicId !== fullPublicId && /^Rol\/Avatars\//i.test(prevPublicId)) {
            try {
                const escapado = prevPublicId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const enUso = await clientdb.db("Rol_db").collection("Personajes").countDocuments({
                    _id: { $ne: targetId },
                    $or: [
                        { "perfil.avatarURL": { $regex: escapado } },
                        { avatarURL: { $regex: escapado } }
                    ]
                });
                if (enUso === 0) {
                    await cloudinary.uploader.destroy(prevPublicId, { invalidate: true });
                }
            } catch (err) {
                console.warn("Aviso al eliminar avatar previo de Cloudinary:", err?.message || err);
            }
        }
    }

    return nuevaUrl;
}
const uri = entorno.variable("MONGODB_URI")
const clientdb = new MongoClient(uri, { family: 4 });
const dbserverName = "Server_db"
const dbname = "Rol_db"
const dbcache = "CachePJ"

/**
 * Obtiene el personaje activo de un usuario según usuario.nix.personajeActivo / nix.personajeActivo en usuarios_server
 * @param {string} discordID - ID de Discord del usuario
 * @returns {Promise<{ charDoc: object|null, usuarioServer: object|null, activePjId: any, misPersonajes: Array }>}
 */
async function obtenerPersonajeActivoUsuario(discordID) {
    if (!discordID) return { charDoc: null, usuarioServer: null, activePjId: null, misPersonajes: [] };
    const dbServer = clientdb.db(dbserverName || "Server_db");
    const dbRol = clientdb.db(dbname || "Rol_db");

    // 1. Buscar en usuarios_server por _id de Discord
    let usuarioServer = await dbServer.collection("usuarios_server").findOne({ _id: String(discordID) });
    if (!usuarioServer) {
        usuarioServer = await dbServer.collection("usuarios_server").findOne({ _id: discordID });
    }

    // Extraer personajeActivo verificando nix.personajeActivo y usuario.nix.personajeActivo
    let activePjId = usuarioServer?.nix?.personajeActivo ?? usuarioServer?.usuario?.nix?.personajeActivo;

    // Lista de personajes en nix.personajes
    const misPersonajes = usuarioServer?.nix?.personajes ?? usuarioServer?.usuario?.nix?.personajes ?? [];

    // Si aún no se encontró activePjId pero hay personajes en la lista, tomar el primero
    if ((activePjId === undefined || activePjId === null) && Array.isArray(misPersonajes) && misPersonajes.length > 0) {
        activePjId = misPersonajes[0].id ?? misPersonajes[0]._id;
    }

    let charDoc = null;
    if (activePjId !== undefined && activePjId !== null) {
        const asNum = Number(activePjId);
        const query = !isNaN(asNum)
            ? { $or: [{ _id: asNum }, { _id: String(activePjId) }] }
            : { _id: String(activePjId) };
        charDoc = await dbRol.collection("Personajes").findOne(query);
    }

    // 2. Si no se encontró por activePjId, buscar como respaldo por ownerID
    if (!charDoc) {
        charDoc = await dbRol.collection("Personajes").findOne({ ownerID: String(discordID) });
    }

    return { charDoc, usuarioServer, activePjId, misPersonajes };
}

const port = entorno.variable("PORT", 3000);
const app = express();
app.set('trust proxy', 1);

let client = null;
let sessionMiddleware = null;

const FRONTEND_URL = entorno.variable("FRONTEND_URL", 'http://localhost:5173');
// Login del dashboard: la app de Discord y la URL de regreso cambian según el entorno
const OAUTH_CLIENT_ID = entorno.variable("ClientID", entorno.botId);
const OAUTH_CLIENT_SECRET = entorno.variable("ClientSecret");
const OAUTH_REDIRECT_URI = entorno.variable("OAUTH_REDIRECT_URI", `http://localhost:${port}/api/auth/discord/redirect`);

// CORS para permitir peticiones del frontend (Vite 5173 y Live Server 5500)
const allowedOrigins = ['http://localhost:5173', 'http://localhost:5500', 'http://127.0.0.1:5173', 'http://127.0.0.1:5500', FRONTEND_URL];
app.use(cors({
    origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(null, true);
    },
    credentials: true
}));

app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));

const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 400,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Demasiadas peticiones desde esta IP, por favor intenta más tarde.' }
});
app.use('/api/', generalLimiter);

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 50,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Demasiadas solicitudes de autenticación, por favor intenta más tarde.' }
});
app.use('/api/auth/', authLimiter);

app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ limit: '15mb', extended: true }));

// Sanitizador global contra inyecciones NoSQL recursivo en body, query y params
function sanitizeMongoInput(data) {
    if (!data || typeof data !== 'object') return data;
    if (Array.isArray(data)) {
        return data.map(sanitizeMongoInput);
    }
    const sanitized = {};
    for (const [key, value] of Object.entries(data)) {
        if (key.startsWith('$') || key.includes('.')) {
            console.warn(`[Seguridad] Clave NoSQL bloqueada en petición: "${key}"`);
            continue;
        }
        sanitized[key] = sanitizeMongoInput(value);
    }
    return sanitized;
}

app.use((req, res, next) => {
    if (req.body && typeof req.body === 'object') {
        req.body = sanitizeMongoInput(req.body);
    }
    if (req.query && typeof req.query === 'object') {
        req.query = sanitizeMongoInput(req.query);
    }
    if (req.params && typeof req.params === 'object') {
        req.params = sanitizeMongoInput(req.params);
    }
    next();
});

// Wrapper de sesión diferido para inicializar MongoStore después de que clientdb se conecte
app.use((req, res, next) => {
    if (sessionMiddleware) {
        return sessionMiddleware(req, res, next);
    }
    next();
});

// Puerta T0: mientras /rol crear_ficha sea T0, la API del dashboard solo
// responde al staff, los devs y el creador. Quedan abiertas las rutas que usa
// la web pública (login, logout, noticias) y /api/me, que es la que devuelve
// la fecha de apertura para la cuenta regresiva.
const RUTAS_LIBRES_T0 = [/^\/auth(\/|$)/, /^\/logout\/?$/, /^\/me\/?$/, /^\/noticias(\/|$)/];
const _cacheT0 = new Map(); // userId -> { bloqueo, hasta }

app.use('/api', async (req, res, next) => {
    try {
        if (!req.session?.user) return next();
        if (RUTAS_LIBRES_T0.some(re => re.test(req.path))) return next();
        if (!require('./config/accesoComandos').esT0('rol', 'crear_ficha')) return next();

        const id = String(req.session.user.id);
        const ahora = Date.now();
        let entrada = _cacheT0.get(id);
        if (!entrada || entrada.hasta < ahora) {
            entrada = { bloqueo: await puertaT0Dashboard(id), hasta: ahora + 30_000 };
            _cacheT0.set(id, entrada);
            if (_cacheT0.size > 2000) {
                for (const [k, v] of _cacheT0) if (v.hasta < ahora) _cacheT0.delete(k);
            }
        }
        if (entrada.bloqueo) {
            return res.status(403).json({ error: 'Aún no es momento', ...entrada.bloqueo });
        }
        next();
    } catch (err) {
        console.error('[Puerta T0] Error al comprobar acceso:', err.message);
        return res.status(503).json({ error: 'No se pudo comprobar el acceso' });
    }
});

// Ruta de inicio de sesión con Discord (verifica si ya existe sesión activa)
app.get('/api/auth/discord', async (req, res) => {
    if (req.session && req.session.user) {
        if (await esMiembroDelServidor(req.session.user.id) === false) {
            console.log(`[Auth] ${req.session.user.username} ya no está en el servidor. Redirigiendo a fuera_del_servidor.`);
            return res.redirect(`${FRONTEND_URL}/index.html?estado=fuera_del_servidor`);
        }

        if (req.session.personaje) {
            console.log(`[Auth] Sesión activa encontrada para ${req.session.user.username}. Redirigiendo directo a dashboard.`);
            return res.redirect(`${FRONTEND_URL}/dashboard.html`);
        } else {
            console.log(`[Auth] Sesión activa sin personaje para ${req.session.user.username}. Redirigiendo a sin_personaje.`);
            return res.redirect(`${FRONTEND_URL}/index.html?estado=sin_personaje`);
        }
    }

    const state = crypto.randomBytes(24).toString('hex');
    if (req.session) {
        req.session.oauthState = state;
    }

    const client_id = OAUTH_CLIENT_ID;
    const redirect_uri = encodeURIComponent(OAUTH_REDIRECT_URI);
    const discordOAuthUrl = `https://discord.com/oauth2/authorize?client_id=${client_id}&response_type=code&redirect_uri=${redirect_uri}&scope=identify+guilds&state=${state}`;
    
    res.redirect(discordOAuthUrl);
});

app.get('/api/auth/discord/login', (req, res) => {
    res.redirect('/api/auth/discord');
});

app.get('/api/auth/discord/redirect', async (req, res) => {
    const { code, error, state } = req.query;

    if (error) {
        console.warn(`[Discord Auth] Autorización cancelada o denegada por usuario: ${error}`);
        return res.redirect(`${FRONTEND_URL}/index.html?estado=acceso_denegado`);
    }

    // Validación anti-CSRF del parámetro state
    if (!state || !req.session?.oauthState || state !== req.session.oauthState) {
        console.warn(`[Discord Auth] Posible ataque CSRF: el parámetro 'state' no coincide con la sesión.`);
        return res.redirect(`${FRONTEND_URL}/index.html?estado=csrf_invalido`);
    }
    delete req.session.oauthState;

    if (!code) {
        return res.status(400).send('No se proporcionó ningún código de autorización.');
    }

    try {
        // SOLUCIÓN 1: Agregamos "new" antes de URLSearchParams
        const formData = new url.URLSearchParams({
            client_id: OAUTH_CLIENT_ID,
            client_secret: OAUTH_CLIENT_SECRET,
            grant_type: 'authorization_code',
            code: code.toString(),
            redirect_uri: OAUTH_REDIRECT_URI,
        });

        const output = await axios.post('https://discord.com/api/v10/oauth2/token',
            formData, {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
        });

        if (output.data) {
            const access = output.data.access_token;

            const userInfo = await axios.get('https://discord.com/api/v10/users/@me', {
                headers: {
                    'Authorization': `Bearer ${access}`
                },
            });

            // Primer filtro: pertenecer al Instituto. El scope `guilds` del
            // OAuth se pide justo para esto. Se intenta primero con el bot y,
            // si aún no está listo, con la lista de gremios del propio OAuth.
            let enServidor = await esMiembroDelServidor(userInfo.data.id);
            if (enServidor === null) enServidor = await estaEnGuildSegunOAuth(access);

            if (enServidor === false) {
                console.log(`[Auth] ${userInfo.data.username} no pertenece al servidor. Redirigiendo a fuera_del_servidor.`);
                return res.redirect(`${FRONTEND_URL}/index.html?estado=fuera_del_servidor`);
            }

            const db = clientdb.db(dbname);

            // 2. Buscamos el personaje activo del usuario según usuario.nix.personajeActivo
            const { charDoc: perfilExistente } = await obtenerPersonajeActivoUsuario(userInfo.data.id);

            if (perfilExistente) {
                console.log(`¡Bienvenido de nuevo, ${userInfo.data.username}! Tu personaje es ${perfilExistente.perfil.Nombre}`);
                req.session.user = {
                    id: userInfo.data.id,
                    username: userInfo.data.username,
                    avatar: userInfo.data.avatar,
                    discriminator: userInfo.data.discriminator,
                    access_token: output.data.access_token,
                    refresh_token: output.data.refresh_token
                };

                const dias = Math.floor(
                    (Date.now() - new Date(perfilExistente.metadata.fechaCreacion * 1000)) / 86400000
                );
                const ahora = Math.floor(Date.now() / 1000)
                const proximaDisponible = perfilExistente?.cooldowns?.recompensa_diaria?.nuevaReclamacion || 0

                const soulExistente = await db.collection("Soul").findOne({ _id: perfilExistente._id });


                req.session.personaje = {
                    nombre: perfilExistente.perfil.Nombre,
                    rol: String(perfilExistente.estado?.Rol ?? perfilExistente.perfil?.Rol ?? 'Estudiante').replace(/^profesor$/i, 'Docente'),
                    estado: perfilExistente.estado || {},
                    reputacion: perfilExistente.estado?.Reputacion ?? perfilExistente.Reputacion ?? 0,
                    grado: perfilExistente.perfil.Grado ?? 'F',
                    fechaCreacion: perfilExistente.metadata.fechaCreacion ?? new Date().toISOString(),
                    energia: soulExistente?.nucleo?.energy ?? null,
                    energiaMax: config.maxEnergy ?? null,
                    lugarExploracion: perfilExistente.perfil.UltimoLugar ?? 'Ninguno',
                    Historia: perfilExistente.perfil.Historia ?? '',
                    avatarURL: perfilExistente.perfil.avatarURL ?? '',
                social: perfilExistente.social || {},
                    recompensaReclamada: ahora < proximaDisponible ?? false
                };
                // Redirigimos al dashboard del frontend
                res.redirect(`${FRONTEND_URL}/dashboard.html`);
            } else {
                console.log(`Nuevo usuario detectado: ${userInfo.data.username}`);
                // Aquí le dices que primero debe crear su ficha en el servidor de Discord
                // Usuario sin personaje creado
                req.session.sinPersonaje = {
                    username: userInfo.data.username
                };
                res.redirect(`${FRONTEND_URL}/index.html?estado=sin_personaje`);
            }
        }
    } catch (error) {
        // SOLUCIÓN 3: Atrapamos los errores para saber qué falló exactamente
        console.error("Error en la autenticación de Discord:");
        // Si el error viene de Axios (Discord), mostramos el mensaje exacto de Discord
        if (error.response) {
            console.error(error.response.data);
        } else {
            console.error(error.message);
        }

        // Le avisamos al navegador que hubo un error para que no cargue infinito
        res.status(500).send('Hubo un error al procesar la autorización con Discord.');
    }
});

// Obtener personajes del usuario para el combate
app.get('/api/combat/characters', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });

    try {
        const db = clientdb.db(dbname);
        const db2 = clientdb.db("Server_db");

        // 1. Buscar el documento del usuario que contiene nix.personajes
        const usuario = await db2.collection("usuarios_server").findOne({
            _id: req.session.user.id // ID de Discord del usuario
        });

        if (!usuario || !usuario.nix || !usuario.nix.personajes) {
            return res.json([]);
        }

        // nix.personajes es un array
        const entradas = usuario.nix.personajes;
        const ids = entradas.map(p => typeof p.id !== 'undefined' ? Number(p.id) : Number(p._id));

        // 2. Consultar cada personaje por su _id
        const personajes = await db.collection("Personajes")
            .find({ _id: { $in: ids } })
            .toArray();

        // Consultar la colección Soul para obtener resplandor, FE, HP
        const souls = await db.collection("Soul")
            .find({ _id: { $in: ids } })
            .toArray();

        const soulsMap = {};
        souls.forEach(s => {
            if (s && s._id) {
                soulsMap[s._id.toString()] = s;
            }
        });

        // 3. Mapear solo los campos necesarios para el frontend
        const resultado = personajes.map(char => {
            const charIdStr = char._id.toString();
            const soul = soulsMap[charIdStr] || null;
            // Sin documento Soul (o con la creación sin terminar) el personaje
            // no tiene sistema de combate inicializado
            const tieneAlma = Boolean(soul && (soul.nucleo || soul.stats) && soul.isFinish !== false);
            return {
                _id: charIdStr,
                nombre: char.perfil?.Nombre || 'Sin nombre',
                avatarURL: char.perfil?.avatarURL || '',
                Historia: char.perfil?.Historia || null,
                tieneAlma,
                resplandor: soul?.sendero?.resplandor || 'I',
                FE: soul?.sendero?.StelarFragments || 0,
                HP: soul?.nucleo?.HP || 0,
                // Un personaje está derrotado si su HP es 0 o menos
                derrotado: tieneAlma && (soul.nucleo?.HP ?? 1) <= 0
            };
        });


        console.log("Personajes de combate obtenidos:", resultado);
        res.json(resultado);

    } catch (err) {
        console.error('Error al obtener personajes de combate:', err);
        res.status(500).json({ error: 'Error interno' });
    }
});

const guildId = "716342375303217285";

// GET /api/combat/roles
// Verifica si el usuario tiene roles especiales (para apuestas y modo admin)
app.get('/api/combat/roles', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(500).json({ error: 'Servidor no disponible' });

        const member = await guild.members.fetch(req.session.user.id).catch(() => null);

        const dbServer = clientdb.db("Server_db");
        const usuario = await dbServer.collection("usuarios_server").findOne({ _id: req.session.user.id });
        const esDonador = usuario && (usuario.donadores === true || usuario.donador === true);

        const ROLES_APUESTAS = [
            '737058095599058995',
            '810198633705766962',
            '734142447256469584',
            ...premium.ROLES_PREMIUM
        ];
        const ROLES_ADMIN = [
            '737058095599058995',
            '746581152717865041'
        ];

        const userRoles = member ? member.roles.cache.map(r => r.id) : [];
        // Mejoras de sala = beneficio en rol: cuenta el personaje activo (create-room valida el personaje elegido)
        const esBooster = await premium.esPremiumEnPersonaje(client, req.session.user.id, usuario?.nix?.personajeActivo, { usuarioServer: usuario, member });
        const tieneRolEspecial = member ? (member.roles.cache.has("810198633705766962") || member.roles.cache.has("737058095599058995")) : false;

        res.json({
            puedeApostrar: ROLES_APUESTAS.some(r => userRoles.includes(r)),
            esAdmin: ROLES_ADMIN.some(r => userRoles.includes(r)),
            puedeSubirImagen: esBooster || tieneRolEspecial || esDonador,
            puedeSubirGif: tieneRolEspecial || esDonador,
            puedeCrearSalaLibre: esBooster || tieneRolEspecial || esDonador
        });

    } catch (err) {
        console.error('Error al verificar roles:', err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// GET /api/combat/inventory
// Devuelve el inventario y los lumens del personaje seleccionado para combate
app.get('/api/combat/inventory', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });

    const personajeIdRaw = req.query.personajeId || req.session.personajeCombateId;
    if (!personajeIdRaw) return res.status(400).json({ error: 'No hay personaje seleccionado' });

    const personajeId = Number(personajeIdRaw);
    req.session.personajeCombateId = personajeId;

    try {
        const db = clientdb.db(dbname);

        const personaje = await db.collection('Personajes').findOne({
            _id: personajeId
        });

        if (!personaje) return res.status(404).json({ error: 'Personaje no encontrado' });

        res.json({
            lumens: personaje.economia?.Lumens ?? 0,
            inventario: personaje.economia?.Inventario ?? []
        });

    } catch (err) {
        console.error('Error al obtener inventario:', err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// GET /api/combat/objects/global
// Devuelve todos los objetos de todas las regiones (solo para admins)
app.get('/api/combat/objects/global', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return res.status(500).json({ error: 'Servidor no disponible' });

        const member = await guild.members.fetch(req.session.user.id).catch(() => null);
        if (!member) return res.status(403).json({ error: 'Sin permisos' });

        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = member.roles.cache.some(r => ROLES_ADMIN.includes(r.id));

        if (!esAdmin) return res.status(403).json({ error: 'Sin permisos' });

        const db = clientdb.db(dbname);

        // Obtiene todos los documentos de Objetos_globales
        const regiones = await db.collection('Objetos_globales').find({}).toArray();

        // Aplanar: { region, objetos: [...] }
        const resultado = regiones.map(r => ({
            region: r._id,
            objetos: r.Objetos ?? []
        }));

        res.json(resultado);

    } catch (err) {
        console.error('Error al obtener objetos globales:', err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// GET /api/admin/objetos/check-permissions
app.get('/api/admin/objetos/check-permissions', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        
        const esCreadorDirecto = personas_autorizadas.includes(req.session.user.id) || 
            (member && member.roles.cache.some(r => r.name === 'ADMIN-CREADOR'));
        
        if (esCreadorDirecto) {
            return res.json({ allowed: true, direct: true });
        }

        // Check ticket
        const dbServer = clientdb.db("Server_db");
        const userDoc = await dbServer.collection("usuarios_server").findOne({ _id: req.session.user.id });
        if (userDoc && userDoc.admin && userDoc.admin.tokens) {
            const now = new Date();
            const token = userDoc.admin.tokens.find(t => 
                t.tipo === 'objeto' && !t.usado && (!t.expiresAt || new Date(t.expiresAt) > now)
            );
            if (token) {
                return res.json({ allowed: true, direct: false, hasToken: true });
            }
        }

        return res.json({ allowed: false, message: 'Requiere ticket de autorización' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// GET /api/admin/objetos (Solo Admins)
app.get('/api/admin/objetos', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        if (!member) return res.status(403).json({ error: 'Sin permisos' });

        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = member.roles.cache.some(r => ROLES_ADMIN.includes(r.id));
        if (!esAdmin) return res.status(403).json({ error: 'Sin permisos' });

        const db = clientdb.db(dbname);
        const regiones = await db.collection('Objetos_globales').find({}).toArray();
        const resultado = regiones.map(r => ({
            region: r._id,
            objetos: r.Objetos ?? []
        }));
        res.json(resultado);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/admin/objetos (Crear)
/** Entero dentro de [min, max] o null si viene vacío o no es válido. */
function normalizarEnteroObjeto(valor, min, max) {
    if (valor === null || valor === undefined || valor === "") return null;
    const n = Number(valor);
    return Number.isInteger(n) && n >= min && n <= max ? new Int32(n) : null;
}

// Solo el equipo tiene durabilidad (igual que functions/Objetos/durabilidad.js)
const TIPOS_CON_DURABILIDAD = ["artefacto", "herramienta", "contenedor"];
function esEquipoObjeto(tipo) {
    const lista = Array.isArray(tipo) ? tipo : (tipo ? [tipo] : []);
    return lista.some(t => TIPOS_CON_DURABILIDAD.includes(String(t).toLowerCase()));
}

// Solo los huevos tienen tiempo de eclosión (functions/Mascotas). Vacío = el tiempo base (3 días)
function esHuevoObjeto(tipo) {
    const lista = Array.isArray(tipo) ? tipo : (tipo ? [tipo] : []);
    return lista.some(t => String(t).toLowerCase() === "huevo");
}

/** Límite entero positivo o null (sin límite). */
function normalizarLimiteObjeto(valor) {
    const n = Number(valor);
    return valor !== null && valor !== undefined && valor !== "" && Number.isInteger(n) && n > 0 ? new Int32(n) : null;
}

// Efectos de objeto: suma | resta (stat o duración de efectos), limpia, aplica, inmuniza
const STATS_EFECTO_OBJETO = ["nucleo.HP", "nucleo.mana", "fuerza", "resFisica", "resMagica", "agilidad", "sabiduria", "inteligencia", "regeneracion", "turnos"];
const normalizarClaveEfecto = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

function normalizarEfectosObjeto(lista) {
    if (!Array.isArray(lista)) return [];
    return lista.map(ef => {
        const tipo = normalizarClaveEfecto(ef.tipo);
        const base = {
            tipo,
            Nombre: ef.Nombre ? String(ef.Nombre).slice(0, 80) : null,
            condicion: ef.condicion || null
        };
        const duracion = ef.duracion ? new Int32(Math.max(0, Number(ef.duracion) || 0)) : null;
        const listaEfectos = (Array.isArray(ef.efectos) ? ef.efectos : []).map(normalizarClaveEfecto).filter(Boolean);

        if (tipo === "suma" || tipo === "resta") {
            const stat = STATS_EFECTO_OBJETO.includes(ef.stat) ? ef.stat : null;
            return {
                ...base, stat,
                valor: new Int32(Math.abs(Number(ef.valor) || 0)),
                // HP, maná y turnos son instantáneos; los aumentos temporales duran X rondas
                duracion: stat === "nucleo.HP" || stat === "nucleo.mana" || stat === "turnos" ? null : duracion,
                // Solo con stat "turnos": a qué efectos se suman/restan rondas (vacío = todos)
                efectos: stat === "turnos" ? listaEfectos : undefined
            };
        }
        if (tipo === "limpia") return { ...base, efectos: listaEfectos };
        if (tipo === "inmuniza") return { ...base, efectos: listaEfectos, duracion };
        if (tipo === "aplica") {
            return {
                ...base,
                efecto: normalizarClaveEfecto(ef.efecto) || null,
                valor: ef.valor !== null && ef.valor !== undefined && ef.valor !== "" ? new Int32(Number(ef.valor) || 0) : null,
                duracion
            };
        }
        // Formato antiguo (curacion, veneno...): se conserva para no romper objetos existentes
        return {
            ...base,
            stat: ef.stat || null,
            valor: typeof ef.valor === "object" && ef.valor !== null ? ef.valor : new Int32(Number(ef.valor || 0)),
            duracion
        };
    })
        .filter(ef => !((ef.tipo === "suma" || ef.tipo === "resta") && !ef.stat))   // stat desconocido: se descarta
        .map(ef => Object.fromEntries(Object.entries(ef).filter(([, v]) => v !== undefined)));
}

// El bot lee los objetos de una caché en memoria (catalogoObjetos) que solo se llena al arrancar:
// tras crear o editar un objeto desde el dashboard se recarga su región para que el cambio
// (contexto de uso, efectos...) se vea sin reiniciar. Import diferido: catalogoObjetos requiere este archivo.
async function recargarCatalogoObjetos(collection, region) {
    try {
        await require('./functions/catalogoObjetos').recargarRegion(collection, region);
    } catch (e) {
        console.error(`[Objetos] No se pudo recargar el catálogo de ${region}:`, e);
    }
}

app.post('/api/admin/objetos', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const dbServer = clientdb.db("Server_db");
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        
        const esCreadorDirecto = personas_autorizadas.includes(req.session.user.id) || 
            (member && member.roles.cache.some(r => r.name === 'ADMIN-CREADOR'));
        
        if (!esCreadorDirecto) {
            const tokenRes = await verificarYConsumirTokenAdmin(req.session.user.id, dbServer, 'objeto');
            if (!tokenRes.ok) {
                return res.status(403).json({ error: tokenRes.error || 'Requiere ticket de autorización' });
            }
        }

        const { region, objeto } = req.body;
        if (!region || !objeto) {
            return res.status(400).json({ error: 'Faltan campos obligatorios (region u objeto).' });
        }

        const db = clientdb.db(dbname);
        const collection = db.collection('Objetos_globales');

        let regionDoc = await collection.findOne({ _id: region });
        if (!regionDoc) {
            await collection.insertOne({ _id: region, Descripcion: `Región ${region}`, Objetos: [] });
            regionDoc = { _id: region, Objetos: [] };
        }

        // Calcular ID autonumérico
        const existingIds = (regionDoc.Objetos || []).map(o => Number(o.ID)).filter(id => !isNaN(id));
        const nextId = existingIds.length > 0 ? Math.max(...existingIds) + 1 : 1;

        // Formatear fecha actual México (UTC-6)
        const timeZone = "America/Mexico_City";
        const d = new Date();
        const formatter = new Intl.DateTimeFormat('es-MX', {
            timeZone,
            day: 'numeric',
            month: 'numeric',
            year: 'numeric'
        });
        const [{ value: day },,{ value: month },,{ value: year }] = formatter.formatToParts(d);
        const fechaMexico = `${day}/${month}/${year}`;

        // Normalizar y construir el objeto a guardar
        const normalizedObjeto = {
            ID: new Int32(nextId),
            ID_Autocomplete: `${region}${nextId}`,
            Region: region,
            Nombre: objeto.Nombre || "",
            Descripcion: objeto.Descripcion || "",
            Rareza: objeto.Rareza || "Común",
            Tipo: Array.isArray(objeto.Tipo) ? objeto.Tipo : (objeto.Tipo ? [objeto.Tipo] : []),
            Cantidad: objeto.Cantidad !== undefined ? objeto.Cantidad : null,
            atributos: {
                peso: new Int32(objeto.atributos?.peso ? Number(objeto.atributos.peso) : 0)
            },
            inStore: typeof objeto.inStore !== "undefined" ? Boolean(objeto.inStore) : false,
            precio: new Int32(objeto.inStore ? Number(objeto.precio || 0) : 0),
            en_tienda: require('./functions/mensajesServidor').normalizarTiendas(objeto.en_tienda),
            vendido: new Int32(0),
            fecha: fechaMexico,
            evento_origen: objeto.evento_origen || null,
            imagenURL: objeto.imagenURL || null,
            intercambiable: typeof objeto.intercambiable !== "undefined" ? Boolean(objeto.intercambiable) : false,
            // Límites: compras totales por personaje / unidades a la vez en el inventario (null = sin límite)
            max_por_persona: normalizarLimiteObjeto(objeto.max_por_persona !== undefined ? objeto.max_por_persona : ((objeto.maximoUnoPorPersona ?? objeto.max1PorPersona) ? 1 : null)),
            max_inventario: normalizarLimiteObjeto(objeto.max_inventario),
            vendible: Boolean(objeto.vendible),
            // Tiendas que lo compran (además de las marcadas «Todos»)
            vender_en: require('./functions/mensajesServidor').normalizarTiendas(objeto.vender_en),
            // Venta: valor_base (vacío = precio). Durabilidad (máx. 200) y resistencia (%) solo para equipo
            valor_base: normalizarEnteroObjeto(objeto.valor_base, 0, 1000000),
            durabilidad: esEquipoObjeto(objeto.Tipo) ? normalizarEnteroObjeto(objeto.durabilidad, 1, 200) : null,
            resistencia: esEquipoObjeto(objeto.Tipo) ? normalizarEnteroObjeto(objeto.resistencia, 0, 100) : null,
            // Huevos: horas que tarda en eclosionar cuidado a mano (null = tiempo base)
            eclosion_horas: esHuevoObjeto(objeto.Tipo) ? normalizarEnteroObjeto(objeto.eclosion_horas, 1, 720) : null,
            contaminable: typeof objeto.contaminable !== "undefined" ? Boolean(objeto.contaminable) : false,
            purificable: typeof objeto.purificable !== "undefined" ? Boolean(objeto.purificable) : false,
            tiempo_limite: objeto.tiempo_limite || null,
            creador: req.session.user.id,
            restricciones: {
                fe_min: new Int32(objeto.restricciones?.fe_min ? Number(objeto.restricciones.fe_min) : 0),
                fe_max: new Int32(objeto.restricciones?.fe_max ? Number(objeto.restricciones.fe_max) : 0),
                resplandor_min: new Int32(objeto.restricciones?.resplandor_min ? Number(objeto.restricciones.resplandor_min) : 0),
                resplandor_max: new Int32(objeto.restricciones?.resplandor_max ? Number(objeto.restricciones.resplandor_max) : 0),
                clase: objeto.restricciones?.clase || null,
                region: objeto.restricciones?.region || null,
                reputacion: objeto.restricciones?.reputacion || null
            },
            uso: {
                contexto: objeto.uso?.contexto || "ambos",
                consumible: typeof objeto.uso?.consumible !== "undefined" ? Boolean(objeto.uso.consumible) : true,
                requiereSeleccion: typeof objeto.uso?.requiereSeleccion !== "undefined" ? Boolean(objeto.uso.requiereSeleccion) : false,
                objetivo: {
                    tipo: objeto.uso?.objetivo?.tipo || "mismo",
                    cantidad: new Int32(objeto.uso?.requiereSeleccion ? Number(objeto.uso?.objetivo?.cantidad || 1) : 1)
                },
                cooldown: objeto.uso?.cooldown ? new Int32(Number(objeto.uso.cooldown)) : null
            },
            efectos: normalizarEfectosObjeto(objeto.efectos)
        };

        await collection.updateOne({ _id: region }, { $push: { Objetos: normalizedObjeto } });
        await recargarCatalogoObjetos(collection, region);
        refrescarTiendasEnSegundoPlano(normalizedObjeto.en_tienda);
        res.json({ success: true, message: 'Objeto creado exitosamente.', objeto: normalizedObjeto });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// PUT /api/admin/objetos/:region/:id (Editar)
app.put('/api/admin/objetos/:region/:id', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const dbServer = clientdb.db("Server_db");
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        
        const esCreadorDirecto = personas_autorizadas.includes(req.session.user.id) || 
            (member && member.roles.cache.some(r => r.name === 'ADMIN-CREADOR'));
        
        if (!esCreadorDirecto) {
            const tokenRes = await verificarYConsumirTokenAdmin(req.session.user.id, dbServer, 'objeto');
            if (!tokenRes.ok) {
                return res.status(403).json({ error: tokenRes.error || 'Requiere ticket de autorización' });
            }
        }

        const { region, id } = req.params;
        const { objeto } = req.body;

        if (!objeto) {
            return res.status(400).json({ error: 'Falta el objeto para actualizar.' });
        }

        const db = clientdb.db(dbname);
        const collection = db.collection('Objetos_globales');

        const regionDoc = await collection.findOne({ _id: region });
        if (!regionDoc) {
            return res.status(404).json({ error: 'Región no encontrada.' });
        }

        const targetObj = (regionDoc.Objetos || []).find(o => Number(o.ID) === Number(id));
        if (!targetObj) {
            return res.status(404).json({ error: 'Objeto no encontrado en esta región.' });
        }

        const normalizedObjeto = {
            ID: new Int32(Number(id)),
            ID_Autocomplete: targetObj.ID_Autocomplete,
            Region: region,
            Nombre: objeto.Nombre || "",
            Descripcion: objeto.Descripcion || "",
            Rareza: objeto.Rareza || "Común",
            Tipo: Array.isArray(objeto.Tipo) ? objeto.Tipo : (objeto.Tipo ? [objeto.Tipo] : []),
            Cantidad: targetObj.Cantidad !== undefined ? targetObj.Cantidad : null,
            atributos: {
                peso: new Int32(objeto.atributos?.peso ? Number(objeto.atributos.peso) : 0)
            },
            inStore: typeof objeto.inStore !== "undefined" ? Boolean(objeto.inStore) : false,
            precio: new Int32(objeto.inStore ? Number(objeto.precio || 0) : 0),
            // Si el formulario no lo manda se conservan las tiendas que ya tenía
            en_tienda: require('./functions/mensajesServidor').normalizarTiendas(objeto.en_tienda !== undefined ? objeto.en_tienda : targetObj.en_tienda),
            vendido: targetObj.vendido || new Int32(0),
            fecha: targetObj.fecha,
            evento_origen: objeto.evento_origen || null,
            imagenURL: objeto.imagenURL || null,
            intercambiable: typeof objeto.intercambiable !== "undefined" ? Boolean(objeto.intercambiable) : false,
            // Límites: compras totales por personaje / unidades a la vez en el inventario (null = sin límite)
            max_por_persona: normalizarLimiteObjeto(objeto.max_por_persona !== undefined ? objeto.max_por_persona : ((objeto.maximoUnoPorPersona ?? objeto.max1PorPersona) ? 1 : null)),
            max_inventario: normalizarLimiteObjeto(objeto.max_inventario),
            vendible: Boolean(objeto.vendible),
            // Tiendas que lo compran (además de las marcadas «Todos»); si no viene, se conservan
            vender_en: require('./functions/mensajesServidor').normalizarTiendas(objeto.vender_en !== undefined ? objeto.vender_en : targetObj.vender_en),
            // Venta: valor_base (vacío = precio). Durabilidad (máx. 200) y resistencia (%) solo para equipo
            valor_base: normalizarEnteroObjeto(objeto.valor_base, 0, 1000000),
            durabilidad: esEquipoObjeto(objeto.Tipo) ? normalizarEnteroObjeto(objeto.durabilidad, 1, 200) : null,
            resistencia: esEquipoObjeto(objeto.Tipo) ? normalizarEnteroObjeto(objeto.resistencia, 0, 100) : null,
            // Huevos: horas de eclosión (null = tiempo base). Si el formulario no lo manda se conserva
            eclosion_horas: esHuevoObjeto(objeto.Tipo)
                ? normalizarEnteroObjeto(objeto.eclosion_horas !== undefined ? objeto.eclosion_horas : targetObj.eclosion_horas, 1, 720)
                : null,
            contaminable: typeof objeto.contaminable !== "undefined" ? Boolean(objeto.contaminable) : false,
            purificable: typeof objeto.purificable !== "undefined" ? Boolean(objeto.purificable) : false,
            tiempo_limite: objeto.tiempo_limite || null,
            creador: targetObj.creador || req.session.user.id,
            restricciones: {
                fe_min: new Int32(objeto.restricciones?.fe_min ? Number(objeto.restricciones.fe_min) : 0),
                fe_max: new Int32(objeto.restricciones?.fe_max ? Number(objeto.restricciones.fe_max) : 0),
                resplandor_min: new Int32(objeto.restricciones?.resplandor_min ? Number(objeto.restricciones.resplandor_min) : 0),
                resplandor_max: new Int32(objeto.restricciones?.resplandor_max ? Number(objeto.restricciones.resplandor_max) : 0),
                clase: objeto.restricciones?.clase || null,
                region: objeto.restricciones?.region || null,
                reputacion: objeto.restricciones?.reputacion || null
            },
            uso: {
                contexto: objeto.uso?.contexto || "ambos",
                consumible: typeof objeto.uso?.consumible !== "undefined" ? Boolean(objeto.uso.consumible) : true,
                requiereSeleccion: typeof objeto.uso?.requiereSeleccion !== "undefined" ? Boolean(objeto.uso.requiereSeleccion) : false,
                objetivo: {
                    tipo: objeto.uso?.objetivo?.tipo || "mismo",
                    cantidad: new Int32(objeto.uso?.requiereSeleccion ? Number(objeto.uso?.objetivo?.cantidad || 1) : 1)
                },
                cooldown: objeto.uso?.cooldown ? new Int32(Number(objeto.uso.cooldown)) : null
            },
            efectos: normalizarEfectosObjeto(objeto.efectos)
        };

        await collection.updateOne(
            { _id: region, "Objetos.ID": Number(id) },
            { $set: { "Objetos.$": normalizedObjeto } }
        );
        await recargarCatalogoObjetos(collection, region);

        // Las tiendas donde estaba y donde está ahora (precio, nombre o estantería pueden haber cambiado)
        refrescarTiendasEnSegundoPlano([...(targetObj.en_tienda || []), ...normalizedObjeto.en_tienda]);
        res.json({ success: true, message: 'Objeto actualizado exitosamente.', objeto: normalizedObjeto });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// GET /api/admin/hechizos (Solo Admins)
app.get('/api/admin/hechizos', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        if (!member) return res.status(403).json({ error: 'Sin permisos' });

        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = member.roles.cache.some(r => ROLES_ADMIN.includes(r.id));
        if (!esAdmin) return res.status(403).json({ error: 'Sin permisos' });

        const db = clientdb.db(dbname);
        const spells = await db.collection('Hechizos_globales').find({}).toArray();
        res.json(spells);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/admin/hechizos (Crear Hechizo)
app.post('/api/admin/hechizos', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const dbServer = clientdb.db("Server_db");
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        
        const esCreadorDirecto = personas_autorizadas.includes(req.session.user.id) || 
            (member && member.roles.cache.some(r => r.name === 'ADMIN-CREADOR'));
        
        if (!esCreadorDirecto) {
            const tokenRes = await verificarYConsumirTokenAdmin(req.session.user.id, dbServer, 'objeto');
            if (!tokenRes.ok) {
                return res.status(403).json({ error: tokenRes.error || 'Requiere ticket de autorización' });
            }
        }

        const { hechizo } = req.body;
        if (!hechizo || !hechizo.Nombre || !hechizo.Elemento) {
            return res.status(400).json({ error: 'Faltan campos obligatorios (Nombre o Elemento).' });
        }

        const db = clientdb.db(dbname);
        const collection = db.collection('Hechizos_globales');

        // ID correlativo por prefijo sin tilde ("Pyró"/"Pyrós" → "Pyro-002"), sin depender de cómo esté escrito el Elemento
        const { siguienteIdHechizo } = require("./functions/Duelo/hechizos/elementos");
        const idsExistentes = (await collection.find({}, { projection: { _id: 1 } }).toArray()).map(s => s._id);
        const nextId = siguienteIdHechizo(hechizo.Elemento, idsExistentes);

        const normalizedHechizo = {
            _id: nextId,
            Nombre: hechizo.Nombre || "",
            Descripcion: hechizo.Descripcion || "",
            Tipo: hechizo.Tipo || "movimiento",
            Elemento: hechizo.Elemento,
            isActive: typeof hechizo.isActive !== "undefined" ? Boolean(hechizo.isActive) : true,
            Req: {
                fe_min: hechizo.Req?.fe_min ? new Int32(Number(hechizo.Req.fe_min)) : null,
                fe_max: hechizo.Req?.fe_max ? new Int32(Number(hechizo.Req.fe_max)) : null,
                resplandor_min: hechizo.Req?.resplandor_min ? new Int32(Number(hechizo.Req.resplandor_min)) : null,
                resplandor_max: hechizo.Req?.resplandor_max ? new Int32(Number(hechizo.Req.resplandor_max)) : null,
                clase: hechizo.Req?.clase || null,
                stats: hechizo.Req?.stats || null
            },
            Mecanicas: {
                cast: {
                    tiempo: new Int32(hechizo.Mecanicas?.cast?.tiempo ? Number(hechizo.Mecanicas.cast.tiempo) : 1),
                    probabilidad: hechizo.Mecanicas?.cast?.probabilidad !== undefined ? Number(hechizo.Mecanicas.cast.probabilidad) : 1.0,
                    interruptible: typeof hechizo.Mecanicas?.cast?.interruptible !== "undefined" ? Boolean(hechizo.Mecanicas.cast.interruptible) : true
                }
            },
            Costos: {
                mana: new Int32(hechizo.Costos?.mana ? Number(hechizo.Costos.mana) : 0),
                Vida: new Int32(hechizo.Costos?.Vida ? Number(hechizo.Costos.Vida) : 0),
                Dinero: new Int32(hechizo.Costos?.Dinero ? Number(hechizo.Costos.Dinero) : 0),
                Cooldown: new Int32(hechizo.Costos?.Cooldown ? Number(hechizo.Costos.Cooldown) : 0)
            },
            Creado: "",
            uso: hechizo.uso || "combate"
        };

        if (hechizo.Mecanicas?.damage && typeof hechizo.Mecanicas.damage.base !== 'undefined') {
            normalizedHechizo.Mecanicas.damage = {
                base: new Int32(Number(hechizo.Mecanicas.damage.base)),
                scaling: {
                    stats: hechizo.Mecanicas.damage.scaling?.stats || "inteligencia",
                    multi: Number(hechizo.Mecanicas.damage.scaling?.multi || 1.0)
                },
                objetivo: hechizo.Mecanicas.damage.objetivo || "enemigos"
            };
        }

        if (hechizo.Mecanicas?.healing && typeof hechizo.Mecanicas.healing.base !== 'undefined') {
            normalizedHechizo.Mecanicas.healing = {
                base: new Int32(Number(hechizo.Mecanicas.healing.base)),
                scaling: {
                    stats: hechizo.Mecanicas.healing.scaling?.stats || "inteligencia",
                    multi: Number(hechizo.Mecanicas.healing.scaling?.multi || 1.0)
                },
                objetivo: hechizo.Mecanicas.healing.objetivo || "aliados"
            };
        }

        if (hechizo.Mecanicas?.Efectos) {
            normalizedHechizo.Mecanicas.Efectos = {};
            for (const [key, val] of Object.entries(hechizo.Mecanicas.Efectos)) {
                normalizedHechizo.Mecanicas.Efectos[key] = {
                    Nombre: val.Nombre || key,
                    base: new Int32(Number(val.base || 0)),
                    duracion: new Int32(Number(val.duracion || 0)),
                    objetivo: val.objetivo || "enemigos",
                    probabilidad: Number(val.probabilidad || 1.0)
                };
            }
        }

        // Sistema de hechizos: vías, escalón, Efectos como array... y validación antes de guardar
        const { completarHechizoParaGuardar } = require("./functions/Duelo/hechizos/esquema");
        const preparado = completarHechizoParaGuardar(normalizedHechizo, hechizo, null);
        if (!preparado.ok) return res.status(400).json({ error: 'Hechizo inválido', detalles: preparado.errores });

        await collection.insertOne(preparado.doc);
        require("./functions/Duelo/hechizos/cache").invalidar(preparado.doc._id);
        res.json({ success: true, message: 'Hechizo creado exitosamente.', hechizo: preparado.doc });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// PUT /api/admin/hechizos/:id (Editar Hechizo)
app.put('/api/admin/hechizos/:id', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const dbServer = clientdb.db("Server_db");
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        
        const esCreadorDirecto = personas_autorizadas.includes(req.session.user.id) || 
            (member && member.roles.cache.some(r => r.name === 'ADMIN-CREADOR'));
        
        if (!esCreadorDirecto) {
            const tokenRes = await verificarYConsumirTokenAdmin(req.session.user.id, dbServer, 'objeto');
            if (!tokenRes.ok) {
                return res.status(403).json({ error: tokenRes.error || 'Requiere ticket de autorización' });
            }
        }

        const { id } = req.params;
        const { hechizo } = req.body;

        if (!hechizo) {
            return res.status(400).json({ error: 'Falta el hechizo para actualizar.' });
        }

        const db = clientdb.db(dbname);
        const collection = db.collection('Hechizos_globales');

        const targetSpell = await collection.findOne({ _id: id });
        if (!targetSpell) {
            return res.status(404).json({ error: 'Hechizo no encontrado.' });
        }

        const normalizedHechizo = {
            _id: targetSpell._id,
            Nombre: hechizo.Nombre || "",
            Descripcion: hechizo.Descripcion || "",
            Tipo: hechizo.Tipo || "movimiento",
            Elemento: targetSpell.Elemento,
            isActive: typeof hechizo.isActive !== "undefined" ? Boolean(hechizo.isActive) : true,
            Req: {
                fe_min: hechizo.Req?.fe_min ? new Int32(Number(hechizo.Req.fe_min)) : null,
                fe_max: hechizo.Req?.fe_max ? new Int32(Number(hechizo.Req.fe_max)) : null,
                resplandor_min: hechizo.Req?.resplandor_min ? new Int32(Number(hechizo.Req.resplandor_min)) : null,
                resplandor_max: hechizo.Req?.resplandor_max ? new Int32(Number(hechizo.Req.resplandor_max)) : null,
                clase: hechizo.Req?.clase || null,
                stats: hechizo.Req?.stats || null
            },
            Mecanicas: {
                cast: {
                    tiempo: new Int32(hechizo.Mecanicas?.cast?.tiempo ? Number(hechizo.Mecanicas.cast.tiempo) : 1),
                    probabilidad: hechizo.Mecanicas?.cast?.probabilidad !== undefined ? Number(hechizo.Mecanicas.cast.probabilidad) : 1.0,
                    interruptible: typeof hechizo.Mecanicas?.cast?.interruptible !== "undefined" ? Boolean(hechizo.Mecanicas.cast.interruptible) : true
                }
            },
            Costos: {
                mana: new Int32(hechizo.Costos?.mana ? Number(hechizo.Costos.mana) : 0),
                Vida: new Int32(hechizo.Costos?.Vida ? Number(hechizo.Costos.Vida) : 0),
                Dinero: new Int32(hechizo.Costos?.Dinero ? Number(hechizo.Costos.Dinero) : 0),
                Cooldown: new Int32(hechizo.Costos?.Cooldown ? Number(hechizo.Costos.Cooldown) : 0)
            },
            Creado: targetSpell.Creado || "",
            uso: hechizo.uso || "combate"
        };

        if (hechizo.Mecanicas?.damage && typeof hechizo.Mecanicas.damage.base !== 'undefined') {
            normalizedHechizo.Mecanicas.damage = {
                base: new Int32(Number(hechizo.Mecanicas.damage.base)),
                scaling: {
                    stats: hechizo.Mecanicas.damage.scaling?.stats || "inteligencia",
                    multi: Number(hechizo.Mecanicas.damage.scaling?.multi || 1.0)
                },
                objetivo: hechizo.Mecanicas.damage.objetivo || "enemigos"
            };
        }

        if (hechizo.Mecanicas?.healing && typeof hechizo.Mecanicas.healing.base !== 'undefined') {
            normalizedHechizo.Mecanicas.healing = {
                base: new Int32(Number(hechizo.Mecanicas.healing.base)),
                scaling: {
                    stats: hechizo.Mecanicas.healing.scaling?.stats || "inteligencia",
                    multi: Number(hechizo.Mecanicas.healing.scaling?.multi || 1.0)
                },
                objetivo: hechizo.Mecanicas.healing.objetivo || "aliados"
            };
        }

        if (hechizo.Mecanicas?.Efectos) {
            normalizedHechizo.Mecanicas.Efectos = {};
            for (const [key, val] of Object.entries(hechizo.Mecanicas.Efectos)) {
                normalizedHechizo.Mecanicas.Efectos[key] = {
                    Nombre: val.Nombre || key,
                    base: new Int32(Number(val.base || 0)),
                    duracion: new Int32(Number(val.duracion || 0)),
                    objetivo: val.objetivo || "enemigos",
                    probabilidad: Number(val.probabilidad || 1.0)
                };
            }
        }

        // Conserva vías / escalón / Efectos nuevos del documento actual y valida antes de guardar
        const { completarHechizoParaGuardar } = require("./functions/Duelo/hechizos/esquema");
        const preparado = completarHechizoParaGuardar(normalizedHechizo, hechizo, targetSpell);
        if (!preparado.ok) return res.status(400).json({ error: 'Hechizo inválido', detalles: preparado.errores });

        await collection.replaceOne({ _id: targetSpell._id }, preparado.doc);
        require("./functions/Duelo/hechizos/cache").invalidar(targetSpell._id);
        res.json({ success: true, message: 'Hechizo actualizado exitosamente.', hechizo: preparado.doc });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// Helper para normalizar NPCs en Server
function normalizeNpc(npc) {
    const normalized = {
        Nombre: npc.Nombre || "",
        Descripcion: npc.Descripcion || "",
        Elemento: npc.Elemento || "Neutro",
        Region: npc.Region || "",
        avatarURL: npc.avatarURL || "",
        HP: new Int32(Number(npc.HP || 0)),
        Mana: new Int32(Number(npc.Mana || 0)),
        Faccion: npc.Faccion || null,
        Type: npc.Type || "Enemigo",
        // Sistema de hechizos (VI.B): los no humanos castean solo por instinto; los humanos usan vías y maestría
        tipo: String(npc.tipo || "").toLowerCase() === "humano" ? "humano" : "no_humano",
        maestrias: npc.maestrias && typeof npc.maestrias === "object" ? npc.maestrias : {},
        artefactoMagico: typeof npc.artefactoMagico !== "undefined" ? Boolean(npc.artefactoMagico) : false,
        permiteAtaqueBasico: typeof npc.permiteAtaqueBasico !== "undefined" ? Boolean(npc.permiteAtaqueBasico) : true,
        permiteDefensaBasica: typeof npc.permiteDefensaBasica !== "undefined" ? Boolean(npc.permiteDefensaBasica) : true,
        stats: {
            hpMax: new Int32(Number(npc.stats?.hpMax || npc.HP || 0)),
            manaMax: new Int32(Number(npc.stats?.manaMax || npc.Mana || 0)),
            fuerza: new Int32(Number(npc.stats?.fuerza || 0)),
            resistenciaFisica: new Int32(Number(npc.stats?.resistenciaFisica || npc.stats?.resFisica || 0)),
            agilidad: new Int32(Number(npc.stats?.agilidad || 0)),
            sabiduria: new Int32(Number(npc.stats?.sabiduria || 0)),
            inteligencia: new Int32(Number(npc.stats?.inteligencia || 0)),
            resistenciaMagica: new Int32(Number(npc.stats?.resistenciaMagica || npc.stats?.resMagica || 0)),
            poderElemental: new Int32(Number(npc.stats?.poderElemental || 0)),
            percepcion: new Int32(Number(npc.stats?.percepcion || 0)),
            voluntad: new Int32(Number(npc.stats?.voluntad || 0)),
            regeneracion: new Int32(Number(npc.stats?.regeneracion || 0)),
            paradoja: new Int32(Number(npc.stats?.paradoja || 0)),
            destino: new Int32(Number(npc.stats?.destino || 0))
        },
        // Los NPCs sí tienen nivel (los jugadores usan FE + Resplandor)
        nivel: new Int32(Number(npc.nivel ?? npc.restrictions?.fe_min) || 1),
        heraldo: npc.heraldo === true || String(npc.Type || "").toLowerCase() === "heraldo",
        // Habilidad única del NPC (functions/Duelo/habilidadesNPC): solo valores conocidos
        habilidadUnica: require("./functions/Duelo/habilidadesNPC").HABILIDADES.includes(npc.habilidadUnica) ? npc.habilidadUnica : null,
        // Disonancia en combate: { plantilla, modificadores, grado, dBase, lider } o null (no disonante)
        disonancia: require("./functions/Disonancia/plantillas").sanitizarDisDatos(npc.disonancia),
        restrictions: {
            fe_min: npc.restrictions?.fe_min ? new Int32(Number(npc.restrictions.fe_min)) : new Int32(0),
            fe_max: npc.restrictions?.fe_max ? new Int32(Number(npc.restrictions.fe_max)) : new Int32(0),
            questRequired: typeof npc.restrictions?.questRequired !== "undefined" ? Boolean(npc.restrictions.questRequired) : false,
            Surrender: typeof npc.restrictions?.Surrender !== "undefined" ? Boolean(npc.restrictions.Surrender) : false,
            Run: typeof npc.restrictions?.Run !== "undefined" ? Boolean(npc.restrictions.Run) : true,
            probabilidadEscape: typeof npc.restrictions?.probabilidadEscape !== "undefined" ? new Double(Number(npc.restrictions.probabilidadEscape)) : new Double(0.1)
        },
        ataques: (npc.ataques || []).map(a => {
            const normalizedAttack = {
                id: String(a.id || Math.random()),
                name: a.name || a.Nombre || "Ataque",
                type: new Int32(Number(a.type || 2)),
                objetivo: a.objetivo || "enemigos",
                probabilidad: new Int32(Number(a.probabilidad || 50)),
                targeting: a.targeting || "random",
                objetivosCant: new Int32(Number(a.objetivosCant || 1)),
                fases: (a.fases || [1]).map(f => new Int32(Number(f))),
                // No humano → ['instinto'] siempre; humano → sus vías (por defecto movimiento)
                vias: String(npc.tipo || "").toLowerCase() === "humano"
                    ? ((Array.isArray(a.vias) && a.vias.length) ? a.vias.map(v => String(v).toLowerCase()) : ["movimiento"])
                    : ["instinto"]
            };
            if (a.type === 1) {
                normalizedAttack.hechizoId = a.hechizoId || "";
            } else {
                if (a.damage) {
                    normalizedAttack.damage = {
                        base: new Int32(Number(a.damage.base || 0)),
                        scaling: a.damage.scaling || { stats: "fuerza", multi: 1.0 }
                    };
                }
                if (a.healing) {
                    normalizedAttack.healing = {
                        base: new Int32(Number(a.healing.base || 0)),
                        scaling: a.healing.scaling || { stats: "inteligencia", multi: 1.0 }
                    };
                }
                const rawEfectos = a.efectos || a.Efectos;
                if (rawEfectos) {
                    if (Array.isArray(rawEfectos)) {
                        normalizedAttack.efectos = rawEfectos.map(ef => ({
                            tipo: String(ef.tipo || "efecto"),
                            Nombre: ef.Nombre || ef.tipo || "Efecto",
                            valor: new Int32(Number(ef.valor !== undefined ? ef.valor : (ef.base || 0))),
                            base: new Int32(Number(ef.base !== undefined ? ef.base : (ef.valor || 0))),
                            duracion: ef.duracion !== null && ef.duracion !== undefined ? new Int32(Number(ef.duracion)) : null,
                            objetivo: ef.objetivo || a.objetivo || "enemigos",
                            probabilidad: Number(ef.probabilidad !== undefined ? ef.probabilidad : 1.0),
                            condicion: ef.condicion || null
                        }));
                        const mapObj = {};
                        rawEfectos.forEach(ef => {
                            const k = String(ef.tipo || "efecto").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                            mapObj[k] = {
                                Nombre: ef.Nombre || ef.tipo || k,
                                base: new Int32(Number(ef.valor !== undefined ? ef.valor : (ef.base || 0))),
                                duracion: ef.duracion !== null && ef.duracion !== undefined ? new Int32(Number(ef.duracion)) : null,
                                objetivo: ef.objetivo || a.objetivo || "enemigos",
                                probabilidad: Number(ef.probabilidad !== undefined ? ef.probabilidad : 1.0)
                            };
                        });
                        normalizedAttack.Efectos = mapObj;
                    } else if (typeof rawEfectos === "object") {
                        normalizedAttack.Efectos = {};
                        const arr = [];
                        for (const [key, val] of Object.entries(rawEfectos)) {
                            normalizedAttack.Efectos[key] = {
                                Nombre: val.Nombre || key,
                                base: new Int32(Number(val.base !== undefined ? val.base : (val.valor || 0))),
                                duracion: val.duracion !== null && val.duracion !== undefined ? new Int32(Number(val.duracion)) : null,
                                objetivo: val.objetivo || "enemigos",
                                probabilidad: Number(val.probabilidad !== undefined ? val.probabilidad : 1.0)
                            };
                            arr.push({
                                tipo: key,
                                Nombre: val.Nombre || key,
                                valor: val.base !== undefined ? val.base : (val.valor || 0),
                                duracion: val.duracion,
                                objetivo: val.objetivo || "enemigos",
                                probabilidad: val.probabilidad || 1.0
                            });
                        }
                        normalizedAttack.efectos = arr;
                    }
                }
                if (a.cast) {
                    normalizedAttack.cast = {
                        tiempo: new Int32(Number(a.cast.tiempo || 1)),
                        probabilidad: Number(a.cast.probabilidad || 1.0),
                        interruptible: typeof a.cast.interruptible !== "undefined" ? Boolean(a.cast.interruptible) : true
                    };
                }
            }
            return normalizedAttack;
        }),
        comportamiento: (npc.comportamiento || []).map(r => ({
            prioridad: new Int32(Number(r.prioridad || 0)),
            peso: new Int32(Number(r.peso || 50)),
            condiciones: (r.condiciones || []).map(c => ({
                tipo: c.tipo || "",
                valor: c.valor || "",
                efecto: c.efecto || "",
                hechizoId: c.hechizoId || "",
                objetoId: c.objetoId || "",
                elemento: c.elemento || ""
            })),
            operador: r.operador || "AND",
            acciones: (r.acciones || []).map(act => {
                const normAct = {
                    tipo: act.tipo || ""
                };
                if (act.tipo === "usar_ataque") {
                    normAct.ataqueId = act.ataqueId;
                } else if (act.tipo === "aplicar_efecto") {
                    normAct.efecto = {
                        Nombre: act.efecto?.Nombre || "",
                        base: new Int32(Number(act.efecto?.base || 0)),
                        duracion: new Int32(Number(act.efecto?.duracion || 1)),
                        objetivo: act.efecto?.objetivo || "enemigos"
                    };
                } else if (act.tipo === "cambiar_fase") {
                    normAct.fase = new Int32(Number(act.fase || 1));
                } else if (act.tipo === "recuperar_hp" || act.tipo === "recuperar_mana") {
                    normAct.valor = new Int32(Number(act.valor || 0));
                }
                return normAct;
            })
        })),
        loot: (npc.loot || []).map(l => {
            const normLoot = {
                // El Polvo Estelar sustituye a la antigua XP
                typeLoot: l.typeLoot === "xp" ? "polvo" : (l.typeLoot || "lumens"),
                dropRate: new Double(Number(l.dropRate || 1.0)),
                quantity: String(l.quantity || "1")
            };
            if (l.typeLoot === "item" && l.itemId) {
                normLoot.itemId = [l.itemId[0], new Int32(Number(l.itemId[1]))];
            }
            return normLoot;
        }),
        boss: npc.boss ? {
            fases: (npc.boss.fases || []).map((f, idx) => {
                const normPhase = {
                    nombre: f.nombre || `Fase ${idx + 1}`,
                    condiciones: (f.condiciones || []).map(c => ({
                        tipo: c.tipo || "",
                        valor: c.valor || "",
                        efecto: c.efecto || "",
                        hechizoId: c.hechizoId || "",
                        objetoId: c.objetoId || "",
                        elemento: c.elemento || ""
                    })),
                    operador: f.operador || "AND",
                    ataquesDesbloqueados: (f.ataquesDesbloqueados || []).map(id => String(id)),
                    bonusStats: {}
                };
                if (f.bonusStats) {
                    for (const [stat, bonus] of Object.entries(f.bonusStats)) {
                        normPhase.bonusStats[stat] = new Int32(Number(bonus));
                    }
                }
                return normPhase;
            })
        } : null,
        metadata: {
            createdBy: npc.metadata?.createdBy || "Admin",
            version: npc.metadata?.version || "1.0.0"
        }
    };
    return normalized;
}

// GET /api/admin/npcs (Solo Admins)
app.get('/api/admin/npcs', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        if (!member) return res.status(403).json({ error: 'Sin permisos' });

        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = member.roles.cache.some(r => ROLES_ADMIN.includes(r.id));
        if (!esAdmin) return res.status(403).json({ error: 'Sin permisos' });

        const db = clientdb.db(dbname);
        const npcsList = await db.collection('NPCs').find({}).toArray();
        res.json(npcsList);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/admin/npcs (Crear)
app.post('/api/admin/npcs', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const dbServer = clientdb.db("Server_db");
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        
        const esCreadorDirecto = personas_autorizadas.includes(req.session.user.id) || 
            (member && member.roles.cache.some(r => r.name === 'ADMIN-CREADOR'));
        
        if (!esCreadorDirecto) {
            const tokenRes = await verificarYConsumirTokenAdmin(req.session.user.id, dbServer, 'objeto');
            if (!tokenRes.ok) {
                return res.status(403).json({ error: tokenRes.error || 'Requiere ticket de autorización' });
            }
        }

        const { npc } = req.body;
        if (!npc || !npc.Nombre || !npc.Region) {
            return res.status(400).json({ error: 'Faltan campos obligatorios (Nombre o Region).' });
        }

        const db = clientdb.db(dbname);
        const collection = db.collection('NPCs');

        // Calcular ID correlativo
        const existingNpcs = await collection.find({}).toArray();
        let maxNum = 0;
        existingNpcs.forEach(n => {
            const match = String(n._id).match(/NPC-(\d+)/i);
            if (match) {
                const num = parseInt(match[1], 10);
                if (num > maxNum) maxNum = num;
            }
        });
        const nextNum = maxNum + 1;
        const nextId = `NPC-${String(nextNum).padStart(3, '0')}`;

        const normalized = normalizeNpc(npc);
        normalized._id = nextId;

        await collection.insertOne(normalized);
        res.json({ success: true, message: 'NPC creado exitosamente.', npc: normalized });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// PUT /api/admin/npcs/:id (Editar)
app.put('/api/admin/npcs/:id', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const dbServer = clientdb.db("Server_db");
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        
        const esCreadorDirecto = personas_autorizadas.includes(req.session.user.id) || 
            (member && member.roles.cache.some(r => r.name === 'ADMIN-CREADOR'));
        
        if (!esCreadorDirecto) {
            const tokenRes = await verificarYConsumirTokenAdmin(req.session.user.id, dbServer, 'objeto');
            if (!tokenRes.ok) {
                return res.status(403).json({ error: tokenRes.error || 'Requiere ticket de autorización' });
            }
        }

        const { id } = req.params;
        const { npc } = req.body;

        if (!npc) {
            return res.status(400).json({ error: 'Falta el NPC para actualizar.' });
        }

        const db = clientdb.db(dbname);
        const collection = db.collection('NPCs');

        const targetNpc = await collection.findOne({ _id: id });
        if (!targetNpc) {
            return res.status(404).json({ error: 'NPC no encontrado.' });
        }

        const normalized = normalizeNpc(npc);
        normalized._id = targetNpc._id;

        await collection.replaceOne({ _id: targetNpc._id }, normalized);
        res.json({ success: true, message: 'NPC actualizado exitosamente.', npc: normalized });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// GET /api/admin/regiones (Obtener todas las regiones - Solo Admins/Mods)
app.get('/api/admin/regiones', requireAdminOrMod, async (req, res) => {
    try {
        const db = clientdb.db(dbname);
        const regionesList = await db.collection('Regiones').find({}).toArray();
        res.json(regionesList);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno obteniendo regiones' });
    }
});

// POST /api/admin/regiones (Crear nueva región - Solo Admins/Mods)
app.post('/api/admin/regiones', requireAdminOrMod, async (req, res) => {
    try {
        const db = clientdb.db(dbname);
        const { region } = req.body;
        if (!region || !region._id || !region.Nombre) {
            return res.status(400).json({ error: 'Faltan campos obligatorios para la región (_id, Nombre).' });
        }
        const regId = String(region._id).trim();
        const existing = await db.collection('Regiones').findOne({ _id: regId });
        if (existing) {
            return res.status(400).json({ error: 'Ya existe una región con este ID.' });
        }
        region._id = regId;
        if (!region.areas) region.areas = {};
        await db.collection('Regiones').insertOne(region);
        res.json({ success: true, message: 'Región creada exitosamente.', region });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno creando región' });
    }
});

// PUT /api/admin/regiones/:id (Actualizar región completa o parcial con operaciones atómicas - Solo Admins/Mods)
app.put('/api/admin/regiones/:id', requireAdminOrMod, async (req, res) => {
    try {
        const id = String(req.params.id);
        const { region, updateQuery } = req.body;
        const db = clientdb.db(dbname);
        const collection = db.collection('Regiones');

        const target = await collection.findOne({ _id: id });
        if (!target) {
            return res.status(404).json({ error: 'Región no encontrada.' });
        }

        if (updateQuery && typeof updateQuery === 'object') {
            // Operación atómica de MongoDB ($set, $unset, etc.) autorizada para administradores
            await collection.updateOne({ _id: id }, updateQuery);
        } else if (region) {
            region._id = id;
            await collection.replaceOne({ _id: id }, region);
        } else {
            return res.status(400).json({ error: 'No se enviaron datos para actualizar.' });
        }

        const updatedDoc = await collection.findOne({ _id: id });
        res.json({ success: true, message: 'Región actualizada exitosamente.', region: updatedDoc });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno actualizando región' });
    }
});

// DELETE /api/admin/regiones/:id (Eliminar región - Solo Admins/Mods)
app.delete('/api/admin/regiones/:id', requireAdminOrMod, async (req, res) => {
    try {
        const id = String(req.params.id);
        const db = clientdb.db(dbname);
        await db.collection('Regiones').deleteOne({ _id: id });
        res.json({ success: true, message: 'Región eliminada exitosamente.' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno eliminando región' });
    }
});

// ==========================================
// ENDPOINTS DE ADMINISTRACIÓN: DIÁLOGOS
// ==========================================

// ─────────────────────────────────────────────────────────────
// Normalización de los eventos de diálogo que envía el dashboard
// (variables del evento, StringSelectMenus con sus acciones y modals)
//
// Criterio: NO se reconstruyen los objetos desde cero, se copian tal cual
// y solo se corrigen los campos conocidos. Así un paso con campos antiguos
// o propios del bot nunca pierde información al guardarse desde la web.
// ─────────────────────────────────────────────────────────────

const DLG_TIPOS_VARIABLE = ['string', 'number', 'boolean'];
const DLG_ACCIONES_VALIDAS = ['next', 'jump', 'prev', 'inventory', 'perfil', 'item'];
const DLG_MAX_BOTONES = 5;
const DLG_MAX_FILAS = 5;
const DLG_MAX_OPCIONES_SELECT = 25;
const DLG_MAX_INPUTS_MODAL = 5;

function dlgTexto(valor, maxLen) {
    if (valor === null || valor === undefined) return '';
    const str = String(valor);
    return maxLen ? str.slice(0, maxLen) : str;
}

// ¿Es un StringSelectMenu? Se aceptan todas las variantes de nombre que han
// circulado (el dashboard manda STRING_SELECT, el runtime usa SELECT_MENU).
function dlgEsSelect(comp) {
    if (!comp || typeof comp !== 'object') return false;
    const tipo = String(comp.type || '').toUpperCase().replace(/[\s_-]/g, '');
    if (tipo === 'STRINGSELECT' || tipo === 'STRINGSELECTMENU' || tipo === 'SELECTMENU' || tipo === 'SELECT') return true;
    if (tipo === 'BUTTON') return false;
    return Array.isArray(comp.options);
}

function dlgSanearVariables(variables) {
    if (!Array.isArray(variables)) return [];
    const vistas = new Set();
    const limpias = [];

    for (const v of variables) {
        if (!v || typeof v !== 'object') continue;
        const nombre = dlgTexto(v.name).trim().replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
        if (!nombre || vistas.has(nombre) || dlgNombreReservado(nombre)) continue;
        vistas.add(nombre);
        limpias.push({
            name: nombre,
            type: DLG_TIPOS_VARIABLE.includes(v.type) ? v.type : 'string'
        });
    }

    return limpias;
}

// Una opción solo puede escribir en una variable declarada en el evento.
// Sumar y restar únicamente tienen sentido sobre variables numéricas.
function dlgSanearSetVar(setVar, variablesPorNombre) {
    if (!setVar || typeof setVar !== 'object') return null;

    const nombre = dlgTexto(setVar.name).trim();
    const declarada = variablesPorNombre.get(nombre);
    if (!declarada) return null;

    const tipo = declarada.type;
    let modo = setVar.mode === 'add' || setVar.mode === 'sub' ? setVar.mode : 'set';
    if (tipo !== 'number') modo = 'set';

    let valor;
    if (tipo === 'number') {
        valor = Number(setVar.value);
        if (!Number.isFinite(valor)) valor = 0;
    } else if (tipo === 'boolean') {
        valor = setVar.value === true || setVar.value === 'true';
    } else {
        valor = dlgTexto(setVar.value, 200);
    }

    return { name: nombre, type: tipo, mode: modo, value: valor };
}

function dlgSanearModal(modal) {
    if (!modal || typeof modal !== 'object') return null;

    const entradas = Array.isArray(modal.inputs) ? modal.inputs.slice(0, DLG_MAX_INPUTS_MODAL) : [];
    const inputs = entradas
        .filter(inp => inp && typeof inp === 'object')
        .map((inp, i) => {
            const min = Math.min(4000, Math.max(0, Number(inp.minLength) || 0));
            let max = Math.min(4000, Math.max(0, Number(inp.maxLength) || 0));
            if (max && max < min) max = min;
            return {
                ...inp,
                customId: dlgTexto(inp.customId, 100).trim() || `campo_${i + 1}`,
                label: dlgTexto(inp.label, 45) || `Campo ${i + 1}`,
                style: inp.style === 'paragraph' ? 'paragraph' : 'short',
                placeholder: dlgTexto(inp.placeholder, 100),
                required: inp.required !== false,
                minLength: min,
                maxLength: max
            };
        });

    if (inputs.length === 0) return null;

    return {
        ...modal,
        customId: dlgTexto(modal.customId, 100).trim() || 'dialogue_modal',
        title: dlgTexto(modal.title, 45) || 'Formulario',
        inputs
    };
}

// ── Condiciones, variantes y plantillas de respuesta ──
// Estructuras nuevas y completamente definidas por el dashboard, así que aquí sí
// se sanea con lista blanca (a diferencia de los pasos, que traen campos antiguos).
// Las reglas deben coincidir con functions/dialogoCondiciones.js.

const DLG_OPERADORES = ['=', '!=', '>', '>=', '<', '<=', 'contiene', 'antes', 'despues'];
const DLG_OPERADORES_ORDEN = ['>', '>=', '<', '<='];
const DLG_OPERADORES_FECHA = ['antes', 'despues'];
// Variables del sistema ($fecha, $apertura_abierta...): no se declaran en el evento
const DLG_VARIABLES_SISTEMA = new Map(require('./functions/dialogoCondiciones').VARIABLES_SISTEMA.map(v => [v.name, v]));
const DLG_PROFUNDIDAD_MAX = 3;
const DLG_MAX_ITEMS_GRUPO = 10;
const DLG_MAX_VARIANTES = 10;
const DLG_MAX_PLANTILLAS = 50;

// Tags internos de parseTextAsync: una variable con su nombre los eclipsaría,
// porque el contexto se consulta antes que ellos.
const DLG_NOMBRES_RESERVADOS = new Set([
    'user', 'user_name', 'user_id', 'user_avatar',
    'client', 'client_name', 'client_id', 'client_avatar',
    'character_id', 'char_id', 'ephemeral'
]);

function dlgNombreReservado(nombre) {
    return DLG_NOMBRES_RESERVADOS.has(nombre) || nombre.startsWith('ch_');
}

// Un nodo inválido se descarta sin tumbar a sus hermanos ni a la variante entera.
function dlgSanearCondicion(nodo, variablesPorNombre, profundidad = 1) {
    if (!nodo || typeof nodo !== 'object') return null;

    if (nodo.tipo === 'cond') {
        const variable = dlgTexto(nodo.variable).trim();
        const declarada = variablesPorNombre.get(variable) || DLG_VARIABLES_SISTEMA.get(variable);
        if (!declarada || !DLG_OPERADORES.includes(nodo.operador)) return null;
        // Rol: «=» tiene el rol, «!=» no lo tiene; el valor es el ID del rol
        if (declarada.type === 'rol') {
            const valor = dlgTexto(nodo.valor, 20).trim();
            if (!['=', '!='].includes(nodo.operador) || !/^\d{17,20}$/.test(valor)) return null;
            return { tipo: 'cond', variable, operador: nodo.operador, valor };
        }
        // Mayor/menor solo sobre números; antes/desde solo sobre fechas
        if (DLG_OPERADORES_ORDEN.includes(nodo.operador) && declarada.type !== 'number') return null;
        if (DLG_OPERADORES_FECHA.includes(nodo.operador) !== (declarada.type === 'fecha')) return null;

        let valor;
        if (declarada.type === 'fecha') {
            valor = Number(nodo.valor);
            if (!Number.isFinite(valor) || valor < 0) valor = 0;
        } else if (declarada.type === 'number') {
            valor = Number(nodo.valor);
            if (!Number.isFinite(valor)) valor = 0;
        } else if (declarada.type === 'boolean') {
            valor = nodo.valor === true || nodo.valor === 'true';
        } else {
            valor = dlgTexto(nodo.valor, 200);
        }
        return { tipo: 'cond', variable, operador: nodo.operador, valor };
    }

    if (nodo.tipo === 'grupo') {
        if (profundidad > DLG_PROFUNDIDAD_MAX) return null;
        const items = (Array.isArray(nodo.items) ? nodo.items : [])
            .slice(0, DLG_MAX_ITEMS_GRUPO)
            .map(item => dlgSanearCondicion(item, variablesPorNombre, profundidad + 1))
            .filter(Boolean);
        // Un grupo vacío se conserva (puede estar a medio editar); el evaluador lo ignora
        return { tipo: 'grupo', op: nodo.op === 'O' ? 'O' : 'Y', items };
    }

    return null;
}

function dlgSanearVariantes(variantes, variablesPorNombre, { conEmbed = false, conSalto = false } = {}) {
    if (!Array.isArray(variantes)) return [];

    return variantes
        .slice(0, DLG_MAX_VARIANTES)
        .filter(v => v && typeof v === 'object')
        .map(v => {
            const limpia = {
                condicion: dlgSanearCondicion(v.condicion, variablesPorNombre) || { tipo: 'grupo', op: 'Y', items: [] },
                content: dlgTexto(v.content, 2000)
            };
            if (conEmbed) {
                limpia.embedTitle = dlgTexto(v.embedTitle, 256);
                limpia.embedDescription = dlgTexto(v.embedDescription, 4096);
            }
            if (conSalto) {
                const salto = Number(v.nextStep);
                if (v.nextStep !== '' && v.nextStep !== null && v.nextStep !== undefined && Number.isInteger(salto) && salto >= 0) {
                    limpia.nextStep = salto;
                }
            }
            return limpia;
        });
}

function dlgSanearPlantillas(plantillas, variables, embedPresets) {
    if (!Array.isArray(plantillas)) return [];

    const variablesPorNombre = new Map((variables || []).map(v => [v.name, v]));
    const presetIds = new Set((Array.isArray(embedPresets) ? embedPresets : []).map(p => p && p.id).filter(Boolean));
    const vistas = new Set();
    const limpias = [];

    for (const p of plantillas.slice(0, DLG_MAX_PLANTILLAS)) {
        if (!p || typeof p !== 'object') continue;
        const id = dlgTexto(p.id).trim().replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
        if (!id || vistas.has(id)) continue;
        vistas.add(id);

        limpias.push({
            id,
            nombre: dlgTexto(p.nombre, 60) || id,
            modo: p.modo === 'editar' ? 'editar' : 'nuevo',
            content: dlgTexto(p.content, 2000),
            embedPreset: presetIds.has(p.embedPreset) ? p.embedPreset : null,
            // Las plantillas no navegan: sus variantes solo cambian el texto
            variantes: dlgSanearVariantes(p.variantes, variablesPorNombre)
        });
    }

    return limpias;
}

function dlgSanearComponente(comp, variablesPorNombre, plantillasIds = new Set()) {
    if (!comp || typeof comp !== 'object') return null;

    if (dlgEsSelect(comp)) {
        const opcionesCrudas = Array.isArray(comp.options) ? comp.options.slice(0, DLG_MAX_OPCIONES_SELECT) : [];
        const options = opcionesCrudas
            .filter(o => o && typeof o === 'object')
            .map((o, i) => {
                const accion = DLG_ACCIONES_VALIDAS.includes(o.actionType) ? o.actionType : 'next';
                return {
                    ...o,
                    label: dlgTexto(o.label, 100) || `Opción ${i + 1}`,
                    value: dlgTexto(o.value, 100).trim() || `opcion_${i + 1}`,
                    description: dlgTexto(o.description, 100) || undefined,
                    emoji: o.emoji || undefined,
                    default: o.default === true,
                    actionType: accion,
                    actionParam: dlgTexto(o.actionParam, 100),
                    setVar: dlgSanearSetVar(o.setVar, variablesPorNombre)
                };
            });

        if (options.length === 0) return null;

        // `respuesta` solo se conserva si la plantilla existe
        options.forEach(o => { if (!plantillasIds.has(o.respuesta)) delete o.respuesta; });

        // MongoDB guarda `undefined` como null, y discord.js rechaza `emoji: null`:
        // los opcionales vacíos se quitan en vez de dejarlos sin valor
        options.forEach(o => {
            if (!o.description) delete o.description;
            if (typeof o.emoji === 'string') o.emoji = o.emoji.trim();
            if (!o.emoji) delete o.emoji;
        });

        // Discord rechaza el mensaje ENTERO si dos opciones comparten `value`
        // (COMPONENT_OPTION_VALUE_DUPLICATED), así que se fuerza la unicidad.
        const valoresUsados = new Set();
        options.forEach((o, i) => {
            if (!valoresUsados.has(o.value)) {
                valoresUsados.add(o.value);
                return;
            }
            let n = i + 1;
            while (valoresUsados.has(`opt_${n}`)) n++;
            o.value = `opt_${n}`;
            valoresUsados.add(o.value);
        });

        const minValues = Math.min(options.length, Math.max(0, Number(comp.minValues) || 0));
        const maxValues = Math.min(options.length, Math.max(minValues || 1, Number(comp.maxValues) || 1));

        return {
            ...comp,
            // El runtime (dialogoManager.buildComponentsAsync) espera SELECT_MENU
            type: 'SELECT_MENU',
            customId: dlgTexto(comp.customId || comp.custom_id, 100).trim() || 'dialogue_select',
            placeholder: dlgTexto(comp.placeholder, 150),
            minValues,
            maxValues,
            disabled: comp.disabled === true,
            options
        };
    }

    // Botón
    const accion = DLG_ACCIONES_VALIDAS.includes(comp.actionType) ? comp.actionType : undefined;
    const modal = dlgSanearModal(comp.modal);
    const saneado = {
        ...comp,
        type: 'BUTTON',
        label: dlgTexto(comp.label || comp.text, 80) || 'Botón',
        customId: dlgTexto(comp.customId || comp.custom_id, 100).trim(),
        disabled: comp.disabled === true
    };

    if (accion) saneado.actionType = accion;
    if (modal) saneado.modal = modal; else delete saneado.modal;
    if (plantillasIds.has(comp.respuesta)) saneado.respuesta = comp.respuesta; else delete saneado.respuesta;

    return saneado;
}

// Reparte los componentes respetando los límites de Discord:
// los botones comparten una fila (máx. 5) y cada select ocupa una entera.
function dlgSanearComponentesDePaso(lista, variablesPorNombre, plantillasIds) {
    const saneados = lista
        .map(c => dlgSanearComponente(c, variablesPorNombre, plantillasIds))
        .filter(Boolean);

    const botones = saneados.filter(c => c.type === 'BUTTON').slice(0, DLG_MAX_BOTONES);
    const filasDisponibles = DLG_MAX_FILAS - (botones.length > 0 ? 1 : 0);
    const selects = saneados.filter(c => c.type === 'SELECT_MENU').slice(0, filasDisponibles);

    // Los selects van primero para que el runtime los coloque en filas propias
    return [...selects, ...botones];
}

// ── Diálogos de servidor: canal, remitente y programación ──
const DLG_RE_ID = /^\d{17,20}$/;
const DLG_REMITENTES = ['bot', 'webhook_bot', 'webhook_canal'];

function dlgSanearRemitente(r) {
    if (!r || typeof r !== 'object' || !DLG_REMITENTES.includes(r.tipo)) return null;
    const nombre = dlgTexto(r.nombre, 80).trim();
    const avatar = dlgTexto(r.avatar, 500).trim();
    const webhookId = String(r.webhookId || '').trim();
    return {
        tipo: r.tipo,
        nombre: r.tipo === 'bot' ? '' : nombre,
        avatar: r.tipo !== 'bot' && /^https?:\/\//i.test(avatar) ? avatar : '',
        webhookId: r.tipo === 'webhook_canal' && DLG_RE_ID.test(webhookId) ? webhookId : ''
    };
}

/** Bloque `servidor` del evento. Cambiar la fecha programada rearma el lanzamiento. */
function dlgSanearServidor(s, guardado) {
    if (!s || typeof s !== 'object') return null;
    const canalId = String(s.canalId || '').trim();
    const fecha = Number(s.programado?.fecha);
    const fechaOk = Number.isFinite(fecha) && fecha > 0 ? Math.floor(fecha) : null;
    const previo = guardado?.programado || {};
    const mismaFecha = fechaOk !== null && Number(previo.fecha) === fechaOk;
    return {
        canalId: DLG_RE_ID.test(canalId) ? canalId : null,
        remitente: dlgSanearRemitente(s.remitente) || { tipo: 'bot', nombre: '', avatar: '', webhookId: '' },
        programado: {
            fecha: fechaOk,
            lanzado: mismaFecha ? Boolean(previo.lanzado) : false,
            ...(mismaFecha && previo.lanzadoEn ? { lanzadoEn: previo.lanzadoEn } : {}),
            ...(mismaFecha && previo.vencido ? { vencido: true } : {})
        }
    };
}

/** `paso.destino` de un nodo Mensaje: lo que no traiga lo hereda del evento. */
function dlgSanearDestino(d) {
    if (!d || typeof d !== 'object') return null;
    const canalId = String(d.canalId || '').trim();
    const limpio = {};
    if (DLG_RE_ID.test(canalId)) limpio.canalId = canalId;
    const remitente = dlgSanearRemitente(d.remitente);
    if (remitente) limpio.remitente = remitente;
    return Object.keys(limpio).length ? limpio : null;
}

function dlgSanearPasos(dialogos, variables, plantillas = []) {
    if (!Array.isArray(dialogos)) return [];
    const variablesPorNombre = new Map(variables.map(v => [v.name, v]));
    const plantillasIds = new Set((plantillas || []).map(p => p.id));

    return dialogos.map((paso, idx) => {
        if (!paso || typeof paso !== 'object') return paso;

        // Se conserva el paso íntegro y solo se tocan sus componentes
        const saneado = { ...paso, step: idx };
        const crudos = Array.isArray(paso.components)
            ? paso.components
            : (Array.isArray(paso.buttons) ? paso.buttons : null);

        if (crudos) {
            const componentes = dlgSanearComponentesDePaso(crudos, variablesPorNombre, plantillasIds);
            if (componentes.length > 0) {
                saneado.components = componentes;
            } else {
                delete saneado.components;
            }
            // `buttons` era el nombre antiguo del mismo array; se unifica en `components`
            delete saneado.buttons;
        }

        // Variantes condicionales del paso (textos del paso y del embed, y salto opcional)
        const variantes = dlgSanearVariantes(paso.variantes, variablesPorNombre, { conEmbed: true, conSalto: true });
        if (variantes.length > 0) saneado.variantes = variantes; else delete saneado.variantes;

        // Canal y remitente propios (diálogos de servidor)
        const destino = dlgSanearDestino(paso.destino);
        if (destino) saneado.destino = destino; else delete saneado.destino;

        return saneado;
    });
}

const { TIPOS: DLG_TIPOS, sanearAccion: dlgSanearAccion } = require('./functions/dialogoGrafo');
const DLG_TIPOS_NODO = new Set(Object.values(DLG_TIPOS));

/**
 * Sanea el grafo que manda el editor de nodos.
 *
 * Los pasos de los nodos Mensaje pasan por el mismo filtro de siempre
 * (componentes y variantes); lo nuevo son las condiciones de los nodos
 * Condición y las asignaciones de los nodos Variable, que solo pueden
 * referirse a variables declaradas en el evento.
 */
function dlgSanearGrafo(grafo, variables, plantillas = [], modo = 'md') {
    if (!grafo || typeof grafo !== 'object') return null;
    const crudos = Array.isArray(grafo.nodes) ? grafo.nodes : [];
    if (crudos.length === 0) return null;

    const variablesPorNombre = new Map(variables.map(v => [v.name, v]));
    const plantillasIds = new Set((plantillas || []).map(p => p.id));

    const nodes = [];
    for (const nodo of crudos) {
        if (!nodo || typeof nodo !== 'object') continue;
        if (!nodo.id || !DLG_TIPOS_NODO.has(nodo.type)) continue;

        const pos = nodo.position || {};
        const saneado = {
            id: String(nodo.id),
            type: nodo.type,
            position: { x: Number(pos.x) || 0, y: Number(pos.y) || 0 },
            data: {}
        };
        const data = nodo.data && typeof nodo.data === 'object' ? nodo.data : {};
        if (typeof data.titulo === 'string') saneado.data.titulo = data.titulo.slice(0, 48);

        if (nodo.type === 'mensaje') {
            saneado.data.paso = dlgSanearPasos([data.paso || {}], variables, plantillas)[0];
            // El índice lo pone el compilador al recorrer el grafo, no el nodo
            delete saneado.data.paso.step;
            delete saneado.data.paso.nextStep;
            // Solo el compilador puede convertir un nodo en un paso de control.
            delete saneado.data.paso.control;
        } else if (nodo.type === 'condicion') {
            saneado.data.condicion = dlgSanearCondicion(data.condicion, variablesPorNombre, 1)
                || { tipo: 'grupo', op: 'Y', items: [] };
        } else if (nodo.type === 'accion') {
            const accion = dlgSanearAccion(data);
            if (!accion || modo === 'servidor') return null;
            Object.assign(saneado.data, accion);
            // Solo es la etiqueta del lienzo. La entrega usa el ID y el catálogo del bot.
            if (accion.actionParam && typeof data.nombre === 'string') saneado.data.nombre = data.nombre.slice(0, 120);
        } else if (nodo.type === 'aleatorio') {
            // Se guarda aunque tenga menos de dos opciones (a medio editar): el editor
            // lo marca y el compilador lo trata como un Fin. El nombre es solo del lienzo.
            saneado.data.opciones = (Array.isArray(data.opciones) ? data.opciones : []).slice(0, 10).map(o => {
                const peso = Math.round(Number(o?.peso));
                const opcion = { peso: Number.isFinite(peso) ? Math.min(100, Math.max(1, peso)) : 1 };
                const nombre = dlgTexto(o?.nombre, 40).trim();
                if (nombre) opcion.nombre = nombre;
                return opcion;
            });
            saneado.data.noRepetir = data.noRepetir === true;
        } else if (nodo.type === 'destino') {
            saneado.data.destino = data.destino === 'efimero' ? 'efimero' : 'md';
        } else if (nodo.type === 'variable') {
            saneado.data.setVars = (Array.isArray(data.setVars) ? data.setVars : [])
                .slice(0, 10)
                .map(sv => dlgSanearSetVar(sv, variablesPorNombre))
                .filter(Boolean);
        } else if (nodo.type === 'fin') {
            const hook = data.onComplete?.hookId || data.onComplete?.code || '';
            saneado.data.onComplete = hook ? { hookId: String(hook), code: String(hook) } : null;
        } else if (nodo.type === 'nota') {
            saneado.data.texto = String(data.texto || '').slice(0, 600);
            saneado.data.color = /^#[0-9a-fA-F]{6}$/.test(data.color || '') ? data.color : '#faa61a';
        }

        nodes.push(saneado);
    }

    if (nodes.length === 0) return null;

    // Solo un Inicio: el compilador arranca por el primero y los demás
    // quedarían inalcanzables de todas formas
    let vistoInicio = false;
    const definitivos = nodes.filter(n => {
        if (n.type !== 'inicio') return true;
        if (vistoInicio) return false;
        vistoInicio = true;
        return true;
    });

    const ids = new Set(definitivos.map(n => n.id));
    const usadas = new Set();
    const edges = [];
    for (const e of Array.isArray(grafo.edges) ? grafo.edges : []) {
        if (!e || !ids.has(e.source) || !ids.has(e.target)) continue;
        const salida = String(e.sourceHandle || 'salida');
        const clave = `${e.source}|${salida}`;
        // Una salida lleva a un sitio y solo a uno
        if (usadas.has(clave)) continue;
        usadas.add(clave);
        edges.push({
            id: String(e.id || `${e.source}-${salida}-${e.target}`),
            source: String(e.source),
            sourceHandle: salida,
            target: String(e.target)
        });
    }

    const vp = grafo.viewport || {};
    return {
        nodes: definitivos,
        edges,
        viewport: { x: Number(vp.x) || 0, y: Number(vp.y) || 0, zoom: Number(vp.zoom) || 1 }
    };
}

// Catálogo reducido para quienes editan diálogos. La administración completa sigue siendo privada.
app.get('/api/admin/dialogos/catalogo/hechizos', requireAdminOrMod, async (req, res) => {
    try {
        const hechizos = await clientdb.db(dbname).collection('Hechizos_globales').find(
            { 'Adquisicion.via': { $ne: 'luna' } },
            { projection: { Nombre: 1, Elemento: 1 } }
        ).toArray();
        res.json(hechizos.map(h => ({ clave: String(h._id), nombre: h.Nombre, detalle: h.Elemento })));
    } catch (err) {
        console.error('Error al listar hechizos de diálogo:', err.message);
        res.status(500).json({ error: 'No se pudieron cargar los hechizos.' });
    }
});

// GET /api/admin/dialogos/hooks (Obtener lista de hooks de evento registrados en data/dialogos/funciones_evento)
app.get('/api/admin/dialogos/hooks', requireAdminOrMod, (req, res) => {
    try {
        const dialogoHooks = require('./functions/dialogoHooks');
        dialogoHooks.cargarHooks();
        const lista = dialogoHooks.obtenerListaPublica();
        res.json(lista);
    } catch (err) {
        console.error('[Server] Error obteniendo lista de hooks:', err);
        res.status(500).json({ error: 'Error obteniendo hooks de diálogo' });
    }
});

// GET /api/admin/dialogos/vinculos (Destinos a los que se puede vincular una variable y si el usuario puede aprobarlos)
app.get('/api/admin/dialogos/vinculos', requireAdminOrMod, (req, res) => {
    const { catalogoPublico } = require('./functions/dialogoVinculos');
    res.json(catalogoPublico(req.session.user.id));
});

// GET /api/admin/dialogos (Obtener todos los eventos de diálogo - Solo Admins/Mods)
app.get('/api/admin/dialogos', requireAdminOrMod, async (req, res) => {
    try {
        const db = clientdb.db(dbname);
        const col = db.collection('Dialogos');
        let docs = await col.find({}).toArray();

        // Si la colección está vacía, migrar automáticamente los archivos JSON predeterminados
        if (docs.length === 0) {
            const fs = require('fs');
            const path = require('path');
            const dialogosDir = path.join(__dirname, 'data', 'dialogos');
            const defaultDocs = [];

            if (fs.existsSync(dialogosDir)) {
                const files = fs.readdirSync(dialogosDir);
                for (const file of files) {
                    if (file.endsWith('.json')) {
                        try {
                            const raw = fs.readFileSync(path.join(dialogosDir, file), 'utf8');
                            const parsed = JSON.parse(raw);
                            const items = Array.isArray(parsed) ? parsed : [parsed];
                            for (const item of items) {
                                const idVal = item._id || item.id || item.ID;
                                if (idVal && !defaultDocs.some(d => d._id === idVal)) {
                                    defaultDocs.push({
                                        _id: String(idVal),
                                        requisitos: item.requisitos || null,
                                        limite: item.limite || 0,
                                        canal: item.canal || { Objetivo: 'MD', ID: null },
                                        mensajeMDPersonalizado: item.mensajeMDPersonalizado || null,
                                        cooldownEspera: item.cooldownEspera || 5,
                                        dialogos: Array.isArray(item.dialogos) ? item.dialogos : [],
                                        variables: dlgSanearVariables(item.variables),
                                        plantillas: dlgSanearPlantillas(item.plantillas, dlgSanearVariables(item.variables), item.embedPresets)
                                    });
                                }
                            }
                        } catch (e) {
                            console.error(`Error migrando ${file}:`, e.message);
                        }
                    }
                }
            }

            if (defaultDocs.length > 0) {
                await col.insertMany(defaultDocs);
                docs = await col.find({}).toArray();
                console.log(`[Server] Se migraron ${defaultDocs.length} eventos de diálogo a la colección Rol_db.Dialogos`);
            }
        }

        res.json(docs);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error obteniendo eventos de diálogo' });
    }
});

// GET /api/admin/dialogos/:id (Obtener un evento específico - Solo Admins/Mods)
app.get('/api/admin/dialogos/:id', requireAdminOrMod, async (req, res) => {
    try {
        const id = String(req.params.id);
        const db = clientdb.db(dbname);
        const doc = await db.collection('Dialogos').findOne({ _id: id });
        if (!doc) return res.status(404).json({ error: 'Diálogo no encontrado' });
        res.json(doc);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error obteniendo evento de diálogo' });
    }
});

// POST /api/admin/dialogos (Crear nuevo diálogo - Solo Admins/Mods)
app.post('/api/admin/dialogos', requireAdminOrMod, async (req, res) => {
    try {
        const { _id, requisitos, limite, canal, mensajeMDPersonalizado, cooldownEspera, grafo, estado, embedPresets, variables, plantillas, onComplete, modo, servidor } = req.body;
        if (!_id) return res.status(400).json({ error: 'El ID del evento es obligatorio.' });

        const db = clientdb.db(dbname);
        const col = db.collection('Dialogos');

        const variablesSaneadas = dlgSanearVariables(variables);
        const plantillasSaneadas = dlgSanearPlantillas(plantillas, variablesSaneadas, embedPresets);
        const grafoSaneado = dlgSanearGrafo(grafo, variablesSaneadas, plantillasSaneadas, modo);
        if (!grafoSaneado) return res.status(400).json({ error: 'El evento no trae un grafo válido.' });

        const safeId = String(_id).trim();
        const existe = await col.findOne({ _id: safeId });
        if (existe) return res.status(400).json({ error: `Ya existe un diálogo con el ID '${safeId}'.` });

        // Los vínculos de variables al jugador solo los puede crear un aprobador
        const { fusionarVinculos } = require('./functions/dialogoVinculos');
        const { variables: variablesConVinculos, rechazados } = fusionarVinculos(variablesSaneadas, variables, [], req.session.user.id);

        const nuevoDoc = {
            _id: safeId,
            requisitos: requisitos || null,
            limite: Number(limite) || 0,
            canal: canal || { Objetivo: 'MD', ID: null },
            mensajeMDPersonalizado: mensajeMDPersonalizado ? String(mensajeMDPersonalizado).slice(0, 200) : null,
            cooldownEspera: Math.min(20, Math.max(0, Number(cooldownEspera) || 0)),
            grafo: grafoSaneado,
            estado: estado === 'publicado' ? 'publicado' : 'borrador',
            embedPresets: Array.isArray(embedPresets) ? embedPresets : [],
            variables: variablesConVinculos,
            plantillas: plantillasSaneadas,
            onComplete: onComplete || null,
            modo: modo === 'servidor' ? 'servidor' : 'md',
            servidor: modo === 'servidor' ? dlgSanearServidor(servidor, null) : null
        };

        await col.insertOne(nuevoDoc);
        try {
            const dialogoManager = require('./functions/dialogoManager');
            dialogoManager.refrescarDialogoLocal(nuevoDoc._id, nuevoDoc);
        } catch (e) { console.error('Error refrescando dialogoManager local:', e.message); }

        res.json({ success: true, message: 'Diálogo creado exitosamente.', data: nuevoDoc, vinculosRechazados: rechazados });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error creando evento de diálogo' });
    }
});

// ── Tracking de invitaciones (functions/invitaciones.js) — temporal, pre-lanzamiento ──

// GET /api/admin/invitaciones — invitadores con su conteo (calculado, no guardado)
app.get('/api/admin/invitaciones', requireAdminOrMod, async (req, res) => {
    try {
        const datos = await require('./functions/invitaciones').contarInvitaciones(clientdb);

        // Nombres y fotos de Discord (de la caché del bot cuando se puede)
        const ids = new Set();
        for (const inv of datos.invitadores) {
            ids.add(inv.id);
            for (const i of inv.invitados) ids.add(i.id);
        }
        const perfiles = new Map();
        await Promise.all([...ids].slice(0, 500).map(async (id) => {
            const u = client?.users?.cache.get(id) || await client?.users?.fetch(id).catch(() => null);
            if (u) perfiles.set(id, { nombre: u.globalName || u.username, usuario: u.username, avatar: u.displayAvatarURL({ size: 64 }) });
        }));
        const con = (id) => ({ id, ...(perfiles.get(id) || { nombre: null, usuario: null, avatar: null }) });

        res.json({
            ...datos,
            invitadores: datos.invitadores.map(inv => ({
                ...con(inv.id),
                conteo: inv.conteo,
                invitadorVerificado: inv.invitadorVerificado,
                invitados: inv.invitados.map(i => ({ ...con(i.id), personaje: i.personaje, charId: i.charId, fecha: i.fecha }))
            }))
        });
    } catch (err) {
        console.error('[Invitaciones] GET:', err);
        res.status(500).json({ error: 'No se pudieron contar las invitaciones.' });
    }
});

// ── Diálogos de servidor (functions/dialogoServidor.js) ──

// POST /api/admin/dialogos/:id/lanzar — publica el guion en sus canales ahora mismo
app.post('/api/admin/dialogos/:id/lanzar', requireAdminOrMod, (req, res) => {
    const r = require('./functions/dialogoServidor').lanzar(client, String(req.params.id), { origen: `dashboard:${req.session.user.id}` });
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json({ success: true, message: 'Diálogo lanzado.' });
});

// POST /api/admin/dialogos/:id/detener — corta la ejecución entre mensajes
app.post('/api/admin/dialogos/:id/detener', requireAdminOrMod, (req, res) => {
    const r = require('./functions/dialogoServidor').detener(String(req.params.id));
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json({ success: true, message: 'Se detendrá antes del siguiente mensaje.' });
});

// GET /api/admin/dialogos/:id/ejecucion — progreso de la ejecución (o la última)
app.get('/api/admin/dialogos/:id/ejecucion', requireAdminOrMod, (req, res) => {
    res.json(require('./functions/dialogoServidor').estadoDe(String(req.params.id)));
});

// PUT /api/admin/dialogos/:id (Editar diálogo existente - Solo Admins/Mods)
app.put('/api/admin/dialogos/:id', requireAdminOrMod, async (req, res) => {
    try {
        const id = String(req.params.id);
        const { requisitos, limite, canal, mensajeMDPersonalizado, cooldownEspera, grafo, estado, embedPresets, variables, plantillas, onComplete, modo, servidor } = req.body;

        const db = clientdb.db(dbname);
        const col = db.collection('Dialogos');

        const variablesSaneadas = dlgSanearVariables(variables);
        const plantillasSaneadas = dlgSanearPlantillas(plantillas, variablesSaneadas, embedPresets);
        const grafoSaneado = dlgSanearGrafo(grafo, variablesSaneadas, plantillasSaneadas, modo);
        if (!grafoSaneado) return res.status(400).json({ error: 'El evento no trae un grafo válido.' });

        // Quien no es aprobador conserva los vínculos guardados, mande lo que mande
        const { fusionarVinculos } = require('./functions/dialogoVinculos');
        const guardado = await col.findOne({ _id: id }, { projection: { variables: 1, servidor: 1 } });
        const { variables: variablesConVinculos, rechazados } = fusionarVinculos(variablesSaneadas, variables, guardado?.variables, req.session.user.id);

        const updateFields = {
            requisitos: requisitos !== undefined ? requisitos : null,
            limite: Number(limite) || 0,
            canal: canal || { Objetivo: 'MD', ID: null },
            mensajeMDPersonalizado: mensajeMDPersonalizado ? String(mensajeMDPersonalizado).slice(0, 200) : null,
            cooldownEspera: Math.min(20, Math.max(0, Number(cooldownEspera) || 0)),
            grafo: grafoSaneado,
            estado: estado === 'publicado' ? 'publicado' : 'borrador',
            embedPresets: Array.isArray(embedPresets) ? embedPresets : [],
            variables: variablesConVinculos,
            plantillas: plantillasSaneadas,
            onComplete: onComplete !== undefined ? onComplete : null,
            modo: modo === 'servidor' ? 'servidor' : 'md',
            servidor: modo === 'servidor' ? dlgSanearServidor(servidor, guardado?.servidor) : null
        };

        // `dialogos` era la lista de pasos del editor antiguo: desde el editor
        // de nodos la fuente de verdad es el grafo y esa copia solo confundiría
        const result = await col.updateOne({ _id: id }, { $set: updateFields, $unset: { dialogos: '' } });
        if (result.matchedCount === 0) return res.status(404).json({ error: 'Diálogo no encontrado.' });

        try {
            const dialogoManager = require('./functions/dialogoManager');
            dialogoManager.refrescarDialogoLocal(id, { _id: id, ...updateFields });
        } catch (e) { console.error('Error refrescando dialogoManager local:', e.message); }

        res.json({ success: true, message: 'Diálogo actualizado exitosamente.', vinculosRechazados: rechazados, variables: variablesConVinculos });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error actualizando evento de diálogo' });
    }
});

// DELETE /api/admin/dialogos/:id (Eliminar diálogo - Solo Admins/Mods)
app.delete('/api/admin/dialogos/:id', requireAdminOrMod, async (req, res) => {
    try {
        const id = String(req.params.id);
        const db = clientdb.db(dbname);
        await db.collection('Dialogos').deleteOne({ _id: id });

        try {
            const dialogoManager = require('./functions/dialogoManager');
            dialogoManager.eliminarDialogoLocal(id);
        } catch (e) { console.error('Error eliminando en dialogoManager local:', e.message); }

        res.json({ success: true, message: 'Diálogo eliminado exitosamente.' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error eliminando evento de diálogo' });
    }
});

// ═══ EDITOR DE EVENTOS: mensajes ComponentsV2 de data/UI_ComponentsV2/eventos ═══

function responderErrorEvento(res, err, contexto) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error(`[Server] ${contexto}:`, err);
    res.status(500).json({ error: `${contexto}: ${err.message}` });
}

// GET /api/admin/eventos-mensaje (Lista los eventos con sus componentes ya resueltos - Solo Admins/Mods)
app.get('/api/admin/eventos-mensaje', requireAdminOrMod, (req, res) => {
    try {
        const eventosMensaje = require('./functions/eventosMensaje');
        res.json(eventosMensaje.listarEventos());
    } catch (err) {
        responderErrorEvento(res, err, 'Error listando eventos');
    }
});

// GET /api/admin/eventos-mensaje/destino/:id (Identifica el canal/hilo/foro y lo que necesita para publicar)
app.get('/api/admin/eventos-mensaje/destino/:id', requireAdminOrMod, async (req, res) => {
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });
    try {
        const eventosMensaje = require('./functions/eventosMensaje');
        const { info } = await eventosMensaje.resolverDestino(client, GUILD_ID, req.params.id);
        res.json(info);
    } catch (err) {
        responderErrorEvento(res, err, 'Error comprobando destino');
    }
});

// POST /api/admin/eventos-mensaje/enviar (Envía un evento de la carpeta o un ComponentV2 pegado en el dashboard)
// Body: { canalId, origen: 'evento' | 'json', eventoId?, variante?, json?, tituloForo?, etiquetas? }
app.post('/api/admin/eventos-mensaje/enviar', requireAdminOrMod, async (req, res) => {
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });
    try {
        const eventosMensaje = require('./functions/eventosMensaje');
        const { canalId, origen, eventoId, variante, json, tituloForo, etiquetas } = req.body || {};

        const components = origen === 'json'
            ? eventosMensaje.componentesDesdeJson(json)
            : eventosMensaje.obtenerComponentesDeEvento(String(eventoId || ''), variante || null);

        const resultado = await eventosMensaje.enviarEventoMensaje(client, GUILD_ID, { canalId, components, tituloForo, etiquetas });
        console.log(`[Eventos] ${req.session.user.username || req.session.user.id} envió ${origen === 'json' ? 'un ComponentV2 personalizado' : `'${eventoId}'`} a ${resultado.tipo} ${resultado.channelId}`);
        res.json({ success: true, ...resultado });
    } catch (err) {
        responderErrorEvento(res, err, 'Error enviando evento');
    }
});

// POST /api/admin/eventos-mensaje/reemplazar (Cambia el contenido de un mensaje que ya envió el bot)
// Body: { enlace, origen: 'evento' | 'json', eventoId?, variante?, json? }
app.post('/api/admin/eventos-mensaje/reemplazar', requireAdminOrMod, async (req, res) => {
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });
    try {
        const eventosMensaje = require('./functions/eventosMensaje');
        const { enlace, origen, eventoId, variante, json } = req.body || {};

        const components = origen === 'json'
            ? eventosMensaje.componentesDesdeJson(json)
            : eventosMensaje.obtenerComponentesDeEvento(String(eventoId || ''), variante || null);

        const resultado = await eventosMensaje.reemplazarEventoMensaje(client, GUILD_ID, { enlace, components });
        console.log(`[Eventos] ${req.session.user.username || req.session.user.id} reemplazó el mensaje ${resultado.messageId} con ${origen === 'json' ? 'un ComponentV2 personalizado' : `'${eventoId}'`}`);
        res.json({ success: true, ...resultado });
    } catch (err) {
        responderErrorEvento(res, err, 'Error reemplazando el mensaje');
    }
});

// ═══ MODERACIÓN: reportes de regalos ═══
// Los mismos reportes que llegan al canal del staff (functions/Regalos/reportesCanal.js).
// Resolver aquí o con los botones de Discord es lo mismo: el primero que lo haga gana.

// GET /api/admin/moderacion/regalos?estado=abierto|resuelto|todos&limite=30&antesDe=ISO
app.get('/api/admin/moderacion/regalos', requireAdminOrMod, async (req, res) => {
    try {
        const regalos = require('./functions/Regalos/regalos');
        const { MOTIVOS_REPORTE } = require('./config/regalos');
        const estado = ['abierto', 'resuelto', 'todos'].includes(req.query.estado) ? req.query.estado : 'abierto';
        const antesDe = req.query.antesDe ? new Date(String(req.query.antesDe)) : null;
        const { reportes, totales } = await regalos.listarReportes({
            estado,
            limite: req.query.limite,
            antesDe: antesDe && !isNaN(antesDe) ? antesDe : null,
        });
        res.json({
            reportes: reportes.map(r => ({ ...r, _id: String(r._id), regaloId: String(r.regaloId) })),
            totales,
            motivos: MOTIVOS_REPORTE,
        });
    } catch (err) {
        console.error('[Moderación] Error listando reportes de regalos:', err);
        res.status(500).json({ error: 'No se pudieron cargar los reportes.' });
    }
});

// POST /api/admin/moderacion/regalos/:id/resolver   Body: { accion: 'devolver' | 'liberar' }
app.post('/api/admin/moderacion/regalos/:id/resolver', requireAdminOrMod, async (req, res) => {
    try {
        const accion = req.body?.accion;
        if (!['devolver', 'liberar'].includes(accion)) return res.status(400).json({ error: 'Acción no válida.' });
        const regalos = require('./functions/Regalos/regalos');
        const { texto } = require('./config/mensajesRegalos');
        const r = await regalos.resolverReporte({ reporteId: req.params.id, accion, staffId: req.session.user.id });
        if (!r.ok) {
            const status = r.codigo === 'REPORTE_RESUELTO' ? 409 : r.codigo === 'NO_EXISTE' ? 404 : 400;
            return res.status(status).json({ error: texto(r.codigo), codigo: r.codigo });
        }
        // El mensaje del canal deja de tener botones activos
        if (client) {
            require('./functions/Regalos/reportesCanal').actualizarMensajeReporte(client, r.reporte)
                .catch(err => console.error('[Moderación] No se pudo actualizar el mensaje del canal:', err));
        }
        console.log(`[Moderación] ${req.session.user.username || req.session.user.id} resolvió el reporte ${req.params.id}: ${accion} → ${r.resultado}`);
        res.json({ success: true, resultado: r.resultado, reporte: { ...r.reporte, _id: String(r.reporte._id), regaloId: String(r.reporte.regaloId) } });
    } catch (err) {
        console.error('[Moderación] Error resolviendo reporte de regalo:', err);
        res.status(500).json({ error: 'No se pudo resolver el reporte.' });
    }
});

// ═══ NOTICIAS / BLOG (functions/Noticias) ═══
// Lo público (portada del sitio y perfil del dashboard) solo ve las publicadas.
// El panel de admins crea, edita, publica y borra; los archivos van a Cloudinary.

function responderErrorNoticias(res, err, contexto) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error(`[Noticias] ${contexto}:`, err);
    res.status(500).json({ error: `${contexto}.` });
}

// GET /api/noticias?limite=10&pagina=1&etiqueta=Eventos
app.get('/api/noticias', async (req, res) => {
    try {
        const { limite, pagina, etiqueta } = req.query;
        res.json(await require('./functions/Noticias/noticias').listarPublicadas({
            limite, pagina, etiqueta: typeof etiqueta === 'string' ? etiqueta : '',
        }));
    } catch (err) {
        responderErrorNoticias(res, err, 'No se pudieron cargar las noticias');
    }
});

// GET /api/noticias/:slug
app.get('/api/noticias/:slug', async (req, res) => {
    try {
        const noticia = await require('./functions/Noticias/noticias').obtenerPublicada(req.params.slug);
        if (!noticia) return res.status(404).json({ error: 'Esa noticia no existe o ya no está publicada.' });
        res.json({ noticia });
    } catch (err) {
        responderErrorNoticias(res, err, 'No se pudo cargar la noticia');
    }
});

// GET /api/admin/noticias?estado=publicada|borrador
app.get('/api/admin/noticias', requireAdminOrMod, async (req, res) => {
    try {
        const noticias = require('./functions/Noticias/noticias');
        res.json({ ...(await noticias.listarTodas({ estado: req.query.estado })), limites: noticias.LIMITES });
    } catch (err) {
        responderErrorNoticias(res, err, 'No se pudieron cargar las noticias');
    }
});

// POST /api/admin/noticias/media   Body: { tipo: 'imagen' | 'audio', data: <Data URL base64> }
app.post('/api/admin/noticias/media', requireAdminOrMod, async (req, res) => {
    try {
        res.json(await require('./functions/Noticias/noticias').subirArchivo({ tipo: req.body?.tipo, data: req.body?.data }));
    } catch (err) {
        responderErrorNoticias(res, err, 'No se pudo subir el archivo');
    }
});

app.get('/api/admin/noticias/:id', requireAdminOrMod, async (req, res) => {
    try {
        res.json({ noticia: await require('./functions/Noticias/noticias').obtener(req.params.id) });
    } catch (err) {
        responderErrorNoticias(res, err, 'No se pudo cargar la noticia');
    }
});

app.post('/api/admin/noticias', requireAdminOrMod, async (req, res) => {
    try {
        const u = req.session.user;
        const noticia = await require('./functions/Noticias/noticias').crear(req.body, {
            id: u.id,
            nombre: u.global_name || u.username,
        });
        console.log(`[Noticias] ${u.username || u.id} creó "${noticia.titulo}" (${noticia.estado})`);
        res.json({ success: true, noticia });
    } catch (err) {
        responderErrorNoticias(res, err, 'No se pudo guardar la noticia');
    }
});

app.put('/api/admin/noticias/:id', requireAdminOrMod, async (req, res) => {
    try {
        const noticia = await require('./functions/Noticias/noticias').actualizar(req.params.id, req.body);
        console.log(`[Noticias] ${req.session.user.username || req.session.user.id} editó "${noticia.titulo}" (${noticia.estado})`);
        res.json({ success: true, noticia });
    } catch (err) {
        responderErrorNoticias(res, err, 'No se pudo guardar la noticia');
    }
});

// POST /api/admin/noticias/:id/estado   Body: { estado?: 'publicada' | 'borrador', fijada?: boolean }
app.post('/api/admin/noticias/:id/estado', requireAdminOrMod, async (req, res) => {
    try {
        const noticia = await require('./functions/Noticias/noticias').cambiarEstado(req.params.id, {
            estado: req.body?.estado,
            fijada: req.body?.fijada,
        });
        res.json({ success: true, noticia });
    } catch (err) {
        responderErrorNoticias(res, err, 'No se pudo cambiar el estado de la noticia');
    }
});

app.delete('/api/admin/noticias/:id', requireAdminOrMod, async (req, res) => {
    try {
        const noticia = await require('./functions/Noticias/noticias').eliminar(req.params.id);
        console.log(`[Noticias] ${req.session.user.username || req.session.user.id} eliminó "${noticia.titulo}"`);
        res.json({ success: true });
    } catch (err) {
        responderErrorNoticias(res, err, 'No se pudo eliminar la noticia');
    }
});

// ═══ CLIMA Y HORARIO (functions/Clima) ═══
// Reloj interno, clima por hora y noticiero. El bot y la web viven en el mismo proceso,
// así que el dashboard usa la misma caché que los ticks.

function responderErrorClima(res, err, contexto) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error(`[Clima] ${contexto}:`, err);
    res.status(500).json({ error: `${contexto}.` });
}
function regionClima(req, res) {
    const { REGIONES } = require('./functions/Clima/config');
    if (!REGIONES[req.params.regionId]) { res.status(404).json({ error: 'Región desconocida.' }); return null; }
    return req.params.regionId;
}
const quienClima = (req) => req.session.user.username || req.session.user.id;

// GET /api/clima/:regionId → hora y clima visibles para el widget "HORA DEL REINO" (cualquier usuario con sesión).
// Incluye el reloj para que el navegador avance los minutos solo y vuelva a pedir al cambiar de hora.
app.get('/api/clima/:regionId', async (req, res) => {
    if (!req.session?.user) return res.status(401).json({ error: 'No autenticado' });
    const regionId = regionClima(req, res); if (!regionId) return;
    try {
        const clima = require('./functions/Clima');
        const { fechaDeHora, msPorHora } = require('./functions/Clima/reloj');
        const { cargar } = require('./functions/Clima/estadoRegion');
        const e = await clima.getEstado(regionId);
        const { reloj } = await cargar(regionId);
        res.json({
            regionId,
            nombre: e.nombre,
            dia: e.dia,
            horaDelDia: e.horaDelDia,
            minuto: e.minuto,
            fase: e.fase,
            carpeta: e.carpeta,
            estacion: e.estacion,
            estado: e.estado,
            temperatura: e.temperatura,
            inicioHora: fechaDeHora(reloj, e.horaIndex),
            proximaHora: fechaDeHora(reloj, e.horaIndex + 1),
            msPorHora: msPorHora(reloj),
            ahora: new Date()   // para corregir la diferencia de reloj del navegador
        });
    } catch (err) {
        responderErrorClima(res, err, 'No se pudo leer el clima');
    }
});

// ═══ Estado del bot (panel de admins) ═══
// GET /api/admin/estado-bot → latencias de Discord, MongoDB y Cloudinary, memoria y veredicto general.
// Es la misma medición que muestra el comando /ping (functions/diagnostico.js).
app.get('/api/admin/estado-bot', requireAdminOrMod, async (req, res) => {
    if (!client) return res.status(503).json({ error: 'El bot todavía está arrancando.' });
    try {
        const { obtenerDiagnostico } = require('./functions/diagnostico');
        res.set('Cache-Control', 'no-store');
        res.json(await obtenerDiagnostico(client));
    } catch (err) {
        console.error('[Estado del bot] No se pudo completar el diagnóstico:', err);
        res.status(500).json({ error: 'No se pudo completar el diagnóstico del bot.' });
    }
});

// GET /api/admin/clima → regiones disponibles
app.get('/api/admin/clima', requireAdminOrMod, (req, res) => {
    const { REGIONES, ESTADOS } = require('./functions/Clima/config');
    res.json({ regiones: Object.entries(REGIONES).map(([id, c]) => ({ id, nombre: c.nombre })), estados: ESTADOS });
});

// GET /api/admin/clima/:regionId?horas=24 → estado, pronóstico, historial, noticiero, reloj y revisión de textos
app.get('/api/admin/clima/:regionId', requireAdminOrMod, async (req, res) => {
    const regionId = regionClima(req, res); if (!regionId) return;
    try {
        const clima = require('./functions/Clima');
        const horas = Math.max(1, Math.min(72, parseInt(req.query.horas, 10) || 24));
        const info = await clima.infoAdmin(regionId, horas);
        const { validarTextos } = require('./scripts/validarTextos');
        const t = validarTextos(require('./functions/Clima/climaTextos.json'));
        res.json({
            ...info,
            estados: clima.ESTADOS,
            textos: { sinFrases: t.sinFrases, repetidas: t.repetidas, errores: [...t.faltantes, ...t.titulosVacios, ...t.frasesVacias, ...t.coloresMal] }
        });
    } catch (err) {
        responderErrorClima(res, err, 'No se pudo cargar el clima');
    }
});

// POST /api/admin/clima/:regionId/noticiero  Body: { accion: 'iniciar'|'detener'|'refrescar'|'reenviar', canalId? }
app.post('/api/admin/clima/:regionId/noticiero', requireAdminOrMod, async (req, res) => {
    const regionId = regionClima(req, res); if (!regionId) return;
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });
    try {
        const clima = require('./functions/Clima');
        const { accion, canalId } = req.body || {};
        let resultado = null;
        if (accion === 'iniciar') resultado = await clima.iniciarNoticiero(regionId, String(canalId || '').trim());
        else if (accion === 'detener') await clima.detenerNoticiero(regionId);
        else if (accion === 'refrescar') resultado = await clima.actualizarNoticiero(regionId);
        else if (accion === 'reenviar') resultado = await clima.reenviarNoticiero(regionId);
        else return res.status(400).json({ error: 'Acción no válida.' });
        console.log(`[Clima] ${quienClima(req)} → noticiero ${regionId}: ${accion}${canalId ? ` (${canalId})` : ''}`);
        res.json({ success: true, resultado });
    } catch (err) {
        responderErrorClima(res, err, 'No se pudo actualizar el noticiero');
    }
});

// POST /api/admin/clima/:regionId/override  Body: { estado, horas, motivo }
app.post('/api/admin/clima/:regionId/override', requireAdminOrMod, async (req, res) => {
    const regionId = regionClima(req, res); if (!regionId) return;
    try {
        const { estado, horas, motivo } = req.body || {};
        const override = await require('./functions/Clima').ponerOverride(regionId, { estado, horas, motivo, autor: quienClima(req) });
        console.log(`[Clima] ${quienClima(req)} forzó ${estado} en ${regionId} durante ${horas} h${motivo ? ` (${motivo})` : ''}`);
        res.json({ success: true, override });
    } catch (err) {
        responderErrorClima(res, err, 'No se pudo forzar el clima');
    }
});

// DELETE /api/admin/clima/:regionId/override
app.delete('/api/admin/clima/:regionId/override', requireAdminOrMod, async (req, res) => {
    const regionId = regionClima(req, res); if (!regionId) return;
    try {
        await require('./functions/Clima').quitarOverride(regionId);
        console.log(`[Clima] ${quienClima(req)} quitó el clima forzado de ${regionId}`);
        res.json({ success: true });
    } catch (err) {
        responderErrorClima(res, err, 'No se pudo quitar el clima forzado');
    }
});

// POST /api/admin/clima/:regionId/corregir  Body: { accion: 'reiniciar', estado? } | { accion: 'adelantar', hora }
app.post('/api/admin/clima/:regionId/corregir', requireAdminOrMod, async (req, res) => {
    const regionId = regionClima(req, res); if (!regionId) return;
    try {
        const clima = require('./functions/Clima');
        const { accion, estado, hora } = req.body || {};
        let resultado;
        if (accion === 'reiniciar') resultado = { estado: await clima.reiniciarClima(regionId, estado || null) };
        else if (accion === 'adelantar') resultado = await clima.adelantarReloj(regionId, hora);
        else return res.status(400).json({ error: 'Acción no válida.' });
        console.log(`[Clima] ${quienClima(req)} corrigió ${regionId}: ${accion} ${estado || hora || ''}`);
        res.json({ success: true, ...resultado });
    } catch (err) {
        responderErrorClima(res, err, 'No se pudo aplicar la corrección');
    }
});

// ═══ Mensajes del servidor (tiendas y mensajes fijos que el dashboard mantiene al día) ═══

/** Redibuja los paneles de tienda publicados de esos lugares sin hacer esperar a la respuesta HTTP. */
function refrescarTiendasEnSegundoPlano(lugares) {
    const lista = (lugares || []).filter(Boolean);
    if (!client || !lista.length) return;
    const mensajesServidor = require('./functions/mensajesServidor');
    mensajesServidor.refrescarPaneles(client, GUILD_ID, clientdb.db("Server_db"), clientdb.db(dbname), { lugares: lista })
        .catch(err => console.error('[Tiendas] Error refrescando paneles:', err));
}

// ═══ REGISTRO DE LUMENS (panel de economía) ═══
// Solo para el dueño del servidor (PERSONAS_AUTORIZADAS): son datos de moderación económica.
function requireDueño(req, res, next) {
    if (!req.session?.user) return res.status(401).json({ error: 'No autenticado' });
    if (!PERSONAS_AUTORIZADAS.includes(String(req.session.user.id))) {
        return res.status(403).json({ error: 'El registro de Lumens solo está disponible para el dueño del servidor.' });
    }
    next();
}

// GET /api/admin/economia/panel?dias=30 (Resumen, flujos, distribución y ritmo del jugador)
app.get('/api/admin/economia/panel', requireDueño, async (req, res) => {
    try {
        const { fechaMx, contadoresPendientes } = require('./functions/Economia/lumens');
        const { distribucionActual } = require('./functions/Economia/snapshotEconomia');
        const { TECHO_TRABAJO } = require('./functions/Economia/analisisEconomia');
        const db = clientdb.db("Rol_db");
        const dias = Math.min(Math.max(Number(req.query.dias) || 30, 1), 90);
        const hoy = fechaMx();
        const desde = fechaMx(Date.now() - (dias - 1) * 86400_000);

        const [diarios, snaps, actividad, dist] = await Promise.all([
            db.collection("econ_diario").find({ _id: { $gte: desde } }).sort({ _id: 1 }).toArray(),
            db.collection("econ_snapshots").find({ _id: { $gte: fechaMx(Date.now() - dias * 86400_000) } },
                { projection: { top10: 0, negativos: 0 } }).sort({ _id: 1 }).toArray(),
            db.collection("econ_actividad").aggregate([
                { $match: { fecha: { $gte: desde } } },
                { $group: {
                    _id: "$fecha",
                    activos: { $sum: 1 },
                    ingresoTotal: { $sum: "$ingresoTotal" },
                    ingresoTrabajo: { $sum: "$ingresoTrabajo" },
                    turnos: { $sum: "$turnos" },
                    gasto: { $sum: "$gasto" },
                    conTrabajo: { $sum: { $cond: [{ $gt: ["$turnos", 0] }, 1, 0] } },
                    sobreTecho: { $sum: { $cond: [{ $gt: ["$ingresoTrabajo", TECHO_TRABAJO] }, 1, 0] } },
                    sobreTechoMax: { $sum: { $cond: [{ $gt: ["$ingresoTrabajo", TECHO_TRABAJO * 1.1] }, 1, 0] } },
                } },
                { $sort: { _id: 1 } },
            ]).toArray(),
            distribucionActual(),
        ]);

        // Los contadores de hoy que aún no se vuelcan (como mucho 1 minuto) se suman en vivo
        const pendientes = contadoresPendientes(hoy);
        if (Object.keys(pendientes).length) {
            let doc = diarios.find(d => d._id === hoy);
            if (!doc) { doc = { _id: hoy }; diarios.push(doc); }
            for (const [ruta, valor] of Object.entries(pendientes)) {
                const partes = ruta.split('.');
                let nodo = doc;
                for (const p of partes.slice(0, -1)) nodo = nodo[p] ??= {};
                nodo[partes.at(-1)] = (nodo[partes.at(-1)] || 0) + valor;
            }
        }

        // Nombres de los objetos vendidos, para la vista de Tienda
        const idsVendidos = [...new Set(diarios.flatMap(d => Object.keys(d.tienda || {})))]
            .map(Number).filter(n => !Number.isNaN(n));
        const objetos = idsVendidos.length ? await db.collection("Objetos_globales").aggregate([
            { $unwind: "$Objetos" },
            { $match: { "Objetos.ID": { $in: idsVendidos } } },
            { $project: { _id: 0, region: "$_id", ID: "$Objetos.ID", Nombre: "$Objetos.Nombre", precio: "$Objetos.precio" } },
        ]).toArray() : [];
        const nombresObjetos = {};
        for (const o of objetos) nombresObjetos[o.ID] ??= { nombre: o.Nombre, region: o.region, precio: o.precio };

        res.json({ hoy, desde, dias, techo: TECHO_TRABAJO, diarios, snapshots: snaps, actividad, distribucion: dist, nombresObjetos });
    } catch (err) {
        console.error('[Economía] Error armando el panel:', err);
        res.status(500).json({ error: 'No se pudo cargar el registro de Lumens.' });
    }
});

// GET /api/admin/economia/transferencias?dias=30 (Moderación: solo para revisión humana, nunca sanciona sola)
app.get('/api/admin/economia/transferencias', requireDueño, async (req, res) => {
    try {
        const { analizarTransferencias } = require('./functions/Economia/analisisEconomia');
        const dias = Math.min(Math.max(Number(req.query.dias) || 30, 1), 60);
        res.json(await analizarTransferencias(new Date(Date.now() - dias * 86400_000)));
    } catch (err) {
        console.error('[Economía] Error analizando transferencias:', err);
        res.status(500).json({ error: 'No se pudieron analizar las transferencias.' });
    }
});

// GET /api/admin/economia/movimientos?limit=50&personajeId=&userId=&motivo=&antes=<ISO> (Libro de movimientos)
app.get('/api/admin/economia/movimientos', requireDueño, async (req, res) => {
    try {
        const filtro = {};
        if (req.query.personajeId) filtro.personajeId = isNaN(Number(req.query.personajeId)) ? String(req.query.personajeId) : Number(req.query.personajeId);
        if (req.query.userId) filtro.userId = String(req.query.userId);
        if (req.query.motivo) filtro.motivo = String(req.query.motivo);
        if (req.query.antes && !isNaN(Date.parse(req.query.antes))) filtro.ts = { $lt: new Date(req.query.antes) };
        const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);

        const filas = await clientdb.db("Rol_db").collection("econ_movimientos")
            .find(filtro).sort({ ts: -1 }).limit(limit).toArray();

        // Nombre del personaje para leer la tabla sin buscar IDs a mano
        const ids = [...new Set(filas.flatMap(f => [f.personajeId, f.ref?.contrapartePersonajeId]).filter(v => v !== undefined))];
        const pjs = await clientdb.db("Rol_db").collection("Personajes")
            .find({ _id: { $in: ids } }, { projection: { "perfil.Nombre": 1 } }).toArray();
        const nombres = Object.fromEntries(pjs.map(p => [String(p._id), p.perfil?.Nombre ?? null]));

        res.json({ filas: filas.map(f => ({ ...f, nombre: nombres[String(f.personajeId)] ?? null,
            contraparteNombre: f.ref?.contrapartePersonajeId !== undefined ? nombres[String(f.ref.contrapartePersonajeId)] ?? null : undefined })) });
    } catch (err) {
        console.error('[Economía] Error listando movimientos:', err);
        res.status(500).json({ error: 'No se pudieron leer los movimientos.' });
    }
});

// GET /api/admin/mensajes-servidor (Lista los mensajes con su estado en Discord - Solo Admins/Mods)
app.get('/api/admin/mensajes-servidor', requireAdminOrMod, async (req, res) => {
    try {
        const mensajesServidor = require('./functions/mensajesServidor');
        res.json(await mensajesServidor.listarMensajes(client, GUILD_ID, clientdb.db("Server_db"), clientdb.db(dbname)));
    } catch (err) {
        responderErrorEvento(res, err, 'Error listando mensajes del servidor');
    }
});

// GET /api/admin/mensajes-servidor/objetos (Objetos globales con sus tiendas, para el editor de tiendas)
app.get('/api/admin/mensajes-servidor/objetos', requireAdminOrMod, async (req, res) => {
    try {
        const mensajesServidor = require('./functions/mensajesServidor');
        res.json(await mensajesServidor.listarObjetosTienda(clientdb.db(dbname)));
    } catch (err) {
        responderErrorEvento(res, err, 'Error listando objetos de tienda');
    }
});

// PUT /api/admin/mensajes-servidor/objetos (Añade o quita un lugar del en_tienda de varios objetos)
// Body: { lugar, cambios: [{ region, ID, en }] }
app.put('/api/admin/mensajes-servidor/objetos', requireAdminOrMod, async (req, res) => {
    try {
        const mensajesServidor = require('./functions/mensajesServidor');
        const { lugar, cambios } = req.body || {};
        const resultado = await mensajesServidor.asignarObjetosATienda(clientdb.db(dbname), lugar, cambios);
        console.log(`[Tiendas] ${req.session.user.username || req.session.user.id} cambió ${resultado.aplicados} objetos de la tienda '${lugar}'`);
        refrescarTiendasEnSegundoPlano([lugar]);
        res.json({ success: true, ...resultado });
    } catch (err) {
        responderErrorEvento(res, err, 'Error asignando objetos a la tienda');
    }
});

// POST /api/admin/mensajes-servidor/vista-previa (Construye un borrador sin guardarlo)
// Body: { config, eleccion?: { frase, imagen } }
app.post('/api/admin/mensajes-servidor/vista-previa', requireAdminOrMod, async (req, res) => {
    try {
        const mensajesServidor = require('./functions/mensajesServidor');
        const { config, eleccion } = req.body || {};
        // El id solo importa para el custom_id del menú; un borrador nuevo puede no tenerlo aún
        const normalizada = mensajesServidor.normalizarConfig({ ...config, _id: config?._id || 'borrador' });
        res.json(await mensajesServidor.construirMensaje(normalizada, clientdb.db(dbname), eleccion || {}, null, { dbServer: clientdb.db("Server_db") }));
    } catch (err) {
        responderErrorEvento(res, err, 'Error construyendo la vista previa');
    }
});

// GET /api/admin/mensajes-servidor/webhooks (Perfiles de webhook guardados: nombre + foto reutilizables)
app.get('/api/admin/mensajes-servidor/webhooks', requireAdminOrMod, async (req, res) => {
    try {
        res.json(await require('./functions/mensajesServidor').listarPerfilesWebhook(clientdb.db("Server_db")));
    } catch (err) {
        responderErrorEvento(res, err, 'Error listando los perfiles de webhook');
    }
});

// PUT /api/admin/mensajes-servidor/webhooks/:perfilId (Crea o actualiza un perfil de webhook)
app.put('/api/admin/mensajes-servidor/webhooks/:perfilId', requireAdminOrMod, async (req, res) => {
    try {
        const perfil = await require('./functions/mensajesServidor').guardarPerfilWebhook(clientdb.db("Server_db"), req.params.perfilId, req.body, req.session.user.id);
        res.json({ success: true, perfil });
    } catch (err) {
        responderErrorEvento(res, err, 'Error guardando el perfil de webhook');
    }
});

// DELETE /api/admin/mensajes-servidor/webhooks/:perfilId
app.delete('/api/admin/mensajes-servidor/webhooks/:perfilId', requireAdminOrMod, async (req, res) => {
    try {
        await require('./functions/mensajesServidor').eliminarPerfilWebhook(clientdb.db("Server_db"), req.params.perfilId);
        res.json({ success: true });
    } catch (err) {
        responderErrorEvento(res, err, 'Error eliminando el perfil de webhook');
    }
});

// GET /api/admin/mensajes-servidor/emojis (Emojis de la aplicación y de los servidores donde está el bot)
app.get('/api/admin/mensajes-servidor/emojis', requireAdminOrMod, async (req, res) => {
    try {
        res.json(await require('./functions/mensajesWebhooks').listarEmojis(client, GUILD_ID));
    } catch (err) {
        responderErrorEvento(res, err, 'Error listando emojis');
    }
});

// GET /api/admin/mensajes-servidor/webhooks-servidor (Webhooks que ya existen en el servidor + los añadidos por URL; sin tokens)
app.get('/api/admin/mensajes-servidor/webhooks-servidor', requireAdminOrMod, async (req, res) => {
    try {
        res.json(await require('./functions/mensajesWebhooks').listarWebhooksServidor(client, GUILD_ID, clientdb.db("Server_db")));
    } catch (err) {
        responderErrorEvento(res, err, 'Error listando los webhooks del servidor');
    }
});

// POST /api/admin/mensajes-servidor/webhooks-servidor { url } (Comprueba y guarda la URL de un webhook del servidor)
app.post('/api/admin/mensajes-servidor/webhooks-servidor', requireAdminOrMod, async (req, res) => {
    try {
        const webhook = await require('./functions/mensajesWebhooks').registrarWebhookExterno(client, GUILD_ID, clientdb.db("Server_db"), req.body?.url, req.session.user.id);
        res.json({ success: true, webhook });
    } catch (err) {
        responderErrorEvento(res, err, 'Error añadiendo el webhook');
    }
});

// DELETE /api/admin/mensajes-servidor/webhooks-servidor/:webhookId (Olvida una URL guardada; no borra el webhook de Discord)
app.delete('/api/admin/mensajes-servidor/webhooks-servidor/:webhookId', requireAdminOrMod, async (req, res) => {
    try {
        await require('./functions/mensajesWebhooks').olvidarWebhookExterno(clientdb.db("Server_db"), req.params.webhookId);
        res.json({ success: true });
    } catch (err) {
        responderErrorEvento(res, err, 'Error olvidando el webhook');
    }
});

// POST /api/admin/mensajes-servidor/adjuntos?nombre=foto.png (Cuerpo: la imagen en bruto; se adjunta al mensaje con attachment://)
app.post('/api/admin/mensajes-servidor/adjuntos', requireAdminOrMod, express.raw({ type: 'image/*', limit: '8mb' }), async (req, res) => {
    try {
        const adjunto = await require('./functions/mensajesWebhooks').guardarAdjunto(clientdb.db("Server_db"), {
            buffer: Buffer.isBuffer(req.body) ? req.body : null,
            tipo: req.get('content-type'),
            nombre: req.query.nombre,
            autorId: req.session.user.id
        });
        res.json({ success: true, adjunto });
    } catch (err) {
        if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'La imagen pesa más de 8 MB.' });
        responderErrorEvento(res, err, 'Error subiendo la imagen');
    }
});

// GET /api/admin/mensajes-servidor/adjuntos/:adjuntoId (La imagen, para la vista previa del dashboard)
app.get('/api/admin/mensajes-servidor/adjuntos/:adjuntoId', requireAdminOrMod, async (req, res) => {
    try {
        const { doc, buffer } = await require('./functions/mensajesWebhooks').leerAdjunto(clientdb.db("Server_db"), req.params.adjuntoId);
        res.set('Content-Type', doc.tipo).set('Cache-Control', 'private, max-age=86400').send(buffer);
    } catch (err) {
        responderErrorEvento(res, err, 'Error leyendo la imagen');
    }
});

// GET /api/admin/mensajes-servidor/servidor (Canales y roles del servidor, para los selectores de los vestíbulos)
app.get('/api/admin/mensajes-servidor/servidor', requireAdminOrMod, async (req, res) => {
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });
    try {
        res.json(await require('./functions/vestibulos').listarServidor(client, GUILD_ID));
    } catch (err) {
        responderErrorEvento(res, err, 'Error listando canales y roles');
    }
});

// GET /api/admin/mensajes-servidor/canales/:canalId/hilos (Hilos de un canal, activos y archivados, para listarlos en el vestíbulo)
// Respuesta: { canalId, hilos: [{ id, nombre, archivado }], hayMas }
app.get('/api/admin/mensajes-servidor/canales/:canalId/hilos', requireAdminOrMod, async (req, res) => {
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });
    try {
        res.json(await require('./functions/vestibulos').listarHilos(client, GUILD_ID, req.params.canalId));
    } catch (err) {
        responderErrorEvento(res, err, 'Error listando los hilos del canal');
    }
});

// GET /api/admin/mensajes-servidor/:id/permisos (Qué canales del área están bien ocultos tras el rol del vestíbulo)
app.get('/api/admin/mensajes-servidor/:id/permisos', requireAdminOrMod, async (req, res) => {
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });
    try {
        const doc = await require('./functions/mensajesServidor').obtenerVestibulo(clientdb.db("Server_db"), req.params.id);
        res.json(await require('./functions/vestibulos').estadoPermisos(client, GUILD_ID, doc));
    } catch (err) {
        responderErrorEvento(res, err, 'Error comprobando permisos');
    }
});

// POST /api/admin/mensajes-servidor/:id/permisos (Oculta los canales del área a @everyone y los abre al rol del vestíbulo)
app.post('/api/admin/mensajes-servidor/:id/permisos', requireAdminOrMod, async (req, res) => {
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });
    try {
        const doc = await require('./functions/mensajesServidor').obtenerVestibulo(clientdb.db("Server_db"), req.params.id);
        const autor = req.session.user.username || req.session.user.id;
        const resultado = await require('./functions/vestibulos').aplicarPermisos(client, GUILD_ID, doc, autor);
        console.log(`[Vestíbulos] ${autor} aplicó permisos de '${doc._id}': ${resultado.aplicados.length} canales, ${resultado.fallos.length} fallos`);
        res.json({ success: true, ...resultado });
    } catch (err) {
        responderErrorEvento(res, err, 'Error aplicando permisos');
    }
});

// PUT /api/admin/mensajes-servidor/:id (Crea o actualiza la configuración, sin publicar)
app.put('/api/admin/mensajes-servidor/:id', requireAdminOrMod, async (req, res) => {
    try {
        const mensajesServidor = require('./functions/mensajesServidor');
        const doc = await mensajesServidor.guardarMensaje(clientdb.db("Server_db"), req.params.id, req.body, req.session.user.id);
        // Guardar un vestíbulo solo deja pendientes a los que de verdad cambian (él mismo y los que lo tienen como destino)
        const desactualizados = doc.tipo === 'vestibulo'
            ? await mensajesServidor.vestibulosDesactualizados(clientdb.db("Server_db"), clientdb.db(dbname)).catch(() => null)
            : null;
        res.json({ success: true, mensaje: doc, desactualizados });
    } catch (err) {
        responderErrorEvento(res, err, 'Error guardando el mensaje');
    }
});

// POST /api/admin/mensajes-servidor/:id/publicar (Edita el mensaje en Discord o lo envía si no existe)
// Body: { modo: 'actualizar' | 'reenviar', eleccion?: { frase, imagen } }
app.post('/api/admin/mensajes-servidor/:id/publicar', requireAdminOrMod, async (req, res) => {
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });
    try {
        const mensajesServidor = require('./functions/mensajesServidor');
        const { modo, eleccion } = req.body || {};
        const resultado = await mensajesServidor.publicarMensaje(client, GUILD_ID, clientdb.db("Server_db"), clientdb.db(dbname), req.params.id, { modo, eleccion }, req.session.user.id);
        console.log(`[Mensajes] ${req.session.user.username || req.session.user.id} ${resultado.accion} '${req.params.id}' en #${resultado.canalNombre}`);
        res.json({ success: true, ...resultado });
    } catch (err) {
        responderErrorEvento(res, err, 'Error publicando el mensaje');
    }
});

// DELETE /api/admin/mensajes-servidor/:id?discord=1 (Olvida el mensaje; con discord=1 también lo borra del canal)
app.delete('/api/admin/mensajes-servidor/:id', requireAdminOrMod, async (req, res) => {
    try {
        const mensajesServidor = require('./functions/mensajesServidor');
        const resultado = await mensajesServidor.eliminarMensaje(client, clientdb.db("Server_db"), req.params.id, req.query.discord === '1');
        res.json({ success: true, ...resultado });
    } catch (err) {
        responderErrorEvento(res, err, 'Error eliminando el mensaje');
    }
});

// Devuelve los datos del usuario y su personaje si hay sesión activa
app.get('/api/me', async (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const puertaT0 = await puertaT0Dashboard(req.session.user.id);
        if (puertaT0) {
            return res.status(403).json({ error: 'Aún no es momento', ...puertaT0 });
        }

        const db = clientdb.db(dbname);
        const { charDoc: perfilExistente } = await obtenerPersonajeActivoUsuario(req.session.user.id);
        if (perfilExistente) {
            const ahora = Math.floor(Date.now() / 1000);
            const proximaDisponible = perfilExistente?.cooldowns?.recompensa_diaria?.nuevaReclamacion || 0;
            let soulExistente = await db.collection("Soul").findOne({ _id: perfilExistente._id });

            // Recargar energía dinámicamente según tiempo transcurrido
            let energiaFinal = soulExistente?.nucleo?.energy ?? 0;
            if (soulExistente) {
                const { recargarEnergia } = require("./functions/dataCharacters.js");
                energiaFinal = await recargarEnergia(energiaFinal, soulExistente);
            }

            // Verificar y crear notificación de rol de recompensa diaria si está disponible
            if (ahora >= proximaDisponible) {
                const notificaciones = perfilExistente.notificaciones || [];
                const tieneNotifRecompensaActiva = notificaciones.some(n => n.tipo === 'recompensa_diaria' && !n.leida);
                if (!tieneNotifRecompensaActiva) {
                    const { agregarNotificacionRol } = require("./utils/notificaciones");
                    await agregarNotificacionRol(
                        req.session.user.id,
                        'recompensa_diaria',
                        '🎁 Recompensa Diaria',
                        'Tu recompensa diaria está lista. Usa el comando /recompensa_diaria en Discord para reclamarla.',
                        null,
                        clientdb,
                        dbname
                    );
                }
            }

            req.session.personaje = {
                id: String(perfilExistente._id),
                _id: String(perfilExistente._id),
                nombre: perfilExistente.perfil.Nombre,
                rol: String(perfilExistente.estado?.Rol ?? perfilExistente.perfil?.Rol ?? 'Estudiante').replace(/^profesor$/i, 'Docente'),
                estado: perfilExistente.estado || {},
                reputacion: perfilExistente.estado?.Reputacion ?? perfilExistente.Reputacion ?? 0,
                grado: perfilExistente.perfil.Grado ?? 'F',
                fechaCreacion: perfilExistente.metadata.fechaCreacion ?? new Date().toISOString(),
                energia: energiaFinal,
                energiaMax: config.maxEnergy ?? 140,
                regeneracionMinutos: config.regeneracionMinutos ?? 10,
                lastEnergyUpdate: soulExistente?.nucleo?.lastEnergyUpdate ?? 0,
                lugarExploracion: perfilExistente.perfil.UltimoLugar ?? 'Ninguno',
                Historia: perfilExistente.perfil.Historia ?? '',
                avatarURL: perfilExistente.perfil.avatarURL ?? '',
                recompensaReclamada: ahora < proximaDisponible
            };
        }
        // El frontend necesita distinguir "no tiene ficha" de "no está en el
        // servidor" para mostrar una puerta de acceso u otra.
        res.json({
            user: req.session.user,
            personaje: req.session.personaje || null,
            enServidor: await esMiembroDelServidor(req.session.user.id)
        });
    } catch (err) {
        console.error("Error en /api/me:", err);
        res.status(500).json({ error: "Error interno" });
    }
});

// ─── Amistades destacadas del perfil ─────────────────────────────────────────
// Se eligen entre las parejas de Rol_db.amistades con MÁS de 50 puntos (ya
// enfriados, los mismos que ve /rol amistad). La elección vive en
// Personajes.perfil.amistadesDestacadas (ids de personaje como texto).
const UMBRAL_AMISTAD_DESTACADA = 50;
const MAX_AMISTADES_DESTACADAS = 3;

/**
 * Parejas del personaje que pueden destacarse, ordenadas por puntos.
 * @returns {Promise<Array<{ id: string, nombre: string, avatarURL: string, puntos: number }>>}
 */
async function obtenerAmistadesElegibles(dbRol, pjId) {
    const { estadoAmistad } = require('./functions/Amistad/reglasAmistad');
    const id = String(pjId);
    const ahora = Date.now();
    const docs = await dbRol.collection("amistades")
        .find({ miembros: id }, { projection: { historial: 0, ultimaPorTipo: 0, diario: 0 } })
        .toArray();

    const parejas = [];
    for (const doc of docs) {
        const otroId = (doc.miembros || []).find(m => m !== id);
        if (!otroId) continue;
        const { puntos } = estadoAmistad(doc, ahora);
        if (puntos > UMBRAL_AMISTAD_DESTACADA) parejas.push({ id: otroId, puntos });
    }
    if (!parejas.length) return [];

    const ids = parejas.map(p => p.id);
    const idsNum = ids.map(Number).filter(n => !isNaN(n));
    const pjs = await dbRol.collection("Personajes")
        .find({ _id: { $in: [...ids, ...idsNum] } }, { projection: { "perfil.Nombre": 1, "perfil.avatarURL": 1, avatarURL: 1 } })
        .toArray();
    const porId = new Map(pjs.map(p => [String(p._id), p]));

    return parejas
        .filter(p => porId.has(p.id))   // personaje borrado: no se muestra
        .map(p => {
            const pj = porId.get(p.id);
            return {
                id: p.id,
                nombre: pj.perfil?.Nombre || `Personaje ${p.id}`,
                avatarURL: pj.perfil?.avatarURL || pj.avatarURL || '',
                puntos: Math.round(p.puntos)
            };
        })
        .sort((a, b) => b.puntos - a.puntos);
}

/** Destacadas guardadas que siguen siendo elegibles (si bajan de 50 dejan de mostrarse). */
async function obtenerAmistadesDestacadas(dbRol, charDoc) {
    const elegidas = Array.isArray(charDoc?.perfil?.amistadesDestacadas)
        ? charDoc.perfil.amistadesDestacadas.map(String)
        : [];
    if (!elegidas.length) return [];
    const elegibles = await obtenerAmistadesElegibles(dbRol, charDoc._id);
    const porId = new Map(elegibles.map(e => [e.id, e]));
    return elegidas.map(id => porId.get(id)).filter(Boolean).slice(0, MAX_AMISTADES_DESTACADAS);
}

/**
 * ¿Ya se rompió la racha de recompensa diaria? Misma regla que
 * /rol recompensa_diaria: racha > 1 y ya pasó el límite del día N+2 (hora México).
 */
function rachaRecompensaPerdida(charDoc) {
    const racha = charDoc?.social?.rachas?.recompensaDiaria || 0;
    const ultima = charDoc?.cooldowns?.recompensa_diaria?.ultimaInteraccion;
    if (racha <= 1 || !ultima) return false;
    const utilidadesTexto = require('./utils/utilidadesTexto');
    return Math.floor(Date.now() / 1000) > utilidadesTexto.getDeadlineRacha(ultima);
}

/**
 * Etiqueta de apoyo ("Support") del dueño de un personaje para el perfil del dashboard. Solo cosmética.
 * Devuelve { estado: 'activo'|'alguna_vez'|'ninguno', desde } y nada del tipo de apoyo.
 * Si el dueño la ocultó (apoyoEstilo.mostrarEtiqueta = false), los visitantes reciben 'ninguno'; el dueño siempre la ve.
 */
async function apoyoParaDashboard(ownerID, usuarioServer, esDueño) {
    const sinEtiqueta = { estado: 'ninguno', desde: null };
    if (!ownerID) return sinEtiqueta;
    try {
        const coleccion = clientdb.db("Server_db").collection("usuarios_server");
        const doc = usuarioServer || await coleccion.findOne({ _id: String(ownerID) }, { projection: { apoyo: 1, apoyoEstilo: 1 } });
        const { estado, desde, estilo } = await apoyoEtiqueta.obtenerApoyo({ client, ownerID, usuarioServer: doc, coleccion });
        if (estado === 'ninguno' || (!esDueño && !estilo.mostrarEtiqueta)) return sinEtiqueta;
        return { estado, desde };
    } catch (err) {
        console.warn("[apoyo] No se pudo resolver la etiqueta del dashboard:", err?.message || err);
        return sinEtiqueta;
    }
}

// ── Configuración de apoyo (dashboard → Configuración → Apoyo) ──────────────────────────────
// Estilo de la etiqueta (apoyoEstilo) y los personajes que reciben los beneficios en rol (máx. 2, cambio cada 30 días).

async function datosApoyoUsuario(discordID) {
    const coleccion = clientdb.db("Server_db").collection("usuarios_server");
    const usuario = await coleccion.findOne({ _id: discordID });
    const member = await premium.obtenerMiembro(client, discordID);
    const apoyo = await apoyoEtiqueta.obtenerApoyo({ client, ownerID: discordID, usuarioServer: usuario, coleccion });
    const esPremiumUsuario = await premium.esPremium(client, discordID, { usuarioServer: usuario, member });
    const sinLimite = premium.esStaffPremium(discordID, usuario, member);
    return { coleccion, usuario, member, apoyo, esPremiumUsuario, sinLimite };
}

// GET /api/apoyo/config - Estado, estilo y personajes elegidos del usuario en sesión
app.get('/api/apoyo/config', async (req, res) => {
    if (!req.session?.user) return res.status(401).json({ error: 'No autenticado' });
    try {
        const discordID = String(req.session.user.id);
        const { usuario, apoyo, esPremiumUsuario, sinLimite } = await datosApoyoUsuario(discordID);

        const ids = premium.idsPersonajes(usuario);
        const nombresNix = new Map((usuario?.nix?.personajes || []).map(p => [String(p?.id), p?.nombre]));
        const docs = ids.length
            ? await clientdb.db("Rol_db").collection("Personajes")
                .find({ _id: { $in: ids.flatMap(id => (Number.isFinite(Number(id)) ? [id, Number(id)] : [id])) } },
                    { projection: { "perfil.Nombre": 1, "perfil.Apodo": 1, "perfil.avatarURL": 1 } })
                .toArray()
            : [];
        const personajes = ids.map(id => {
            const d = docs.find(x => String(x._id) === id);
            return { id, nombre: d?.perfil?.Nombre || nombresNix.get(id) || 'Personaje', apodo: d?.perfil?.Apodo || '', avatar: d?.perfil?.avatarURL || null };
        });

        res.json({
            success: true,
            estado: apoyo.estado,
            desde: apoyo.desde,
            estilo: apoyo.estilo,
            nombreDueño: apoyo.nombreDueño,
            esPremium: esPremiumUsuario,
            sinLimite,
            personajes,
            elegidos: premium.personajesConBeneficio(usuario),
            eligio: Array.isArray(usuario?.apoyo?.personajes) && usuario.apoyo.personajes.length > 0,
            maximo: premium.MAX_PERSONAJES_BENEFICIO,
            diasCambio: premium.DIAS_CAMBIO_PERSONAJES,
            proximoCambio: premium.proximoCambioPersonajes(usuario)
        });
    } catch (err) {
        console.error("Error en GET /api/apoyo/config:", err);
        res.status(500).json({ error: 'Error al cargar la configuración de apoyo' });
    }
});

// POST /api/apoyo/estilo - { estilo: { modo, paleta, posicion, mostrarEtiqueta } } (se sanea; nunca se confía en el cliente)
app.post('/api/apoyo/estilo', async (req, res) => {
    if (!req.session?.user) return res.status(401).json({ error: 'No autenticado' });
    try {
        const discordID = String(req.session.user.id);
        const { coleccion, apoyo } = await datosApoyoUsuario(discordID);
        if (apoyo.estado === 'ninguno') {
            return res.status(403).json({ error: 'El estilo de la etiqueta es para quienes apoyan o apoyaron el servidor.' });
        }
        const estilo = apoyoEstilos.validarApoyoEstilo(req.body?.estilo);
        await coleccion.updateOne({ _id: discordID }, { $set: { apoyoEstilo: estilo } });
        res.json({ success: true, estilo });
    } catch (err) {
        console.error("Error en POST /api/apoyo/estilo:", err);
        res.status(500).json({ error: 'Error al guardar el estilo' });
    }
});

// POST /api/apoyo/personajes - { ids: [id, id] } personajes con beneficios en rol (máx. 2; un cambio cada 30 días)
app.post('/api/apoyo/personajes', async (req, res) => {
    if (!req.session?.user) return res.status(401).json({ error: 'No autenticado' });
    try {
        const discordID = String(req.session.user.id);
        const { coleccion, usuario, esPremiumUsuario, sinLimite } = await datosApoyoUsuario(discordID);
        if (!esPremiumUsuario) return res.status(403).json({ error: 'Elegir personajes es un beneficio de apoyo (Boost o Support).' });
        if (sinLimite) return res.status(400).json({ error: 'Tu cuenta no tiene límite de personajes.' });

        const propios = premium.idsPersonajes(usuario);
        const max = premium.MAX_PERSONAJES_BENEFICIO;
        if (propios.length <= max) return res.status(400).json({ error: 'Todos tus personajes ya tienen los beneficios.' });

        const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
        if (!ids.length || ids.length > max || ids.some(id => !propios.includes(id))) {
            return res.status(400).json({ error: `Elige entre 1 y ${max} de tus personajes.` });
        }

        const actuales = premium.personajesConBeneficio(usuario);
        if (usuario?.apoyo?.personajes?.length && ids.length === actuales.length && ids.every(id => actuales.includes(id))) {
            return res.json({ success: true, elegidos: actuales, proximoCambio: premium.proximoCambioPersonajes(usuario), sinCambios: true });
        }

        const proximo = premium.proximoCambioPersonajes(usuario);
        if (proximo) return res.status(429).json({ error: 'Ya cambiaste tus personajes este mes.', proximoCambio: proximo });

        // Filtro atómico: si otro guardado ganó la carrera, este no pisa la fecha del cambio
        const ultimo = usuario?.apoyo?.personajesCambio;
        const ahora = Math.floor(Date.now() / 1000);
        const r = await coleccion.updateOne(
            { _id: discordID, "apoyo.personajesCambio": ultimo === undefined ? { $exists: false } : ultimo },
            { $set: { "apoyo.personajes": ids, "apoyo.personajesCambio": ahora } }
        );
        if (!r.modifiedCount) return res.status(409).json({ error: 'Tus personajes cambiaron mientras guardabas. Recarga e inténtalo de nuevo.' });

        res.json({ success: true, elegidos: ids, proximoCambio: ahora + premium.DIAS_CAMBIO_PERSONAJES * 86400 });
    } catch (err) {
        console.error("Error en POST /api/apoyo/personajes:", err);
        res.status(500).json({ error: 'Error al guardar tus personajes' });
    }
});

// GET /api/personaje/activo - Obtiene el personaje activo del jugador según usuarios_server / Personajes / Soul
app.get('/api/personaje/activo', async (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const discordID = String(req.session.user.id);
        const dbRol = clientdb.db("Rol_db");

        // 1. Resolver el personaje activo verificando siempre usuario.nix.personajeActivo
        const { charDoc, usuarioServer, activePjId, misPersonajes } = await obtenerPersonajeActivoUsuario(discordID);

        if (!charDoc) {
            return res.status(404).json({ error: 'No se encontró personaje activo' });
        }

        // Cargar Soul correspondiente (estrictamente por _id del personaje, sin fallback a discordID)
        const soulDoc = await dbRol.collection("Soul").findOne({
            $or: [{ _id: charDoc._id }, { _id: Number(charDoc._id) }, { _id: String(charDoc._id) }]
        });
        charDoc.soul = soulDoc || null;

        // Cargar la mascota activa del personaje si existe (los huevos en crianza no cuentan)
        const mascotaDoc = await dbRol.collection("Mascotas").findOne({
            $or: [
                { characterID: charDoc._id },
                { characterID: Number(charDoc._id) },
                { characterID: String(charDoc._id) }
            ],
            etapa: { $ne: "Huevo" }
        }, { sort: { activePet: -1 } });
        if (mascotaDoc) {
            charDoc.mascota = mascotaDoc;
        }

        const isWhitelisted = discordID === '665421882694041630';
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = usuarioServer?.roles && Array.isArray(usuarioServer.roles)
            ? ROLES_ADMIN.some(r => usuarioServer.roles.includes(r))
            : false;
        const isBooster = Boolean(isWhitelisted || esAdmin || await premium.esPremium(client, discordID, { usuarioServer }));

        charDoc.rachaPerdida = rachaRecompensaPerdida(charDoc);
        const amistadesDestacadas = await obtenerAmistadesDestacadas(dbRol, charDoc).catch(err => {
            console.error("Error cargando amistades destacadas:", err);
            return [];
        });

        res.json({
            success: true,
            personaje: charDoc,
            amistadesDestacadas,
            isOwner: true,
            canEditBanner: isBooster,
            ownerIsBooster: isBooster,
            beneficiosEnRol: Boolean(isWhitelisted || await premium.esPremiumEnPersonaje(client, discordID, charDoc._id, { usuarioServer })),
            apoyo: await apoyoParaDashboard(discordID, usuarioServer, true),
            personajeActivo: activePjId,
            misPersonajes
        });
    } catch (err) {
        console.error("Error en /api/personaje/activo:", err);
        res.status(500).json({ error: "Error interno al obtener personaje activo" });
    }
});

// GET /api/personaje/privacidad - Obtiene la configuración de privacidad del personaje activo
app.get('/api/personaje/privacidad', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const discordID = String(req.session.user.id);
        const { charDoc } = await obtenerPersonajeActivoUsuario(discordID);
        if (!charDoc) {
            return res.status(404).json({ error: 'Personaje no encontrado' });
        }

        const compId = charDoc.social?.compañero ?? charDoc.social?.companero;
        const hasCompanero = Boolean(compId);

        const defaultPrivacidad = {
            regalos: 'todos',
            invitaciones: 'todos',
            tablero: 'todos',
            pvp: 'todos',
            verAlma: 'todos',
            amistades: 'todos',
            estadisticas: 'todos',
            permitidos: [],
            bloqueados: []
        };

        const privacidad = Object.assign({}, defaultPrivacidad, charDoc.social?.privacidad || {});

        res.json({
            success: true,
            privacidad,
            hasCompanero,
            personajeId: String(charDoc._id),
            personajeNombre: charDoc.perfil?.Nombre || charDoc.Nombre || 'Personaje Activo',
            avatarURL: charDoc.avatarURL || charDoc.perfil?.avatarURL || ''
        });
    } catch (err) {
        console.error("Error en GET /api/personaje/privacidad:", err);
        res.status(500).json({ error: 'Error al obtener privacidad' });
    }
});

// POST /api/personaje/privacidad - Guarda la configuración de privacidad del personaje activo
app.post('/api/personaje/privacidad', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const discordID = String(req.session.user.id);
        const { charDoc } = await obtenerPersonajeActivoUsuario(discordID);
        if (!charDoc) {
            return res.status(404).json({ error: 'Personaje no encontrado' });
        }

        const privBody = req.body || {};
        const nivelesValidos = ['todos', 'amigos', 'mejores_amigos', 'companero', 'nadie'];
        const compId = charDoc.social?.compañero ?? charDoc.social?.companero;
        const hasCompanero = Boolean(compId);

        const sanitizeLevel = (val) => {
            if (!nivelesValidos.includes(val)) return 'todos';
            if (val === 'companero' && !hasCompanero) return 'nadie';
            return val;
        };

        const sanitizarLista = (arr) => {
            if (!Array.isArray(arr)) return [];
            return arr.map(item => {
                if (typeof item === 'object' && item !== null) {
                    return {
                        id: String(item.id || item._id || '').trim(),
                        nombre: String(item.nombre || item.Nombre || 'Personaje').slice(0, 50).trim(),
                        avatarURL: String(item.avatarURL || item.avatar || '').slice(0, 300).trim()
                    };
                }
                const s = String(item).trim();
                return { id: s, nombre: `ID: ${s}`, avatarURL: '' };
            }).filter(item => item.id.length > 0).slice(0, 100);
        };

        const nuevaPrivacidad = {
            regalos: sanitizeLevel(privBody.regalos),
            invitaciones: sanitizeLevel(privBody.invitaciones),
            tablero: sanitizeLevel(privBody.tablero),
            pvp: sanitizeLevel(privBody.pvp),
            verAlma: sanitizeLevel(privBody.verAlma),
            amistades: sanitizeLevel(privBody.amistades),
            estadisticas: sanitizeLevel(privBody.estadisticas),
            permitidos: sanitizarLista(privBody.permitidos),
            bloqueados: sanitizarLista(privBody.bloqueados)
        };
        // Interacciones (abrazos, golpes...): si no se elige nada, el campo no se
        // guarda y el bot usa el valor por defecto de cada categoría
        // (config/amistad.js → PRIVACIDAD_INTERACCIONES; hostiles: Solo amigos).
        if (nivelesValidos.includes(privBody.interacciones)) {
            nuevaPrivacidad.interacciones = sanitizeLevel(privBody.interacciones);
        }

        const dbRol = clientdb.db("Rol_db");
        await dbRol.collection("Personajes").updateOne(
            { _id: charDoc._id },
            { $set: { "social.privacidad": nuevaPrivacidad } }
        );

        res.json({ success: true, privacidad: nuevaPrivacidad });
    } catch (err) {
        console.error("Error en POST /api/personaje/privacidad:", err);
        res.status(500).json({ error: 'Error al actualizar privacidad: ' + (err.message || err) });
    }
});

// Banner en el perfil de Discord (/rol perfil). Misma regla que el bot: Perfil.js → puedeMostrarBanner / recortarBannerDiscord.
// require perezoso: Perfil.js requiere este archivo, así que solo puede cargarse cuando Server.js ya terminó de exportar.
function helpersBannerDiscord() {
    return require("./handlers/CMDHandler/Rol/Personajes/Perfil.js");
}

async function estadoBannerDiscord(charDoc, discordID) {
    const { puedeMostrarBanner, recortarBannerDiscord, ajustesBannerDiscord } = helpersBannerDiscord();
    const bannerURL = charDoc.perfil?.bannerURL;
    const esCloudinary = typeof bannerURL === 'string' && /^https:\/\/res\.cloudinary\.com\//i.test(bannerURL);
    return {
        mostrar: charDoc.perfil?.mostrarBannerDiscord === true,
        puede: await puedeMostrarBanner(discordID, client),
        bannerPreview: recortarBannerDiscord(bannerURL, charDoc.perfil?.bannerDiscord),
        // Original para el editor de recorte del dashboard (las coordenadas son en píxeles de esta imagen)
        bannerOriginal: esCloudinary ? bannerURL : null,
        ajustes: ajustesBannerDiscord(bannerURL, charDoc.perfil?.bannerDiscord),
        personajeId: String(charDoc._id),
        personajeNombre: charDoc.perfil?.Nombre || 'Personaje'
    };
}

// GET /api/personaje/banner-discord - Estado del banner en Discord del personaje activo
app.get('/api/personaje/banner-discord', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const discordID = String(req.session.user.id);
        const { charDoc } = await obtenerPersonajeActivoUsuario(discordID);
        if (!charDoc) return res.status(404).json({ error: 'Personaje no encontrado' });
        res.json({ success: true, ...(await estadoBannerDiscord(charDoc, discordID)) });
    } catch (err) {
        console.error("Error en GET /api/personaje/banner-discord:", err);
        res.status(500).json({ error: 'Error al obtener la configuración del banner' });
    }
});

// POST /api/personaje/banner-discord - Personaje activo. Todos los campos son opcionales:
// { mostrar: boolean, aspecto: 6|4|3, difuminado: boolean, recorte: { x, y, w, h } | null (null = automático) }
app.post('/api/personaje/banner-discord', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const body = req.body || {};
        const discordID = String(req.session.user.id);
        const { charDoc } = await obtenerPersonajeActivoUsuario(discordID);
        if (!charDoc) return res.status(404).json({ error: 'Personaje no encontrado' });

        const { puedeMostrarBanner, recortarBannerDiscord, ajustesBannerDiscord } = helpersBannerDiscord();
        const set = {};

        if (body.mostrar !== undefined) {
            if (typeof body.mostrar !== 'boolean') return res.status(400).json({ error: 'Valor inválido' });
            if (body.mostrar && !(await puedeMostrarBanner(discordID, client))) {
                return res.status(403).json({ error: 'Mostrar el banner en Discord es exclusivo para Server Boosters.' });
            }
            set["perfil.mostrarBannerDiscord"] = body.mostrar;
        }

        const tocaAjustes = body.aspecto !== undefined || body.difuminado !== undefined || body.recorte !== undefined;
        if (tocaAjustes) {
            if (!(await puedeMostrarBanner(discordID, client))) {
                return res.status(403).json({ error: 'Personalizar el banner de Discord es exclusivo para Server Boosters.' });
            }
            const bannerURL = charDoc.perfil?.bannerURL;
            const actual = ajustesBannerDiscord(bannerURL, charDoc.perfil?.bannerDiscord);
            const aspecto = body.aspecto !== undefined ? Number(body.aspecto) : actual.aspecto;
            if (![6, 4, 3].includes(aspecto)) return res.status(400).json({ error: 'Grosor de banner inválido' });
            if (body.difuminado !== undefined && typeof body.difuminado !== 'boolean') {
                return res.status(400).json({ error: 'Valor de difuminado inválido' });
            }

            let recorte = body.recorte !== undefined ? body.recorte : actual.recorte;
            if (recorte !== null) {
                const r = {
                    x: Math.round(Number(recorte?.x)), y: Math.round(Number(recorte?.y)),
                    w: Math.round(Number(recorte?.w)), h: Math.round(Number(recorte?.h))
                };
                const enteros = Object.values(r).every(Number.isFinite);
                if (!enteros || r.x < 0 || r.y < 0 || r.w < 50 || r.h < 10 || r.w > 20000 || r.h > 20000) {
                    return res.status(400).json({ error: 'Recorte inválido' });
                }
                // El recorte debe respetar el grosor elegido (tolerancia por redondeo)
                if (Math.abs(r.w / r.h - aspecto) / aspecto > 0.03) {
                    return res.status(400).json({ error: 'El recorte no coincide con el grosor elegido' });
                }
                recorte = r;
            }

            const nuevo = {
                url: bannerURL || null,
                aspecto,
                difuminado: body.difuminado !== undefined ? body.difuminado : actual.difuminado,
                ...(recorte || {})
            };

            // Comprobar que Cloudinary acepta el recorte (p.ej. que no se salga de la imagen) antes de guardarlo
            const urlFinal = recortarBannerDiscord(bannerURL, nuevo);
            if (recorte && urlFinal) {
                const prueba = await fetch(urlFinal, { method: 'HEAD', signal: AbortSignal.timeout(15000) }).catch(() => null);
                if (!prueba?.ok) return res.status(400).json({ error: 'Ese recorte no es válido para tu banner. Intenta ajustarlo de nuevo.' });
            }
            set["perfil.bannerDiscord"] = nuevo;
        }

        if (!Object.keys(set).length) return res.status(400).json({ error: 'No hay cambios' });

        await clientdb.db("Rol_db").collection("Personajes").updateOne({ _id: charDoc._id }, { $set: set });
        charDoc.perfil = {
            ...(charDoc.perfil || {}),
            ...(set["perfil.mostrarBannerDiscord"] !== undefined ? { mostrarBannerDiscord: set["perfil.mostrarBannerDiscord"] } : {}),
            ...(set["perfil.bannerDiscord"] ? { bannerDiscord: set["perfil.bannerDiscord"] } : {})
        };

        res.json({ success: true, ...(await estadoBannerDiscord(charDoc, discordID)) });
    } catch (err) {
        console.error("Error en POST /api/personaje/banner-discord:", err);
        res.status(500).json({ error: 'Error al guardar la configuración del banner' });
    }
});

// GET /api/personaje/buscar-mini - Busca personajes para añadir a listas de permitidos o bloqueados
app.get('/api/personaje/buscar-mini', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const q = String(req.query.q || '').trim();
        if (!q) return res.json({ resultados: [] });

        const dbRol = clientdb.db("Rol_db");
        const asNum = Number(q);
        const query = !isNaN(asNum)
            ? { $or: [{ _id: asNum }, { _id: String(q) }, { ID: asNum }] }
            : { Nombre: { $regex: q, $options: 'i' } };

        const pjs = await dbRol.collection("Personajes").find(query).limit(6).toArray();
        const resultados = pjs.map(p => ({
            id: String(p._id ?? p.ID),
            nombre: p.Nombre || p.perfil?.Nombre || 'Desconocido',
            avatarURL: p.avatarURL || p.perfil?.avatarURL || ''
        }));
        res.json({ resultados });
    } catch (err) {
        res.status(500).json({ error: 'Error en búsqueda: ' + (err.message || err) });
    }
});

// GET /api/personaje/:id - Obtiene un personaje por ID (para visitas de perfil externo o propio)
app.get('/api/personaje/:id', async (req, res) => {
    try {
        const idParam = req.params.id;
        const dbRol = clientdb.db("Rol_db");
        const dbServer = clientdb.db(dbserverName || "Server_db");

        let charDoc = null;
        let ownerUsuarioServer = null;

        if (idParam === 'activo' || idParam === 'me') {
            if (!req.session?.user) return res.status(401).json({ error: 'No autenticado' });
            const resolved = await obtenerPersonajeActivoUsuario(req.session.user.id);
            charDoc = resolved.charDoc;
            ownerUsuarioServer = resolved.usuarioServer;
        } else {
            // 1. Intentar buscar por _id de personaje
            const asNum = Number(idParam);
            const query = !isNaN(asNum)
                ? { $or: [{ _id: asNum }, { _id: String(idParam) }] }
                : { _id: String(idParam) };
            charDoc = await dbRol.collection("Personajes").findOne(query);

            // 2. Si no se encontró por _id de personaje, idParam puede ser el Discord ID del usuario
            if (!charDoc) {
                const resolved = await obtenerPersonajeActivoUsuario(idParam);
                if (resolved.charDoc) {
                    charDoc = resolved.charDoc;
                    ownerUsuarioServer = resolved.usuarioServer;
                }
            }
        }

        if (!charDoc) {
            return res.status(404).json({ error: 'Personaje no encontrado' });
        }

        // Cargar Soul correspondiente (estrictamente por _id del personaje, sin fallback a discordID)
        const soulDoc = await dbRol.collection("Soul").findOne({
            $or: [{ _id: charDoc._id }, { _id: Number(charDoc._id) }, { _id: String(charDoc._id) }]
        });
        charDoc.soul = soulDoc || null;

        // Cargar la mascota activa del personaje si existe (los huevos en crianza no cuentan)
        const mascotaDoc = await dbRol.collection("Mascotas").findOne({
            $or: [
                { characterID: charDoc._id },
                { characterID: Number(charDoc._id) },
                { characterID: String(charDoc._id) }
            ],
            etapa: { $ne: "Huevo" }
        }, { sort: { activePet: -1 } });
        if (mascotaDoc) {
            charDoc.mascota = mascotaDoc;
        }

        const discordID = req.session?.user ? String(req.session.user.id) : null;
        const isOwner = Boolean(discordID && String(charDoc.ownerID) === discordID);
        const isWhitelisted = discordID === '665421882694041630';
        const usuarioServer = discordID ? await dbServer.collection("usuarios_server").findOne({ _id: discordID }) : null;
        const isBooster = Boolean(isWhitelisted || (discordID && await premium.esPremium(client, discordID, { usuarioServer })));

        // Verificar si el dueño del personaje es booster (para la cartelera / funciones premium)
        const ownerDiscordID = String(charDoc.ownerID || '');
        const isOwnerWhitelisted = ownerDiscordID === '665421882694041630';
        if (!ownerUsuarioServer && ownerDiscordID) {
            ownerUsuarioServer = await dbServer.collection("usuarios_server").findOne({ _id: ownerDiscordID });
        }
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const ownerIsAdmin = ownerUsuarioServer?.roles && Array.isArray(ownerUsuarioServer.roles)
            ? ROLES_ADMIN.some(r => ownerUsuarioServer.roles.includes(r))
            : false;
        const ownerIsBooster = Boolean(isOwnerWhitelisted || ownerIsAdmin || (ownerDiscordID && await premium.esPremium(client, ownerDiscordID, { usuarioServer: ownerUsuarioServer })));

        let permisosVisitante = {
            verAlma: true,
            amistades: true,
            estadisticas: true,
            tablero: true,
            pvp: true,
            regalos: true,
            invitaciones: true
        };

        if (!isOwner) {
            let visitorChar = null;
            if (discordID) {
                const resolvedVisitor = await obtenerPersonajeActivoUsuario(discordID);
                visitorChar = resolvedVisitor.charDoc;
            }

            const canVerAlma = await evaluarPermisoPrivacidad(charDoc, visitorChar || { _id: 0, ownerID: discordID }, 'verAlma', dbRol);
            const canVerAmistades = await evaluarPermisoPrivacidad(charDoc, visitorChar || { _id: 0, ownerID: discordID }, 'amistades', dbRol);
            const canVerEstadisticas = await evaluarPermisoPrivacidad(charDoc, visitorChar || { _id: 0, ownerID: discordID }, 'estadisticas', dbRol);
            const canTablero = await evaluarPermisoPrivacidad(charDoc, visitorChar || { _id: 0, ownerID: discordID }, 'tablero', dbRol);
            const canPvp = await evaluarPermisoPrivacidad(charDoc, visitorChar || { _id: 0, ownerID: discordID }, 'pvp', dbRol);
            const canRegalos = await evaluarPermisoPrivacidad(charDoc, visitorChar || { _id: 0, ownerID: discordID }, 'regalos', dbRol);
            const canInvitaciones = await evaluarPermisoPrivacidad(charDoc, visitorChar || { _id: 0, ownerID: discordID }, 'invitaciones', dbRol);

            permisosVisitante = {
                verAlma: canVerAlma,
                amistades: canVerAmistades,
                estadisticas: canVerEstadisticas,
                tablero: canTablero,
                pvp: canPvp,
                regalos: canRegalos,
                invitaciones: canInvitaciones
            };

            if (!canVerAlma) {
                delete charDoc.soul;
                charDoc.privacidadAlmaOculta = true;
            } else if (charDoc.soul) {
                // No mostrar Vitalidad ni Mana si quien visualiza no es su autor (visitante)
                if (charDoc.soul.nucleo) {
                    delete charDoc.soul.nucleo.HP;
                    delete charDoc.soul.nucleo.Mana;
                    if (charDoc.soul.nucleo.stats) {
                        delete charDoc.soul.nucleo.stats.hpMax;
                        delete charDoc.soul.nucleo.stats.manaMax;
                    }
                }
                if (charDoc.soul.stats) {
                    delete charDoc.soul.stats.hp;
                    delete charDoc.soul.stats.hpMax;
                    delete charDoc.soul.stats.mana;
                    delete charDoc.soul.stats.manaMax;
                }
            }

            if (!canVerAmistades) {
                charDoc.amistades = [];
                if (charDoc.social) charDoc.social.amistades = [];
                charDoc.privacidadAmistadesOculta = true;
            }

            if (!canVerEstadisticas) {
                delete charDoc.stats;
                charDoc.privacidadStatsOculta = true;
            }

            delete charDoc.HP;
            delete charDoc.Mana;
            delete charDoc.hp;
            delete charDoc.mana;
        }

        const misPersonajes = isOwner ? (usuarioServer?.nix?.personajes ?? usuarioServer?.usuario?.nix?.personajes ?? []) : [];

        charDoc.rachaPerdida = rachaRecompensaPerdida(charDoc);
        const amistadesDestacadas = permisosVisitante.amistades
            ? await obtenerAmistadesDestacadas(dbRol, charDoc).catch(err => {
                console.error("Error cargando amistades destacadas:", err);
                return [];
            })
            : [];

        res.json({
            success: true,
            personaje: charDoc,
            amistadesDestacadas,
            isOwner,
            canEditBanner: Boolean(isOwner && isBooster),
            ownerIsBooster,
            // Beneficios en rol (cartelera, galería ampliada) solo en los personajes elegidos del dueño
            beneficiosEnRol: Boolean(ownerDiscordID && (isOwnerWhitelisted || await premium.esPremiumEnPersonaje(client, ownerDiscordID, charDoc._id, { usuarioServer: ownerUsuarioServer }))),
            misPersonajes,
            permisosVisitante,
            apoyo: await apoyoParaDashboard(ownerDiscordID, ownerUsuarioServer, isOwner)
        });
    } catch (err) {
        console.error("Error en /api/personaje/:id:", err);
        res.status(500).json({ error: "Error interno al obtener personaje" });
    }
});

// Personaje por id, solo si pertenece al usuario de la sesión
async function obtenerPersonajePropio(req, dbRol) {
    if (!req.session?.user) return { error: 401 };
    const idParam = String(req.params.id);
    const asNum = Number(idParam);
    const charDoc = await dbRol.collection("Personajes").findOne(
        !isNaN(asNum) ? { $or: [{ _id: asNum }, { _id: idParam }] } : { _id: idParam },
        { projection: { ownerID: 1, "perfil.amistadesDestacadas": 1 } }
    );
    if (!charDoc) return { error: 404 };
    if (String(charDoc.ownerID) !== String(req.session.user.id)) return { error: 403 };
    return { charDoc };
}

// GET /api/personaje/:id/amistades/elegibles - Amistades con más de 50 puntos (solo el autor)
app.get('/api/personaje/:id/amistades/elegibles', async (req, res) => {
    try {
        const dbRol = clientdb.db("Rol_db");
        const { charDoc, error } = await obtenerPersonajePropio(req, dbRol);
        if (error) return res.status(error).json({ error: 'No autorizado' });

        const elegibles = await obtenerAmistadesElegibles(dbRol, charDoc._id);
        const seleccion = Array.isArray(charDoc.perfil?.amistadesDestacadas) ? charDoc.perfil.amistadesDestacadas.map(String) : [];
        res.json({
            success: true,
            elegibles,
            seleccion,
            umbral: UMBRAL_AMISTAD_DESTACADA,
            max: MAX_AMISTADES_DESTACADAS
        });
    } catch (err) {
        console.error("Error en GET /api/personaje/:id/amistades/elegibles:", err);
        res.status(500).json({ error: "Error interno al obtener amistades" });
    }
});

// POST /api/personaje/:id/amistades/destacadas - Guarda la selección { ids: [...] } (solo el autor)
app.post('/api/personaje/:id/amistades/destacadas', async (req, res) => {
    try {
        const dbRol = clientdb.db("Rol_db");
        const { charDoc, error } = await obtenerPersonajePropio(req, dbRol);
        if (error) return res.status(error).json({ error: 'No autorizado' });

        const pedidos = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : null;
        if (!pedidos) return res.status(400).json({ error: 'Formato inválido' });
        if (pedidos.length > MAX_AMISTADES_DESTACADAS) {
            return res.status(400).json({ error: `Solo puedes destacar ${MAX_AMISTADES_DESTACADAS} amistades` });
        }

        const elegibles = await obtenerAmistadesElegibles(dbRol, charDoc._id);
        const validos = new Set(elegibles.map(e => e.id));
        const invalido = pedidos.find(id => !validos.has(id));
        if (invalido) {
            return res.status(400).json({ error: `Solo puedes destacar amistades con más de ${UMBRAL_AMISTAD_DESTACADA} puntos` });
        }

        await dbRol.collection("Personajes").updateOne(
            { _id: charDoc._id },
            { $set: { "perfil.amistadesDestacadas": pedidos } }
        );

        const porId = new Map(elegibles.map(e => [e.id, e]));
        res.json({ success: true, amistadesDestacadas: pedidos.map(id => porId.get(id)) });
    } catch (err) {
        console.error("Error en POST /api/personaje/:id/amistades/destacadas:", err);
        res.status(500).json({ error: "Error interno al guardar amistades destacadas" });
    }
});

// POST /api/personaje/cambiar-activo - Cambia el personaje activo del usuario en usuarios_server
app.post('/api/personaje/cambiar-activo', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const discordID = String(req.session.user.id);
        const { personajeId } = req.body;
        if (!personajeId) {
            return res.status(400).json({ error: 'ID de personaje requerida' });
        }

        const dbServer = clientdb.db(dbserverName || "Server_db");
        const dbRol = clientdb.db("Rol_db");

        const asNum = Number(personajeId);
        const query = !isNaN(asNum)
            ? { $or: [{ _id: asNum }, { _id: String(personajeId) }] }
            : { _id: String(personajeId) };

        // Verificar que el personaje existe y pertenece al usuario
        const charDoc = await dbRol.collection("Personajes").findOne({
            ...query,
            ownerID: discordID
        });

        if (!charDoc) {
            return res.status(404).json({ error: 'Personaje no encontrado o no te pertenece' });
        }

        const nuevoActivoId = !isNaN(asNum) ? asNum : personajeId;

        // Actualizar nix.personajeActivo y usuario.nix.personajeActivo
        await dbServer.collection("usuarios_server").updateOne(
            { _id: discordID },
            {
                $set: {
                    "nix.personajeActivo": nuevoActivoId,
                    "usuario.nix.personajeActivo": nuevoActivoId
                }
            }
        );

        // El miembro pasa a llevar el rol del área donde quedó este personaje (no bloquea la respuesta)
        require('./functions/vestibulos').sincronizarUbicacion(client, GUILD_ID, dbServer, dbRol, discordID, nuevoActivoId);

        const nuevoPj = {
            id: String(charDoc._id),
            _id: String(charDoc._id),
            nombre: charDoc.perfil?.Nombre || charDoc.Nombre || 'Personaje',
            avatarURL: charDoc.avatarURL || charDoc.perfil?.avatarURL || '',
            social: charDoc.social || {}
        };

        if (req.session.personaje) {
            req.session.personaje.id = nuevoPj.id;
            req.session.personaje._id = nuevoPj._id;
            req.session.personaje.nombre = nuevoPj.nombre;
            req.session.personaje.avatarURL = nuevoPj.avatarURL;
            req.session.personaje.social = nuevoPj.social;
        }

        res.json({
            success: true,
            personajeActivo: nuevoActivoId,
            nombre: nuevoPj.nombre,
            personaje: nuevoPj
        });
    } catch (err) {
        console.error("Error en POST /api/personaje/cambiar-activo:", err);
        res.status(500).json({ error: "Error interno al cambiar personaje activo" });
    }
});

// POST /api/personaje/descripcion - Actualiza la descripción del personaje activo (máx 250 caracteres)
app.post('/api/personaje/descripcion', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const discordID = String(req.session.user.id);
        const dbRol = clientdb.db("Rol_db");
        const targetPjId = req.body.personajeId;
        const esAdmin = await esUsuarioAdminOMod(discordID);

        let charDoc = null;
        if (targetPjId) {
            const asNum = Number(targetPjId);
            const query = !isNaN(asNum)
                ? { $or: [{ _id: asNum }, { _id: String(targetPjId) }] }
                : { _id: String(targetPjId) };
            charDoc = await dbRol.collection("Personajes").findOne(query);
            if (!charDoc) {
                return res.status(404).json({ error: 'Personaje no encontrado' });
            }
            const isOwner = Boolean(charDoc.ownerID && String(charDoc.ownerID) === discordID);
            if (!isOwner && !esAdmin) {
                return res.status(403).json({ error: 'No tienes permiso para editar este personaje (Anti-IDOR).' });
            }
        } else {
            const activeRes = await obtenerPersonajeActivoUsuario(discordID);
            charDoc = activeRes.charDoc;
            if (!charDoc) {
                return res.status(404).json({ error: 'Personaje no encontrado' });
            }
        }

        const nuevaDesc = String(req.body.descripcion || '').trim().slice(0, 250);

        await dbRol.collection("Personajes").updateOne(
            { _id: charDoc._id },
            { $set: { "perfil.Descripcion": nuevaDesc } }
        );

        res.json({ success: true, descripcion: nuevaDesc });
    } catch (err) {
        console.error("Error en POST /api/personaje/descripcion:", err);
        res.status(500).json({ error: "Error interno al actualizar descripción" });
    }
});

// POST /api/personaje/banner - Actualiza el banner del personaje activo en Cloudinary
app.post('/api/personaje/banner', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const discordID = String(req.session.user.id);
        const dbRol = clientdb.db("Rol_db");
        const dbServer = clientdb.db(dbserverName || "Server_db");
        const targetPjId = req.body.personajeId;
        const esAdmin = await esUsuarioAdminOMod(discordID);

        let charDoc = null;
        let usuarioServer = null;

        if (targetPjId) {
            const asNum = Number(targetPjId);
            const query = !isNaN(asNum)
                ? { $or: [{ _id: asNum }, { _id: String(targetPjId) }] }
                : { _id: String(targetPjId) };
            charDoc = await dbRol.collection("Personajes").findOne(query);
            if (!charDoc) {
                return res.status(404).json({ error: 'Personaje no encontrado' });
            }
            const isOwner = Boolean(charDoc.ownerID && String(charDoc.ownerID) === discordID);
            if (!isOwner && !esAdmin) {
                return res.status(403).json({ error: 'No tienes permiso para editar el banner de este personaje (Anti-IDOR).' });
            }
            usuarioServer = await dbServer.collection("usuarios_server").findOne({ _id: discordID });
        } else {
            const activeRes = await obtenerPersonajeActivoUsuario(discordID);
            charDoc = activeRes.charDoc;
            usuarioServer = activeRes.usuarioServer;
            if (!charDoc) {
                return res.status(404).json({ error: 'Personaje no encontrado' });
            }
        }

        const isWhitelisted = discordID === '665421882694041630';
        const isBooster = Boolean(isWhitelisted || esAdmin || await premium.esPremium(client, discordID, { usuarioServer }));
        if (!isBooster && !isWhitelisted && !esAdmin) {
            return res.status(403).json({ error: 'Función exclusiva para Server Boosters y Supporters.' });
        }

        const bannerInput = String(req.body.bannerURL || req.body.bannerData || '').trim();
        if (!bannerInput) {
            return res.status(400).json({ error: 'No se proporcionó imagen de banner' });
        }

        const targetId = charDoc._id;
        const prevBannerUrl = charDoc.perfil?.bannerURL || charDoc.bannerURL;

        // Subir mediante procesarBanner (valida tamaño, magic bytes, anti-SSRF y sube seguro a Cloudinary)
        const finalCloudinaryUrl = await procesarBanner(targetId, bannerInput, prevBannerUrl);

        if (!finalCloudinaryUrl) {
            throw new Error("No se pudo obtener la URL de Cloudinary para el banner");
        }

        await dbRol.collection("Personajes").updateOne(
            { _id: charDoc._id },
            { $set: { "perfil.bannerURL": finalCloudinaryUrl } }
        );

        res.json({ success: true, bannerURL: finalCloudinaryUrl });
    } catch (err) {
        console.error("Error en POST /api/personaje/banner:", err);
        res.status(500).json({ error: "Error interno al actualizar banner: " + (err.message || err) });
    }
});

// POST /api/personaje/avatar - Cambia la foto de perfil del personaje (propio) en Cloudinary, con el cooldown del bot
app.post('/api/personaje/avatar', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    const discordID = String(req.session.user.id);
    const dbRol = clientdb.db("Rol_db");
    const usuarios = clientdb.db(dbserverName || "Server_db").collection("usuarios_server");
    let reservaCooldown = null; // { previo } si se reservó el cooldown y hay que revertirlo al fallar

    try {
        const avatarInput = String(req.body.avatarData || '').trim();
        if (!avatarInput.startsWith('data:image/')) {
            return res.status(400).json({ error: 'Debes subir un archivo de imagen.' });
        }

        // Resolver el personaje: el indicado (debe ser tuyo) o el activo
        let charDoc = null;
        const targetPjId = req.body.personajeId;
        if (targetPjId) {
            const asNum = Number(targetPjId);
            const query = !isNaN(asNum)
                ? { $or: [{ _id: asNum }, { _id: String(targetPjId) }] }
                : { _id: String(targetPjId) };
            charDoc = await dbRol.collection("Personajes").findOne(query);
            if (!charDoc) return res.status(404).json({ error: 'Personaje no encontrado' });
            if (!charDoc.ownerID || String(charDoc.ownerID) !== discordID) {
                return res.status(403).json({ error: 'Solo puedes cambiar la foto de tus propios personajes.' });
            }
        } else {
            charDoc = (await obtenerPersonajeActivoUsuario(discordID)).charDoc;
            if (!charDoc) return res.status(404).json({ error: 'Personaje no encontrado' });
        }

        // Reservar el cooldown de forma atómica (evita dos subidas simultáneas que se salten el límite)
        const ahora = Date.now();
        const usuarioDoc = await usuarios.findOne({ _id: discordID }, { projection: { "time.pjFoto": 1 } });
        const previo = usuarioDoc?.time?.pjFoto;
        const reserva = await usuarios.updateOne(
            {
                _id: discordID,
                $or: [
                    { "time.pjFoto": { $exists: false } },
                    { "time.pjFoto": { $lte: ahora - AVATAR_COOLDOWN_MS } }
                ]
            },
            { $set: { "time.pjFoto": ahora } },
            { upsert: !usuarioDoc }
        ).catch(err => {
            if (err?.code === 11000) return { matchedCount: 0, upsertedCount: 0 }; // carrera en el upsert
            throw err;
        });

        if (!reserva.matchedCount && !reserva.upsertedCount) {
            const actual = (await usuarios.findOne({ _id: discordID }, { projection: { "time.pjFoto": 1 } }))?.time?.pjFoto || ahora;
            const restanteMs = Math.max(0, AVATAR_COOLDOWN_MS - (ahora - actual));
            return res.status(429).json({
                error: 'Debes esperar antes de establecer otra foto nueva.',
                restanteMs
            });
        }
        reservaCooldown = { previo, ahora };

        const prevAvatarUrl = charDoc.perfil?.avatarURL || charDoc.avatarURL;
        const nuevaUrl = await procesarAvatar(charDoc._id, avatarInput, prevAvatarUrl);
        if (!nuevaUrl) throw new Error("No se pudo obtener la URL de Cloudinary para la foto");

        // Cache-busting: el public_id se reutiliza, así que la versión de la URL cambia en cada subida
        await dbRol.collection("Personajes").updateOne(
            { _id: charDoc._id },
            { $set: { "perfil.avatarURL": nuevaUrl, avatarURL: nuevaUrl } }
        );
        reservaCooldown = null;

        if (req.session.personaje && String(req.session.personaje._id || req.session.personaje.id) === String(charDoc._id)) {
            req.session.personaje.avatarURL = nuevaUrl;
        }

        res.json({ success: true, avatarURL: nuevaUrl, siguienteCambio: ahora + AVATAR_COOLDOWN_MS });
    } catch (err) {
        console.error("Error en POST /api/personaje/avatar:", err);
        // Si la subida falló, devolver el cooldown a como estaba para no castigar al usuario
        if (reservaCooldown) {
            const revertir = reservaCooldown.previo
                ? { $set: { "time.pjFoto": reservaCooldown.previo } }
                : { $unset: { "time.pjFoto": "" } };
            await usuarios.updateOne({ _id: discordID, "time.pjFoto": reservaCooldown.ahora }, revertir).catch(() => {});
        }
        const esValidacion = /formato|tamaño|vacío|inválid/i.test(err?.message || '');
        res.status(esValidacion ? 400 : 500).json({
            error: esValidacion ? err.message : "Error interno al actualizar la foto de perfil."
        });
    }
});

// POST /api/personaje/:id/cartelera - Agregar un mensaje a la cartelera del personaje
app.post('/api/personaje/:id/cartelera', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'Debes iniciar sesión para escribir en la cartelera.' });
    }
    try {
        const idParam = req.params.id;
        const dbRol = clientdb.db("Rol_db");
        const dbServer = clientdb.db(dbserverName || "Server_db");

        let charDoc = await dbRol.collection("Personajes").findOne({ _id: Number(idParam) });
        if (!charDoc) {
            charDoc = await dbRol.collection("Personajes").findOne({ _id: String(idParam) });
        }
        if (!charDoc) {
            return res.status(404).json({ error: 'Personaje no encontrado' });
        }

        // El AUTOR del personaje debe tener boost activo, o ser la ID 665421882694041630 o admin
        const ownerDiscordID = String(charDoc.ownerID || '');
        const isOwnerWhitelisted = ownerDiscordID === '665421882694041630';
        const ownerUserDoc = ownerDiscordID ? await dbServer.collection("usuarios_server").findOne({ _id: ownerDiscordID }) : null;
        // Beneficio en rol: el dueño apoya y este personaje está entre sus elegidos
        const ownerIsBooster = Boolean(isOwnerWhitelisted || (ownerDiscordID && await premium.esPremiumEnPersonaje(client, ownerDiscordID, charDoc._id, { usuarioServer: ownerUserDoc })));

        if (!ownerIsBooster && !isOwnerWhitelisted) {
            return res.status(403).json({ error: 'La cartelera está disponible en los personajes elegidos de quienes son Server Booster o Supporter.' });
        }

        const texto = String(req.body.texto || '').trim();
        if (!texto) {
            return res.status(400).json({ error: 'El mensaje no puede estar vacío.' });
        }

        const palabras = texto.split(/\s+/).filter(Boolean);
        if (palabras.length > 30) {
            return res.status(400).json({ error: `El mensaje excede el límite máximo de 30 palabras (has escrito ${palabras.length} palabras).` });
        }
        if (texto.length > 350) {
            return res.status(400).json({ error: 'El mensaje es demasiado largo.' });
        }

        const autorID = String(req.session.user.id);
        const autorNombre = req.session.user.username || 'Estudiante';
        const autorAvatar = req.session.user.avatar ? `https://cdn.discordapp.com/avatars/${autorID}/${req.session.user.avatar}.png` : null;

        // Evaluar privacidad del tablero si quien escribe no es el autor
        const isOwner = autorID === ownerDiscordID;
        const { charDoc: autorChar } = await obtenerPersonajeActivoUsuario(autorID);
        if (!isOwner) {
            const puedeEscribir = await evaluarPermisoPrivacidad(charDoc, autorChar || { _id: 0, ownerID: autorID }, 'tablero', dbRol);
            if (!puedeEscribir) {
                return res.status(403).json({ error: 'La configuración de privacidad de este personaje no permite que le escribas en su tablero mágico.' });
            }
        }

        const nuevoMensaje = {
            id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
            autorID,
            autorNombre,
            autorAvatar,
            autorPersonajeId: autorChar?._id ? String(autorChar._id) : null,
            autorPersonajeNombre: autorChar?.Nombre || autorChar?.perfil?.Nombre || null,
            texto,
            fecha: Date.now(),
            anclado: false
        };

        let cartelera = Array.isArray(charDoc.social?.cartelera) ? [...charDoc.social.cartelera] : [];
        cartelera.push(nuevoMensaje);

        // Si se superan los 500 mensajes, se borran los más antiguos que no estén anclados
        if (cartelera.length > 500) {
            const anclados = cartelera.filter(m => m.anclado);
            const noAnclados = cartelera.filter(m => !m.anclado);
            const maxNoAnclados = Math.max(0, 500 - anclados.length);
            const noAncladosRecortados = noAnclados.slice(-maxNoAnclados);
            cartelera = [...anclados, ...noAncladosRecortados];
        }

        await dbRol.collection("Personajes").updateOne(
            { _id: charDoc._id },
            { $set: { "social.cartelera": cartelera } }
        );

        res.json({ success: true, mensaje: nuevoMensaje, cartelera });
    } catch (err) {
        console.error("Error en POST /api/personaje/:id/cartelera:", err);
        res.status(500).json({ error: 'Error al agregar mensaje a la cartelera' });
    }
});

// POST /api/personaje/:id/cartelera/anclar - Anclar o desanclar un mensaje (Solo el autor del personaje)
app.post('/api/personaje/:id/cartelera/anclar', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const idParam = req.params.id;
        const discordID = String(req.session.user.id);
        const dbRol = clientdb.db("Rol_db");

        let charDoc = await dbRol.collection("Personajes").findOne({ _id: Number(idParam) });
        if (!charDoc) {
            charDoc = await dbRol.collection("Personajes").findOne({ _id: String(idParam) });
        }
        if (!charDoc) {
            return res.status(404).json({ error: 'Personaje no encontrado' });
        }

        const isOwner = Boolean(discordID && String(charDoc.ownerID) === discordID);
        const esAdmin = await esUsuarioAdminOMod(discordID);
        if (!isOwner && !esAdmin) {
            return res.status(403).json({ error: 'Solo el autor del personaje o un moderador puede anclar mensajes' });
        }

        const { mensajeId, anclar } = req.body;
        if (!mensajeId) {
            return res.status(400).json({ error: 'Falta mensajeId' });
        }

        let cartelera = Array.isArray(charDoc.social?.cartelera) ? [...charDoc.social.cartelera] : [];
        const msgIndex = cartelera.findIndex(m => m.id === mensajeId);
        if (msgIndex === -1) {
            return res.status(404).json({ error: 'Mensaje no encontrado' });
        }

        const totalAnclados = cartelera.filter(m => m.anclado).length;
        if (anclar && totalAnclados >= 20 && !cartelera[msgIndex].anclado) {
            return res.status(400).json({ error: 'Has alcanzado el límite máximo de 20 mensajes anclados' });
        }

        cartelera[msgIndex].anclado = Boolean(anclar);

        await dbRol.collection("Personajes").updateOne(
            { _id: charDoc._id },
            { $set: { "social.cartelera": cartelera } }
        );

        res.json({ success: true, mensaje: cartelera[msgIndex], cartelera });
    } catch (err) {
        console.error("Error en anclar mensaje:", err);
        res.status(500).json({ error: 'Error al anclar mensaje' });
    }
});

// POST /api/personaje/:id/cartelera/borrar - Borrar un mensaje de la cartelera
app.post('/api/personaje/:id/cartelera/borrar', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const idParam = req.params.id;
        const discordID = String(req.session.user.id);
        const dbRol = clientdb.db("Rol_db");

        let charDoc = await dbRol.collection("Personajes").findOne({ _id: Number(idParam) });
        if (!charDoc) {
            charDoc = await dbRol.collection("Personajes").findOne({ _id: String(idParam) });
        }
        if (!charDoc) {
            return res.status(404).json({ error: 'Personaje no encontrado' });
        }

        const { mensajeId } = req.body;
        if (!mensajeId) {
            return res.status(400).json({ error: 'Falta mensajeId' });
        }

        let cartelera = Array.isArray(charDoc.social?.cartelera) ? [...charDoc.social.cartelera] : [];
        const msgTarget = cartelera.find(m => m.id === mensajeId);
        if (!msgTarget) {
            return res.status(404).json({ error: 'Mensaje no encontrado' });
        }

        const isOwner = Boolean(discordID && String(charDoc.ownerID) === discordID);
        const isAuthor = Boolean(msgTarget.autorID && String(msgTarget.autorID) === discordID);
        const esAdmin = await esUsuarioAdminOMod(discordID);

        if (!isOwner && !isAuthor && !esAdmin) {
            return res.status(403).json({ error: 'No tienes permiso para borrar este mensaje' });
        }

        cartelera = cartelera.filter(m => m.id !== mensajeId);
        await dbRol.collection("Personajes").updateOne(
            { _id: charDoc._id },
            { $set: { "social.cartelera": cartelera } }
        );

        res.json({ success: true, message: 'Mensaje borrado', cartelera });
    } catch (err) {
        console.error("Error al borrar mensaje de cartelera:", err);
        res.status(500).json({ error: 'Error al borrar mensaje' });
    }
});

// POST /api/personaje/:id/cartelera/reportar - Borrar y reportar mensaje a canal de Discord con Componentes V2
app.post('/api/personaje/:id/cartelera/reportar', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const idParam = req.params.id;
        const discordID = String(req.session.user.id);
        const username = req.session.user.username || 'Desconocido';
        const dbRol = clientdb.db("Rol_db");

        let charDoc = await dbRol.collection("Personajes").findOne({ _id: Number(idParam) });
        if (!charDoc) {
            charDoc = await dbRol.collection("Personajes").findOne({ _id: String(idParam) });
        }
        if (!charDoc) {
            return res.status(404).json({ error: 'Personaje no encontrado' });
        }

        const { mensajeId, borrar = true } = req.body;
        if (!mensajeId) {
            return res.status(400).json({ error: 'Falta mensajeId' });
        }

        let cartelera = Array.isArray(charDoc.social?.cartelera) ? [...charDoc.social.cartelera] : [];
        const msgTarget = cartelera.find(m => m.id === mensajeId);
        if (!msgTarget) {
            return res.status(404).json({ error: 'Mensaje no encontrado en el tablero' });
        }

        const isOwner = Boolean(discordID && String(charDoc.ownerID) === discordID);
        const guild = client.guilds.cache.get("716342375303217285") || (await client.guilds.fetch("716342375303217285").catch(() => null));
        const member = guild ? await guild.members.fetch(discordID).catch(() => null) : null;
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = member ? ROLES_ADMIN.some(r => member.roles.cache.has(r)) : false;

        if (!isOwner && !esAdmin) {
            return res.status(403).json({ error: 'Solo el autor del personaje puede reportar mensajes de su tablero.' });
        }

        let borrado = false;
        if (borrar) {
            cartelera = cartelera.filter(m => m.id !== mensajeId);
            await dbRol.collection("Personajes").updateOne(
                { _id: charDoc._id },
                { $set: { "social.cartelera": cartelera } }
            );
            borrado = true;
        }

        // Obtener datos del personaje del usuario que reporta
        const { charDoc: reporterChar } = await obtenerPersonajeActivoUsuario(discordID);
        const reporterCharName = reporterChar?.Nombre || reporterChar?.perfil?.Nombre || 'Sin personaje';
        const reporterCharId = reporterChar?._id ? String(reporterChar._id) : 'N/A';

        // Tiempos formateados para Discord
        const horaReporteUnix = Math.floor(Date.now() / 1000);
        const horaMsgUnix = Math.floor((msgTarget.fecha || Date.now()) / 1000);

        // Componente V2 con la plantilla solicitada
        const reportComponents = [
            {
                type: 17,
                accent_color: 16711680,
                spoiler: false,
                components: [
                    {
                        type: 10,
                        content: "## Nuevo reporte"
                    },
                    {
                        type: 10,
                        content: `-# Función: Tablero Mágico\n-# Usuario: <@${discordID}> (${username})\n-# Personaje: ${reporterCharName}\n-# Hora del reporte: <t:${horaReporteUnix}:F>`
                    },
                    {
                        type: 14,
                        divider: true,
                        spacing: 1
                    },
                    {
                        type: 10,
                        content: "## Mensaje reportado:"
                    },
                    {
                        type: 10,
                        content: `${msgTarget.texto}`
                    },
                    {
                        type: 10,
                        content: `-# Usuario reportado: <@${msgTarget.autorID || ''}> (${msgTarget.autorNombre || 'Desconocido'})\n-# Hora del mensaje: <t:${horaMsgUnix}:F>\n-# ID discord: ${msgTarget.autorID || 'N/A'}\n-# ID personaje (si aplica): ${msgTarget.autorPersonajeId || 'N/A'}`
                    }
                ]
            }
        ];

        // Enviar al canal de Discord 872702942065606666 en guild 716342375303217285
        let logChannel = null;
        if (guild) {
            logChannel = guild.channels.cache.get("872702942065606666") || (await guild.channels.fetch("872702942065606666").catch(() => null));
        }
        if (!logChannel && client.channels) {
            logChannel = await client.channels.fetch("872702942065606666").catch(() => null);
        }

        if (logChannel) {
            await logChannel.send({
                components: reportComponents,
                flags: ["IsComponentsV2"]
            }).catch(err => {
                console.error("Error al enviar reporte de cartelera a Discord:", err);
            });
        }

        res.json({
            success: true,
            message: borrado ? 'Mensaje borrado y reportado correctamente.' : 'Reporte enviado al equipo de moderación.',
            cartelera,
            borrado
        });
    } catch (err) {
        console.error("Error en reporte de cartelera:", err);
        res.status(500).json({ error: 'Error al procesar el reporte' });
    }
});

// POST /api/personaje/:id/galeria - Actualizar galería (subir imagen a Cloudinary o reordenar)
app.post('/api/personaje/:id/galeria', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: 'No autenticado' });
    }
    try {
        const idParam = req.params.id;
        const discordID = String(req.session.user.id);
        const dbRol = clientdb.db("Rol_db");

        let charDoc = await dbRol.collection("Personajes").findOne({ _id: Number(idParam) });
        if (!charDoc) {
            charDoc = await dbRol.collection("Personajes").findOne({ _id: String(idParam) });
        }
        if (!charDoc) {
            return res.status(404).json({ error: 'Personaje no encontrado' });
        }

        const isOwner = Boolean(discordID && String(charDoc.ownerID) === discordID);
        const esAdmin = await esUsuarioAdminOMod(discordID);
        if (!isOwner && !esAdmin) {
            return res.status(403).json({ error: 'Solo el propietario o un moderador puede editar la galería' });
        }

        // 1. Eliminar imagen de galería y de Cloudinary
        if (req.body.accion === 'eliminar' && req.body.imgId) {
            let galeria = Array.isArray(charDoc.social?.galeria) ? [...charDoc.social.galeria] : [];
            const itemToDelete = galeria.find(item => item && (item.id === req.body.imgId || item._id === req.body.imgId));
            if (itemToDelete) {
                const pubId = extraerPublicIdCloudinary(itemToDelete.url);
                if (pubId) {
                    await cloudinary.uploader.destroy(pubId, { invalidate: true }).catch(err => {
                        console.warn("Aviso al eliminar foto de galería en Cloudinary:", err?.message || err);
                    });
                }
                galeria = galeria.filter(item => item && item.id !== req.body.imgId && item._id !== req.body.imgId);
                await dbRol.collection("Personajes").updateOne(
                    { _id: charDoc._id },
                    { $set: { "social.galeria": galeria } }
                );
            }
            return res.json({ success: true, galeria });
        }

        // 2. Editar metadatos de una imagen (descripción, spoiler)
        if (req.body.accion === 'editar' && req.body.imgId) {
            let galeria = Array.isArray(charDoc.social?.galeria) ? [...charDoc.social.galeria] : [];
            const idx = galeria.findIndex(item => item && (item.id === req.body.imgId || item._id === req.body.imgId));
            if (idx !== -1) {
                if (req.body.descripcion !== undefined) {
                    galeria[idx].descripcion = String(req.body.descripcion).trim().slice(0, 100);
                }
                if (req.body.spoiler !== undefined) {
                    galeria[idx].spoiler = Boolean(req.body.spoiler);
                }
                await dbRol.collection("Personajes").updateOne(
                    { _id: charDoc._id },
                    { $set: { "social.galeria": galeria } }
                );
            }
            return res.json({ success: true, galeria });
        }

        // 3. Reordenar array completo (máximo premium en DB: las extras ocultas sin premium se conservan)
        if (Array.isArray(req.body.galeria)) {
            const nuevaGaleria = req.body.galeria.slice(0, premium.LIMITES.galeriaPremium);
            // Destruir en Cloudinary fotos eliminadas del array si las hubiera
            const prevGaleria = Array.isArray(charDoc.social?.galeria) ? charDoc.social.galeria : [];
            const newUrls = new Set(nuevaGaleria.map(i => i.url));
            for (const prevItem of prevGaleria) {
                if (prevItem && prevItem.url && !newUrls.has(prevItem.url)) {
                    const pubId = extraerPublicIdCloudinary(prevItem.url);
                    if (pubId) {
                        cloudinary.uploader.destroy(pubId, { invalidate: true }).catch(err => {
                            console.warn("Aviso al eliminar foto removida en Cloudinary:", err?.message || err);
                        });
                    }
                }
            }

            await dbRol.collection("Personajes").updateOne(
                { _id: charDoc._id },
                { $set: { "social.galeria": nuevaGaleria } }
            );
            return res.json({ success: true, galeria: nuevaGaleria });
        }

        // 4. Subir nueva foto a Cloudinary con validación de tamaño, magic bytes y anti-SSRF
        const imgData = req.body.imagenData || req.body.fotoData;
        if (imgData) {
            let galeriaActual = Array.isArray(charDoc.social?.galeria) ? [...charDoc.social.galeria] : [];
            // Galería ampliada: 10 imágenes con premium (Boost/Support), 3 sin él
            const ownerGaleriaID = String(charDoc.ownerID || '');
            const ownerGaleriaDoc = ownerGaleriaID
                ? await clientdb.db(dbserverName || "Server_db").collection("usuarios_server").findOne({ _id: ownerGaleriaID })
                : null;
            const ownerGaleriaPremium = ownerGaleriaID ? await premium.esPremiumEnPersonaje(client, ownerGaleriaID, charDoc._id, { usuarioServer: ownerGaleriaDoc }) : false;
            const limiteGaleria = ownerGaleriaPremium ? premium.LIMITES.galeriaPremium : premium.LIMITES.galeriaLibre;
            if (galeriaActual.filter(item => item.tipo === 'imagen').length >= limiteGaleria) {
                return res.status(400).json({ error: `Has alcanzado el límite máximo de ${limiteGaleria} imágenes${ownerGaleriaPremium ? '' : ' (con Boost o Support, en tus personajes elegidos, son 10)'}` });
            }

            const imgBuffer = await obtenerYValidarBufferImagen(imgData, MAX_IMAGE_BYTES);
            const imgId = 'img_' + Math.random().toString(36).substring(2, 7);

            const uploadRes = await new Promise((resolve, reject) => {
                const uploadStream = cloudinary.uploader.upload_stream(
                    {
                        folder: "Rol/Galeria",
                        public_id: `${charDoc._id}_${imgId}`,
                        overwrite: true,
                        invalidate: true,
                        resource_type: "image"
                    },
                    (error, result) => {
                        if (error) return reject(error);
                        resolve(result);
                    }
                );
                uploadStream.end(imgBuffer);
            });

            if (!uploadRes?.secure_url) {
                throw new Error("Error al subir imagen a Cloudinary");
            }

            const nuevoItem = {
                id: imgId,
                tipo: "imagen",
                url: uploadRes.secure_url,
                descripcion: String(req.body.descripcion || '').trim().slice(0, 100),
                spoiler: Boolean(req.body.spoiler)
            };

            galeriaActual.push(nuevoItem);

            await dbRol.collection("Personajes").updateOne(
                { _id: charDoc._id },
                { $set: { "social.galeria": galeriaActual } }
            );

            return res.json({ success: true, galeria: galeriaActual, item: nuevoItem });
        }

        res.status(400).json({ error: 'Datos no válidos' });
    } catch (err) {
        console.error("Error en galería:", err);
        res.status(500).json({ error: 'Error al actualizar galería: ' + (err.message || err) });
    }
});

// Cierra sesión (elimina sesión de MongoDB y destruye la cookie)
const handleLogout = (req, res) => {
    if (req.session) {
        req.session.destroy(err => {
            if (err) {
                console.error('Error al destruir la sesión:', err);
                return res.status(500).send('No se pudo cerrar sesión.');
            }
            res.clearCookie('connect.sid');
            res.redirect(`${FRONTEND_URL}/index.html`);
        });
    } else {
        res.clearCookie('connect.sid');
        res.redirect(`${FRONTEND_URL}/index.html`);
    }
};

app.get('/api/auth/logout', handleLogout);
app.get('/api/logout', handleLogout);

// Imágenes de sala predeterminadas: cualquiera puede elegirlas (el dashboard las muestra como miniaturas).
// Mantener sincronizado con IMAGENES_SALA_PREDETERMINADAS de webDiscord/js/dashboard.js
const IMAGENES_SALA_PREDETERMINADAS = [
    'https://i.pinimg.com/736x/9e/5e/4d/9e5e4df60d4af5e0407acacdaa5478ba.jpg',
    'https://i.pinimg.com/736x/2a/4a/dc/2a4adc1ed0b8492634b2e0fc5e1fb4d0.jpg',
    'https://i.pinimg.com/736x/ff/72/d3/ff72d3810bdfcb11a2b43866a61acd1a.jpg',
    'https://i.pinimg.com/736x/9a/a9/e7/9aa9e76a3143ee44b521a0fc3435e8c5.jpg',
    'https://i.pinimg.com/736x/83/b8/1d/83b81dad513b1407d5bdc25da701aac1.jpg',
    'https://i.pinimg.com/1200x/b2/c3/24/b2c324c553fc02a76be9f86b71b099ea.jpg',
    'https://i.pinimg.com/736x/8e/1f/2f/8e1f2fec55f05146be2a05dbe9f58f04.jpg'
];

// POST /api/combat/create-room
app.post('/api/combat/create-room', async (req, res) => {
    const transaccionCache = require("./utils/cache");
    const { duelSystem } = require("./functions/Duelo/duelManager");
    const { buildSalaMessage } = require("./functions/Duelo/combateUI");
    const verificarCondiciones = require("./functions/Duelo/verificarCondiciones");

    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'El bot de Discord no está listo aún' });

    const personajeIdRaw = req.body.personajeId;
    if (!personajeIdRaw) return res.status(400).json({ error: 'No se especificó personajeId' });

    const personajeId = Number(personajeIdRaw);
    const { nombreSala, privacidad, limiteEquipo1, limiteEquipo2, apuestasOn, lumensActivo, lumensValor, objetosApuesta, imageSala, tipoApuesta, adminObjetos, adminLumens, amistoso } = req.body;

    try {
        const dbServer = clientdb.db("Server_db");
        const dbRol = clientdb.db(dbname);

        // Validar pertenencia del personaje
        const usuario = await dbServer.collection("usuarios_server").findOne({ _id: req.session.user.id });
        if (!usuario || !usuario.nix || !usuario.nix.personajes) {
            return res.status(403).json({ error: 'No tienes personajes autorizados' });
        }

        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        
        // Mejoras de sala (entrada libre, imagen propia) = beneficio en rol del personaje con el que se crea la sala
        const esBooster = await premium.esPremiumEnPersonaje(client, req.session.user.id, personajeId, { usuarioServer: usuario, member });
        const tieneRolEspecial = member ? (member.roles.cache.has("810198633705766962") || member.roles.cache.has("737058095599058995")) : false;
        const esDonador = usuario && (usuario.donadores === true || usuario.donador === true);

        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = member ? ROLES_ADMIN.some(r => member.roles.cache.has(r)) : false;

        if (adminObjetos || adminLumens || (apuestasOn && tipoApuesta === 'libre')) {
            if (!esAdmin) {
                if (tipoApuesta === 'libre' && !esBooster && !tieneRolEspecial && !esDonador) {
                    return res.status(403).json({ error: 'Permisos insuficientes' });
                }
                if (adminObjetos || adminLumens) {
                    return res.status(403).json({ error: 'Permisos insuficientes' });
                }
            } else {
                const tokenType = (apuestasOn && tipoApuesta === 'libre') ? 'apuestas_libre' : 'economia';
                const tokenCheck = await verificarYConsumirTokenAdmin(req.session.user.id, dbServer, tokenType);
                if (!tokenCheck.ok) {
                    return res.status(403).json({ error: 'Permisos insuficientes' });
                }
            }
        }

        // Validar permisos para tipo de apuesta "libre" (Entrada Libre)
        if (apuestasOn && tipoApuesta === 'libre') {
            if (!esBooster && !tieneRolEspecial && !esDonador) {
                return res.status(403).json({ error: 'No tienes permisos para crear salas con tipo de apuesta "Entrada Libre". Esta opción es exclusiva para Boosters y Supporters (en sus personajes elegidos), Donadores y roles especiales.' });
            }
        }

        // Validar enlace de imagen si fue proporcionado
        // (las imágenes predeterminadas están disponibles para todos, sin validar rol)
        if (imageSala && imageSala.trim() !== '' && !IMAGENES_SALA_PREDETERMINADAS.includes(imageSala.trim())) {
            const puedeSubirImagen = esBooster || tieneRolEspecial || esDonador;

            if (!puedeSubirImagen) {
                return res.status(403).json({ error: 'No tienes permisos para agregar una imagen a la sala. Esta opción es exclusiva para Boosters y Supporters (en sus personajes elegidos), Donadores y roles autorizados.' });
            }

            const isGif = /\.(gif)(?:\?.*)?$/i.test(imageSala);
            if (isGif) {
                const puedeSubirGif = tieneRolEspecial || esDonador;
                if (!puedeSubirGif) {
                    return res.status(403).json({ error: 'No tienes permisos para agregar imágenes animadas (GIF) a la sala. Esta opción es exclusiva para Donadores y los roles de soporte 810198633705766962 / 737058095599058995.' });
                }
            }

            const allowedExtensions = isGif ? ['png', 'jpg', 'jpeg', 'webp', 'gif'] : ['png', 'jpg', 'jpeg', 'webp'];
            const urlPattern = new RegExp(`^(https?:\\/\\/.*\\.(?:${allowedExtensions.join('|')}))(?:\\?.*)?$`, 'i');
            if (!urlPattern.test(imageSala)) {
                return res.status(400).json({ error: `El enlace de la imagen no es válido. Debe ser un link directo que termine en ${allowedExtensions.map(e => '.' + e).join(', ')}.` });
            }
        }

        const tienePersonaje = usuario.nix.personajes.some(p => {
            const pid = typeof p.id !== 'undefined' ? Number(p.id) : Number(p._id);
            return pid === personajeId;
        });

        if (!tienePersonaje) {
            return res.status(403).json({ error: 'El personaje no te pertenece' });
        }

        // Cargar personaje y alma frescos
        const character = await dbRol.collection("Personajes").findOne({ _id: personajeId });
        const soul = await dbRol.collection("Soul").findOne({ _id: personajeId });

        if (!character || !soul) {
            return res.status(404).json({ error: 'Personaje o alma no encontrados' });
        }

        // Verificar condiciones usando verificarCondiciones
        const cond = verificarCondiciones(character, soul);
        if (!cond.puede) {
            return res.status(400).json({ error: cond.razon });
        }

        // Verificar que no tenga ya un estado de sala activo en el cache local
        const statusActual = transaccionCache.getStatus(personajeId);
        if (statusActual && statusActual.status) {
            return res.status(400).json({ error: 'Tu personaje ya está en una sala de combate activa' });
        }

        // Estructura de characterData con la misma exclusión
        const { aspiracion, Historia, Cumpleaños, Peso, Estatura, Descripcion, Familia, CiudadOrg, Sexo, ...infoperfil } = character.perfil || {};
        const { polvoEstelar, energy, lastEnergyUpdate, energiaAlmica, ...infoNucleo } = soul.nucleo || {};

        const characterData = {
            ownerId: req.session.user.id,
            perfil: infoperfil,
            social: { compañero: character.social?.compañero, team: character.social?.team },
            nucleo: infoNucleo,
            stats: soul.stats,
            dominio: soul.dominio,
            sendero: soul.sendero
        };

        const limitTeam1 = Number(limiteEquipo1) || 1;
        const limitTeam2 = Number(limiteEquipo2) || 1;
        const codeSala = await duelSystem.createCode(6);
        const modoDuelo = `${limitTeam1} vs ${limitTeam2}`;

        // Obtener objeto Discord User del autor
        const userDiscord = await client.users.fetch(req.session.user.id).catch(() => null);
        if (!userDiscord) {
            return res.status(500).json({ error: 'No se pudo obtener el usuario de Discord' });
        }

        // Construir mensajes
        const payloadApuestas = {
            lumens: (apuestasOn && lumensActivo) ? lumensValor : 0,
            objetos: apuestasOn ? (objetosApuesta || []).filter(o => o.id) : [],
            adminLumens: !!adminLumens,
            adminObjetos: !!adminObjetos
        };

        // Congelar recursos del creador (excepto si fue creada usando administrador)

        if (apuestasOn) {
            const congelarHelper = require("./functions/Economia/congelarHelper");
            const lumensAFreeze = adminLumens ? 0 : (payloadApuestas.lumens || 0);
            const objetosAFreeze = adminObjetos ? [] : (payloadApuestas.objetos || []).map(o => ({ id: o.id, nombre: o.nombre, cantidad: o.cantidad }));
            
            if (lumensAFreeze > 0 || objetosAFreeze.length > 0) {
                const congeladoOk = await congelarHelper.congelar(personajeId, lumensAFreeze, objetosAFreeze);
                if (!congeladoOk) {
                    return res.status(400).json({ error: 'No tienes suficientes lumens u objetos en tu inventario para cubrir la apuesta configurada.' });
                }
            }
        }

        const messages = buildSalaMessage(userDiscord, privacidad === 'privada', {
            character,
            soul,
            codeSala,
            nombreSala,
            modoDuelo,
            imageSala: imageSala || null,
            apuestas: payloadApuestas,
            tipoApuesta: apuestasOn ? (tipoApuesta || 'espejo') : null
        });

        // Enviar serverMessage al canal
        const channel = await client.channels.fetch("1434739977291567215").catch(() => null);
        let messageS = null;
        if (channel) {
            messageS = await channel.send({ components: messages.serverMessage, flags: ["IsComponentsV2"] }).catch(err => {
                console.error("Error al enviar mensaje al canal global:", err);
                return null;
            });
        }

        // Enviar salaMessage por DM
        let dmEnviado = true;
        let messageA = null;
        try {
            messageA = await userDiscord.send({ components: messages.salaMessage, flags: ["IsComponentsV2"] });
        } catch (err) {
            console.error("Error al enviar DM al autor:", err);
            dmEnviado = false;
        }

        const messageServer = messageS ? {
            guild: messageS.guildId,
            channel: messageS.channelId,
            message: messageS.id
        } : null;

        const messageAutor = messageA ? {
            guild: messageA.guildId,
            channel: messageA.channelId,
            message: messageA.id
        } : null;

        const dataSala = {
            autor: req.session.user.id,
            autorCharacter: characterData.perfil.Nombre,
            // Amistoso: los efectos no se quedan en los personajes al terminar
            duelType: amistoso ? 'amistoso' : 'PvP',
            team1: { [personajeId]: characterData },
            team2: {},
            limitTeam1,
            limitTeam2,
            code: codeSala,
            nombreSala,
            imageSala: imageSala || null,
            isPrivate: privacidad === 'privada',
            isNPC: false,
            estado: 'En espera...',
            creado: Math.floor(Date.now() / 1000),
            apuestas: payloadApuestas,
            tipoApuesta: apuestasOn ? (tipoApuesta || 'espejo') : null,
            messageAutor,
            messageServer
        };

        // Guardar en cache con expiración
        await transaccionCache.set(codeSala, dataSala, () => {
            const todosLosPersonajes = [
                ...Object.keys(dataSala.team1),
                ...Object.keys(dataSala.team2)
            ];
            todosLosPersonajes.forEach(characterId => {
                transaccionCache.deleteStatus(Number(characterId));
            });
            console.log(`Sala ${codeSala} expiró (creada vía web), personajes liberados`);
        });

        // Bloquear status del personaje
        await transaccionCache.setStatus(personajeId, { code: 1, salaCode: codeSala, Nombre: "En sala" }, { active: true, time: 3000 });

        req.session.personajeCombateId = personajeId; // Guardar en sesión para consultas futuras
        res.json({ ok: true, codeSala, dmEnviado });

    } catch (error) {
        console.error("Error al crear sala:", error);
        res.status(500).json({ error: 'Error interno del servidor al crear la sala' });
    }
});

// POST /api/combat/create-npc-room
app.post('/api/combat/create-npc-room', async (req, res) => {
    const transaccionCache = require("./utils/cache");
    const { duelSystem } = require("./functions/Duelo/duelManager");
    const verificarCondiciones = require("./functions/Duelo/verificarCondiciones");

    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'El bot de Discord no está listo aún' });

    const personajeIdRaw = req.body.personajeId;
    if (!personajeIdRaw) return res.status(400).json({ error: 'No se especificó personajeId' });
    const personajeId = Number(personajeIdRaw);

    try {
        const dbServer = clientdb.db("Server_db");
        const dbRol = clientdb.db(dbname);

        // Validar pertenencia del personaje
        const usuario = await dbServer.collection("usuarios_server").findOne({ _id: req.session.user.id });
        if (!usuario || !usuario.nix || !usuario.nix.personajes) {
            return res.status(403).json({ error: 'No tienes personajes autorizados' });
        }

        const tienePersonaje = usuario.nix.personajes.some(p => {
            const pid = typeof p.id !== 'undefined' ? Number(p.id) : Number(p._id);
            return pid === personajeId;
        });

        if (!tienePersonaje) {
            return res.status(403).json({ error: 'El personaje no te pertenece' });
        }

        // Cargar personaje y alma
        const character = await dbRol.collection("Personajes").findOne({ _id: personajeId });
        const soul = await dbRol.collection("Soul").findOne({ _id: personajeId });

        if (!character || !soul) {
            return res.status(404).json({ error: 'Personaje o alma no encontrados' });
        }

        // Verificar condiciones
        const cond = verificarCondiciones(character, soul);
        if (!cond.puede) {
            return res.status(400).json({ error: cond.razon });
        }

        // Verificar sala activa
        const statusActual = transaccionCache.getStatus(personajeId);
        if (statusActual && statusActual.status) {
            return res.status(400).json({ error: 'Tu personaje ya está en una sala de combate activa' });
        }

        const { aspiracion, Historia, Cumpleaños, Peso, Estatura, Descripcion, Familia, CiudadOrg, Sexo, ...infoperfil } = character.perfil || {};
        const { polvoEstelar, energy, lastEnergyUpdate, energiaAlmica, ...infoNucleo } = soul.nucleo || {};

        const characterData = {
            ownerId: req.session.user.id,
            perfil: infoperfil,
            social: { compañero: character.social?.compañero, team: character.social?.team },
            nucleo: infoNucleo,
            stats: soul.stats,
            dominio: soul.dominio,
            sendero: soul.sendero
        };

        const codeSala = await duelSystem.createCode(6);
        const { buildSalaMessage } = require("./functions/Duelo/combateUI");
        const userDiscord = await client.users.fetch(req.session.user.id).catch(() => null);

        let messageS = null;
        let messageA = null;
        let dmEnviado = true;

        const dataSalaTemp = {
            autor: req.session.user.id,
            autorCharacter: characterData.perfil.Nombre,
            duelType: 'NPC',
            team1: { [personajeId]: characterData },
            team2: {},
            limitTeam1: 10,
            limitTeam2: 10,
            code: codeSala,
            nombreSala: `${characterData.perfil.Nombre} vs NPCs`,
            imageSala: null,
            isPrivate: true,
            isNPC: true,
            modeTest: true,
            estado: 'Configurando NPCs...',
            npcLobbyStarted: false,
            creado: Math.floor(Date.now() / 1000),
            apuestas: { lumens: 0, objetos: [], adminLumens: false, adminObjetos: false },
            tipoApuesta: null
        };

        if (userDiscord) {
            const messages = buildSalaMessage(userDiscord, true, {
                ...dataSalaTemp,
                character,
                soul
            });

            // Enviar serverMessage al canal global (1434739977291567215)
            const channelGlobal = await client.channels.fetch("1434739977291567215").catch(() => null);
            if (channelGlobal) {
                messageS = await channelGlobal.send({ components: messages.serverMessage, flags: ["IsComponentsV2"] }).catch(err => {
                    console.error("Error al enviar mensaje de sala NPC al canal global:", err);
                    return null;
                });
            }

            try {
                messageA = await userDiscord.send({ components: messages.salaMessage, flags: ["IsComponentsV2"] });
            } catch (err) {
                console.error("Error al enviar DM al autor de sala NPC:", err);
                dmEnviado = false;
            }
        }

        const messageAutor = messageA ? {
            guild: messageA.guildId,
            channel: messageA.channelId,
            message: messageA.id
        } : null;

        const messageServer = messageS ? {
            guild: messageS.guildId,
            channel: messageS.channelId,
            message: messageS.id
        } : null;

        const dataSala = {
            ...dataSalaTemp,
            messageAutor,
            messageServer
        };

        // Guardar en cache con expiración
        await transaccionCache.set(codeSala, dataSala, () => {
            const todosLosPersonajes = [
                ...Object.keys(dataSala.team1),
                ...Object.keys(dataSala.team2)
            ];
            todosLosPersonajes.forEach(characterId => {
                if (!isNaN(characterId)) {
                    transaccionCache.deleteStatus(Number(characterId));
                }
            });
            console.log(`Sala NPC ${codeSala} expiró, personajes liberados`);
        });

        // Bloquear status del personaje
        await transaccionCache.setStatus(personajeId, { code: 1, salaCode: codeSala, Nombre: "En sala" }, { active: true, time: 3000 });

        req.session.personajeCombateId = personajeId;
        res.json({ ok: true, codeSala, sala: dataSala, dmEnviado });

    } catch (error) {
        console.error("Error al crear sala NPC:", error);
        res.status(500).json({ error: 'Error interno del servidor al crear la sala' });
    }
});

// GET /api/combat/npc-choices
app.get('/api/combat/npc-choices', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    const personajeIdRaw = req.query.personajeId;
    if (!personajeIdRaw) return res.status(400).json({ error: 'Falta personajeId' });
    const personajeId = Number(personajeIdRaw);

    try {
        const dbRol = clientdb.db(dbname);
        const character = await dbRol.collection("Personajes").findOne({ _id: personajeId });
        if (!character) return res.status(404).json({ error: 'Personaje no encontrado' });

        const npcsDefeated = character.registros?.npcDefeat || [];

        // Fetch all NPCs from NPCs collection
        let npcs = await dbRol.collection("NPCs").find({}).toArray();

        // El Anfitrión (NPC real, oculto): solo lo ven los administradores del Salón de los Espejos.
        // Para ellos se etiqueta aparte; en combate sale con el nombre y las stats del Sosias original.
        const { ANFITRION } = require("./functions/Duelo/habilidadesNPC/anfitrion/config");
        const esAdminSalon = ANFITRION.PRUEBA.ADMINS.includes(req.session.user.id);
        if (!esAdminSalon) {
            npcs = npcs.filter(n => n._id !== ANFITRION.PRUEBA.ID);
        } else {
            npcs = npcs.map(n => (n._id === ANFITRION.PRUEBA.ID
                ? { ...n, Nombre: "El Anfitrión (prueba)", Descripcion: n.notaAdmin || n.Descripcion }
                : n));
            if (npcs.some(n => n._id === ANFITRION.PRUEBA.ID)) npcsDefeated.push(ANFITRION.PRUEBA.ID);
        }

        res.json({
            npcsDefeated,
            allNpcs: npcs
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/combat/room/:code/update-npc-teams
app.post('/api/combat/room/:code/update-npc-teams', async (req, res) => {
    const transaccionCache = require("./utils/cache");
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });

    const code = req.params.code;
    const sala = transaccionCache.get(code);
    if (!sala) return res.status(404).json({ error: 'Sala no encontrada' });
    if (!sala.isNPC) return res.status(400).json({ error: 'La sala no es una sala contra NPCs' });
    if (sala.autor !== req.session.user.id) return res.status(403).json({ error: 'No tienes permisos para modificar esta sala' });

    const { team1List, team2List, modeTest, amistoso } = req.body;
    if (!Array.isArray(team1List) || !Array.isArray(team2List)) {
        return res.status(400).json({ error: 'Estructuras de equipo no válidas' });
    }

    try {
        const dbRol = clientdb.db(dbname);
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = member ? ROLES_ADMIN.some(r => member.roles.cache.has(r)) : false;

        // Count NPCs
        const npc1Count = team1List.filter(e => e.isNPC).length;
        const npc2Count = team2List.filter(e => e.isNPC).length;
        const totalNpcs = npc1Count + npc2Count;

        if (esAdmin) {
            if (team1List.length > 10) return res.status(400).json({ error: 'El equipo aliado no puede superar los 10 integrantes.' });
            if (team2List.length > 10) return res.status(400).json({ error: 'El equipo enemigo no puede superar los 10 integrantes.' });
        } else {
            if (totalNpcs > 4) return res.status(400).json({ error: 'Límite excedido: Sin modo administrador activo, el máximo de NPCs añadibles en total es 4.' });
            if (team1List.length > 10) return res.status(400).json({ error: 'El equipo aliado no puede superar los 10 integrantes.' });
            if (team2List.length > 10) return res.status(400).json({ error: 'El equipo enemigo no puede superar los 10 integrantes.' });
        }

        const newTeam1 = {};
        const newTeam2 = {};

        const allNpcIds = [...new Set([...team1List.filter(e => e.isNPC).map(e => e.id), ...team2List.filter(e => e.isNPC).map(e => e.id)])];
        const npcDocs = await dbRol.collection("NPCs").find({ _id: { $in: allNpcIds } }).toArray();
        const npcDocsMap = new Map(npcDocs.map(n => [n._id, n]));

        // El Anfitrión (NPC real de la colección, oculto): solo administradores, y nunca premia.
        // Sale disfrazado con las stats del Sosias original (encuentros.prepararEnemigo).
        const { ANFITRION } = require("./functions/Duelo/habilidadesNPC/anfitrion/config");
        if (allNpcIds.includes(ANFITRION.PRUEBA.ID)) {
            if (!ANFITRION.PRUEBA.ADMINS.includes(req.session.user.id)) {
                return res.status(403).json({ error: 'El Anfitrión de prueba es solo para administradores.' });
            }
            const jefe = npcDocsMap.get(ANFITRION.PRUEBA.ID);
            if (!jefe) return res.status(400).json({ error: 'No se encontró al Anfitrión (ejecuta scripts/seedAnfitrion.js).' });
            const base = await dbRol.collection("NPCs").findOne({ _id: ANFITRION.NPC_BASE });
            // El Sosias de la BD manda sobre lo guardado: el disfraz siempre va al día
            npcDocsMap.set(ANFITRION.PRUEBA.ID, { ...jefe, ...(base || {}), _id: ANFITRION.PRUEBA.ID, habilidadUnica: "anfitrion", anfitrionDatos: { huidas: {}, prueba: true } });
        }


        for (let i = 0; i < team1List.length; i++) {
            const entry = team1List[i];
            if (entry.isNPC) {
                const doc = npcDocsMap.get(entry.id);
                if (!doc) return res.status(400).json({ error: `NPC ${entry.id} no encontrado en la base de datos.` });
                const npcKey = `${entry.id}_aliado_${i}`;
                newTeam1[npcKey] = { ...doc, isNPC: true };
            } else {
                const charId = Number(entry.id);
                const existing = sala.team1[charId] || sala.team2[charId];
                if (existing) {
                    newTeam1[charId] = existing;
                } else {
                    return res.status(400).json({ error: `El jugador ${charId} no forma parte de esta sala.` });
                }
            }
        }

        for (let i = 0; i < team2List.length; i++) {
            const entry = team2List[i];
            if (entry.isNPC) {
                const doc = npcDocsMap.get(entry.id);
                if (!doc) return res.status(400).json({ error: `NPC ${entry.id} no encontrado en la base de datos.` });
                const npcKey = `${entry.id}_enemigo_${i}`;
                newTeam2[npcKey] = { ...doc, isNPC: true };
            } else {
                const charId = Number(entry.id);
                const existing = sala.team1[charId] || sala.team2[charId];
                if (existing) {
                    newTeam2[charId] = existing;
                } else {
                    return res.status(400).json({ error: `El jugador ${charId} no forma parte de esta sala.` });
                }
            }
        }

        // Preservar cualquier jugador real que ya se haya unido a team1 o team2
        Object.entries(sala.team1 || {}).forEach(([charId, data]) => {
            if (!data.isNPC && !isNaN(charId)) {
                const idNum = Number(charId);
                if (!newTeam1[idNum] && !newTeam2[idNum]) {
                    newTeam1[idNum] = data;
                }
            }
        });

        Object.entries(sala.team2 || {}).forEach(([charId, data]) => {
            if (!data.isNPC && !isNaN(charId)) {
                const idNum = Number(charId);
                if (!newTeam1[idNum] && !newTeam2[idNum]) {
                    newTeam2[idNum] = data;
                }
            }
        });

        sala.team1 = newTeam1;
        sala.team2 = newTeam2;

        if (esAdmin && typeof modeTest !== 'undefined') {
            sala.modeTest = !!modeTest;
        } else {
            sala.modeTest = true;
        }
        // Amistoso: los efectos no se quedan en los personajes al terminar
        if (typeof amistoso !== 'undefined') sala.duelType = amistoso ? 'amistoso' : 'NPC';

        // Actualizar mensajes en Discord si existen
        if (sala.messageAutor && sala.messageAutor.channel && sala.messageAutor.message) {
            try {
                const userDiscord = await client.users.fetch(sala.autor).catch(() => null);
                if (userDiscord) {
                    const { buildSalaMessage } = require("./functions/Duelo/combateUI");
                    const messages = buildSalaMessage(userDiscord, sala.isPrivate, sala);
                    const channelA = await client.channels.fetch(sala.messageAutor.channel).catch(() => null);
                    if (channelA) {
                        const msgA = await channelA.messages.fetch(sala.messageAutor.message).catch(() => null);
                        if (msgA) await msgA.edit({ components: messages.salaMessage }).catch(() => null);
                    }
                    if (sala.messageServer && sala.messageServer.channel && sala.messageServer.message) {
                        const channelS = await client.channels.fetch(sala.messageServer.channel).catch(() => null);
                        if (channelS) {
                            const msgS = await channelS.messages.fetch(sala.messageServer.message).catch(() => null);
                            if (msgS) await msgS.edit({ components: messages.serverMessage }).catch(() => null);
                        }
                    }
                }
            } catch (errEdit) {
                console.warn("No se pudieron actualizar los mensajes de Discord:", errEdit);
            }
        }

        transaccionCache.set(code, sala);
        res.json({ ok: true, sala });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno al actualizar la sala' });
    }
});

// POST /api/combat/room/:code/start-npc-lobby
app.post('/api/combat/room/:code/start-npc-lobby', async (req, res) => {
    const transaccionCache = require("./utils/cache");
    const { buildSalaMessage } = require("./functions/Duelo/combateUI");
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });

    const code = req.params.code;
    const sala = transaccionCache.get(code);
    if (!sala) return res.status(404).json({ error: 'Sala no encontrada' });
    if (!sala.isNPC) return res.status(400).json({ error: 'La sala no es una sala contra NPCs' });
    if (sala.autor !== req.session.user.id) return res.status(403).json({ error: 'No tienes permisos para modificar esta sala' });

    if (Object.keys(sala.team2).length === 0) {
        return res.status(400).json({ error: 'Debes añadir al menos un NPC enemigo antes de iniciar el combate.' });
    }

    try {
        const dbRol = clientdb.db(dbname);
        const creatorId = Number(Object.keys(sala.team1).find(k => !isNaN(k)));
        const character = await dbRol.collection("Personajes").findOne({ _id: creatorId });
        const soul = await dbRol.collection("Soul").findOne({ _id: creatorId });

        sala.estado = "En espera...";
        sala.npcLobbyStarted = true;

        const userDiscord = await client.users.fetch(sala.autor).catch(() => null);
        if (!userDiscord) {
            return res.status(500).json({ error: 'No se pudo obtener el usuario de Discord' });
        }

        const messages = buildSalaMessage(userDiscord, sala.isPrivate, {
            ...sala,
            character,
            soul
        });

        // Actualizar o enviar mensaje por DM
        let dmEnviado = true;
        if (sala.messageAutor && sala.messageAutor.channel && sala.messageAutor.message) {
            try {
                const channelA = await client.channels.fetch(sala.messageAutor.channel).catch(() => null);
                if (channelA) {
                    const msgA = await channelA.messages.fetch(sala.messageAutor.message).catch(() => null);
                    if (msgA) await msgA.edit({ components: messages.salaMessage }).catch(() => null);
                }
            } catch (e) {
                console.error("Error al actualizar DM:", e);
            }
        } else {
            try {
                const messageA = await userDiscord.send({ components: messages.salaMessage, flags: ["IsComponentsV2"] });
                sala.messageAutor = {
                    guild: messageA.guildId,
                    channel: messageA.channelId,
                    message: messageA.id
                };
            } catch (err) {
                console.error("Error al enviar DM al autor:", err);
                dmEnviado = false;
            }
        }

        transaccionCache.set(code, sala);
        res.json({ ok: true, dmEnviado, codeSala: code });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Error interno al iniciar la sala contra NPCs' });
    }
});

// GET /api/combat/active-room
app.get('/api/combat/active-room', async (req, res) => {
    const transaccionCache = require("./utils/cache");
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });

    try {
        const dbServer = clientdb.db("Server_db");
        const usuario = await dbServer.collection("usuarios_server").findOne({ _id: req.session.user.id });
        if (!usuario || !usuario.nix || !usuario.nix.personajes) {
            return res.json(null);
        }

        const ids = usuario.nix.personajes.map(p => typeof p.id !== 'undefined' ? Number(p.id) : Number(p._id));

        for (const personajeId of ids) {
            const statusObj = transaccionCache.getStatus(personajeId);
            if (statusObj && statusObj.status && statusObj.status.salaCode) {
                const code = statusObj.status.salaCode;
                const sala = transaccionCache.get(code);
                if (sala) {
                    req.session.personajeCombateId = personajeId; // Sincronizar el id en la sesión
                    const listarMiembros = (team, equipo) => Object.entries(team || {}).map(([id, ch]) => ({
                        id,
                        equipo,
                        nombre: ch.perfil?.Nombre || ch.Nombre || ch.name || 'Combatiente',
                        avatarURL: ch.perfil?.avatarURL || ch.avatarURL || '',
                        isNPC: !!ch.isNPC || String(id).startsWith('NPC-'),
                        esCreador: ch.ownerId === sala.autor,
                        esMio: ch.ownerId === req.session.user.id
                    }));
                    return res.json({
                        imageSala: sala.imageSala || null,
                        isPrivate: !!sala.isPrivate,
                        esAutor: sala.autor === req.session.user.id,
                        autorCharacter: sala.autorCharacter,
                        tipoApuesta: sala.tipoApuesta || null,
                        apuestas: sala.apuestas ? {
                            lumens: sala.apuestas.lumens || 0,
                            objetos: (sala.apuestas.objetos || []).map(o => ({ nombre: o.nombre, cantidad: o.cantidad }))
                        } : null,
                        miembros: [...listarMiembros(sala.team1, 1), ...listarMiembros(sala.team2, 2)],
                        code: sala.code,
                        creado: sala.creado,
                        estado: sala.estado,
                        limitTeam1: sala.limitTeam1,
                        limitTeam2: sala.limitTeam2,
                        nombreSala: sala.nombreSala,
                        isNPC: !!sala.isNPC,
                        modeTest: !!sala.modeTest,
                        duelType: sala.duelType,
                        team1: sala.team1,
                        team2: sala.team2
                    });
                }
            }
        }
        res.json(null);
    } catch (error) {
        console.error("Error al obtener sala activa:", error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
});

// GET /api/combat/rooms
// Devuelve todas las salas activas en el sistema (solo para admins)
app.get('/api/combat/rooms', async (req, res) => {
    const transaccionCache = require("./utils/cache");
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });

    try {
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        const userRoles = member ? member.roles.cache.map(r => r.id) : [];
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = ROLES_ADMIN.some(r => userRoles.includes(r));

        if (!esAdmin) {
            return res.status(403).json({ error: 'No tienes permisos de administrador.' });
        }

        const salas = Array.from(transaccionCache.cache.values()).map(sala => ({
            code: sala.code,
            autor: sala.autor,
            autorCharacter: sala.autorCharacter,
            nombreSala: sala.nombreSala,
            estado: sala.estado,
            limitTeam1: sala.limitTeam1,
            limitTeam2: sala.limitTeam2,
            isPrivate: sala.isPrivate,
            creado: sala.creado,
            imageSala: sala.imageSala,
            apuestas: sala.apuestas,
            tipoApuesta: sala.tipoApuesta,
            team1: Object.values(sala.team1 || {}).map(ch => ({
                Nombre: ch.perfil?.Nombre || ch.Nombre || 'Combatiente',
                ownerId: ch.ownerId
            })),
            team2: Object.values(sala.team2 || {}).map(ch => ({
                Nombre: ch.perfil?.Nombre || ch.Nombre || 'Combatiente',
                ownerId: ch.ownerId
            }))
        }));

        res.json(salas);

    } catch (err) {
        console.error('Error al obtener todas las salas:', err);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
});

// PUT /api/combat/room/:code
// Permite a los admins modificar las propiedades de una sala (nombre, imagen)
app.put('/api/combat/room/:code', async (req, res) => {
    const transaccionCache = require("./utils/cache");
    const { buildSalaMessage } = require("./functions/Duelo/combateUI");
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });

    const code = req.params.code;
    const sala = transaccionCache.get(code);
    if (!sala) return res.status(404).json({ error: 'Sala no encontrada' });

    try {
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        const userRoles = member ? member.roles.cache.map(r => r.id) : [];
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = ROLES_ADMIN.some(r => userRoles.includes(r));

        if (!esAdmin) {
            return res.status(403).json({ error: 'No tienes permisos de administrador.' });
        }

        const { nombreSala, imageSala } = req.body;

        if (typeof nombreSala !== 'undefined') sala.nombreSala = nombreSala;
        if (typeof imageSala !== 'undefined') sala.imageSala = imageSala;

        // Guardar de nuevo en el cache
        transaccionCache.set(code, sala);

        // Actualizar mensajes en Discord
        if (client) {
            const userDiscord = await client.users.fetch(sala.autor).catch(() => null);
            if (userDiscord) {
                const messages = buildSalaMessage(userDiscord, sala.isPrivate, sala);
                
                if (sala.messageAutor) {
                    try {
                        const dmChannel = await userDiscord.createDM();
                        const msg = await dmChannel.messages.fetch(sala.messageAutor.message);
                        if (msg) await msg.edit({ components: messages.salaMessage });
                    } catch (e) {
                        console.error("Error al actualizar DM de autor:", e);
                    }
                }

                if (sala.messageServer) {
                    try {
                        const channel = await client.channels.fetch(sala.messageServer.channel);
                        const msg = await channel.messages.fetch(sala.messageServer.message);
                        if (msg) await msg.edit({ components: messages.serverMessage });
                    } catch (e) {
                        console.error("Error al actualizar canal global:", e);
                    }
                }
            }
        }

        res.json({ ok: true });

    } catch (error) {
        console.error("Error al modificar sala:", error);
        res.status(500).json({ error: 'Error interno al modificar la sala' });
    }
});

// POST /api/combat/room/:code/kick
// El creador (o un admin) saca a un personaje de la sala antes de que empiece el combate.
app.post('/api/combat/room/:code/kick', async (req, res) => {
    const transaccionCache = require("./utils/cache");
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });

    const code = req.params.code;
    const sala = transaccionCache.get(code);
    if (!sala) return res.status(404).json({ error: 'Sala no encontrada' });

    try {
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = member ? ROLES_ADMIN.some(r => member.roles.cache.has(r)) : false;

        if (sala.autor !== req.session.user.id && !esAdmin) {
            return res.status(403).json({ error: 'Solo el creador de la sala puede sacar jugadores' });
        }
        if (sala.estado === 'En combate') {
            return res.status(400).json({ error: 'El combate ya comenzó, no se puede sacar a nadie' });
        }

        const personajeId = String(req.body.personajeId ?? '');
        const equipo = [sala.team1, sala.team2].find(t => t && Object.prototype.hasOwnProperty.call(t, personajeId));
        if (!personajeId || !equipo) {
            return res.status(404).json({ error: 'Ese personaje no está en la sala' });
        }

        const objetivo = equipo[personajeId];
        if (objetivo.isNPC || personajeId.startsWith('NPC-')) {
            return res.status(400).json({ error: 'Los NPC se gestionan desde la configuración de la sala' });
        }
        if (objetivo.ownerId === sala.autor) {
            return res.status(400).json({ error: 'No puedes sacar al creador de la sala' });
        }

        // Devolver lo que el jugador tenía congelado por la apuesta (igual que al salirse desde Discord)
        const character = await clientdb.db(dbname).collection("Personajes").findOne({ _id: Number(personajeId) });
        if (character && character.economia?.congelado) {
            const congelarHelper = require("./functions/Economia/congelarHelper");
            await congelarHelper.descongelar(character._id, character.economia.congelado.lumens, character.economia.congelado.objetos);
        }

        delete equipo[personajeId];
        await transaccionCache.deleteStatus(Number(personajeId));

        // Reflejar el cambio en los mensajes de Discord de la sala
        if (client && !sala.isNPC) {
            try {
                const { buildSalaMessage } = require("./functions/Duelo/combateUI");
                const autor = await client.users.fetch(sala.autor);
                const messages = await buildSalaMessage(autor, sala.isPrivate, sala);
                if (sala.messageAutor?.channel && sala.messageAutor?.message) {
                    const canal = await client.channels.fetch(sala.messageAutor.channel);
                    const msg = await canal.messages.fetch(sala.messageAutor.message);
                    await msg.edit({ components: messages.salaMessage });
                }
                if (sala.messageServer?.channel && sala.messageServer?.message) {
                    const canal = await client.channels.fetch(sala.messageServer.channel);
                    const msg = await canal.messages.fetch(sala.messageServer.message);
                    await msg.edit({ components: messages.serverMessage });
                }
            } catch (e) {
                console.error("No se pudieron actualizar los mensajes de la sala tras sacar a un jugador:", e);
            }
        }

        // Avisar al jugador expulsado
        if (client && objetivo.ownerId) {
            client.users.fetch(objetivo.ownerId)
                .then(u => u.send({ content: `Has sido retirado de la sala de duelo \`${code}\` por su creador.` }))
                .catch(() => null);
        }

        res.json({ ok: true });
    } catch (error) {
        console.error("Error al sacar jugador de la sala:", error);
        res.status(500).json({ error: 'Error interno al sacar al jugador' });
    }
});

// DELETE /api/combat/room/:code
app.delete('/api/combat/room/:code', async (req, res) => {
    const transaccionCache = require("./utils/cache");
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });

    const code = req.params.code;
    const sala = transaccionCache.get(code);
    if (!sala) return res.status(404).json({ error: 'Sala no encontrada' });

    try {
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        const userRoles = member ? member.roles.cache.map(r => r.id) : [];
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const esAdmin = ROLES_ADMIN.some(r => userRoles.includes(r));

        if (sala.autor !== req.session.user.id && !esAdmin) {
            return res.status(403).json({ error: 'No tienes permiso para eliminar esta sala' });
        }

        // Eliminar del cache de salas
        transaccionCache.delete(code);

        // Liberar estados de todos los personajes
        const personajes = [
            ...Object.keys(sala.team1),
            ...Object.keys(sala.team2)
        ];
        for (const characterId of personajes) {
            await transaccionCache.deleteStatus(Number(characterId));
        }

        // Limpiar mensajes de Discord para consistencia
        if (client) {
            if (sala.messageAutor) {
                try {
                    const user = await client.users.fetch(sala.autor);
                    const dmChannel = await user.createDM();
                    const msg = await dmChannel.messages.fetch(sala.messageAutor.message);
                    if (msg) {
                        const json = [
                            {
                                "type": 10,
                                "content": `# Sala de duelo eliminada\n-# La sala con código \`${code}\` ha sido eliminada por el creador desde la interfaz web.`
                            }
                        ]

                        await msg.edit({
                            components: json,
                            flags: ["IsComponentsV2"]
                        });
                    }
                } catch (e) {
                    console.error("No se pudo editar el DM del autor al eliminar sala:", e);
                }
            }
            if (sala.messageServer) {
                try {
                    const channel = await client.channels.fetch(sala.messageServer.channel);
                    const msg = await channel.messages.fetch(sala.messageServer.message);
                    if (msg) {
                        await msg.delete();
                    }
                } catch (e) {
                    console.error("No se pudo eliminar el mensaje del canal al eliminar sala:", e);
                }
            }
        }

        res.json({ ok: true });
    } catch (error) {
        console.error("Error al eliminar sala:", error);
        res.status(500).json({ error: 'Error interno al eliminar la sala' });
    }
});


const { v4: uuidv4 } = require("uuid");

// POST /api/combat/admin/request
// Crea una nueva petición de autorización para administradores
app.post('/api/combat/admin/request', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    const { tipo, motivo, data, expiresAt, usos } = req.body;

    if (!motivo || motivo.trim() === '') {
        return res.status(400).json({ error: 'El motivo es requerido y no puede estar vacío.' });
    }

    if (!expiresAt && (usos === 0 || usos === null)) {
        return res.status(400).json({ error: 'No se puede configurar expiración infinita y usos infinitos al mismo tiempo.' });
    }

    try {
        const dbServer = clientdb.db("Server_db");
        
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        const esAdmin = member ? ROLES_ADMIN.some(r => member.roles.cache.has(r)) : false;

        if (!esAdmin) {
            return res.status(403).json({ error: 'Solo los administradores pueden enviar peticiones de autorización.' });
        }

        const userDiscord = await client.users.fetch(req.session.user.id).catch(() => null);
        const solicitanteTag = userDiscord ? userDiscord.tag : req.session.user.id;

        const requestDoc = {
            _id: uuidv4(),
            solicitanteId: req.session.user.id,
            solicitanteTag,
            tipo,
            motivo,
            data,
            expiresAt: expiresAt ? new Date(expiresAt) : null,
            usos: Number(usos) || 0,
            estado: 'Pendiente',
            fechaSolicitud: new Date()
        };

        // Guardar petición en base de datos
        await dbServer.collection("peticiones").insertOne(requestDoc);

        const solicitadaEpoch = Math.floor(Date.now() / 1000);
        const expEpoch = expiresAt ? Math.floor(new Date(expiresAt).getTime() / 1000) : null;
        
        let infoString = '';
        if (tipo === 'economia') {
            if (data.subtipo === 'lumens') {
                infoString = `- Economia: Lumens: ${data.cantidad}, Acción: ${data.accion}`;
            } else {
                infoString = `- Economia: Objeto: ${data.nombre}, Cantidad: ${data.cantidad}, Rareza: ${data.rareza}, Acción: ${data.accion}`;
            }
        } else if (tipo === 'apuestas_libre') {
            infoString = `- Apuestas de Sorteo / Libre`;
        } else if (tipo === 'stat') {
            infoString = `- Stat: ${data.stat}, Valor anterior: ${data.valorAnterior}, Valor nuevo: ${data.valorNuevo}`;
        } else if (tipo === 'evento') {
            infoString = `- Evento: ${data.nombreEvento}, Duración: ${data.duracion}, Multiplicador: ${data.multiplicador}`;
        } else if (tipo === 'sancion') {
            infoString = `- Sanción: ${data.tipoSancion}, Duración: ${data.duracion}, Motivo: ${motivo}`;
        } else if (tipo === 'correccion') {
            infoString = `- Corrección manual: Campo: ${data.campo}, Valor anterior: ${data.valorAnterior}, Valor nuevo: ${data.valorNuevo}, Motivo: ${motivo}`;
        }

        const peticionMessage = [
            {
                "type": 17,
                "accent_color": null,
                "spoiler": false,
                "components": [
                    {
                        "type": 9,
                        "accessory": {
                            "type": 11,
                            "media": {
                                "url": "https://i.pinimg.com/736x/04/22/54/042254499e121c59a46e3b9941282b88.jpg"
                            },
                            "description": null,
                            "spoiler": false
                        },
                        "components": [
                            {
                                "type": 10,
                                "content": "### Petición de Administrador"
                            },
                            {
                                "type": 10,
                                "content": `- ID de la Petición: \`${requestDoc._id}\`\n- Usuario solicitante: <@!${req.session.user.id}>\n- Tipo de petición: ${tipo}\n- Fecha: <t:${solicitadaEpoch}:F>\n- Expiración solicitada: ${expEpoch ? `<t:${expEpoch}:F>` : 'Indefinida'}\n- Cantidad de usos solicitada: ${requestDoc.usos === 0 ? 'Infinitos' : requestDoc.usos}\n- Estado: Pendiente`
                            }
                        ]
                    },
                    {
                        "type": 14,
                        "divider": true,
                        "spacing": 1
                    },
                    {
                        "type": 10,
                        "content": `## Info:\n${infoString}\n\n**Motivo:** ${motivo}`
                    }
                ]
            }
        ];

        const logChannel = await client.channels.fetch("872702942065606666").catch(() => null);
        if (logChannel) {
            const msg = await logChannel.send({ components: peticionMessage, flags: ["IsComponentsV2"] }).catch(err => {
                console.error("Error al enviar mensaje de petición a Discord:", err);
                return null;
            });
            if (msg) {
                await dbServer.collection("peticiones").updateOne(
                    { _id: requestDoc._id },
                    { $set: { messageId: msg.id, channelId: logChannel.id } }
                );
            }
        }

        res.json({ ok: true });
    } catch (err) {
        console.error('Error al procesar petición de administrador:', err);
        res.status(500).json({ error: 'Error interno al procesar la petición.' });
    }
});

// GET /api/combat/admin/requests
// Obtiene todas las peticiones (Solo Admins)
app.get('/api/combat/admin/requests', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    try {
        const dbServer = clientdb.db("Server_db");
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        const esAdmin = member ? ROLES_ADMIN.some(r => member.roles.cache.has(r)) : false;

        if (!esAdmin) {
            return res.status(403).json({ error: 'Acceso denegado.' });
        }

        const requests = await dbServer.collection("peticiones").find().sort({ fechaSolicitud: -1 }).toArray();
        res.json(requests);
    } catch (err) {
        console.error('Error al obtener peticiones:', err);
        res.status(500).json({ error: 'Error interno.' });
    }
});

// POST /api/combat/admin/request/aprobar/:id
// Aprueba una petición y genera el token de administración (Solo Admins)
app.post('/api/combat/admin/request/aprobar/:id', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    const reqId = req.params.id;
    const { expiresAt, usos } = req.body;

    try {
        const dbServer = clientdb.db("Server_db");
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        const esAdmin = member ? ROLES_ADMIN.some(r => member.roles.cache.has(r)) : false;

        if (!esAdmin) {
            return res.status(403).json({ error: 'Acceso denegado.' });
        }

        const request = await dbServer.collection("peticiones").findOne({ _id: reqId });
        if (!request) {
            return res.status(404).json({ error: 'Petición no encontrada.' });
        }

        if (request.estado !== 'Pendiente') {
            return res.status(400).json({ error: 'Esta petición ya ha sido resuelta.' });
        }

        const finalExpiresAt = expiresAt ? new Date(expiresAt) : null;
        const finalUsos = typeof usos !== 'undefined' ? Number(usos) : request.usos;

        // Modificar estado de petición
        await dbServer.collection("peticiones").updateOne(
            { _id: reqId },
            { $set: { estado: 'Aprobada', fechaAprobacion: new Date(), aprobadoPor: req.session.user.id, expiresAt: finalExpiresAt, usos: finalUsos } }
        );

        // Crear token en el perfil del solicitante
        const tokenObject = {
            token: uuidv4(),
            solicitanteId: request.solicitanteId,
            aprobadoPor: req.session.user.id,
            tipo: request.tipo,
            data: {
                usos: finalUsos,
                usosRestantes: finalUsos,
                ...request.data
            },
            expiresAt: finalExpiresAt,
            usado: false,
            fechaSolicitud: request.fechaSolicitud,
            fechaAprobacion: new Date()
        };

        await dbServer.collection("usuarios_server").updateOne(
            { _id: request.solicitanteId },
            { $push: { "admin.tokens": tokenObject } },
            { upsert: true }
        );

        // Editar el mensaje original de Discord
        const logChannel = await client.channels.fetch(request.channelId || "872702942065606666").catch(() => null);
        const logMsg = (logChannel && request.messageId) ? await logChannel.messages.fetch(request.messageId).catch(() => null) : null;
        
        if (logMsg) {
            const solicitadaEpoch = Math.floor(request.fechaSolicitud.getTime() / 1000);
            const reqExpEpoch = request.expiresAt ? Math.floor(request.expiresAt.getTime() / 1000) : null;
            const appExpEpoch = finalExpiresAt ? Math.floor(finalExpiresAt.getTime() / 1000) : null;
            const aprobacionEpoch = Math.floor(Date.now() / 1000);

            let infoString = '';
            if (request.tipo === 'economia') {
                if (request.data.subtipo === 'lumens') {
                    infoString = `- Economia: Lumens: ${request.data.cantidad}, Acción: ${request.data.accion}`;
                } else {
                    infoString = `- Economia: Objeto: ${request.data.nombre}, Cantidad: ${request.data.cantidad}, Rareza: ${request.data.rareza}, Acción: ${request.data.accion}`;
                }
            } else if (request.tipo === 'apuestas_libre') {
                infoString = `- Apuestas de Sorteo / Libre`;
            } else if (request.tipo === 'stat') {
                infoString = `- Stat: ${request.data.stat}, Valor anterior: ${request.data.valorAnterior}, Valor nuevo: ${request.data.valorNuevo}`;
            } else if (request.tipo === 'evento') {
                infoString = `- Evento: ${request.data.nombreEvento}, Duración: ${request.data.duracion}, Multiplicador: ${request.data.multiplicador}`;
            } else if (request.tipo === 'sancion') {
                infoString = `- Sanción: ${request.data.tipoSancion}, Duración: ${request.data.duracion}, Motivo: ${request.motivo}`;
            } else if (request.tipo === 'correccion') {
                infoString = `- Corrección manual: Campo: ${request.data.campo}, Valor anterior: ${request.data.valorAnterior}, Valor nuevo: ${request.data.valorNuevo}, Motivo: ${request.motivo}`;
            }

            const updatedComponents = [
                {
                    "type": 17,
                    "accent_color": null,
                    "spoiler": false,
                    "components": [
                        {
                            "type": 9,
                            "accessory": {
                                "type": 11,
                                "media": {
                                    "url": "https://i.pinimg.com/736x/04/22/54/042254499e121c59a46e3b9941282b88.jpg"
                                },
                                "description": null,
                                "spoiler": false
                            },
                            "components": [
                                {
                                    "type": 10,
                                    "content": "### Petición de Administrador"
                                },
                                {
                                    "type": 10,
                                    "content": `- ID de la Petición: \`${request._id}\`\n- Usuario solicitante: <@!${request.solicitanteId}>\n- Tipo de petición: ${request.tipo}\n- Fecha: <t:${solicitadaEpoch}:F>\n- Expiración solicitada: ${reqExpEpoch ? `<t:${reqExpEpoch}:F>` : 'Indefinida'}\n- Cantidad de usos solicitada: ${request.usos === 0 ? 'Infinitos' : request.usos}\n- Estado: **Aprobada**`
                                }
                            ]
                        },
                        {
                            "type": 14,
                            "divider": true,
                            "spacing": 1
                        },
                        {
                            "type": 10,
                            "content": `## Info:\n${infoString}\n\n**Motivo:** ${request.motivo}`
                        },
                        {
                            "type": 14,
                            "divider": true,
                            "spacing": 1
                        },
                        {
                            "type": 10,
                            "content": `### 🌟 Detalles de Aprobación\n- **Aprobado por**: <@!${req.session.user.id}>\n- **Fecha de Aprobación**: <t:${aprobacionEpoch}:F>\n- **Expiración aprobada**: ${appExpEpoch ? `<t:${appExpEpoch}:F>` : 'Indefinida'}\n- **Usos aprobados**: ${finalUsos === 0 ? 'Infinitos' : finalUsos}`
                        }
                    ]
                }
            ];

            await logMsg.edit({ components: updatedComponents, flags: ["IsComponentsV2"] }).catch(err => {
                console.error("Error al editar mensaje de Discord (aprobar):", err);
            });
        }

        // Notificar por MD al solicitante
        const solicitanteUser = await client.users.fetch(request.solicitanteId).catch(() => null);
        if (solicitanteUser) {
            const dmChannel = await solicitanteUser.createDM().catch(() => null);
            if (dmChannel) {
                const appExpEpoch = finalExpiresAt ? Math.floor(finalExpiresAt.getTime() / 1000) : null;
                const dmComponents = [
                    {
                        "type": 10,
                        "content": `### 🌟 Tu Petición ha sido Aprobada\n- **ID de Petición**: \`${request._id}\`\n- **Tipo**: ${request.tipo}\n- **Aprobado por**: <@!${req.session.user.id}>\n- **Expiración aprobada**: ${appExpEpoch ? `<t:${appExpEpoch}:F>` : 'Indefinida'}\n- **Usos aprobados**: ${finalUsos === 0 ? 'Infinitos' : finalUsos}\n- **Motivo original**: *${request.motivo}*`
                    }
                ];
                await dmChannel.send({ components: dmComponents, flags: ["IsComponentsV2"] }).catch(() => null);
            }
        }

        res.json({ ok: true });
    } catch (err) {
        console.error('Error al aprobar petición:', err);
        res.status(500).json({ error: 'Error interno.' });
    }
});

// POST /api/combat/admin/request/rechazar/:id
// Rechaza una petición (Solo Admins)
app.post('/api/combat/admin/request/rechazar/:id', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    if (!client) return res.status(503).json({ error: 'Bot no disponible aún' });

    const reqId = req.params.id;
    const { motivoRechazo } = req.body;

    try {
        const dbServer = clientdb.db("Server_db");
        const ROLES_ADMIN = ['737058095599058995', '746581152717865041'];
        const guild = client.guilds.cache.get("716342375303217285");
        const member = guild ? await guild.members.fetch(req.session.user.id).catch(() => null) : null;
        const esAdmin = member ? ROLES_ADMIN.some(r => member.roles.cache.has(r)) : false;

        if (!esAdmin) {
            return res.status(403).json({ error: 'Acceso denegado.' });
        }

        const request = await dbServer.collection("peticiones").findOne({ _id: reqId });
        if (!request) {
            return res.status(404).json({ error: 'Petición no encontrada.' });
        }

        if (request.estado !== 'Pendiente') {
            return res.status(400).json({ error: 'Esta petición ya ha sido resuelta.' });
        }

        await dbServer.collection("peticiones").updateOne(
            { _id: reqId },
            { $set: { estado: 'Rechazada', fechaAprobacion: new Date(), aprobadoPor: req.session.user.id, motivoRechazo: motivoRechazo || '' } }
        );

        // Editar el mensaje original de Discord
        const logChannel = await client.channels.fetch(request.channelId || "872702942065606666").catch(() => null);
        const logMsg = (logChannel && request.messageId) ? await logChannel.messages.fetch(request.messageId).catch(() => null) : null;
        
        if (logMsg) {
            const solicitadaEpoch = Math.floor(request.fechaSolicitud.getTime() / 1000);
            const reqExpEpoch = request.expiresAt ? Math.floor(request.expiresAt.getTime() / 1000) : null;
            const rechazoEpoch = Math.floor(Date.now() / 1000);

            let infoString = '';
            if (request.tipo === 'economia') {
                if (request.data.subtipo === 'lumens') {
                    infoString = `- Economia: Lumens: ${request.data.cantidad}, Acción: ${request.data.accion}`;
                } else {
                    infoString = `- Economia: Objeto: ${request.data.nombre}, Cantidad: ${request.data.cantidad}, Rareza: ${request.data.rareza}, Acción: ${request.data.accion}`;
                }
            } else if (request.tipo === 'apuestas_libre') {
                infoString = `- Apuestas de Sorteo / Libre`;
            } else if (request.tipo === 'stat') {
                infoString = `- Stat: ${request.data.stat}, Valor anterior: ${request.data.valorAnterior}, Valor nuevo: ${request.data.valorNuevo}`;
            } else if (request.tipo === 'evento') {
                infoString = `- Evento: ${request.data.nombreEvento}, Duración: ${request.data.duracion}, Multiplicador: ${request.data.multiplicador}`;
            } else if (request.tipo === 'sancion') {
                infoString = `- Sanción: ${request.data.tipoSancion}, Duración: ${request.data.duracion}, Motivo: ${request.motivo}`;
            } else if (request.tipo === 'correccion') {
                infoString = `- Corrección manual: Campo: ${request.data.campo}, Valor anterior: ${request.data.valorAnterior}, Valor nuevo: ${request.data.valorNuevo}, Motivo: ${request.motivo}`;
            }

            const updatedComponents = [
                {
                    "type": 17,
                    "accent_color": null,
                    "spoiler": false,
                    "components": [
                        {
                            "type": 9,
                            "accessory": {
                                "type": 11,
                                "media": {
                                    "url": "https://i.pinimg.com/736x/04/22/54/042254499e121c59a46e3b9941282b88.jpg"
                                },
                                "description": null,
                                "spoiler": false
                            },
                            "components": [
                                {
                                    "type": 10,
                                    "content": "### Petición de Administrador"
                                },
                                {
                                    "type": 10,
                                    "content": `- ID de la Petición: \`${request._id}\`\n- Usuario solicitante: <@!${request.solicitanteId}>\n- Tipo de petición: ${request.tipo}\n- Fecha: <t:${solicitadaEpoch}:F>\n- Expiración solicitada: ${reqExpEpoch ? `<t:${reqExpEpoch}:F>` : 'Indefinida'}\n- Cantidad de usos solicitada: ${request.usos === 0 ? 'Infinitos' : request.usos}\n- Estado: **Rechazada**`
                                }
                            ]
                        },
                        {
                            "type": 14,
                            "divider": true,
                            "spacing": 1
                        },
                        {
                            "type": 10,
                            "content": `## Info:\n${infoString}\n\n**Motivo:** ${request.motivo}`
                        },
                        {
                            "type": 14,
                            "divider": true,
                            "spacing": 1
                        },
                        {
                            "type": 10,
                            "content": `### ❌ Detalles de Rechazo\n- **Rechazado por**: <@!${req.session.user.id}>\n- **Fecha de Rechazo**: <t:${rechazoEpoch}:F>${motivoRechazo ? `\n- **Motivo del rechazo**: ${motivoRechazo}` : ''}`
                        }
                    ]
                }
            ];

            await logMsg.edit({ components: updatedComponents, flags: ["IsComponentsV2"] }).catch(err => {
                console.error("Error al editar mensaje de Discord (rechazar):", err);
            });
        }

        // Notificar por MD al solicitante
        const solicitanteUser = await client.users.fetch(request.solicitanteId).catch(() => null);
        if (solicitanteUser) {
            const dmChannel = await solicitanteUser.createDM().catch(() => null);
            if (dmChannel) {
                const dmComponents = [
                    {
                        "type": 10,
                        "content": `### ❌ Tu Petición ha sido Rechazada\n- **ID de Petición**: \`${request._id}\`\n- **Tipo**: ${request.tipo}\n- **Rechazado por**: <@!${req.session.user.id}>\n- **Motivo original**: *${request.motivo}*${motivoRechazo ? `\n- **Motivo de Rechazo**: ${motivoRechazo}` : ''}`
                    }
                ];
                await dmChannel.send({ components: dmComponents, flags: ["IsComponentsV2"] }).catch(() => null);
            }
        }

        res.json({ ok: true });
    } catch (err) {
        console.error('Error al rechazar petición:', err);
        res.status(500).json({ error: 'Error interno.' });
    }
});
async function verificarYConsumirTokenAdmin(userId, dbServer, tokenType = 'economia') {
    if (personas_autorizadas.includes(userId)) {
        return { ok: true };
    }

    const userDoc = await dbServer.collection("usuarios_server").findOne({ _id: userId });
    if (!userDoc || !userDoc.admin || !userDoc.admin.tokens) {
        return { ok: false, error: 'Permisos insuficientes' };
    }

    const now = new Date();
    const tokenIdx = userDoc.admin.tokens.findIndex(t => {
        if (t.tipo !== tokenType) return false;
        if (t.usado) return false;
        if (t.expiresAt && new Date(t.expiresAt) <= now) return false;
        return true;
    });

    if (tokenIdx === -1) {
        return { ok: false, error: 'Permisos insuficientes' };
    }

    const token = userDoc.admin.tokens[tokenIdx];
    
    // Consumir el token
    if (token.data && typeof token.data.usos !== 'undefined' && token.data.usos > 0) {
        if (typeof token.data.usosRestantes === 'undefined') {
            token.data.usosRestantes = token.data.usos;
        }
        token.data.usosRestantes--;
        if (token.data.usosRestantes <= 0) {
            token.usado = true;
        }
    }

    await dbServer.collection("usuarios_server").updateOne(
        { _id: userId },
        { $set: { [`admin.tokens.${tokenIdx}`]: token } }
    );

    return { ok: true };
}

// GET /api/combat/notifications
app.get('/api/combat/notifications', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    try {
        const { charDoc: character } = await obtenerPersonajeActivoUsuario(req.session.user.id);
        if (!character) return res.json([]);

        let notifications = character.notificaciones || [];
        notifications.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

        res.json(notifications);
    } catch (err) {
        console.error("Error al obtener notificaciones:", err);
        res.status(500).json({ error: "Error interno" });
    }
});

// POST /api/combat/notifications/read-all
app.post('/api/combat/notifications/read-all', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    try {
        const db = clientdb.db(dbname);
        const { charDoc: character } = await obtenerPersonajeActivoUsuario(req.session.user.id);
        if (!character) return res.status(404).json({ error: 'Personaje no encontrado' });

        let notifications = character.notificaciones || [];
        notifications = notifications.map(n => ({ ...n, leida: true }));

        await db.collection("Personajes").updateOne(
            { _id: character._id },
            { $set: { notificaciones: notifications } }
        );
        res.json({ ok: true });
    } catch (err) {
        console.error("Error al marcar todas como leídas:", err);
        res.status(500).json({ error: "Error interno" });
    }
});

// POST /api/combat/notifications/read/:id
app.post('/api/combat/notifications/read/:id', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    const notifId = req.params.id;
    try {
        const db = clientdb.db(dbname);
        const { charDoc: character } = await obtenerPersonajeActivoUsuario(req.session.user.id);
        if (!character) return res.status(404).json({ error: 'Personaje no encontrado' });

        let notifications = character.notificaciones || [];
        notifications = notifications.map(n => {
            if (n._id === notifId) {
                return { ...n, leida: true };
            }
            return n;
        });

        await db.collection("Personajes").updateOne(
            { _id: character._id },
            { $set: { notificaciones: notifications } }
        );
        res.json({ ok: true });
    } catch (err) {
        console.error("Error al marcar como leída:", err);
        res.status(500).json({ error: "Error interno" });
    }
});

// POST /api/combat/notifications/delete/:id
app.post('/api/combat/notifications/delete/:id', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    const notifId = req.params.id;
    try {
        const db = clientdb.db(dbname);
        const { charDoc: character } = await obtenerPersonajeActivoUsuario(req.session.user.id);
        if (!character) return res.status(404).json({ error: 'Personaje no encontrado' });

        let notifications = character.notificaciones || [];
        notifications = notifications.filter(n => n._id !== notifId);

        await db.collection("Personajes").updateOne(
            { _id: character._id },
            { $set: { notificaciones: notifications } }
        );
        res.json({ ok: true });
    } catch (err) {
        console.error("Error al eliminar notificación:", err);
        res.status(500).json({ error: "Error interno" });
    }
});

// POST /api/combat/notifications/delete-read
app.post('/api/combat/notifications/delete-read', async (req, res) => {
    if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
    try {
        const db = clientdb.db(dbname);
        const { charDoc: character } = await obtenerPersonajeActivoUsuario(req.session.user.id);
        if (!character) return res.status(404).json({ error: 'Personaje no encontrado' });

        let notifications = character.notificaciones || [];
        notifications = notifications.filter(n => !n.leida);

        await db.collection("Personajes").updateOne(
            { _id: character._id },
            { $set: { notificaciones: notifications } }
        );
        res.json({ ok: true });
    } catch (err) {
        console.error("Error al eliminar leídas:", err);
        res.status(500).json({ error: "Error interno" });
    }
});

// ═══ ENDPOINTS CONFIGURACIÓN SISTEMA (GLOBAL, ROL, STAFF) ═══

// POST /api/admin/system-config/verify - Valida el código de administración en el servidor
app.post('/api/admin/system-config/verify', (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: "No autenticado" });
    }
    const { code } = req.body || {};
    const ADMIN_CONFIG_CODE = process.env.ADMIN_CONFIG_CODE || "gigi130925";

    if (!code || typeof code !== 'string') {
        return res.status(400).json({ error: "Código requerido" });
    }

    if (code.trim() === ADMIN_CONFIG_CODE) {
        req.session.systemConfigUnlocked = true;
        return res.json({ success: true, message: "Acceso concedido" });
    } else {
        return res.status(403).json({ success: false, error: "Código de administración incorrecto" });
    }
});

// GET /api/admin/system-config/status - Verifica si la sesión actual tiene el panel desbloqueado
app.get('/api/admin/system-config/status', (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: "No autenticado" });
    }
    return res.json({
        success: true,
        unlocked: Boolean(req.session.systemConfigUnlocked)
    });
});

// POST /api/admin/system-config/lock - Bloquea la sesión de administración
app.post('/api/admin/system-config/lock', (req, res) => {
    if (req.session) {
        req.session.systemConfigUnlocked = false;
    }
    return res.json({ success: true, message: "Panel bloqueado" });
});

// GET /api/admin/system-config
app.get('/api/admin/system-config', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: "No autenticado" });
    }
    if (!req.session.systemConfigUnlocked) {
        return res.status(403).json({ error: "Acceso denegado: panel de administración bloqueado" });
    }
    try {
        const dbServer = clientdb.db("Server_db");
        const configColl = dbServer.collection("config");

        const [globalDoc, rolDoc, staffDoc] = await Promise.all([
            configColl.findOne({ _id: "global" }),
            configColl.findOne({ _id: "rol" }),
            configColl.findOne({ _id: "staff" })
        ]);

        return res.json({
            success: true,
            global: globalDoc || { _id: "global", prefix: "s!", version: "1.5.0 ✨", versionEco: "0.1", versionSV: "0.1", versionRol: "0.1", versionAIBO: "BETA", token: null },
            rol: rolDoc || { _id: "rol", maxEnergy: 140, regeneracionMinutos: 10 },
            staff: staffDoc || { _id: "staff", Director: [], Subdirector: [], Administradores: [], Vigilantes: [], Ayudantes: [] },
            // Miniaturas del mensaje de administradores (lo guardado o, si no hay, las de la plantilla)
            staffImagenes: { ...require('./functions/staffMensaje').IMAGENES_DEFECTO, ...(staffDoc?.mensajeImagenes || {}) },
            staffBanner: require('./functions/staffMensaje').BANNER_STAFF
        });
    } catch (error) {
        console.error("Error al obtener system-config:", error);
        return res.status(500).json({ error: "Error interno al obtener configuración de sistema" });
    }
});

// POST /api/admin/system-config/save
app.post('/api/admin/system-config/save', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: "No autenticado" });
    }
    if (!req.session.systemConfigUnlocked) {
        return res.status(403).json({ error: "Acceso denegado: panel de administración bloqueado" });
    }
    try {
        const { target, data } = req.body;
        if (!target || !data) {
            return res.status(400).json({ error: "Parámetros faltantes" });
        }

        const dbServer = clientdb.db("Server_db");
        const configColl = dbServer.collection("config");

        if (target === "global") {
            const updateObj = {
                prefix: String(data.prefix ?? "s!"),
                version: String(data.version ?? "1.5.0 ✨"),
                versionEco: String(data.versionEco ?? "0.1"),
                versionSV: String(data.versionSV ?? "0.1"),
                versionRol: String(data.versionRol ?? "0.1"),
                versionAIBO: String(data.versionAIBO ?? "BETA"),   // AIBO = sistema de mascotas (antes versionPETS)
                token: null
            };
            await configColl.updateOne({ _id: "global" }, { $set: updateObj, $unset: { versionPETS: "" } }, { upsert: true });
            config.refrescarLocal("global", updateObj);
        } else if (target === "rol") {
            const updateObj = {
                maxEnergy: new Int32(Number(data.maxEnergy ?? 140)),
                regeneracionMinutos: new Int32(Number(data.regeneracionMinutos ?? 10))
            };
            await configColl.updateOne({ _id: "rol" }, { $set: updateObj }, { upsert: true });
            config.refrescarLocal("rol", { maxEnergy: Number(data.maxEnergy ?? 140), regeneracionMinutos: Number(data.regeneracionMinutos ?? 10) });
        } else if (target === "staff") {
            const updateObj = {
                Director: Array.isArray(data.Director) ? data.Director : [],
                Subdirector: Array.isArray(data.Subdirector) ? data.Subdirector : [],
                Administradores: Array.isArray(data.Administradores) ? data.Administradores : [],
                Vigilantes: Array.isArray(data.Vigilantes) ? data.Vigilantes : [],
                Ayudantes: Array.isArray(data.Ayudantes) ? data.Ayudantes : []
            };
            await configColl.updateOne({ _id: "staff" }, { $set: updateObj }, { upsert: true });
            config.refrescarLocal("staff", updateObj);
        } else if (target === "comandos") {
            // Acceso restringido y T0 por categoría / sub-comando (config/accesoComandos.js)
            const accesoComandos = require('./config/accesoComandos');
            const limpio = accesoComandos.sanear(data);
            await configColl.updateOne({ _id: "comandos" }, { $set: limpio }, { upsert: true });
            accesoComandos.refrescar(limpio);
            return res.json({ success: true, message: "Acceso a comandos guardado correctamente.", config: limpio });
        } else {
            return res.status(400).json({ error: "Target de configuración no válido" });
        }

        return res.json({ success: true, message: `Configuración de ${target} guardada correctamente.` });
    } catch (error) {
        console.error("Error al guardar system-config:", error);
        return res.status(500).json({ error: "Error interno al guardar configuración de sistema" });
    }
});

// GET /api/admin/system-config/comandos - Catálogo de comandos del bot + su acceso restringido y T0
// catalogo: [{ nombre, descripcion, devOnly, subcomandos: [{ nombre, descripcion, grupo?, carpeta?, devOnly, mantenimiento }] }]
// config:   lo guardado en Server_db.config (_id: "comandos"), ya saneado
// ── Apertura del instituto (functions/Apertura) ──
function guardiaPanel(req, res) {
    if (!req.session?.user) { res.status(401).json({ error: "No autenticado" }); return false; }
    if (!req.session.systemConfigUnlocked) { res.status(403).json({ error: "Acceso denegado: panel de administración bloqueado" }); return false; }
    return true;
}

// GET: fecha de la ceremonia, evento, Campana y progreso del trabajo de cartas
app.get('/api/admin/system-config/apertura', async (req, res) => {
    if (!guardiaPanel(req, res)) return;
    try {
        const apertura = require('./functions/Apertura/apertura');
        const [pendientes, recordatorios] = await Promise.all([
            clientdb.db("Rol_db").collection("Personajes").countDocuments({ cartaMsg: { $exists: true }, cartaActualizada: { $ne: true }, cartaFallida: { $ne: true } }),
            clientdb.db("Server_db").collection("apertura_recordatorios").countDocuments({})
        ]);
        res.json({ success: true, apertura: apertura.publico(), cartasPendientes: pendientes, recordatorios });
    } catch (err) {
        console.error('[Apertura] GET:', err);
        res.status(500).json({ error: 'No se pudo leer la apertura.' });
    }
});

// POST: guarda fecha (segundos UNIX) e ID del evento de Discord
app.post('/api/admin/system-config/apertura', async (req, res) => {
    if (!guardiaPanel(req, res)) return;
    try {
        const apertura = require('./functions/Apertura/apertura');
        const estado = await apertura.guardarConfig({ timestamp: req.body?.timestamp, eventoId: req.body?.eventoId });
        res.json({ success: true, message: 'Apertura guardada.', apertura: estado });
    } catch (err) {
        console.error('[Apertura] POST:', err);
        res.status(500).json({ error: 'No se pudo guardar la apertura.' });
    }
});

// ── Canales de estado (functions/canalesEstado): meta del canal «💌 Cartas» ──
app.get('/api/admin/system-config/canales-estado', async (req, res) => {
    if (!guardiaPanel(req, res)) return;
    try {
        res.json({ success: true, ...(await require('./functions/canalesEstado').resumen()) });
    } catch (err) {
        console.error('[CanalesEstado] GET:', err);
        res.status(500).json({ error: 'No se pudo leer la configuración de los canales.' });
    }
});

app.post('/api/admin/system-config/canales-estado', async (req, res) => {
    if (!guardiaPanel(req, res)) return;
    try {
        const canales = require('./functions/canalesEstado');
        const meta = await canales.guardarMeta(req.body?.metaCartas);
        // Se refleja ya en el canal (si este proceso es Shuciika y Discord lo permite)
        canales.actualizar(client, 'cartas').catch(() => {});
        res.json({ success: true, message: `Meta de cartas guardada: ${meta}.`, ...(await canales.resumen()) });
    } catch (err) {
        if (err.status === 400) return res.status(400).json({ error: err.message });
        console.error('[CanalesEstado] POST:', err);
        res.status(500).json({ error: 'No se pudo guardar la meta.' });
    }
});

// POST: suena la Campana a mano (si la ceremonia no la suena)
app.post('/api/admin/system-config/apertura/campana', async (req, res) => {
    if (!guardiaPanel(req, res)) return;
    if (!client?.user) return res.status(503).json({ error: 'El bot no está conectado.' });
    const r = await require('./functions/Apertura/apertura').sonarCampana({ origen: `dashboard:${req.session.user.id}` });
    if (r.yaSonada) return res.status(400).json({ error: 'La Campana ya sonó.' });
    res.json({ success: true, message: r.prueba ? 'Campana de prueba: comandos abiertos solo en Navi.' : 'La Campana ha sonado: las cartas se están actualizando.', apertura: r.estado });
});

// POST: deja la Campana sin sonar (solo pruebas; no deshace cartas ni avisos)
app.post('/api/admin/system-config/apertura/reiniciar', async (req, res) => {
    if (!guardiaPanel(req, res)) return;
    const r = await require('./functions/Apertura/apertura').reiniciarCampana();
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json({ success: true, message: 'Campana reiniciada.', apertura: r.estado });
});

// ── Ceremonia de apertura (functions/eventosManager): evento grupal «Cerrar tus ojos» ──
app.get('/api/admin/system-config/apertura/ceremonia', async (req, res) => {
    if (!guardiaPanel(req, res)) return;
    try {
        const eventos = require('./functions/eventosManager');
        res.json({ success: true, ceremonia: await eventos.publicoDe("apertura") });
    } catch (err) {
        console.error('[Ceremonia] GET:', err);
        res.status(500).json({ error: 'No se pudo leer la ceremonia.' });
    }
});

// POST: elige el diálogo que se lanzará por MD
app.post('/api/admin/system-config/apertura/ceremonia/config', async (req, res) => {
    if (!guardiaPanel(req, res)) return;
    try {
        const eventos = require('./functions/eventosManager');
        const r = await eventos.configurar("apertura", { dialogoId: req.body?.dialogoId });
        if (!r.ok) return res.status(400).json({ error: r.error });
        res.json({ success: true, message: 'Diálogo de la ceremonia guardado.', ceremonia: await eventos.publicoDe("apertura") });
    } catch (err) {
        console.error('[Ceremonia] config:', err);
        res.status(500).json({ error: 'No se pudo guardar la ceremonia.' });
    }
});

// POST: publica el mensaje colaborativo en un canal
app.post('/api/admin/system-config/apertura/ceremonia/publicar', async (req, res) => {
    if (!guardiaPanel(req, res)) return;
    if (!client?.user) return res.status(503).json({ error: 'El bot no está conectado.' });
    try {
        const eventos = require('./functions/eventosManager');
        const r = await eventos.publicarMensaje("apertura", req.body?.canalId);
        if (!r.ok) return res.status(400).json({ error: r.error });
        res.json({ success: true, message: 'Mensaje de la ceremonia publicado.', ceremonia: await eventos.publicoDe("apertura") });
    } catch (err) {
        console.error('[Ceremonia] publicar:', err);
        res.status(500).json({ error: 'No se pudo publicar el mensaje.' });
    }
});

// POST: lanza el diálogo por MD a todos los apuntados
app.post('/api/admin/system-config/apertura/ceremonia/lanzar', async (req, res) => {
    if (!guardiaPanel(req, res)) return;
    if (!client?.user) return res.status(503).json({ error: 'El bot no está conectado.' });
    try {
        const eventos = require('./functions/eventosManager');
        const r = await eventos.lanzar("apertura");
        if (!r.ok) return res.status(400).json({ error: r.error });
        res.json({ success: true, message: 'Ceremonia lanzada.', ceremonia: await eventos.publicoDe("apertura") });
    } catch (err) {
        console.error('[Ceremonia] lanzar:', err);
        res.status(500).json({ error: 'No se pudo lanzar la ceremonia.' });
    }
});

// POST: vuelve a abrir la ceremonia (solo pruebas; el servicio decide si se puede)
app.post('/api/admin/system-config/apertura/ceremonia/reiniciar', async (req, res) => {
    if (!guardiaPanel(req, res)) return;
    try {
        const eventos = require('./functions/eventosManager');
        const r = await eventos.reiniciar("apertura");
        if (!r.ok) return res.status(400).json({ error: r.error });
        res.json({ success: true, message: 'Ceremonia reiniciada.', ceremonia: await eventos.publicoDe("apertura") });
    } catch (err) {
        console.error('[Ceremonia] reiniciar:', err);
        res.status(500).json({ error: 'No se pudo reiniciar la ceremonia.' });
    }
});

app.get('/api/admin/system-config/comandos', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: "No autenticado" });
    }
    if (!req.session.systemConfigUnlocked) {
        return res.status(403).json({ error: "Acceso denegado: panel de administración bloqueado" });
    }
    try {
        const accesoComandos = require('./config/accesoComandos');
        const doc = await clientdb.db("Server_db").collection("config").findOne({ _id: "comandos" });

        const catalogo = [];
        for (const cmd of require('./utils/getLocalCommands')()) {
            if (!cmd?.data || cmd.deleted === true) continue;
            const json = typeof cmd.data.toJSON === 'function' ? cmd.data.toJSON() : cmd.data;
            if (!json?.name) continue;

            const subcomandos = [];
            const describir = (opcion, grupo = null) => {
                const nombre = grupo ? `${grupo} ${opcion.name}` : opcion.name;
                const handler = cmd.subcommands?.get?.(opcion.name);
                subcomandos.push({
                    nombre,
                    descripcion: opcion.description || '',
                    grupo,
                    carpeta: cmd.carpetas?.get?.(opcion.name) || null,
                    devOnly: Boolean(handler?.isDevOnly),
                    mantenimiento: Boolean(handler?.enMantenimiento)
                });
            };
            for (const opcion of json.options || []) {
                if (opcion.type === 1) describir(opcion);
                else if (opcion.type === 2) for (const sub of opcion.options || []) if (sub.type === 1) describir(sub, opcion.name);
            }

            catalogo.push({
                nombre: json.name,
                descripcion: json.description || '',
                devOnly: Boolean(cmd.devOnly),
                subcomandos
            });
        }
        catalogo.sort((a, b) => a.nombre.localeCompare(b.nombre));

        return res.json({
            success: true,
            creador: accesoComandos.CREADOR,
            catalogo,
            config: accesoComandos.sanear(doc)
        });
    } catch (error) {
        console.error("Error al obtener el acceso a comandos:", error);
        return res.status(500).json({ error: "Error interno al obtener los comandos" });
    }
});

// POST /api/admin/system-config/staff-mensaje - Publica (o edita) el mensaje de administradores
// Body: { canalId, plantilla: 'imagenes' | 'simple', imagenes?: { director, administradores, vigilantes, ayudantes },
//         remitente?: { modo: 'bot' | 'propio' | 'existente', webhookId?, nombre?, avatar? } }
// Los webhooks y perfiles son los de Mensajes del servidor (/api/admin/mensajes-servidor/webhooks*).
// Usa el staff guardado en Server_db.config.
app.post('/api/admin/system-config/staff-mensaje', requireAdminOrMod, async (req, res) => {
    if (!req.session.systemConfigUnlocked) {
        return res.status(403).json({ error: "Acceso denegado: panel de administración bloqueado" });
    }
    try {
        const { publicarMensajeStaff } = require('./functions/staffMensaje');
        const { canalId, plantilla, imagenes, remitente } = req.body || {};
        const r = await publicarMensajeStaff({ client, dbClient: clientdb, guildId: GUILD_ID, canalId, plantilla, imagenes, remitente });
        console.log(`[StaffMensaje] ${req.session.user.username || req.session.user.id} ${r.editado ? 'actualizó' : 'envió'} el mensaje de administradores en ${r.mensaje.channelId}`);
        return res.json({ success: true, ...r });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ error: err.message });
        console.error("Error al publicar el mensaje de administradores:", err);
        return res.status(500).json({ error: "Error interno al publicar el mensaje de administradores" });
    }
});

// GET /api/admin/discord-user/:id
app.get('/api/admin/discord-user/:id', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({ error: "No autenticado" });
    }
    if (!req.session.systemConfigUnlocked) {
        return res.status(403).json({ error: "Acceso denegado: panel de administración bloqueado" });
    }
    try {
        const userId = req.params.id;
        if (!userId) return res.status(400).json({ error: "ID faltante" });

        if (client && client.users) {
            try {
                const user = await client.users.fetch(userId);
                if (user) {
                    return res.json({
                        success: true,
                        id: user.id,
                        username: user.username,
                        globalName: user.globalName || user.username,
                        avatar: user.displayAvatarURL()
                    });
                }
            } catch (err) {
                // Silencioso
            }
        }

        const { charDoc } = await obtenerPersonajeActivoUsuario(userId);
        if (charDoc && charDoc.perfil) {
            return res.json({
                success: true,
                id: String(userId),
                username: charDoc.perfil.Nombre || `Usuario (${userId})`,
                globalName: charDoc.perfil.Nombre || `Usuario (${userId})`,
                avatar: charDoc.perfil.avatarURL || ""
            });
        }

        return res.json({
            success: true,
            id: String(userId),
            username: `Usuario (${userId})`,
            globalName: `Usuario (${userId})`,
            avatar: ""
        });
    } catch (error) {
        return res.status(500).json({ error: "Error resolviendo usuario" });
    }
});

/* ============================================================
   SISTEMA DE CLASES E INSTITUTO — Nix World / Instituto Mágico Shuciika
   ============================================================ */

const TAGS_INSTITUTO_DEFAULT = [
    'Teoría Mágica',
    'Matemáticas elementales',
    'Alquimia & Pociones',
    'Historia Arcana',
    'Encantamientos',
    'Astronomía Mágica',
    'Defensa Elemental'
];

const SALONES_INSTITUTO_DEFAULT = [
    'Aula 1 - Torre de Cristal',
    'Aula 2 - Invernadero Botánico',
    'Aula Magna - Gran Salón',
    'Laboratorio de Alquimia y Pociones',
    'Observatorio Astral'
];

function calcularGradoInstituto(puntos) {
    const pts = Math.max(0, Number(puntos) || 0);
    if (pts < 20) return { letra: 'F', puntos: pts, siguiente: 20 };
    if (pts < 40) return { letra: 'D', puntos: pts, siguiente: 40 };
    if (pts < 60) return { letra: 'C', puntos: pts, siguiente: 60 };
    if (pts < 80) return { letra: 'B', puntos: pts, siguiente: 80 };
    if (pts < 100) return { letra: 'A', puntos: pts, siguiente: 100 };
    if (pts < 125) return { letra: 'A+', puntos: pts, siguiente: 125 };
    if (pts < 150) return { letra: 'S', puntos: pts, siguiente: 150 };
    return { letra: 'S+', puntos: pts, siguiente: null };
}

// GET /api/instituto/datos — Obtener datos del alumno/profesor, clases activas y salones
app.get('/api/instituto/datos', async (req, res) => {
    try {
        if (!req.session?.user) {
            return res.status(401).json({ error: 'No autorizado' });
        }
        const discordID = req.session.user.id;
        const { charDoc, usuarioServer, misPersonajes } = await obtenerPersonajeActivoUsuario(discordID);

        if (!charDoc) {
            return res.status(404).json({ error: 'No tienes un personaje activo seleccionado' });
        }

        const dbRol = clientdb.db(dbname || "Rol_db");
        // Obtener rol desde estado.Rol (ej. "Docente", "Alumno / a"), con fallbacks a perfil.Rol o Rol
        const rolRaw = charDoc.estado?.Rol ?? charDoc.perfil?.Rol ?? charDoc.Rol ?? charDoc.rol ?? 'Alumno / a';
        const rolTexto = String(rolRaw).trim();
        const rolLower = rolTexto.toLowerCase();
        const esProfesor = rolLower.includes('profesor') || 
                           rolLower.includes('docente') || 
                           rolLower.includes('maestro') || 
                           rolLower.includes('catedratico');

        // Extraer IDs de todos los personajes pertenecientes a este usuario
        const misPjsIds = Array.isArray(misPersonajes)
            ? misPersonajes.map(p => String(p.id ?? p._id)).filter(Boolean)
            : [];
        if (!misPjsIds.includes(String(charDoc._id))) {
            misPjsIds.push(String(charDoc._id));
        }

        // Obtener grado
        const gradoPuntos = charDoc.instituto?.grado ?? 0;
        const gradoCalculado = calcularGradoInstituto(gradoPuntos);

        // Obtener todas las clases programadas o recientes
        const clasesCol = dbRol.collection("Clases");
        const clasesDocs = await clasesCol.find({
            estado: { $in: ['programada', 'en_curso', 'cerrada'] }
        }).sort({ inicioProgramado: 1 }).toArray();

        // Obtener avatares de los profesores
        const profIds = [...new Set(clasesDocs.map(c => c.profesorId).filter(Boolean))];
        const profesoresDocs = await dbRol.collection("Personajes").find(
            { _id: { $in: profIds } },
            { projection: { _id: 1, avatarURL: 1, "perfil.avatarURL": 1 } }
        ).toArray();
        const profAvatarMap = new Map();
        for (const p of profesoresDocs) {
            profAvatarMap.set(String(p._id), p.perfil?.avatarURL || p.avatarURL || '');
        }

        // Enriquecer clases con metadata de usuario
        const clasesEnriquecidas = clasesDocs.map(c => {
            const inscritos = Array.isArray(c.inscritos) ? c.inscritos : [];
            const estaInscrito = inscritos.some(ins => String(ins.personajeId) === String(charDoc._id));
            const usuarioTieneInscrito = inscritos.some(ins => String(ins.userId) === String(discordID));
            const esMiClase = String(c.profesorId) === String(charDoc._id) || String(c.profesorUserId) === String(discordID);
            const profesorAvatar = c.profesorAvatarURL || profAvatarMap.get(String(c.profesorId)) || 'icons/home.png';
            const recompensas = c.recompensas || { gradoPuntos: 3, fragmentoEstelar: 1 };

            return {
                _id: String(c._id),
                titulo: c.titulo,
                descripcion: c.descripcion,
                tags: c.tags || [],
                salonId: c.salonId || null,
                salon: c.salon,
                inicioProgramado: c.inicioProgramado,
                finProgramado: c.finProgramado,
                duracionMinutos: Math.round((new Date(c.finProgramado) - new Date(c.inicioProgramado)) / 60000) || 60,
                cupo: c.cupo,
                estado: c.estado,
                oficial: !!c.oficial,
                profesorId: c.profesorId,
                profesorNombre: c.profesorNombre,
                profesorAvatarURL: profesorAvatar,
                recompensas: recompensas,
                totalInscritos: inscritos.length,
                estaInscrito,
                usuarioTieneInscrito,
                esMiClase,
                inscritos: esMiClase ? inscritos : inscritos.map(i => ({ personajeNombre: i.personajeNombre }))
            };
        });

        res.json({
            success: true,
            personaje: {
                _id: charDoc._id,
                nombre: charDoc.nombre || charDoc.name || charDoc.perfil?.Nombre || 'Sin nombre',
                avatarURL: charDoc.perfil?.avatarURL || charDoc.avatarURL || (req.session.user?.avatar ? `https://cdn.discordapp.com/avatars/${discordID}/${req.session.user.avatar}.png` : 'icons/home.png'),
                rol: rolTexto,
                esProfesor,
                estado: charDoc.estado || { Rol: rolTexto },
                grado: gradoCalculado,
                instituto: charDoc.instituto || { grado: 0, clases: [] }
            },
            clases: clasesEnriquecidas,
            salones: SALONES_INSTITUTO_DEFAULT,
            tagsDisponibles: TAGS_INSTITUTO_DEFAULT
        });
    } catch (error) {
        console.error("Error en GET /api/instituto/datos:", error);
        res.status(500).json({ error: "Error obteniendo datos del instituto" });
    }
});

// POST /api/instituto/clases/crear — Programar una nueva clase (Solo profesores)
app.post('/api/instituto/clases/crear', async (req, res) => {
    try {
        if (!req.session?.user) {
            return res.status(401).json({ error: 'No autorizado' });
        }
        const discordID = req.session.user.id;
        const { charDoc } = await obtenerPersonajeActivoUsuario(discordID);

        if (!charDoc) {
            return res.status(404).json({ error: 'No tienes un personaje activo' });
        }

        const rolRaw = charDoc.estado?.Rol ?? charDoc.perfil?.Rol ?? charDoc.Rol ?? charDoc.rol ?? '';
        const rolTexto = String(rolRaw).trim();
        const rolLower = rolTexto.toLowerCase();
        const esProfesor = rolLower.includes('profesor') || 
                           rolLower.includes('docente') || 
                           rolLower.includes('maestro') || 
                           rolLower.includes('catedratico');
        if (!esProfesor) {
            return res.status(403).json({ error: 'Solo los personajes con el rol "Docente" o "Profesor" pueden crear clases.' });
        }

        const { titulo, descripcion, tags, salon, inicioProgramado, finProgramado, cupo } = req.body;

        if (!titulo || !descripcion || !inicioProgramado || !finProgramado) {
            return res.status(400).json({ error: 'Todos los campos obligatorios deben completarse.' });
        }

        const fechaInicio = new Date(inicioProgramado);
        let fechaFin = new Date(finProgramado);
        const ahora = new Date();

        if (isNaN(fechaInicio.getTime()) || isNaN(fechaFin.getTime())) {
            return res.status(400).json({ error: 'Fechas de inicio o fin inválidas.' });
        }

        // Si la hora de fin es menor o igual a la de inicio, cruza la medianoche hacia el día siguiente
        if (fechaFin <= fechaInicio) {
            fechaFin = new Date(fechaFin.getTime() + 24 * 60 * 60 * 1000);
        }

        const duracionMinutosClase = Math.round((fechaFin - fechaInicio) / 60000);
        if (duracionMinutosClase < 15) {
            return res.status(400).json({ error: 'La clase debe durar al menos 15 minutos.' });
        }
        if (duracionMinutosClase > 180) {
            return res.status(400).json({ error: 'La duración máxima de una clase es de 3 horas (180 minutos).' });
        }

        // Regla: No más de 1 mes de anticipación
        const unMesMs = 31 * 24 * 60 * 60 * 1000;
        if (fechaInicio.getTime() - ahora.getTime() > unMesMs) {
            return res.status(400).json({ error: 'No se pueden programar clases con más de 1 mes de anticipación.' });
        }

        // Regla: Anticipación mínima de 1 hora (desactivada en debug para permitir cualquier hora libremente)

        const cupoNum = Math.max(10, Math.min(50, parseInt(cupo) || 20));

        const dbRol = clientdb.db(dbname || "Rol_db");
        const clasesCol = dbRol.collection("Clases");

        // Regla: Máximo 3 clases programadas a la vez por profesor
        const clasesActivasProfesor = await clasesCol.find({
            profesorId: charDoc._id,
            estado: 'programada'
        }).toArray();

        if (clasesActivasProfesor.length >= 3) {
            return res.status(400).json({ error: 'Has alcanzado el límite máximo de 3 clases programadas a la vez.' });
        }

        // Regla: Separación mínima de 1 hora entre clases del mismo profesor
        for (const c of clasesActivasProfesor) {
            const cStart = new Date(c.inicioProgramado).getTime();
            const cEnd = new Date(c.finProgramado).getTime();
            const newStart = fechaInicio.getTime();
            const newEnd = fechaFin.getTime();

            if (newStart < cEnd && newEnd > cStart) {
                return res.status(400).json({ error: 'Ya tienes otra clase programada que se solapa con este horario.' });
            }
        }

        const dbServer = clientdb.db(dbserverName || "Server_db");
        const configColl = dbServer.collection("config");
        const rolDoc = await configColl.findOne({ _id: "rol" });

        let salonesDisponibles = Array.isArray(rolDoc?.salonesDisponibles) ? [...rolDoc.salonesDisponibles] : [];
        if (!salonesDisponibles.length) {
            return res.status(400).json({ error: 'No hay salones disponibles en la Academia en este momento. Por favor espera a que se libere un salón.' });
        }

        // Elegir un salón disponible aleatoriamente
        const randomIndex = Math.floor(Math.random() * salonesDisponibles.length);
        const salonIdSeleccionado = String(salonesDisponibles[randomIndex]);

        // Mover a salonesOcupados y retirar de salonesDisponibles
        await configColl.updateOne(
            { _id: "rol" },
            {
                $pull: { salonesDisponibles: salonIdSeleccionado },
                $addToSet: { salonesOcupados: salonIdSeleccionado }
            }
        );

        // Obtener el nombre del salón mediante la ID de Discord
        let salonNombre = `Salón ${salonIdSeleccionado}`;
        if (client && client.channels) {
            try {
                const canal = client.channels.cache.get(salonIdSeleccionado) || await client.channels.fetch(salonIdSeleccionado).catch(() => null);
                if (canal && canal.name) {
                    salonNombre = canal.name;
                }
            } catch (e) {
                console.warn("No se pudo obtener el nombre del canal con client:", e.message);
            }
        }
        if (salonNombre === `Salón ${salonIdSeleccionado}` && entorno.token) {
            try {
                const resDiscord = await axios.get(`https://discord.com/api/v10/channels/${salonIdSeleccionado}`, {
                    headers: { Authorization: `Bot ${entorno.token}` }
                });
                if (resDiscord.data && resDiscord.data.name) {
                    salonNombre = resDiscord.data.name;
                }
            } catch (e) {
                // Mantener fallback
            }
        }

        const profAvatarURL = charDoc.perfil?.avatarURL || charDoc.avatarURL || (req.session.user?.avatar ? `https://cdn.discordapp.com/avatars/${discordID}/${req.session.user.avatar}.png` : 'icons/home.png');

        const nuevaClase = {
            _id: `clase_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            profesorId: charDoc._id,
            profesorNombre: charDoc.nombre || charDoc.name || charDoc.perfil?.Nombre || 'Docente',
            profesorAvatarURL: profAvatarURL,
            profesorUserId: String(discordID),
            titulo: String(titulo).trim(),
            descripcion: String(descripcion).trim(),
            tags: Array.isArray(tags) ? tags : [String(tags || 'Teoría Mágica')],
            salonId: salonIdSeleccionado,
            salon: salonNombre,
            inicioProgramado: fechaInicio.toISOString(),
            finProgramado: fechaFin.toISOString(),
            duracionMinutos: Math.round((fechaFin - fechaInicio) / 60000),
            cupo: cupoNum,
            estado: 'programada',
            asistenciaConfirmada: false,
            inicioReal: null,
            finReal: null,
            avisos: {
                mismoDia: false,
                profe30: false,
                profe1: false
            },
            oficial: false,
            saldoAlCrear: charDoc.economia?.Lumens ?? 0,
            discordRoleId: null,
            rolEliminado: false,
            recompensas: {
                gradoPuntos: 3,
                fragmentoEstelar: 1
            },
            inscritos: [],
            esperando: [],
            participacion: {},
            participacionProfesor: 0,
            createdAt: new Date().toISOString()
        };

        await clasesCol.insertOne(nuevaClase);

        // Actualizar en el documento del personaje
        await dbRol.collection("Personajes").updateOne(
            { _id: charDoc._id },
            { $push: { "instituto.clasesCreadas": nuevaClase._id } }
        );

        res.json({
            success: true,
            message: `¡Clase programada exitosamente en el tablón! Te tocó: ${salonNombre}`,
            clase: nuevaClase
        });
    } catch (error) {
        console.error("Error en POST /api/instituto/clases/crear:", error);
        res.status(500).json({ error: "Error programando la clase" });
    }
});

// POST /api/instituto/clases/:id/inscribir — Inscribir personaje a una clase
app.post('/api/instituto/clases/:id/inscribir', async (req, res) => {
    try {
        if (!req.session?.user) {
            return res.status(401).json({ error: 'No autorizado' });
        }
        const discordID = req.session.user.id;
        const claseId = req.params.id;
        const { charDoc } = await obtenerPersonajeActivoUsuario(discordID);

        if (!charDoc) {
            return res.status(404).json({ error: 'No tienes un personaje activo' });
        }

        const dbRol = clientdb.db(dbname || "Rol_db");
        const clasesCol = dbRol.collection("Clases");
        const clase = await clasesCol.findOne({ _id: String(claseId) });

        if (!clase) {
            return res.status(404).json({ error: 'La clase solicitada no existe.' });
        }

        if (clase.estado !== 'programada') {
            return res.status(400).json({ error: 'Esta clase ya no acepta inscripciones (no está en estado programada).' });
        }

        if (new Date(clase.inicioProgramado) <= new Date()) {
            return res.status(400).json({ error: 'Esta clase ya ha comenzado.' });
        }

        // No puede ser el profesor de la clase
        if (String(clase.profesorUserId) === String(discordID) || String(clase.profesorId) === String(charDoc._id)) {
            return res.status(400).json({ error: 'No puedes inscribirte a una clase impartida por ti mismo.' });
        }

        const inscritos = Array.isArray(clase.inscritos) ? clase.inscritos : [];

        // Regla esencial: solo se puede inscribir un personaje por usuario en la misma clase
        const yaTienePersonajeInscrito = inscritos.some(ins => String(ins.userId) === String(discordID));
        if (yaTienePersonajeInscrito) {
            return res.status(400).json({ error: 'Ya tienes un personaje inscrito en esta clase. Solo se permite inscribir un personaje por usuario.' });
        }

        // Verificar cupo
        if (inscritos.length >= clase.cupo) {
            return res.status(400).json({ error: 'El cupo de esta clase está completo.' });
        }

        const nuevoInscrito = {
            userId: String(discordID),
            personajeId: charDoc._id,
            personajeNombre: charDoc.nombre || charDoc.name || charDoc.perfil?.Nombre || 'Estudiante',
            fechaInscripcion: new Date().toISOString()
        };

        // 1. Añadir a inscritos en la colección Clases
        await clasesCol.updateOne(
            { _id: clase._id },
            { $push: { inscritos: nuevoInscrito } }
        );

        // Manejo del Rol temporal en Discord para los alumnos inscritos
        let targetRoleId = clase.discordRoleId;
        if (client) {
            try {
                let guild = null;
                if (clase.salonId) {
                    const canal = client.channels.cache.get(clase.salonId) || await client.channels.fetch(clase.salonId).catch(() => null);
                    if (canal) guild = canal.guild;
                }
                if (!guild) guild = client.guilds.cache.first();

                if (guild) {
                    if (!targetRoleId) {
                        const nombreRol = `[${clase.salon || 'Salón'}]-${clase.profesorUserId}`;
                        const createdRole = await guild.roles.create({
                            name: nombreRol,
                            color: '#a8c5ff',
                            reason: `Rol temporal de clase ${clase.titulo} (${clase._id})`
                        });
                        targetRoleId = createdRole.id;
                        await clasesCol.updateOne(
                            { _id: clase._id },
                            { $set: { discordRoleId: targetRoleId, rolEliminado: false } }
                        );
                    }
                    if (targetRoleId) {
                        const member = await guild.members.fetch(String(discordID)).catch(() => null);
                        if (member) {
                            await member.roles.add(targetRoleId).catch(err => console.warn('No se pudo asignar rol al alumno:', err.message));
                        }
                    }
                }
            } catch (errRole) {
                console.error('Error gestionando rol temporal en Discord para inscripción:', errRole.message);
            }
        }

        // 2. Guardar en el personaje activo: personajes.instituto.clases
        await dbRol.collection("Personajes").updateOne(
            { _id: charDoc._id },
            {
                $push: {
                    "instituto.clases": {
                        claseId: clase._id,
                        titulo: clase.titulo,
                        estado: 'inscrito',
                        fechaInscripcion: new Date().toISOString()
                    }
                }
            }
        );

        res.json({
            success: true,
            message: `¡${nuevoInscrito.personajeNombre} se ha inscrito con éxito a "${clase.titulo}"!`
        });
    } catch (error) {
        console.error("Error en POST /api/instituto/clases/:id/inscribir:", error);
        res.status(500).json({ error: "Error procesando la inscripción" });
    }
});

// POST /api/instituto/clases/:id/cancelar-inscripcion — Cancelar inscripción
app.post('/api/instituto/clases/:id/cancelar-inscripcion', async (req, res) => {
    try {
        if (!req.session?.user) {
            return res.status(401).json({ error: 'No autorizado' });
        }
        const discordID = req.session.user.id;
        const claseId = req.params.id;
        const { charDoc } = await obtenerPersonajeActivoUsuario(discordID);

        if (!charDoc) {
            return res.status(404).json({ error: 'No tienes un personaje activo' });
        }

        const dbRol = clientdb.db(dbname || "Rol_db");
        const clasesCol = dbRol.collection("Clases");
        const clase = await clasesCol.findOne({ _id: String(claseId) });

        if (!clase) {
            return res.status(404).json({ error: 'Clase no encontrada.' });
        }

        // Regla: Cancelar inscripción hasta 30 minutos antes del inicio sin sanción
        const diffMs = new Date(clase.inicioProgramado) - new Date();
        if (diffMs < 30 * 60 * 1000) {
            return res.status(400).json({
                error: 'No es posible cancelar la inscripción en los últimos 30 minutos previos al inicio de la clase.'
            });
        }

        // Quitar de Clases
        await clasesCol.updateOne(
            { _id: clase._id },
            { $pull: { inscritos: { userId: String(discordID) } } }
        );

        // Retirar rol temporal en Discord si existe
        if (clase.discordRoleId && client) {
            try {
                let guild = null;
                if (clase.salonId) {
                    const canal = client.channels.cache.get(clase.salonId) || await client.channels.fetch(clase.salonId).catch(() => null);
                    if (canal) guild = canal.guild;
                }
                if (!guild) guild = client.guilds.cache.first();
                if (guild) {
                    const member = await guild.members.fetch(String(discordID)).catch(() => null);
                    if (member) {
                        await member.roles.remove(clase.discordRoleId).catch(() => null);
                    }
                }
            } catch (errRem) {
                console.warn('Error retirando rol al cancelar inscripción:', errRem.message);
            }
        }

        // Quitar en Personajes
        await dbRol.collection("Personajes").updateOne(
            { _id: charDoc._id },
            { $pull: { "instituto.clases": { claseId: clase._id } } }
        );

        res.json({
            success: true,
            message: 'Inscripción cancelada correctamente sin sanción.'
        });
    } catch (error) {
        console.error("Error en cancelar inscripción:", error);
        res.status(500).json({ error: "Error cancelando la inscripción" });
    }
});

// POST /api/instituto/clases/:id/cancelar-profesor — Cancelar clase por parte del profesor
app.post('/api/instituto/clases/:id/cancelar-profesor', async (req, res) => {
    try {
        if (!req.session?.user) {
            return res.status(401).json({ error: 'No autorizado' });
        }
        const discordID = req.session.user.id;
        const claseId = req.params.id;
        const { charDoc } = await obtenerPersonajeActivoUsuario(discordID);

        const dbRol = clientdb.db(dbname || "Rol_db");
        const clasesCol = dbRol.collection("Clases");
        const clase = await clasesCol.findOne({ _id: String(claseId) });

        if (!clase) {
            return res.status(404).json({ error: 'Clase no encontrada.' });
        }

        if (String(clase.profesorUserId) !== String(discordID) && String(clase.profesorId) !== String(charDoc?._id)) {
            return res.status(403).json({ error: 'No tienes permiso para cancelar esta clase.' });
        }

        await clasesCol.updateOne(
            { _id: clase._id },
            { $set: { estado: 'cancelada', canceladaEn: new Date().toISOString() } }
        );

        // Eliminar rol temporal en Discord (una sola llamada al API)
        if (clase.discordRoleId) {
            let eliminado = false;
            if (client) {
                try {
                    let guild = null;
                    if (clase.salonId) {
                        const canal = client.channels.cache.get(clase.salonId) || await client.channels.fetch(clase.salonId).catch(() => null);
                        if (canal) guild = canal.guild;
                    }
                    if (!guild) guild = client.guilds.cache.first();
                    if (guild) {
                        await guild.roles.delete(clase.discordRoleId, `Clase cancelada por el profesor (${clase._id})`).catch(err => {
                            if (err.code === 10011) return null;
                            throw err;
                        });
                        eliminado = true;
                    }
                } catch (errDelRole) {
                    console.error('Error eliminando rol al cancelar clase:', errDelRole.message);
                }
            }
            await clasesCol.updateOne(
                { _id: clase._id },
                { $set: { rolEliminado: eliminado } }
            );
        }

        // Liberar el salón para que vuelva a estar disponible
        if (clase.salonId) {
            try {
                const dbServer = clientdb.db(dbserverName || "Server_db");
                const configColl = dbServer.collection("config");
                await configColl.updateOne(
                    { _id: "rol" },
                    {
                        $pull: { salonesOcupados: clase.salonId },
                        $addToSet: { salonesDisponibles: clase.salonId }
                    }
                );
            } catch (errSalon) {
                console.error("Error liberando salón en cancelación:", errSalon);
            }
        }

        // Si habia mensaje de aviso en MD al docente, actualizarlo para reflejar la cancelacion
        if (clase.docenteMensajeId && client) {
            try {
                const docenteUser = client.users.cache.get(clase.profesorUserId) || await client.users.fetch(clase.profesorUserId).catch(() => null);
                if (docenteUser) {
                    const dm = docenteUser.dmChannel || await docenteUser.createDM();
                    const msg = await dm.messages.fetch(clase.docenteMensajeId).catch(() => null);
                    if (msg) {
                        await msg.edit({
                            content: `🚫 **Clase cancelada:** Has cancelado la clase **${clase.titulo || ""}.**`,
                            components: []
                        }).catch(() => null);
                    }
                }
            } catch (errDmCancel) {}
        }

        res.json({
            success: true,
            message: 'La clase ha sido cancelada y el salón ha sido liberado.'
        });
    } catch (error) {
        console.error("Error cancelando clase:", error);
        res.status(500).json({ error: "Error cancelando la clase" });
    }
});

clientdb.iniciarServidorWeb = () => {
    sessionMiddleware = session({
        secret: entorno.variable("SESSION_SECRET", 'nixworld_secret_temp'),
        resave: false,
        saveUninitialized: false,
        rolling: true,
        store: MongoStore.create({
            client: clientdb,
            dbName: dbserverName,
            ttl: 7 * 24 * 60 * 60 // 7 días en segundos
        }),
        cookie: {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: 7 * 24 * 60 * 60 * 1000 // 7 días en ms
        }
    });

    // Devuelve una promesa para que el arranque sepa cuándo el puerto está abierto (o si falló)
    return new Promise((resolve, reject) => {
        app.listen(port, (error) => error ? reject(error) : resolve(port));
    });
};

function setDiscordClient(discordClient) {
    client = discordClient;
}

clientdb.setDiscordClient = setDiscordClient;

module.exports = clientdb;