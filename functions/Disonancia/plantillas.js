// ─── Plantillas de enemigo y catálogo de acciones de Actuar ─────────────────
// Fuente: Plantillas_Enemigos_Disonancia.md §3 y §8, Mecanicas_Disonancia_Combate.md §16.
// Un enemigo = plantilla + piel + modificadores. La PIEL (nombre, texto, botín) no toca ninguna
// mecánica: solo la plantilla y los modificadores llegan aquí.

const { ENEMIGO, PROPUESTAS } = require("./config")
const D = ENEMIGO.D_MAX_POR_TIER

// Ciclos: la fase "ventana" da bonos; "pausa" es la Ventana sin bonos del Externo.
const ciclo = (senal, accion, ventana) => Object.freeze([
    Object.freeze({ fase: "senal", texto: senal }),
    Object.freeze({ fase: "accion", ataque: accion }),
    Object.freeze({ fase: "ventana", texto: ventana }),
])

const PLANTILLAS = Object.freeze({
    errante: Object.freeze({
        plantilla: "errante", nombre: "Errante", clase: "A", tier: "debil", d_max: D.debil, d_base: 0, grado: [1, 2],
        p0_normal: null, puede_desprenderse: true, pasivo_aciertos: 1, arraigo_base: 0, externo: false, falso_pasivo: false,
        contagio: false, grupo: null,
        ciclo: ciclo("Se acerca más de lo que debería.", "mordisco_flojo", "Se queda quieto, olfateando."),
        acciones: Object.freeze({ pasivo: ["acompanar"], apoyo: ["tararear", "alejar"], riesgo: ["gritar"] }),
    }),
    manada: Object.freeze({
        plantilla: "manada", nombre: "Manada", clase: "A", tier: "debil", d_max: D.debil, d_base: 0, grado: [1, 2],
        p0_normal: null, puede_desprenderse: true, pasivo_aciertos: 1, arraigo_base: 0, externo: false, falso_pasivo: false,
        contagio: true, grupo: "manada",
        ciclo: ciclo("Se miran entre sí.", "embestida_por_turnos", "Se agrupan alrededor del líder."),
        acciones: Object.freeze({ pasivo: ["acompanar_lider"], apoyo: ["bailar", "tararear"], riesgo: ["atacar_miembro"] }),
    }),
    gran_manso: Object.freeze({
        plantilla: "gran_manso", nombre: "Gran Manso", clase: "A", tier: "fuerte", d_max: D.fuerte, d_base: 0, grado: [2, 3],
        p0_normal: null, puede_desprenderse: true,
        pasivo_aciertos: PROPUESTAS.GRAN_MANSO_PASIVO_ACIERTOS,   // PROPUESTA 6.4
        arraigo_base: 0, externo: false, falso_pasivo: false, contagio: false, grupo: null,
        ciclo: ciclo("Planta una pata y baja la cabeza.", "embestida_fuerte", "Queda con la cabeza baja, jadeando."),
        acciones: Object.freeze({ pasivo: ["acompanar"], apoyo: ["tararear_lento"], riesgo: ["atacar_carga"] }),
    }),
    alado: Object.freeze({
        plantilla: "alado", nombre: "Alado", clase: "A", tier: "debil", d_max: D.debil, d_base: 0, grado: [1, 2],
        p0_normal: null, puede_desprenderse: true, pasivo_aciertos: 1, arraigo_base: 0, externo: false, falso_pasivo: false,
        contagio: true, grupo: "bandada", evasion_alta: true,
        ciclo: ciclo("Giran sobre ti en silencio.", "picada", "Se posan un instante."),
        acciones: Object.freeze({ pasivo: ["tararear"], apoyo: ["bailar"], riesgo: ["ruido_fuerte"] }),
    }),
    riberenio: Object.freeze({
        plantilla: "riberenio", nombre: "Ribereño", clase: "A", tier: "medio", d_max: D.medio, d_base: 0, grado: [1, 3],
        p0_normal: null, puede_desprenderse: true, pasivo_aciertos: 1, arraigo_base: 0, externo: false, falso_pasivo: false,
        contagio: false, grupo: null, indicador_zona: true,
        ciclo: ciclo("El agua se queda quieta.", "salpicadura", "Sale a la orilla."),
        acciones: Object.freeze({ pasivo: ["rescatar"], apoyo: ["tararear"], riesgo: ["pisar_orilla"] }),
    }),
    enraizado: Object.freeze({
        plantilla: "enraizado", nombre: "Enraizado", clase: "A", tier: "medio", d_max: D.medio, d_base: 0, grado: [2, 3],
        p0_normal: null, puede_desprenderse: true, pasivo_aciertos: 1,
        arraigo_base: 1,   // doc: "Arraigo 1–2 por defecto"; la zona puede subirlo
        externo: false, falso_pasivo: false, contagio: false, grupo: null, inmovil: true, ataque_area: true,
        ciclo: ciclo("Los tallos se estiran hacia ti.", "enredo_area", "Se afloja."),
        acciones: Object.freeze({ pasivo: ["podar"], apoyo: ["tararear"], riesgo: ["fuego_sin_aviso"] }),
    }),
    cria: Object.freeze({
        plantilla: "cria", nombre: "Cría", clase: "A", tier: "debil", d_max: 30, d_base: 0, grado: [1, 2],   // doc: D 30
        p0_normal: PROPUESTAS.CRIA_P0_NORMAL,   // PROPUESTA 7.2
        puede_desprenderse: true, pasivo_aciertos: 1, arraigo_base: 0, externo: false, falso_pasivo: false,
        contagio: false, grupo: null, cria: true,
        ciclo: ciclo("Tiembla y no se aleja.", "intento_torpe", "Se encoge."),
        acciones: Object.freeze({ pasivo: ["acompanar"], apoyo: ["tararear"], riesgo: ["acercarse_guardia_alta"] }),
    }),
    remanente: Object.freeze({
        plantilla: "remanente", nombre: "Remanente", clase: "B", tier: null, d_max: 0, d_base: 0, grado: [3, 4],
        p0_normal: null, puede_desprenderse: false, pasivo_aciertos: 1, arraigo_base: 0, externo: false, falso_pasivo: false,
        contagio: false, grupo: null,
        ciclo: null,   // toma el del anfitrión, sin Ventana (11.4)
        acciones: Object.freeze({ pasivo: [], apoyo: [], riesgo: [] }),
    }),
    difuso: Object.freeze({
        plantilla: "difuso", nombre: "Difuso", clase: "B", tier: "debil", d_max: 0, d_base: 0, grado: [4, 4],
        p0_normal: null, puede_desprenderse: false, pasivo_aciertos: 1, arraigo_base: 0, externo: false, falso_pasivo: false,
        contagio: false, grupo: null, difuso: true,
        ciclo: ciclo("Algo se mueve en el borde de la vista.", "roce_desorienta", "Se vuelve nítido un instante."),
        acciones: Object.freeze({ pasivo: [], apoyo: [], riesgo: [] }),
    }),
    externo: Object.freeze({
        plantilla: "externo", nombre: "Externo", clase: "B", tier: "fuerte", d_max: 0,
        d_base: null,   // PENDIENTE (Plantillas §9.8): d_base concreto de cada piel de Externo (1–10)
        grado: [3, 4], p0_normal: null, puede_desprenderse: false, pasivo_aciertos: 1, arraigo_base: 0,
        externo: true, falso_pasivo: true, contagio: false, grupo: null,
        ciclo: Object.freeze([
            Object.freeze({ fase: "senal", texto: "El aire se vuelve más espeso." }),
            Object.freeze({ fase: "accion", ataque: "distorsion_pesada" }),
            Object.freeze({ fase: "pausa", texto: "Se detiene un instante." }),   // sin Ventana
        ]),
        acciones: Object.freeze({ pasivo: [], apoyo: [], riesgo: [] }),
    }),
})

