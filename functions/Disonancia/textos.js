// ─── Textos de cara al jugador ───────────────────────────────────────────────
// Voz cálida de Shuciika, humor leve, nunca acusa al jugador. Vocabulario: "afinar" (criaturas y
// recuperación del jugador). "Purificar" es SOLO del botín crudo en los Faros: no se usa aquí.

const T = {
    pista: {
        estable: () => "Estable",
        respira: () => "Respira con dificultad",
        tambalea: (n) => `${n} Tambalea`,
    },
    mirar: {
        fijo: (j, n) => `${j} fija la mirada en ${n}.`,
        lado: (j) => `${j} mira de reojo, sin perder a nadie de vista.`,
        neutral: (j) => `${j} relaja la mirada.`,
        autoDesfijar: (j, n) => `${j} deja de mirar a ${n}.`,
        sinCambio: "Ya estás mirando así.",
        gastaTurno: "Ese cambio de mirada te cuesta el turno.",
        externoNoBaja: "Su Disonancia no baja.",
    },
    actuar: {
        noDisponible: "Esa acción no está a tu alcance ahora mismo.",
        sinFijar: "Necesitas fijar la mirada en alguien para hacer eso.",
        sinItem: "Necesitas un instrumento en tu inventario para tocar.",
        apoyo: (j, a, n) => `${j} usa ${a}: ${n} se calma un poco.`,
        ritmo: (j, b) => `${j} marca el ritmo (+${b} a la siguiente tirada de afinar del grupo).`,
        irrita: (n) => `A ${n} no le gusta nada la música: se irrita.`,
        riesgo: (j, a, n) => `${j} usa ${a}. ${n} se pone más tenso.`,
        pasivoOk: (n) => `${n} baja la guardia y se queda tranquilo.`,
        pasivoParcial: (n, f) => `${n} empieza a confiar… (faltan ${f} acierto(s) seguidos).`,
        pasivoFallo: (n) => `${n} no se deja acompañar todavía.`,
        bloqueada: (motivo) => `No puedes hacerlo: ${motivo}.`,
    },
    afinar: {
        exito: (j, n) => `${j} afina a ${n}. La Disonancia se disipa y se aleja tranquilo.`,
        fallo: (n) => `${n} se resiste: no era el momento.`,
        noClaseB: "Esto no se puede afinar: solo se puede destruir.",
        yaIntentado: "Ya intentaste afinar en este turno.",
        tramoAlto: "Tu pulso está demasiado desfasado para afinar ahora.",
        rechazo: (n) => `${n} tose una nota desafinada y se sacude la Disonancia.`,
        dCero: (n) => `A ${n} ya no le queda Disonancia: queda afinado.`,
        noSeDisipa: (n) => `La Disonancia de ${n} no se disipa…`,
        contagio: (a, b) => `Parte de la Disonancia de ${a} salta a ${b}.`,
        lider: (n) => `Al afinar a ${n}, la manada entera se relaja.`,
        noValido: "No hay a quién afinar ahí.",
    },
    ciclo: {
        ventana: (n) => `${n} baja la guardia un instante.`,
    },
    arraigo: {
        senalFijo: (n) => `Algo bajo la piel de ${n} se tensa… se está separando.`,
        senalOtro: () => "Algo se mueve.",
        desprendimiento: (n) => `La Disonancia se separa de ${n}: queda en el suelo y algo sale de su cuerpo.`,
        remanente: (n) => `Remanente de ${n}`,
        remanenteDestruido: (n) => `El Remanente se deshace. ${n} respira tranquilo: queda afinado.`,
    },
    proteger: {
        activa: (j, n) => `${j} se pone frente a ${n} para protegerlo.`,
        deja: (j, n) => `${j} deja de proteger a ${n}.`,
        yaProtegido: "Alguien más ya lo está protegiendo.",
        yaProteges: "Ya estás protegiendo a alguien.",
        noIncapacitado: "Solo puedes proteger a una criatura que no puede moverse.",
        atacarBloqueado: "No puedes atacar mientras proteges.",
        cercana: "Mientras proteges solo puedes actuar a distancia.",
        turnos: "Mientras proteges solo puedes lanzar hechizos de un turno.",
        noPermitida: "Mientras proteges solo puedes usar hechizos, Defender o Actuar a distancia.",
        dejarUsado: "Ya dejaste de proteger en este turno.",
        cae: (j) => `${j} cae y deja de proteger.`,
    },
    estado: {
        pasivoTermina: (n) => `${n} vuelve a estar alerta.`,
        muerte: (n) => `${n} ya no se levanta.`,
        grupoTenso: (n) => `El grupo de ${n} se tensa.`,
        criaAdulto: (n) => `${n} ve a la cría herida y se enfurece.`,
        dejarIr: "Dejan ir a las criaturas en calma. Se alejan sin mirar atrás.",
        incapacitadoMuere: (n) => `${n} no lo logra.`,
    },
    jugador: {
        desfase: "Tu pulso se desfasa…",
        aturdido: (j) => `${j} pierde el compás y no puede actuar este turno.`,
        fuera: (j) => `${j} no puede seguir: la Disonancia lo saca del combate. Lo afinan enseguida, pero queda una cicatriz.`,
        fase: (f) => `Tu Disonancia entra en una nueva fase: ${f}.`,
        primeraFase: (f) => `Algo en ti cambió. Entras en la primera fase: ${f}.`,
        extremo: (f) => `Has llegado a ${f}.`,
    },
    huir: {
        llevado: (n) => `Logras escapar cargando a ${n}.`,
        perdido: (n) => `No hay forma de llevar a ${n} contigo…`,
    },
}

module.exports = T
