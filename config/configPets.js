// config/configPets.js
// Configuración del sistema de mascotas y de la crianza de huevos (functions/Mascotas).
// Todo lo marcado con ⚙ es balance: se puede cambiar sin tocar código.

// ─── Mascotas ────────────────────────────────────────────────────────────────

/** Valor máximo de cada necesidad. */
const petConfig = {
    hambrestd: 300,
    higienestd: 300,
    felicidadstd: 230,
    energiastd: 100,
}

/** ⚙ Desgaste: cada `intervalo` minutos la necesidad pierde `desgasteIntervalo` puntos. */
const petDesgaste = {
    hambre: { intervalo: 10, desgasteIntervalo: 1 },
    higiene: { intervalo: 20, desgasteIntervalo: 4 },
    felicidad: { intervalo: 15, desgasteIntervalo: 1 },
    energia: { intervalo: 5, desgasteIntervalo: 2 },
}

/** ⚙ Puntos extra de desgaste por intervalo según la etapa (los más pequeños piden más atención). */
const desgasteEtapa = { "Bebé": 4, "Niñez": 3, "Juventud": 2, "Adultez": 0 }

const ETAPAS = ["Bebé", "Niñez", "Juventud", "Adultez"]

/** Multiplicadores por rareza de la mascota: tiempo entre etapas y XP necesaria. */
const modificadoresLv = {
    Sencilla: { tiempo: 1.0, xp: 1.0, lvUp: 2 },
    Brillante: { tiempo: 1.2, xp: 1.3, lvUp: 2 },
    Ancestral: { tiempo: 1.5, xp: 1.6, lvUp: 2 },
    Divina: { tiempo: 1.8, xp: 1.8, lvUp: 2 },
    Estelar: { tiempo: 1.9, xp: 2, lvUp: 3 },
}

/** XP acumulada para pasar a la etapa siguiente (× el multiplicador de rareza). */
const modifEtapa = {
    "Bebé": 230,
    "Niñez": 350,
    "Juventud": 540,
}

const pesosEstados = {
    Enfermo: 100,
}

/** ⚙ Progresión. */
const PROGRESION = {
    XP_BASE_NIVEL: 100,      // xpRq del nivel 1
    DIAS_BASE_ETAPA: 2,      // días de cuidado para la primera etapa (se multiplica por la rareza en cada etapa)
    BONUS_XP_ENTUSIASMADO: 1.25,
    PERSONALIDADES: [
        "Floja", "Juguetona", "Cariñosa", "Curiosa", "Glotona", "Leal", "Astuta",
        "Fuerte", "Valiente", "Sabia", "Temerosa", "Torpe", "Fria", "Debil",
    ],
}

/**
 * ⚙ Acciones de cuidado de una mascota.
 * `recupera` son los puntos que devuelve; si el objeto trae `atributos.<stat>` manda ese valor.
 * `consume: false` → el objeto es una herramienta (hace falta tenerlo, no se gasta).
 */
const ACCIONES_MASCOTA = {
    alimentar: {
        stat: "hambre", max: "hambrestd", objeto: { ID: 483, Region: "SKY-02" }, consume: true, recupera: 90,
        nombre: "alimento", etiqueta: "Alimentar", hecho: "come feliz", xp: [3, 7],
        emoji: { name: "🧁" },   // estándar; el de Discord está en EMOJIS
    },
    limpiar: {
        stat: "higiene", max: "higienestd", objeto: { ID: 767, Region: "SKY-02" }, consume: true, recupera: 120,
        nombre: "limpiador", etiqueta: "Limpiar", hecho: "queda reluciente", xp: [3, 7],
        emoji: { name: "🫧" },
    },
    jugar: {
        stat: "felicidad", max: "felicidadstd", objeto: { ID: 728, Region: "SKY-02" }, consume: true, recupera: 70,
        nombre: "juguetes", etiqueta: "Jugar", hecho: "juega contigo", xp: [4, 8],
        emoji: { name: "🦋" },
    },
    // Dormir no da puntos al instante: la mascota se queda dormida y recupera energía con el tiempo
    dormir: {
        stat: "energia", max: "energiastd", objeto: { ID: 736, Region: "SKY-02" }, consume: false,
        nombre: "cama", etiqueta: "Dormir", hecho: "se acurruca y se duerme", xp: [1, 3],
        emoji: { name: "💤" },
    },
}