// ─── Acciones de Actuar ──────────────────────────────────────────────────────
// 5.0 [DECIDIDO]: toda acción de Actuar usa el mismo sistema de vías que los hechizos.
// Las vías y la distancia de cada acción NO vienen en los documentos:
// PROPUESTA — cada una declara vías y distancia aquí para que Angel las revise.
const ACCIONES_ACTUAR = Object.freeze({
    // ACT musicales (5.2, DECIDIDO): generales, se ofrecen sin fijar la mirada
    tararear: { nombre: "Tararear", vias: ["hablado"], distancia: "distancia", musical: "tararear", general: true },
    bailar: { nombre: "Bailar", vias: ["movimiento"], distancia: "distancia", musical: "bailar", general: true },
    instrumento: { nombre: "Tocar instrumento", vias: ["movimiento"], distancia: "distancia", musical: "instrumento", general: true, requiereItem: "instrumento" },
    // Específicas de plantilla (solo con Mirar fijo)
    acompanar: { nombre: "Acompañar", vias: ["movimiento"], distancia: "cercana" },
    acompanar_lider: { nombre: "Acompañar al líder", vias: ["movimiento"], distancia: "cercana" },
    alejar: { nombre: "Alejar", vias: ["movimiento"], distancia: "distancia" },
    gritar: { nombre: "Gritar", vias: ["hablado"], distancia: "distancia" },
    atacar_miembro: { nombre: "Atacar a un miembro", vias: ["movimiento"], distancia: "cercana" },
    tararear_lento: { nombre: "Tararear lento", vias: ["hablado"], distancia: "distancia", musical: "tararear" },
    atacar_carga: { nombre: "Atacar durante la carga", vias: ["movimiento"], distancia: "cercana" },
    ruido_fuerte: { nombre: "Ruido fuerte", vias: ["hablado"], distancia: "distancia" },
    rescatar: { nombre: "Rescatar", vias: ["movimiento"], distancia: "cercana" },
    pisar_orilla: { nombre: "Pisar la orilla", vias: ["movimiento"], distancia: "cercana" },
    podar: { nombre: "Podar", vias: ["movimiento"], distancia: "cercana" },
    fuego_sin_aviso: { nombre: "Fuego sin aviso", vias: ["movimiento"], distancia: "distancia" },
    acercarse_guardia_alta: { nombre: "Acercarse con la guardia alta", vias: ["movimiento"], distancia: "cercana" },
})

