// functions/Mascotas/vista.js
// Paneles de mascotas y huevos (Components V2). Solo construyen JSON: los datos los trae ./pantallas.js.
//
// customId de los botones: mascotas-{userId}--{accion}-{...}-{origen}
//   El characterId va vacío a propósito: el router resuelve el personaje ACTIVO de quien pulsa.
//   origen: "p" → el panel vive dentro de /rol perfil (lleva la fila de navegación del perfil)
//           "e" → mensaje efímero propio (se abrió desde el inventario)

const { crearCustomId } = require("../../utils/constructores/customId")
const config = require("../../config")
const C = require("../../config/configPets")
const entorno = require("../../config/entorno")
const N = require("./nucleo")

const texto = (content) => ({ type: 10, content })
const divisor = () => ({ type: 14, divider: true, spacing: 1 })
const fila = (...components) => ({ type: 1, components })
const boton = (label, custom_id, { style = 2, emoji = null, disabled = false } = {}) => ({
    type: 2, style, label, custom_id, disabled, ...(emoji ? { emoji } : {}),
})
const seccion = (contenido, accessory) => ({ type: 9, components: [texto(contenido)], accessory })
const miniatura = (url) => ({ type: 11, media: { url }, description: null, spoiler: false })

const idBoton = (userId, ...extras) => crearCustomId({ action: "mascotas", userId, characterId: "", extras })
const emojiTexto = (e) => (!e ? "" : e.id ? `<${e.animated ? "a" : ""}:${e.name}:${e.id}>` : e.name)
const nombreDe = (character) => character?.perfil?.Nombre || character?.Nombre || "tu personaje"
const rarezaTexto = (rareza) => (C.RAREZAS[rareza] ? `${C.RAREZAS[rareza].etiqueta} ${C.RAREZAS[rareza].estrellas}` : (rareza || "Desconocida"))

/** Fila de navegación del perfil con "Mascotas" marcado (solo cuando el panel vive en /rol perfil). */
function navegacion(userId, character, origen) {
    if (origen !== "p") return []
    const { filaNavegacionPerfil } = require("../../data/UI_ComponentsV2/menuAlma")
    return [filaNavegacionPerfil(userId, character._id, "mascota")]
}

// AIBO = sistema de mascotas; la versión se edita en el dashboard (Configuración → Versión AIBO)
const emojisApp = require("../../utils/emojisApp")
/** Emoji del botón: el de la aplicación del bot con ese nombre (C.EMOJIS) o, si no lo tiene, el estándar. */
const emojiBoton = (clave, estandar) => emojisApp.obtener(C.EMOJIS[clave]) || estandar
const emojiAibo = () => emojisApp.texto(C.EMOJIS.aibo) || C.EMOJI_AIBO_ESTANDAR
/** Pie de AIBO para todo el sistema de mascotas. `actualizado` solo en los paneles que se pueden refrescar. */
const textoPie = ({ actualizado = false } = {}) =>
    `-# ${emojiAibo()} AIBO | Versión: ${config.versionAIBO}` +
    (actualizado ? ` | Actualizado: <t:${Math.floor(Date.now() / 1000)}:R>` : "")
const pie = (opciones) => texto(textoPie(opciones))

// ─── Barras ──────────────────────────────────────────────────────────────────

/**
 * Barra de emojis (necesidades de la mascota y cuidados del huevo): «` 80%` | ▕████░░▏».
 * Cada bot usa su juego de emojis de aplicación (C.BARRAS.EMOJIS[navi|shuciika]).
 * @param {number} pct - 0 a 100
 * @param {string} [juego] - entorno cuyos emojis se usan (por defecto, el del bot que corre)
 */
function barra(pct, juego = entorno.nombre) {
    const e = C.BARRAS.EMOJIS[juego] || C.BARRAS.EMOJIS.navi
    const total = C.BARRAS.SEGMENTOS
    const valor = Math.max(0, Math.min(100, Number(pct) || 0))
    const llenas = Math.round((valor / 100) * total)
    const inicio = valor > 1 ? e.llenoInicio : e.vacioInicio
    const fin = valor >= 98 ? e.llenoFin : e.vacioFin
    const medio = e.llenoMedio.repeat(llenas) + e.vacioMedio.repeat(total - llenas)
    return `**\`${String(Math.round(valor)).padStart(3, " ")}%\`** | ${inicio}${medio}${fin}`
}