/** ⚙ Sueño: energía que recupera por minuto dormida (100 puntos ≈ 2 h). Despierta sola al llenarse. */
const SUENO = { RECUPERA_POR_MINUTO: 100 / 120 }

/**
 * ⚙ Estados de la mascota. Los umbrales son porcentajes del máximo de la necesidad.
 *  - penalizacion: se aplica si la necesidad lleva `minutosParaAplicar` en o por debajo de `umbral`;
 *    se quita cuando vuelve a `recuperacion` y han pasado `minutosMinimos` desde que empezó.
 *    `acelera`: mientras dura, esa otra necesidad se desgasta ×ACELERACION_PENALIZACION.
 *  - bonificacion: activa mientras la necesidad esté en o por encima de `umbral` (no se guarda).
 */
const ACELERACION_PENALIZACION = 1.5
const ESTADOS_MASCOTA = {
    dormido: { tipo: "especial", peso: 1000, nombre: "Dormida", descripcion: "Está durmiendo..." },

    somnoliento: {
        tipo: "penalizacion", peso: 120, stat: "energia", umbral: 5, recuperacion: 60,
        minutosParaAplicar: 1, minutosMinimos: 240, acelera: "felicidad",
        nombre: "Somnolienta", descripcion: "Tiene sueño",
    },
    enfermo: {
        tipo: "penalizacion", peso: 100, stat: "higiene", umbral: 5, recuperacion: 30,
        minutosParaAplicar: 120, minutosMinimos: 240, acelera: "felicidad",
        nombre: "Enferma", descripcion: "Está enferma por falta de higiene",
    },
    deprimido: {
        tipo: "penalizacion", peso: 90, stat: "felicidad", umbral: 10, recuperacion: 35,
        minutosParaAplicar: 240, minutosMinimos: 240, acelera: "energia",
        nombre: "Deprimida", descripcion: "Está deprimida",
    },
    incomodo: {
        tipo: "penalizacion", peso: 80, stat: "hambre", umbral: 5, recuperacion: 30,
        minutosParaAplicar: 240, minutosMinimos: 240, acelera: "felicidad",
        nombre: "Hambrienta", descripcion: "Tiene hambre",
    },

    entusiasmado: {
        tipo: "bonificacion", peso: 10, stat: "felicidad", umbral: 90, bloqueadoPor: ["enfermo", "deprimido"],
        nombre: "Entusiasmada", descripcion: "Está muy feliz (+XP al cuidarla)",
    },
    llenito: {
        tipo: "bonificacion", peso: 10, stat: "hambre", umbral: 90, bloqueadoPor: ["incomodo"],
        nombre: "Satisfecha", descripcion: "Está satisfecha (gasta menos energía)",
    },
}
/** Con «Satisfecha» la energía se desgasta a este ritmo. */
const DESGASTE_ENERGIA_LLENITO = 0.75

/** ⚙ Límites. El selector de Discord admite 25 opciones: mascotas + huevos no pueden pasar de ahí. */
const LIMITES = {
    MAX_MASCOTAS: 20,            // mascotas + huevos por personaje
    NOMBRE_MAX: 24,
}

// ─── Huevos ──────────────────────────────────────────────────────────────────

/**
 * ⚙ Crianza de huevos. Un huevo es cualquier objeto cuyo Tipo incluya "Huevo".
 * El tiempo de eclosión sale del propio objeto (`eclosion_horas`, editable desde el dashboard);
 * si no lo trae se usa HORAS_ECLOSION_BASE.
 */
