// ─── Disonancia en combate: configuración única ─────────────────────────────
// Fuente de verdad: Mecanicas_Disonancia_Combate.md (v3.2), Plantillas_Enemigos_Disonancia.md (v2)
// y Zonas_Riesgo_Semaforo.md. Este es el ÚNICO lugar con números de balance del módulo:
// ninguna función de functions/Disonancia escribe un número propio.
//
// Etiquetas:
//   // ⚙ tentativo   → número del documento marcado ⚙ (se balancea tras el simulador)
//   // DECIDIDO      → valor fijado por Angel (no tocar sin su visto bueno)
//   // PROPUESTA     → sugerencia sin aprobar: vive en PROPUESTAS (abajo) para revisarla aparte
//   // ZONAS         → número reconstruido en Zonas_Riesgo_Semaforo.md, requiere revisión de Angel

// ─── Enemigo ─────────────────────────────────────────────────────────────────
const TIERS = Object.freeze(["debil", "medio", "fuerte", "jefe"])

const ENEMIGO = Object.freeze({
    D_MAX_POR_TIER: Object.freeze({ debil: 40, medio: 60, fuerte: 90, jefe: 120 }),   // ⚙ tentativo
    D_BASE_MAX: 10,                     // DECIDIDO: d_base de un enemigo nunca pasa de 10
    H_MAX: 100,                         // DECIDIDO: Hostilidad 0–100
    ARRAIGO_MAX: 3,                     // DECIDIDO: Arraigo 0–3
    VACILANTE_HP: 0.25,                 // ⚙ tentativo: HP ≤ 25% → Vacilante (solo clase A)
    PASIVO_RONDAS: 2,                   // ⚙ tentativo: dura 2 rondas o hasta recibir daño
})

// Pistas cualitativas de HP sin fijar la mirada (DECIDIDO)
const PISTAS_HP = Object.freeze({
    RESPIRA: 0.50,                      // DECIDIDO: < 50% → "Respira con dificultad"
    TAMBALEA: 0.25,                     // DECIDIDO: < 25% → "[nombre] Tambalea"
})

// ─── Mirar (sección 4) ───────────────────────────────────────────────────────
const MIRAR = Object.freeze({
    FIJO_EVASION_NORMAL: -15,           // ⚙ tentativo: puntos de evasión del enemigo
    FIJO_EVASION_DIFUSO: 30,            // ⚙ tentativo
    FIJO_DANIO_INFLIGIDO_DIFUSO: -0.20, // ⚙ tentativo: −20% de daño contra difusos
    FIJO_DANIO_RECIBIDO_CON_ALIADOS: 1.3,   // ⚙ tentativo: ×1.3 si el objetivo tiene aliados
    LADO_EVASION: -25,                  // ⚙ tentativo
    LADO_DANIO_RECIBIDO_VARIOS: 0.85,   // ⚙ tentativo: ×0.85 con 2+ enemigos
    LADO_MIN_ENEMIGOS: 2,               // DECIDIDO (doc: "con 2+ enemigos")
})

// ─── Multiplicadores de daño recibido (2.4) ──────────────────────────────────
const DANIO = Object.freeze({
    TOPE_MULTIPLICADOR: 3.0,            // ⚙ tentativo; DECIDIDO que aplica al Falso Pasivo
    PROTEGER: 2.0,                      // DECIDIDO
    PROTEGER_DEFENDER: 1.5,             // DECIDIDO ("×1.5 o menos")
    PROTEGER_DEFENDER_PISO: 1.25,       // ⚙ tentativo
    FALSO_PASIVO: 4,                    // DECIDIDO (nominal; respeta el tope)
    REMANENTE_DANIO: 1.2,               // ⚙ tentativo: ataques del anfitrión ×1.2
})

// ─── Actuar (sección 5) ──────────────────────────────────────────────────────
const ACTUAR = Object.freeze({
    APOYO_D: -10,                       // ⚙ tentativo
    APOYO_H: -10,                       // ⚙ tentativo
    RIESGO_H: 10,                       // ⚙ tentativo
    MUSICAL_VS_EXTERNO_H: 15,           // ⚙ tentativo
    RITMO: Object.freeze({ tararear: 8, bailar: 8, instrumento: 15 }),   // ⚙ tentativo: puntos sobre P₀
    RITMO_RONDAS: 1,                    // ⚙ tentativo: "hasta el final de la ronda siguiente"
})

