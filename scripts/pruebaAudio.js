// scripts/pruebaAudio.js
// Prueba de los previews de audio de Discord (embed type "audio", reproductor en línea)
// y de cómo se ve el audio dentro de Components V2.
//
// Manda varias variantes al canal indicado (una por mensaje, si una falla las demás siguen),
// espera a que Discord genere los previews y reporta qué embeds/adjuntos quedaron en cada una.
// Usa el token del entorno actual (config/entorno.js); no necesita que el bot esté encendido.
//
// Uso: node scripts/pruebaAudio.js <canalId> [urlAudio] [--archivo ruta]... [--solo A,C,E]
//      urlAudio:  enlace directo a un .mp3/.ogg/.wav público (por defecto, una muestra de SoundHelix)
//      --archivo: audio local para las variantes con adjunto (C y E); se puede repetir.
//                 Sin --archivo se usa un tono .wav de 2 s generado en memoria.
//      --solo:    letras de las variantes a mandar (por defecto, todas)
const fs = require("fs")
const path = require("path")
const { REST, Routes } = require("discord.js")
const entorno = require("../config/entorno")

const argv = process.argv.slice(2)
const archivosArg = [], sueltos = []
let solo = null
for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--archivo") archivosArg.push(argv[++i])
    else if (argv[i] === "--solo") solo = String(argv[++i] || "").toUpperCase().split(",").map(s => s.trim())
    else sueltos.push(argv[i])
}
const [canalId, urlAudio = "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3"] = sueltos
if (!/^\d{17,20}$/.test(canalId || "")) {
    console.error("Uso: node scripts/pruebaAudio.js <canalId> [urlAudio] [--archivo ruta]... [--solo A,C,E]")
    process.exit(1)
}

const TIPOS = { ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".flac": "audio/flac", ".opus": "audio/ogg" }

const V2 = 1 << 15          // IS_COMPONENTS_V2
const T = { TEXTO: 10, GALERIA: 12, ARCHIVO: 13, SEPARADOR: 14, CONTENEDOR: 17 }
const rest = new REST({ version: "10" }).setToken(entorno.token)
const espera = ms => new Promise(r => setTimeout(r, ms))

/** WAV de 2 s (tono de 440 Hz, mono 16 bits) generado en memoria, para la prueba con adjunto. */
function tonoWav(segundos = 2, hz = 440, muestreo = 22050) {
    const n = segundos * muestreo
    const buf = Buffer.alloc(44 + n * 2)
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8)
    buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
    buf.writeUInt32LE(muestreo, 24); buf.writeUInt32LE(muestreo * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
    buf.write("data", 36); buf.writeUInt32LE(n * 2, 40)
    for (let i = 0; i < n; i++) {
        const env = Math.min(1, i / 500, (n - i) / 500)   // sin chasquidos al inicio/fin
        buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / muestreo) * 9000 * env), 44 + i * 2)
    }
    return buf
}

const texto = content => ({ type: T.TEXTO, content })

const variantes = [
    {
        nombre: "A · Clásico: enlace en content",
        body: { content: `**[Prueba audio A]** Enlace directo en content:\n${urlAudio}` },
    },
    {
        nombre: "B · V2: enlace dentro de un Text Display",
        body: {
            flags: V2,
            components: [{
                type: T.CONTENEDOR, accent_color: 0x5865F2, components: [
                    texto(`**[Prueba audio B]** Enlace dentro de Components V2:\n${urlAudio}`),
                ],
            }],
        },
    },
    {
        nombre: "D · V2: enlace de audio en una Media Gallery",
        body: {
            flags: V2,
            components: [{
                type: T.CONTENEDOR, accent_color: 0xFEE75C, components: [
                    texto("**[Prueba audio D]** Enlace de audio como item de Media Gallery (type 12):"),
                    { type: T.GALERIA, items: [{ media: { url: urlAudio }, description: "audio" }] },
                ],
            }],
        },
    },
]

// Archivos para las variantes con adjunto: los de --archivo, o el tono generado
const archivos = archivosArg.length
    ? archivosArg.map(ruta => {
        const ext = path.extname(ruta).toLowerCase()
        // attachment:// solo admite nombres simples: se limpian espacios y símbolos
        const nombre = path.basename(ruta, ext).replace(/[^\w-]+/g, "_").slice(0, 60) + ext
        return { nombre, data: fs.readFileSync(ruta), tipo: TIPOS[ext] || "application/octet-stream" }
    })
    : [{ nombre: "tono-prueba.wav", data: tonoWav(), tipo: "audio/wav" }]