// ─── Panel de mascota ────────────────────────────────────────────────────────

/**
 * @param {Object} p
 * @param {string} p.userId - quien mira el panel (dueño de los botones)
 * @param {Object} p.character - personaje dueño de las mascotas
 * @param {Object} p.pet - mascota activa, ya puesta al día
 * @param {Object[]} p.mascotas - todas las mascotas del personaje
 * @param {Object[]} p.huevos - huevos en crianza
 * @param {boolean} p.puedeCuidar - false si mira el panel de otro personaje (solo lectura)
 * @param {string|null} [p.aviso]
 * @param {"p"|"e"} [p.origen]
 * @param {string|null} [p.animacion] - URL del GIF que toca (functions/Mascotas/animaciones.js)
 */
function panelMascota({ userId, character, pet, mascotas, huevos, puedeCuidar, aviso = null, origen = "p", animacion = null }) {
    const dormida = N.estaDormida(pet)
    const estados = N.estadosActivos(pet)
    const componentes = []
    if (aviso) componentes.push(texto(aviso), divisor())

    const cabecera =
        `# **${pet.Nombre}** ${emojiTexto(pet.emoji)}\n` +
        `-# *Nivel:* ${pet.lv ?? 1} [${pet.etapa}]\n` +
        `-# *Experiencia:* ${pet.xp ?? 0}/${pet.xpRq ?? C.PROGRESION.XP_BASE_NIVEL}\n` +
        `-# *Personalidad:* ${pet.personalidad || "Sin determinar"}\n` +
        `-# *Tipo:* ${pet.tipo || "Desconocido"} · ${rarezaTexto(pet.rareza)}`
    // Diseño del sistema antiguo: la mascota (su GIF, o la imagen fija) va de miniatura junto al nombre
    componentes.push(seccion(cabecera, miniatura(animacion || pet.avatarURL || C.IMAGENES.MASCOTA)), divisor())

    const NOMBRES = { hambre: "Hambre", higiene: "Higiene", felicidad: "Felicidad", energia: "Energía" }
    for (const [accion, cfg] of Object.entries(C.ACCIONES_MASCOTA)) {
        const esDormir = accion === "dormir"
        const etiqueta = esDormir && dormida ? "Despertar" : cfg.etiqueta
        componentes.push(seccion(
            `${barra(N.porcentajeDe(pet, cfg.stat))} ${NOMBRES[cfg.stat]}`,
            boton(etiqueta, idBoton(userId, "cuidar", pet._id, accion, origen), {
                emoji: emojiBoton(accion, cfg.emoji),
                // Dormida solo se la puede despertar
                disabled: !puedeCuidar || (dormida && !esDormir),
            })
        ))
    }

    const listaEstados = estados.length
        ? "\n" + estados.map(e => `- -# ${e.nombre}${e.desde ? ` <t:${e.desde}:R>` : ""} · ${e.descripcion}`).join("\n")
        : "Ninguno"
    componentes.push(
        divisor(),
        texto(
            `**${pet.nacimiento ? "Nació" : "Adoptada"}:** <t:${pet.adoptada}:R>\n` +
            `-# **Días de cuidado:** ${pet.diasCuidado ?? 0}\n` +
            `-# **Estados:** ${listaEstados}`
        ),
        divisor()
    )

    if (mascotas.length > 1) {
        componentes.push(fila({
            type: 3,
            custom_id: crearCustomId({ action: "pets", userId, characterId: "", extras: ["activar", origen] }),
            placeholder: "Cambia de mascota activa",
            min_values: 1,
            max_values: 1,
            disabled: !puedeCuidar,
            options: mascotas.slice(0, 25).map(m => ({
                label: `${m.Nombre} [lv: ${m.lv ?? 1}]`.slice(0, 100),
                description: `${m.tipo || "Mascota"} | ${m.etapa}`.slice(0, 100),
                value: String(m._id),
                default: String(m._id) === String(pet._id),
                ...(m.emoji?.name ? { emoji: m.emoji.id ? { name: m.emoji.name, id: m.emoji.id } : { name: m.emoji.name } } : {}),
            })),
        }))
    }

    if (puedeCuidar) {
        componentes.push(fila(
            boton(`Nido (${huevos.length})`, idBoton(userId, "huevos", origen), { emoji: { name: "🥚" } }),
            boton("Renombrar", idBoton(userId, "renombrar", pet._id, origen), { emoji: { name: "✏️" } }),
            boton("Actualizar", idBoton(userId, "ver", origen), { emoji: { name: "🔄" } }),
        ))
    } else {
        componentes.push(texto("-# *Solo su cuidador puede atenderla, y con este personaje activo.*"))
    }
    componentes.push(divisor(), pie({ actualizado: true }))

    return [{ type: 17, accent_color: 15703927, spoiler: false, components: componentes }, ...navegacion(userId, character, origen)]
}