// ─── Pasivo (6.4) ────────────────────────────────────────────────────────────
const PASIVO = Object.freeze({
    PROB_BASE: 45,                      // DECIDIDO que no es seguro; 45 ⚙ tentativo
    BONO_VENTANA: 20,                   // ⚙ tentativo
    FALLO_H: 20,                        // ⚙ tentativo
})

// ─── Afinar (sección 7) ──────────────────────────────────────────────────────
const AFINAR = Object.freeze({
    P0: Object.freeze({ normal: 50, vacilante: 70, pasivo: 90 }),   // ⚙ tentativo
    BONO_VENTANA: 10,                   // ⚙ tentativo
    PENALIZACION_D: 20,                 // ⚙ tentativo: −20 × D/D_máx
    F_LUX: 1.3,                         // DECIDIDO: Lux afina 30% más
    ELEMENTO_LUX: "Lux",
    TOPE: 95,                           // ⚙ tentativo
    FALLO_H: 20,                        // ⚙ tentativo
    P_ND_POR_ARRAIGO: 15,               // ⚙ tentativo: 15% × Arraigo (Grado ≥ 3)
    GRADO_P_ND: 3,                      // DECIDIDO: forma definida = Grado ≥ 3
    RECHAZO_PROB: 15,                   // DECIDIDO
    RECHAZO_D_MAX: 0.25,                // ⚙ tentativo: D ≤ 25% de D_máx
    RECHAZO_H_MENOR: 30,                // ⚙ tentativo
    CONTAGIO_H_MIN: 40,                 // ⚙ tentativo
    CONTAGIO_D: 15,                     // ⚙ tentativo
})

// ─── Hostilidad (sección 8) ──────────────────────────────────────────────────
const HOSTILIDAD = Object.freeze({
    VENTANA: -10,                       // ⚙ tentativo: al inicio de cada Ventana
    MUERTE_MIEMBRO_GRUPO: 15,           // ⚙ tentativo
    RECELO_DIVISOR: 4,                  // ⚙ tentativo: H inicial += Recelo / 4
    CRIA_ADULTO_ENFURECE: 20,           // ⚙ tentativo: adulto afín cuando la cría recibe daño
})

// ─── Ciclo del enemigo (9.1) ─────────────────────────────────────────────────
const CICLO = Object.freeze({
    FASES: Object.freeze(["senal", "accion", "ventana"]),
})

// ─── Arraigo y Desprendimiento (sección 10) ──────────────────────────────────
const ARRAIGO = Object.freeze({
    PROB_SENAL: Object.freeze({ 0: 0, 1: 10, 2: 20, 3: 35 }),   // ⚙ tentativo (%)
    RONDA_MINIMA: 2,                    // DECIDIDO: desde la ronda 2
    HP_INCAPACITADO_MIN: 0.40,          // ⚙ tentativo: HP = máx(actual, 40% máx)
    MANADA_LIDER_D: -15,                // ⚙ tentativo: afinar al Líder da −15 D al resto
})

// ─── Huir con incapacitado (21.6) ────────────────────────────────────────────
const HUIR = Object.freeze({
    PROB_LLEVAR: 10,                    // DECIDIDO (⚙ en el pseudocódigo)
    RECOMPENSA_LLEVADO: 0.5,            // DECIDIDO: la mitad
})

// ─── Recelo (sección 14) ─────────────────────────────────────────────────────
const RECELO = Object.freeze({
    MIN: 0,
    MAX: 100,
    MUERTE_FAUNA: 10,                   // ⚙ tentativo
    FACTOR_CRIA: 3,                     // ⚙ tentativo
    DECAIMIENTO_DIARIO: 2,              // ⚙ tentativo (el día natural de México es DECIDIDO)
    ZONA_HORARIA: "America/Mexico_City",// DECIDIDO
})