const MODIFICADORES = Object.freeze(["elite", "arraigado", "contagioso"])

function obtenerPlantilla(id) {
    return PLANTILLAS[String(id || "").toLowerCase()] ?? null
}

/** Acción de Actuar como pseudo-hechizo para evaluarCasteo (mismas vías que los hechizos). */
function comoPseudoHechizo(idAccion) {
    const a = ACCIONES_ACTUAR[idAccion]
    if (!a) return null
    return {
        _id: `actuar_${idAccion}`, Nombre: a.nombre, _accion: true,
        Mecanicas: { cast: { vias: [...a.vias], tiempo: 0, probabilidad: 1, interruptible: false } }, Costos: {},
    }
}

/**
 * Valida el campo `disonancia` de un NPC (Rol_db.NPCs). Devuelve null si no es disonante o si
 * la plantilla no existe. Forma: { plantilla, modificadores[], grado 0–4, dBase 0–10, lider }.
 */
function sanitizarDisDatos(d) {
    if (!d || typeof d !== "object") return null
    const p = obtenerPlantilla(d.plantilla)
    if (!p) return null
    const out = { plantilla: p.plantilla }
    const mods = (Array.isArray(d.modificadores) ? d.modificadores : []).map(m => String(m).toLowerCase()).filter(m => MODIFICADORES.includes(m))
    if (mods.length) out.modificadores = [...new Set(mods)]
    const grado = Number(d.grado)
    out.grado = Number.isFinite(grado) ? Math.max(0, Math.min(4, Math.round(grado))) : p.grado[0]
    const dBase = Number(d.dBase)
    if (Number.isFinite(dBase)) out.dBase = Math.max(0, Math.min(ENEMIGO.D_BASE_MAX, dBase))
    if (d.lider === true) out.lider = true
    return out
}

module.exports = { PLANTILLAS, ACCIONES_ACTUAR, MODIFICADORES, obtenerPlantilla, comoPseudoHechizo, sanitizarDisDatos }