/** Panel cuando el personaje todavía no tiene ninguna mascota. */
function panelSinMascotas({ userId, character, huevos, puedeCuidar, aviso = null, origen = "p" }) {
    const componentes = []
    if (aviso) componentes.push(texto(aviso), divisor())
    componentes.push(texto(
        `# Mascotas de ${nombreDe(character)}\n` +
        (huevos.length && puedeCuidar
            ? "Todavía no ha nacido ninguna, pero hay un huevo esperando 〒▽〒"
            : "Aún no hay ninguna mascota por aquí... 〒▽〒") +
        (puedeCuidar ? "\n-# Consigue un **huevo** y úsalo desde `/rol inventario` para empezar a criarlo." : "")
    ))
    if (puedeCuidar) {
        componentes.push(divisor(), fila(
            boton(`Nido (${huevos.length})`, idBoton(userId, "huevos", origen), { emoji: { name: "🥚" }, style: huevos.length ? 1 : 2 }),
            boton("Actualizar", idBoton(userId, "ver", origen), { emoji: { name: "🔄" } }),
        ))
    }
    componentes.push(divisor(), pie({ actualizado: true }))
    return [{ type: 17, accent_color: 15703927, spoiler: false, components: componentes }, ...navegacion(userId, character, origen)]
}

// ─── Panel de huevos ─────────────────────────────────────────────────────────