const HUEVO = {
    TIPO_OBJETO: "Huevo",
    HORAS_ECLOSION_BASE: 72,              // 3 días si el objeto no define eclosion_horas
    HORAS_ECLOSION_MIN: 1,
    HORAS_ECLOSION_MAX: 720,

    INCUBADORA: { ID: 52, Region: "TOB-01" },
    INCUBADORA_MULTIPLICADOR: 1.25,       // en incubadora tarda 25% más, a cambio de no cuidarlo
    MAX_SIN_INCUBADORA: 1,                // huevos que un personaje puede cuidar a mano a la vez

    // Cuidado manual: tres barras de 0 a 100 que bajan solas. El «estado total» es su promedio.
    CUIDADOS: {
        // emoji: el estándar de la barra, del aviso y del botón (el botón usa el de EMOJIS_BOT si el bot lo tiene)
        limpieza: { accion: "limpiar", etiqueta: "Limpiar", verbo: "Limpias", emoji: "🫧", perdidaPorDia: 48 },
        carino: { accion: "acariciar", etiqueta: "Acariciar", verbo: "Acaricias", emoji: "🤍", perdidaPorDia: 60 },
        calor: { accion: "calentar", etiqueta: "Calentar", verbo: "Calientas", emoji: "🔥", perdidaPorDia: 72 },
    },
    RECUPERA_POR_CUIDADO: 20,             // puntos que sube la barra con cada interacción
    BARRA_LLENA_DESDE: 95,                // desde aquí la barra cuenta como «al 100%» (baja sola cada minuto)
    ESTADO_ROTURA: 10,                    // si el estado total llega a este % el huevo se rompe
    ESTADO_INICIAL: 100,

    COSTO_ENERGIA: 1,                     // energía del personaje por interacción
    MAX_INTERACCIONES_DIA: 15,            // por huevo; se reinicia por fecha (no ventana de 24 h)
    ZONA_HORARIA: "America/Mexico_City",

    // Sobrecuidado: cuidar una barra que ya está llena acorta un poco la eclosión
    SOBRECUIDADO_FRACCION: 0.005,         // 0.5% del tiempo total del huevo por interacción
    SOBRECUIDADO_TOPE: 0.15,              // como mucho se le quita este % del tiempo total

    CALIDAD_INCUBADORA: 70,               // «calidad de crianza» que se anota a un huevo de incubadora
}

/**
 * ⚙ Barras de las necesidades (mascota) y de los cuidados (huevo).
 * Los emojis son emojis de aplicación: cada bot solo puede usar los suyos, por eso hay un juego
 * por entorno (config/entorno.js). Inicio y fin van llenos o vacíos según el porcentaje.
 */
const BARRAS = {
    SEGMENTOS: 8,                         // piezas del medio
    EMOJIS: {
        // Navi: diseño «bonito» (el del sistema antiguo)
        navi: {
            llenoInicio: "<:PI:1374224204253237258>",
            llenoMedio: "<:PM:1374224241708240947>",
            llenoFin: "<:PE:1374224322943647744>",
            vacioInicio: "<:EI:1374227001950601266>",
            vacioMedio: "<:EM:1374224400819294219>",
            vacioFin: "<:EE:1374224348289699985>",
        },
        shuciika: {
            llenoInicio: "<:InicioPurple:1374206555771244636>",
            llenoMedio: "<:MiddlePurple:1374206607617163364>",
            llenoFin: "<:gacePurple:1374206654014292118>",
            vacioInicio: "<:EmptyInicio:1374206724294049892>",
            vacioMedio: "<:MiddleInicio:1374206760973373601>",
            vacioFin: "<:gaceFinal:1374206791793246349>",
        },
    },
}

/**
 * ⚙ Emojis de los botones y del pie de AIBO, por NOMBRE de emoji de aplicación.
 * Cada bot resuelve el nombre a su propio emoji al arrancar (utils/emojisApp.js), así que la lista
 * sirve igual para Navi y Shuciika: basta con que ambas aplicaciones tengan un emoji con ese nombre.
 * Si un bot no lo tiene se usa el estándar de la acción (o 🐾 en el pie).
 */
const EMOJIS = {
    alimentar: "cupcake",
    limpiar: "MimmySwim",
    jugar: "butterflies",
    dormir: "eepy_cat",              // pendiente: el definitivo
    huevo_limpieza: "MimmySwim",
    huevo_carino: "butterflies",
    huevo_calor: null,               // pendiente: sin emoji propio, usa 🔥
    aibo: "patitaGato",
}
const EMOJI_AIBO_ESTANDAR = "🐾"

/** Rarezas de mascota (claves de modificadoresLv) y cómo se muestran. */
const RAREZAS = {
    Sencilla: { etiqueta: "Sencilla", estrellas: "✦" },
    Brillante: { etiqueta: "Brillante", estrellas: "✦✦" },
    Ancestral: { etiqueta: "Ancestral", estrellas: "✦✦✦" },
    Divina: { etiqueta: "Divina", estrellas: "✦✦✦✦" },
    Estelar: { etiqueta: "Estelar", estrellas: "✦✦✦✦✦" },
}