// ─── Disonancia del jugador (sección 15) ─────────────────────────────────────
const JUGADOR = Object.freeze({
    D_J_TOPE: 300,                      // DECIDIDO
    U_BASE: 150,                        // DECIDIDO
    U_FACTOR_BASE: 2,                   // PROPUESTA: inferido de "base 10 → 170" (confirmar con Angel)
    D_BASE_POR_INCAPACITACION: 10,      // DECIDIDO
    AFINACION_AUTO_PCT: 0.40,           // DECIDIDO: D_j = 40% del nuevo U
    SALIDA_INCAPACITADO_PCT: 0.50,      // DECIDIDO: sale cuando D_j < 50% del nuevo U
    FASE_MAX: 4,                        // DECIDIDO
    FASES: Object.freeze(["Latente", "Somnus", "Abyssus", "Insania", "Νύξ Ἀρχαία"]),   // DECIDIDO (solo nombres)
    EXPOSICION_RONDA_POR_GRADO: Object.freeze({ 1: 2, 2: 3, 3: 6, 4: 9 }),   // ⚙ tentativo
    GOLPE_REMANENTE: 5,                 // ⚙ tentativo
    FALSO_PASIVO_PCT_D_BASE: 0.30,      // DECIDIDO: 30% del d_base del Externo (máx +3)
    DESFASE_PROB: Object.freeze({ medio: 5, alto: 10 }),   // ⚙ tentativo (%)
    DESFASE_INMUNIDAD_TURNOS: 2,        // ⚙ tentativo
    FALLO_H_EXTRA_MEDIO_ALTO: 10,       // ⚙ tentativo
    AFINACION_COTIDIANA_D: -40,         // ⚙ tentativo
    AFINACION_COTIDIANA_COSTO: 0,       // ⚙ lo fija Angel (moneda existente); 0 = sin definir
})

// ─── Zonas (Zonas_Riesgo_Semaforo.md): solo lo que el combate necesita ───────
const ZONAS = Object.freeze({
    // ZONAS: exposición del jugador por evento de exploración (Verde / A1 / A2 / A3 / Rojo)
    EXPOSICION_POR_EVENTO: Object.freeze({ verde: 0, amarillo1: 1, amarillo2: 2, amarillo3: 4, rojo: 6 }),
    // ZONAS: Arraigo típico por semáforo [mín, máx]
    ARRAIGO_POR_SEMAFORO: Object.freeze({
        verde: [0, 0], amarillo1: [0, 1], amarillo2: [1, 2], amarillo3: [2, 2], rojo: [2, 3],
    }),
})