function bloqueHuevo({ userId, doc, origen, ahora, tieneIncubadora, incubadoraOcupada, tieneAlma }) {
    const h = doc.huevo
    const nombre = h.objeto?.Nombre || doc.Nombre
    const eclosion = Math.floor(h.eclosionEn / 1000)
    const componentes = [divisor()]

    if (h.incubadora) {
        componentes.push(
            texto(
                `### ${nombre} · 🏠 En la incubadora\n` +
                `-# Eclosiona <t:${eclosion}:R> (<t:${eclosion}:f>)\n` +
                "-# La incubadora lo cuida por ti: no necesita nada más."
            ),
            fila(boton("Sacar de la incubadora", idBoton(userId, "incubar", doc._id, "sacar", origen), { emoji: { name: "🤲" }, disabled: !tieneAlma }))
        )
        return componentes
    }

    const barras = N.barrasEn(h, ahora)
    const estado = N.estadoTotal(h, ahora)
    const restantes = N.interaccionesRestantes(h, ahora)
    const rotura = N.momentoRotura(h)
    const peligro = rotura < h.eclosionEn
    const lineas = [
        `### ${nombre} · 🤲 A tu cuidado`,
        `-# Eclosiona <t:${eclosion}:R> (<t:${eclosion}:f>)`,
        `**Estado:** ${barra(estado)}`,
        `-# Se rompe si baja al ${C.HUEVO.ESTADO_ROTURA}%`,
        `-# **Cuidados de hoy:** ${C.HUEVO.MAX_INTERACCIONES_DIA - restantes}/${C.HUEVO.MAX_INTERACCIONES_DIA}` +
        (h.reducidoMs ? ` · **Sobrecuidado:** −${N.formatoDuracion(h.reducidoMs)}` : ""),
    ]
    if (peligro) lineas.push(`-# ⚠️ Si nadie lo cuida se romperá <t:${Math.floor(rotura / 1000)}:R>`)
    componentes.push(texto(lineas.join("\n")))

    for (const clave of N.CLAVES_CUIDADO) {
        const cfg = C.HUEVO.CUIDADOS[clave]
        const llena = barras[clave] >= C.HUEVO.BARRA_LLENA_DESDE
        // Con la barra llena el cuidado es sobrecuidado: acorta la eclosión mientras quede margen
        const sinEfecto = llena && N.reduccionDisponible(h) <= 0
        componentes.push(seccion(
            `${barra(barras[clave])} ${cfg.emoji} ${clave === "carino" ? "Cariño" : clave[0].toUpperCase() + clave.slice(1)}`,
            // Barra llena: el botón en verde indica que el cuidado extra adelanta el nacimiento
            boton(cfg.etiqueta, idBoton(userId, "huevo", doc._id, clave, origen), {
                emoji: emojiBoton(`huevo_${clave}`, { name: cfg.emoji }),
                style: llena ? 3 : 2,
                disabled: restantes <= 0 || sinEfecto || !tieneAlma,
            })
        ))
    }

    componentes.push(fila(boton("Meter en la incubadora", idBoton(userId, "incubar", doc._id, "meter", origen), {
        emoji: { name: "🏠" }, disabled: !tieneIncubadora || incubadoraOcupada,
    })))
    return componentes
}

/**
 * @param {Object} p
 * @param {Object[]} p.huevos - huevos en crianza (ya resueltos)
 * @param {number|null} p.energia - energía actual del personaje, o null si no ha despertado
 * @param {number} p.maxEnergia
 * @param {boolean} p.tieneIncubadora
 */
function panelHuevos({ userId, character, huevos, energia, maxEnergia, tieneIncubadora, aviso = null, origen = "p", ahora = Date.now(), azar = Math.random }) {
    const tieneAlma = energia !== null
    const incubadoraOcupada = huevos.some(h => h.huevo.incubadora)
    const componentes = []
    if (aviso) componentes.push(texto(aviso), divisor())

    const titulo = (
        `# 🥚 Nido de ${nombreDe(character)}\n` +
        (tieneAlma
            ? `-# **Energía:** \`${energia}/${maxEnergia}⚡\` · cada cuidado cuesta \`${C.HUEVO.COSTO_ENERGIA}⚡\``
            : "-# Tu personaje aún no despierta su alma: sin energía solo puede criar huevos en una incubadora.") +
        `\n-# **Incubadora:** ${!tieneIncubadora ? "no tienes" : incubadoraOcupada ? "ocupada" : "libre"}`
    )
    // Mientras hay huevos incubándose el título lleva una miniatura al azar
    const imagenes = C.IMAGENES.NIDO || []
    componentes.push(huevos.length && imagenes.length
        ? seccion(titulo, miniatura(imagenes[Math.floor(azar() * imagenes.length)]))
        : texto(titulo))

    if (!huevos.length) {
        componentes.push(divisor(), texto(
            "No tienes ningún huevo en crianza.\n-# Usa un **huevo** desde `/rol inventario` → **Usar item** para empezar."
        ))
    }
    for (const doc of huevos) {
        componentes.push(...bloqueHuevo({ userId, doc, origen, ahora, tieneIncubadora, incubadoraOcupada, tieneAlma }))
    }

    if (huevos.some(h => !h.huevo.incubadora)) {
        componentes.push(texto(
            `-# Limpia, acaricia y calienta el huevo para que no baje su estado. Si el botón está en verde, la barra ya está llena: cuidarlo de más adelanta un poco el nacimiento.`
        ))
    }
    componentes.push(divisor(), fila(
        boton("Mascotas", idBoton(userId, "ver", origen), { emoji: { name: "🐾" } }),
        boton("Actualizar", idBoton(userId, "huevos", origen), { emoji: { name: "🔄" } }),
    ), divisor(), pie({ actualizado: true }))

    return [{ type: 17, accent_color: 16771770, spoiler: false, components: componentes }, ...navegacion(userId, character, origen)]
}