// Especies (data/petsData.json). Rareza del borrador → rareza de mascota:
// Terrenal → Sencilla · Singular → Brillante · Arcano → Ancestral · Etéreo → Divina · Legendario → Estelar
// `animaciones`: carpeta de Cloudinary con los GIF de la especie (ver ANIMACIONES). Una sola tanda de
// GIF sirve para todas las etapas. Sin carpeta se usa la imagen fija.
const E = (id, tipo, rareza, emoji, extra = {}) => ({ id, tipo, rareza, emoji: { name: emoji }, ...extra })
const ESPECIES = {
    SLIMC02: E("SLIMC02", "Slime Común", "Sencilla", "🫧"),
    GOLMC01: E("GOLMC01", "Golem Chatarrero", "Sencilla", "🪨"),
    KITSU01: E("KITSU01", "Kitsune Urbano", "Sencilla", "🦊"),
    GOLMP01: E("GOLMP01", "Golem Pixel", "Brillante", "🧱"),
    KITSB01: E("KITSB01", "Kitsune de Bayas", "Brillante", "🍓", { animaciones: "Rol/Mascotas/Kitsune/Bayas" }),
    DRACB01: E("DRACB01", "Draco Bibliotecario", "Ancestral", "📚"),
    DRACG01: E("DRACG01", "Draco Gema", "Ancestral", "💎"),
    GRIFT01: E("GRIFT01", "Grifo Tormentoso", "Ancestral", "🌩️"),
    DRACN01: E("DRACN01", "Draco Neón", "Divina", "🐉"),
    KITSI01: E("KITSI01", "Kitsune Ilusorio", "Divina", "🌀"),
    ALEBJ02: E("ALEBJ02", "Alebrije Jaguar-Monarca", "Estelar", "🦋"),
}

/**
 * ⚙ Qué puede nacer de cada huevo: clave "Region:ID" del objeto → lista de { especie, peso }.
 * El sorteo es proporcional al peso. Un huevo sin tabla propia usa `default`.
 * (Tabla inicial de ejemplo: ajústala a tu gusto.)
 */
const TABLAS_HUEVO = {
    // Huevo fragmentado: «un huevo con piedras saliendo de él»
    "TOB-01:336": [
        { especie: "GOLMC01", peso: 45 },
        { especie: "SLIMC02", peso: 22 },
        { especie: "GOLMP01", peso: 20 },
        { especie: "DRACG01", peso: 10 },
        { especie: "DRACN01", peso: 2.5 },
        { especie: "ALEBJ02", peso: 0.5 },
    ],
    default: [
        { especie: "SLIMC02", peso: 30 },
        { especie: "KITSU01", peso: 25 },
        { especie: "GOLMC01", peso: 15 },
        { especie: "KITSB01", peso: 10 },
        { especie: "GOLMP01", peso: 8 },
        { especie: "DRACB01", peso: 4 },
        { especie: "GRIFT01", peso: 4 },
        { especie: "DRACG01", peso: 2 },
        { especie: "KITSI01", peso: 1 },
        { especie: "DRACN01", peso: 0.7 },
        { especie: "ALEBJ02", peso: 0.3 },
    ],
}

/**
 * ⚙ Animaciones (GIF) de las mascotas.
 * Cada especie con `animaciones` apunta a una carpeta de Cloudinary con archivos «NN-Nombre.gif»
 * (01-Normal, 02-Alegre, 03-Comiendo, 04-Durmiendo, 05-Triste, 06-Sucia, 07-Enferma, 08-Bano, 09-Caminando).
 * Se reconocen por el nombre, sin el número ni el sufijo que añade Cloudinary. Si falta un GIF se usa «normal».
 */