for (const a of archivos) {
    const ext = path.extname(a.nombre)
    variantes.push({
        nombre: `C · V2: adjunto ${ext} en un componente File`,
        archivo: a,
        body: {
            flags: V2,
            attachments: [{ id: 0, filename: a.nombre }],
            components: [{
                type: T.CONTENEDOR, accent_color: 0x57F287, components: [
                    texto(`**[Prueba audio C ${ext}]** Adjunto en un componente File (type 13):`),
                    { type: T.ARCHIVO, file: { url: `attachment://${a.nombre}` } },
                ],
            }],
        },
    })
    variantes.push({
        nombre: `E · Clásico: adjunto ${ext} normal (sin V2)`,
        archivo: a,
        body: {
            content: `**[Prueba audio E ${ext}]** Adjunto normal, sin Components V2:`,
            attachments: [{ id: 0, filename: a.nombre }],
        },
    })
}

const ZWSP = "​"   // espacio de ancho cero: el texto del enlace no se ve
variantes.push(
    {
        nombre: "F · Embed: enlace en description y en embed.url (sin content)",
        body: {
            embeds: [{
                title: "[Prueba audio F] Embed con enlace",
                url: urlAudio,
                description: `Enlace dentro del embed:\n${urlAudio}`,
                color: 0xEB459E,
            }],
        },
    },
    {
        nombre: "G · Clásico: enlace oculto [.](url) en content",
        body: { content: `**[Prueba audio G]** Enlace oculto con punto [.](${urlAudio})` },
    },
    {
        nombre: "H · Clásico: enlace oculto con espacio invisible en content",
        body: { content: `**[Prueba audio H]** Enlace oculto invisible[${ZWSP}](${urlAudio})` },
    },
    {
        nombre: "I · Enlace oculto invisible en content + embed del bot",
        body: {
            content: `[${ZWSP}](${urlAudio})`,
            embeds: [{ title: "[Prueba audio I] Embed del bot + audio oculto en content", description: "¿Sale el reproductor junto a este embed?", color: 0x5865F2 }],
        },
    },
    {
        nombre: "J · Enlace con texto [test](url) en content + embed del bot",
        body: {
            content: `[test](${urlAudio})`,
            embeds: [{ title: "[Prueba audio J] Embed del bot + [test](url)", description: "¿Sale el reproductor junto a este embed?", color: 0x5865F2 }],
        },
    },
    {
        nombre: "K · Enlace oculto [.](url) en content + embed del bot",
        body: {
            content: `[.](${urlAudio})`,
            embeds: [{ title: "[Prueba audio K] Embed del bot + [.](url)", description: "¿Sale el reproductor junto a este embed?", color: 0x5865F2 }],
        },
    },
)

const elegidas = solo ? variantes.filter(v => solo.includes(v.nombre[0])) : variantes

async function enviar(v) {
    const opciones = { body: v.body }
    if (v.archivo) opciones.files = [{ name: v.archivo.nombre, data: v.archivo.data, contentType: v.archivo.tipo }]
    return rest.post(Routes.channelMessages(canalId), opciones)
}

// En V2 los adjuntos no salen en msg.attachments: quedan resueltos dentro del componente File / Media Gallery
function mediosV2(componentes, salida = []) {
    for (const c of componentes || []) {
        if (c.type === T.ARCHIVO) salida.push(`File ${c.name} [${c.file?.content_type ?? "?"}, loading_state=${c.file?.loading_state}]`)
        if (c.type === T.GALERIA) for (const it of c.items || []) salida.push(`Galería [${it.media?.content_type ?? "sin tipo"}, loading_state=${it.media?.loading_state}]`)
        if (c.components) mediosV2(c.components, salida)
    }
    return salida
}

function resumen(msg) {
    const embeds = (msg.embeds || []).map(e => `type=${e.type}${e.audio ? " (audio ✓)" : ""}${e.video ? " (video)" : ""}`)
    const adjuntos = (msg.attachments || []).map(a => `${a.filename} [${a.content_type}]`).concat(mediosV2(msg.components))
    return `embeds: ${embeds.length ? embeds.join(", ") : "ninguno"} · medios: ${adjuntos.length ? adjuntos.join(", ") : "ninguno"}`
}

;(async () => {
    console.log(`Entorno: ${entorno.etiqueta} · canal ${canalId}\nAudio: ${urlAudio}\n`)
    const enviados = []
    for (const v of elegidas) {
        try {
            const msg = await enviar(v)
            enviados.push({ v, id: msg.id })
            console.log(`✔ ${v.nombre} → enviado (${msg.id})`)
        } catch (err) {
            console.log(`✘ ${v.nombre} → Discord lo rechazó: ${err.code ?? ""} ${err.message}`)
            if (err.rawError?.errors) console.log("   " + JSON.stringify(err.rawError.errors))
        }
    }

    // Los previews de enlaces se generan de forma asíncrona: se esperan unos segundos y se relee
    console.log("\nEsperando 6 s a que Discord genere los previews…\n")
    await espera(6000)
    for (const { v, id } of enviados) {
        const msg = await rest.get(Routes.channelMessage(canalId, id))
        console.log(`${v.nombre}\n   ${resumen(msg)}`)
    }
    console.log("\nAhora revisa el canal en web, escritorio y móvil para comprobar que el reproductor suena.")
})().catch(err => { console.error(err); process.exit(1) })