/**
 * Pregunta cómo criar un huevo recién usado desde el inventario.
 * @param {Object} p
 * @param {Object} p.def - definición del objeto huevo
 * @param {{ manual: { ok: boolean, motivo?: string }, incubadora: { ok: boolean, motivo?: string } }} p.opciones
 * @param {string|null} [p.especieId] - huevo administrador: especie elegida en el selector
 */
function panelNuevoHuevo({ userId, def, opciones, especieId = null }) {
    const horas = N.horasEclosion(def)
    const duracion = N.formatoDuracion(horas * N.HORA)
    const duracionIncubadora = N.formatoDuracion(horas * N.HORA * C.HUEVO.INCUBADORA_MULTIPLICADOR)
    const region = `[${def.Region}]`   // los corchetes protegen el guion de la región en el customId

    // Huevo administrador: primero se elige la especie; sin ella no se puede empezar
    const admin = N.esHuevoAdmin(def)
    const especie = admin ? C.ESPECIES[especieId] || null : null
    const extraEspecie = especie ? [especie.id] : []
    const bloquear = admin && !especie
    const selectorEspecie = admin ? [
        texto(especie
            ? `**Nacerá:** ${especie.tipo} ${emojiTexto(especie.emoji)} · ${rarezaTexto(especie.rareza)}`
            : "**Huevo administrador:** elige qué mascota nacerá.\n-# 🎞️ = ya tiene animaciones."),
        fila({
            type: 3,
            custom_id: crearCustomId({ action: "pets", userId, characterId: "", extras: ["especie", region, def.ID] }),
            placeholder: "Elige la especie",
            min_values: 1,
            max_values: 1,
            options: Object.values(C.ESPECIES).slice(0, 25).map(e => ({
                label: `${e.tipo}${e.animaciones ? " 🎞️" : ""}`.slice(0, 100),
                description: rarezaTexto(e.rareza).slice(0, 100),
                value: e.id,
                default: e.id === especie?.id,
                ...(e.emoji?.name ? { emoji: e.emoji.id ? { name: e.emoji.name, id: e.emoji.id } : { name: e.emoji.name } } : {}),
            })),
        }),
        divisor(),
    ] : []

    // Por qué no se puede criar a mano (la incubadora tiene su propia línea)
    const motivoManual = !opciones.manual.ok && MENSAJES[opciones.manual.motivo] ? `\n-# ${MENSAJES[opciones.manual.motivo]}` : ""
    const n = Number(opciones.incubadoras) || 0
    const lineaIncubadora = "-# " + (opciones.incubadora.motivo === "limite_mascotas" ? MENSAJES.limite_mascotas
        : !n ? "No tienes incubadora"
            : `Tienes ${n} ${n === 1 ? "incubadora" : "incubadoras"} en tu inventario` +
            (opciones.incubadora.motivo === "incubadora_ocupada" ? " · ocupada con otro huevo" : ""))

    return [{
        type: 17,
        accent_color: null,
        spoiler: false,
        components: [
            {
                type: 9,
                accessory: miniatura(C.IMAGENES.PREPARANDO),
                components: [texto("# Preparando Cuidado..."), texto(`-# Huevo Seleccionado: \`${def.Nombre}\``)],
            },
            divisor(),
            ...selectorEspecie,
            texto("## Selecciona tu crianza"),
            seccion(
                `- **Cuidarlo tú**\n-# Tiempo de eclosión: ${duracion}\n` +
                `-# Límpialo, acarícialo y caliéntalo (\`${C.HUEVO.COSTO_ENERGIA}⚡\` cada vez, máx. ${C.HUEVO.MAX_INTERACCIONES_DIA} al día). ` +
                `Si su estado baja al ${C.HUEVO.ESTADO_ROTURA}% se rompe; cuidarlo de más acorta la espera.${motivoManual}`,
                boton("Cuidarlo yo", idBoton(userId, "nuevo", region, def.ID, "manual", ...extraEspecie), { emoji: { name: "🤲" }, disabled: bloquear || !opciones.manual.ok }),
            ),
            {
                type: 9,
                accessory: boton("Usar incubadora", idBoton(userId, "nuevo", region, def.ID, "incubadora", ...extraEspecie), { emoji: { name: "🏠" }, disabled: bloquear || !opciones.incubadora.ok }),
                components: [
                    texto(`- **Meter en incubadora**\n-# Tiempo de eclosión: ${duracionIncubadora}\n` +
                        `-# Lo cuida por ti: sin energía ni riesgo de romperse, pero tarda un ${Math.round((C.HUEVO.INCUBADORA_MULTIPLICADOR - 1) * 100)}% más.`),
                    texto(lineaIncubadora),
                ],
            },
            divisor(),
            pie(),
        ],
    }]
}