const ANIMACIONES = {
    ARCHIVOS: ["normal", "alegre", "comiendo", "durmiendo", "triste", "sucia", "enferma", "bano", "caminando"],
    CACHE_HORAS: 6,                       // cada cuánto se vuelve a mirar la carpeta en Cloudinary

    // Justo después de una acción se ve su animación
    ACCION: { alimentar: "comiendo", limpiar: "bano", jugar: "alegre", dormir: "durmiendo", despertar: "caminando", activar: "caminando" },

    // Si no acaba de pasar nada, manda el estado más importante (en este orden)
    ESTADO: [
        { estado: "dormido", animacion: "durmiendo" },
        { estado: "enfermo", animacion: "enferma" },
        { stat: "higiene", hasta: 25, animacion: "sucia" },   // higiene ≤ 25%
        { estado: "deprimido", animacion: "triste" },
        { estado: "incomodo", animacion: "triste" },
        { estado: "somnoliento", animacion: "triste" },
        // «alegre» no va aquí: una mascota bien cuidada se vería siempre alegre y nunca «normal»
    ],
    POR_DEFECTO: "normal",
    NACIMIENTO: "alegre",
    CAMBIO: "alegre",                     // subida de nivel o de etapa
}

/** Huevo administrador (solo pruebas): al usarlo se elige qué especie nacerá. */
const HUEVO_ADMIN = { ID: 1048, Region: "TOB-01" }

const IMAGENES = {
    // Miniatura del título del Nido mientras hay huevos incubándose (una al azar)
    NIDO: [
        "https://i.pinimg.com/736x/a3/e2/16/a3e216caded32afe88c241c19da3729f.jpg",
        "https://i.pinimg.com/1200x/03/7c/b3/037cb3b1537885a4f5f60eb9e7a700cc.jpg",
        "https://i.pinimg.com/736x/34/87/85/34878531cab7ac69a16558b8cd1002a8.jpg",
    ],
    PREPARANDO: "https://i.pinimg.com/1200x/52/e1/d5/52e1d518f1fca6ff1dfec14e969f2806.jpg",   // pre-incubación
    MASCOTA: "https://i.pinimg.com/736x/88/84/49/8884495fca5c3040940759b4e9098727.jpg",
    HUEVO: "https://i.pinimg.com/736x/88/84/49/8884495fca5c3040940759b4e9098727.jpg",
    CAMBIO: "https://c.tenor.com/D-QwKDFNrLIAAAAC/tenor.gif",
}

/**
 * ⚙ Paquete de bienvenida de la AIBO: llega al buzón con la PRIMERA mascota que nace de un personaje,
 * una sola vez por personaje (marca Personajes.aibo.paqueteBienvenida). El huevo administrador cuenta.
 * Se recibe desde /rol buzon: lo que no cabe en el inventario se queda en el paquete.
 */
const BIENVENIDA = {
    REMITENTE: "AIBO",
    TITULO: "Paquete de cuidados",
    AVATAR: IMAGENES.PREPARANDO,
    TEXTO:
        "Querido compañero:\n\n" +
        "La emoción de recibir a una mascota conlleva darle un cuidado completo. Es por eso que te enviamos " +
        "este paquete de cuidados, para que sus primeros días estén llenos de comida, juegos y un lugar cálido " +
        "donde descansar.\n\n" +
        "Para nosotros, adoptar no termina el día en que nace: es el comienzo de un lazo que hay que hacer durar. " +
        "Si alguna vez necesitas ayuda, la Recepción del AIBO siempre está abierta.\n\n" +
        "*Compañeros del Bosque, hoy y siempre.*\n" +
        "-# Alianza del Instituto con el Bosque y sus Orígenes",
    OBJETOS: [
        { ID: 483, Region: "SKY-02", Cantidad: 5 },   // alimento
        { ID: 767, Region: "SKY-02", Cantidad: 5 },   // limpieza
        { ID: 728, Region: "SKY-02", Cantidad: 3 },   // juguete
        { ID: 736, Region: "SKY-02", Cantidad: 1 },   // cama (herramienta: sin ella no puede dormir)
    ],
}

module.exports = {
    petConfig, petDesgaste, desgasteEtapa, ETAPAS, modificadoresLv, modifEtapa, pesosEstados,
    PROGRESION, ACCIONES_MASCOTA, SUENO, ESTADOS_MASCOTA, ACELERACION_PENALIZACION, DESGASTE_ENERGIA_LLENITO,
    LIMITES, HUEVO, BARRAS, EMOJIS, EMOJI_AIBO_ESTANDAR, RAREZAS, ESPECIES, TABLAS_HUEVO, ANIMACIONES, HUEVO_ADMIN, IMAGENES, BIENVENIDA,
}