// ─── PROPUESTAS (sin aprobar: cada una se lee desde aquí y va marcada en el código) ──
const PROPUESTAS = Object.freeze({
    // 4.2: costos de cambio de mirada que el documento deja como propuesta
    MIRAR_FIJO_A_FIJO_GASTA_TURNO: true,      // PROPUESTA: Fijo A → Fijo B consume el turno
    // DECIDIDO (Angel, 2026-12-12): ya no existe Neutral. Se empieza mirando de reojo (con sus
    // efectos), y volver de Fijo a De reojo es gratis, como el antiguo Fijo → Neutral.
    MIRAR_LADO_A_FIJO_GRATIS: true,           // PROPUESTA: De lado → Fijo es gratis
    MIRAR_AUTO_DESFIJAR: true,                // PROPUESTA 4.3: auto-desfijar sin gastar el cambio
    ACTUAR_SIN_FIJAR_SOLO_GENERALES: true,    // PROPUESTA 4.4: sin fijar solo acciones generales
    RITMO_ACUMULABLE: true,                   // PROPUESTA 5.2
    RITMO_ESTABLE_FACTOR: 1.25,               // PROPUESTA 5.2 / 15.7: ×1.25 en tramo Estable
    GRAN_MANSO_PASIVO_ACIERTOS: 2,            // PROPUESTA 6.4
    CRIA_P0_NORMAL: 70,                       // PROPUESTA 7.2
    ELITE: Object.freeze({ TIER_MAS: 1, ARRAIGO_MAS: 1, PASIVO_ACIERTOS: 2 }),   // PROPUESTA 17
    ARRAIGADO_ARRAIGO_MAS: 1,                 // PROPUESTA 17
    CICLO_FASE_INICIAL_ALEATORIA: true,       // PROPUESTA 9.1 (todo el ciclo de 3 turnos es propuesta)
    PROTEGER_DEJAR_GRATIS_POR_TURNO: 1,       // PROPUESTA 11.2: dejar de proteger gratis, 1 vez por turno
    INCAPACITADO_HUIDA_SUMA_RECELO: true,     // PROPUESTA 14 / 21.6: el que muere al huir suma Recelo
    RECELO_ES_DE_ZONA: true,                  // PROPUESTA 14 (DECIDIDO en Zonas §5)
    ALMA_DESAFINADA_FACTOR_D_J: 1.5,          // PROPUESTA 15.2
    TRAMOS: Object.freeze([                   // PROPUESTA 15.5: % de U
        Object.freeze({ id: "estable", hasta: 0.25, falloHechizo: 0 }),
        Object.freeze({ id: "leve", hasta: 0.50, falloHechizo: 10 }),
        Object.freeze({ id: "medio", hasta: 0.75, falloHechizo: 25 }),
        Object.freeze({ id: "alto", hasta: 1.00, falloHechizo: 40 }),
    ]),
    DESFASE_DEFENDER_CANCELA: true,           // PROPUESTA 15.6
    AFINACION_COTIDIANA_POR_DIA: 1,           // PROPUESTA 15.7
    // 5.0 / 11.2: un hechizo es "cercano" si lo declara (distancia: "cercana") o si usa ≥ 3 vías.
    // El repo no tiene campo de distancia en hechizos: esto es una lectura del documento.
    HECHIZO_CERCANO_MIN_VIAS: 3,
    // 11.2: "hechizos de turnos = 1" se lee como tiempo de cast total ≤ 1 (cast.tiempo del sistema de hechizos)
    HECHIZO_TURNOS_MAX_PROTEGIENDO: 1,
    // 11.2 enumera "Hechizos, Defender y Actuar" (+ Mirar): Objeto y Huir no figuran → bloqueados
    // mientras protege (dejar de proteger es gratis). Lectura del documento, confirmar.
    PROTEGIENDO_PERMITE_OBJETO: false,
    PROTEGIENDO_PERMITE_HUIR: false,
    // 15.2 "Ronda contra enemigo Grado N": con varios enemigos se toma el Grado MAYOR presente
    // (no la suma). Lectura del documento, confirmar.
    EXPOSICION_GRADO_MAXIMO: true,
    // 5.2: el ×1.25 de `ritmo` en tramo Estable se aplica según el tramo de quien HACE el ACT musical
    RITMO_ESTABLE_SEGUN_EMISOR: true,
    // 12 Contagio: "falla con H ≥ 40" se mide con la H de ANTES de sumar el +20 del fallo
    CONTAGIO_H_ANTES_DEL_FALLO: true,
    // 10.2 / 10.4: una Señal de ruptura ya activa se resuelve aunque el enemigo entre en Pasivo;
    // el Pasivo solo impide tirar una Señal nueva
    SENAL_ACTIVA_IGNORA_PASIVO: true,
    // 7.4 / 10.2: afinar con la Señal de ruptura activa corta las raíces (sin tirar p_nd)
    AFINAR_CON_SENAL_SIN_P_ND: true,
    // 16 Cría: "adulto afín" = cualquier otro enemigo clase A presente que no sea Cría
    CRIA_ADULTO_AFIN_CUALQUIER_CLASE_A: true,
    // 4.4: con exactamente 50% de HP la pista es "Estable"; con ≤ 25% "Tambalea" (igual que Vacilante)
    PISTA_TAMBALEA_INCLUYE_25: true,
})

// ─── PENDIENTES (no implementados: el código no los usa hasta que Angel los defina) ──
const PENDIENTES = Object.freeze({
    FALSO_PASIVO_PROB: null,      // cuándo/cada cuánto un Externo activa Falso Pasivo: no definido
    REMANENTE_HP_POR_TIER: null,  // HP del Remanente "según el tier": hoy se copia el HP máx. del anfitrión
    INSTRUMENTO_IDS: Object.freeze([]),   // IDs de objeto que cuentan como "instrumento" (Tocar instrumento). Vacío = nadie puede tocar
})

module.exports = {
    TIERS, ENEMIGO, PISTAS_HP, MIRAR, DANIO, ACTUAR, PASIVO, AFINAR, HOSTILIDAD, CICLO,
    ARRAIGO, HUIR, RECELO, JUGADOR, ZONAS, PROPUESTAS, PENDIENTES,
}