// ─── Avisos ──────────────────────────────────────────────────────────────────

function tarjeta({ titulo, cuerpo, imagen, gif, extra = [] }) {
    gif = gif || C.IMAGENES.CAMBIO
    return [{
        type: 17,
        accent_color: null,
        spoiler: false,
        components: [
            seccion(`# ${titulo}\n${cuerpo}`, miniatura(imagen || C.IMAGENES.MASCOTA)),
            divisor(),
            { type: 12, items: [{ media: { url: gif }, description: null, spoiler: false }] },
            divisor(),
            ...extra,
            pie(),
        ],
    }]
}

/** Mensaje de subida de nivel o de etapa. */
function mensajeCambio({ pet, subioNivel, subioEtapa, animacion = null }) {
    const partes = []
    if (subioNivel) partes.push(`ha subido al nivel **${pet.lv}**`)
    if (subioEtapa) partes.push(`ha trascendido de su antigua forma y ha entrado en la etapa de **${pet.etapa}**`)
    return tarjeta({
        titulo: "¡Tu mascota ha tenido un cambio!",
        cuerpo:
            `${subioEtapa ? "Una nueva etapa florece bajo la mirada de las estrellas..." : "Un nuevo resplandor envuelve a tu mascota..."}\n` +
            `-# ¡Felicidades, cuidador! **${pet.Nombre}** ${partes.join(" y ")}.\n` +
            (subioEtapa
                ? "-# *Sigan caminando juntos, pues aún quedan muchos secretos por descubrir...*"
                : "-# *Los sabios dicen que el crecimiento es una danza entre el tiempo, el alma y el amor.*"),
        imagen: pet.avatarURL,
        gif: animacion,
    })
}

/** Mensaje de nacimiento de una mascota. */
/**
 * Tarjeta de nacimiento. Con `userId` lleva el botón para ponerle nombre (se ofrece una sola vez: la
 * tarjeta solo sale al nacer; si se cierra sin nombrarla, se cambia luego con «Renombrar»).
 * @param {Object} [o]
 * @param {string} [o.userId] - dueño: muestra el botón de nombre
 * @param {boolean} [o.nombrado] - ya le puso nombre desde esta tarjeta
 */
function mensajeNacimiento(pet, animacion = null, { userId = null, nombrado = false } = {}) {
    const huevo = pet.nacimiento?.huevo?.Nombre || "huevo"
    const lineas = [
        `De tu **${huevo}** ha nacido **${pet.tipo}** ${emojiTexto(pet.emoji)}`,
        ...(nombrado ? [`A partir de hoy se llama **${pet.Nombre}**.`] : []),
        `-# *Rareza:* ${rarezaTexto(pet.rareza)}`,
        "-# *Te mira por primera vez. A partir de hoy, su mundo eres tú.*",
    ]
    if (pet.nacimiento?.paquete) lineas.push("", "`[📦]` La **AIBO** te envió un paquete de cuidados para tu primera mascota. Recógelo en `/rol buzon`.")

    const extra = []
    if (userId && !nombrado) {
        extra.push(
            texto("### ¿Cómo se va a llamar?\n-# Si cierras este mensaje sin elegir, podrás nombrarlo después con **Renombrar** en su panel."),
            fila(boton("Ponerle nombre", idBoton(userId, "bautizar", pet._id), { style: 1, emoji: { name: "✏️" } })),
            divisor(),
        )
    }
    return tarjeta({ titulo: "¡El cascarón se ha roto!", cuerpo: lineas.join("\n"), imagen: pet.avatarURL, gif: animacion, extra })
}

const MENSAJES = {
    accion_invalida: "Interacción de mascota no válida (´･ω･`)?",
    mascota_no_encontrada: "No encontré esa mascota entre las de tu personaje activo 〒▽〒",
    huevo_no_encontrado: "Ese huevo ya no está en crianza con tu personaje activo 〒▽〒",
    lleno: "Tu mascota no necesita más de eso ＞﹏＜",
    dormida: "Shh... está durmiendo. Despiértala primero (｡-ω-)zzz",
    nombre_invalido: "Ese nombre no es válido: usa al menos 2 letras, sin símbolos raros (╥﹏╥)",
    no_es_huevo: "Ese objeto no es un huevo (´･ω･`)?",
    especie_invalida: "Elige primero qué especie nacerá del huevo administrador.",
    sin_huevo: "Ya no tienes ese huevo en tu inventario (╥﹏╥)",
    sin_alma: "Tu personaje necesita despertar su alma para tener energía con la que cuidar un huevo. Mientras tanto, usa una incubadora.",
    sin_incubadora: "No tienes una incubadora en tu inventario.",
    incubadora_ocupada: "Tu incubadora ya está ocupada con otro huevo.",
    limite_manual: `Ya estás cuidando ${C.HUEVO.MAX_SIN_INCUBADORA === 1 ? "un huevo" : `${C.HUEVO.MAX_SIN_INCUBADORA} huevos`} a mano: espera a que nazca o usa la incubadora.`,
    limite_mascotas: `Tu personaje ya tiene el máximo de compañeros (${C.LIMITES.MAX_MASCOTAS}).`,
    limite_diario: `Ya lo cuidaste ${C.HUEVO.MAX_INTERACCIONES_DIA} veces hoy. Déjalo descansar hasta mañana (｡-ω-)`,
    sobrecuidado_tope: "Esa barra ya está llena y el huevo no puede nacer más rápido de lo que ya va ＞﹏＜",
    en_incubadora: "La incubadora ya lo cuida por ti: no necesita nada más.",
    ya_en_incubadora: "Ese huevo ya está en la incubadora.",
    no_en_incubadora: "Ese huevo no está en la incubadora.",
    error: "Ha ocurrido un error con tu mascota (╥﹏╥) Inténtalo de nuevo.",
}

/** Texto para el jugador de un resultado fallido del servicio, con el pie de AIBO. */
function mensajeDe(r) {
    return `${textoMensaje(r)}\n${textoPie()}`
}

function textoMensaje(r) {
    if (r.motivo === "sin_objeto") {
        const nombre = r.objeto?.Nombre ? `**${r.objeto.Nombre}**` : `**${r.cfg?.nombre || "ese objeto"}**`
        return r.cfg?.consume === false
            ? `Necesitas una ${nombre} para eso =.=\n-# ¿Por qué no pasas por la tienda?`
            : `No te queda ${nombre} para tu mascota =.=\n-# ¿Por qué no pasas por la tienda?`
    }
    if (r.motivo === "sin_energia") return `No te queda energía para cuidarlo (tienes \`${r.energia ?? 0}⚡\`) (╥﹏╥)`
    return MENSAJES[r.motivo] || MENSAJES.error
}

module.exports = {
    panelMascota, panelSinMascotas, panelHuevos, panelNuevoHuevo,
    mensajeCambio, mensajeNacimiento, mensajeDe, barra, rarezaTexto, emojiTexto,
}
