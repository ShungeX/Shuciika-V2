const { flatten } = require("underscore")
const { characterComponents } = require("../interfazCreate")
const plantillasDuelo = require("./combatTemplates.js")
const { etiquetaPoder } = require("./combatientes")
const { barraCustom, asciiText, pickRandom } = require("../../utils/utilidadesTexto.js")
const clientdb = require("../../Server")
const db_rol = clientdb.db("Rol_db")
const characters = db_rol.collection("Personajes")
const dbobjetos = db_rol.collection("Objetos_globales")
const { ModalBuilder,
    LabelBuilder,
    CheckboxGroupBuilder,
    CheckboxBuilder } = require("discord.js")
const { crearCustomId } = require("../../utils/constructores/customId")

// ─── Emojis del servidor para la Disonancia y el panel Instinto (cambiarlos solo aquí) ──
// Botones y selectores usan el objeto; los textos usan emojiTexto(). animated: true = <a:...>
const EMOJI_DIS = Object.freeze({
    instinto: Object.freeze({ name: "650525windrose", id: "1582270251675033620" }),
    mirada: Object.freeze({ name: "mirada", id: "1582269324423335967", animated: true }),
    regresar: Object.freeze({ name: "regresar", id: "1582269325849530399" }),
    dejarIr: Object.freeze({ name: "vampirito", id: "1582269320350670899", animated: true }),
    afinar: Object.freeze({ name: "marimba", id: "1582269318425612368", animated: true }),
    proteger: Object.freeze({ name: "escudo", id: "1582269328387084478" }),
    huir: Object.freeze({ name: "runningAway", id: "1582269670105550878", animated: true }),
    actuar: Object.freeze({ name: "sparkles", id: "1582269322502471891", animated: true }),
})
const emojiTexto = (e) => `<${e.animated ? "a" : ""}:${e.name}:${e.id}>`
const contenedores = require("../Contenedores/nucleo")


/**
 * -------------------------------------------------------------------------
 * CONFIGURACIÓN DE GIFS PARA ANIMACIONES FINALES DE COMBATE (5 SEGUNDOS)
 * -------------------------------------------------------------------------
 */

// 1. PRIORIDAD 1: Golpe Devastador (1vs1 PvP o 1vsNPC si el daño recibido supera el umbral de Overkill)
// Exclusivo para cuando el derrotado es el jugador real (no el NPC).
const ANIMACIONES_GOLPE_DEVASTADOR = [
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/5c/1e/faZXrUvDytf1CFjv33.gif",
    "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/5c/3e/seEvUYxJTBsgkAOCZgCB.gif",
    "https://static2.klipy.com/ii/a8ada81afc59159ea5c8927feffa2e31/2c/95/DOf54IIMNhlvX8.gif",
    "https://static2.klipy.com/ii/c3a19a0b747a76e98651f2b9a3cca5ff/85/13/v0ULGFSG.gif",
    "https://static2.klipy.com/ii/d7aec6f6f171607374b2065c836f92f4/2c/74/xyDMwLG3.gif",
    "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/81/0c/oHDAWjpjiCSk6YVx.gif",
    "https://static2.klipy.com/ii/c44064a00e4b7451969381d90dea1769/e6/c8/PELEfujv.gif",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/b3/6e/6lNvkU4lV160yIlJKlQZ.gif",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/5b/2a/fBiw6sTIF9uIw.gif",

];

// 2. PRIORIDAD 2: Derrota 1vs1 PvP (Exclusivo 1vs1 entre jugadores reales cuando el daño supera la vida actual)
const ANIMACIONES_DERROTA_1VS1 = [
    "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/82/28/b2GQCFr9IUuW9IlUp.gif",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/66/02/9s9jhyuYdXuEmCAsm0.gif",
    "https://static2.klipy.com/ii/8ce8357c78ea940b9c2015daf05ce1a5/74/7b/rdtzNpfT.gif",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/31/10/px5MKCarULsyR.gif",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/d6/ab/WLcVgfzUQ4CRTNigNcCB.gif",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/f7/43/rYR5mUakQLpG7.gif",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/f2/e3/2ZTdX6bRwFZpSMmZ9.gif",
    "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/5b/e2/eCW1b8SROxucHaI.gif"
];

// 3. PRIORIDAD 3: Derrota contra NPC (Exclusivo cuando el jugador o equipo humano pierde ante un NPC)
const ANIMACIONES_DERROTA_NPC = [
    "https://klipy.com/gifs/anime-confused-11",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/9e/0a/94wcE671VtVn2Njz5P3.gif",
    "https://static2.klipy.com/ii/f87f46a2c5aeaeed4c68910815f73eaf/9b/24/onyiTg8l.gif",
    "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/a1/66/oYGPfZh3BeGvbZO8Zn.gif",
    "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/67/07/k3cVkdWrhbmoUh.gif",
    "https://static2.klipy.com/ii/c3a19a0b747a76e98651f2b9a3cca5ff/c2/b6/mnwvJVwg.gif",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/36/ac/dT8UVOa7Oybl1hwUuego.gif",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/f7/43/rYR5mUakQLpG7.gif",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/8b/05/9WGWHmCgH2bsLhP4xh.gif",
    "https://static2.klipy.com/ii/39f2394ae36df6e199be9eb7c9fa1012/f1/a4/wEXwtoLu.gif",
    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/9f/48/glJfnluOaJ2PYaFqcFk.gif",
    "https://static2.klipy.com/ii/c3a19a0b747a76e98651f2b9a3cca5ff/53/63/rUWV95s4.gif"
];

function umbralOverkill(vidaMax) {
    const V_BAJA = 100;   // vida_max de nivel bajo/inicial
    const V_ALTA = 800;   // tu punto donde ya casi nadie supera esto
    const T_ALTA = 1.00;  // en vida baja: necesitas overkill del 100% (o sea, duplicarla)
    const T_BAJA = 0.25;  // en vida alta: con 25% de overkill ya es suficiente

    if (vidaMax <= V_BAJA) return T_ALTA;
    if (vidaMax >= V_ALTA) return T_BAJA;

    const t = (vidaMax - V_BAJA) / (V_ALTA - V_BAJA); // 0 → 1
    return T_ALTA - (T_ALTA - T_BAJA) * t;             // interpolación lineal
}

function esGolpeDevastador(combatiente) {
    if (!combatiente) return false;
    const vidaMax = combatiente.stats?.hpMax ?? 100;
    const daño = combatiente.ultimoDanioRecibido ?? 0;
    const vidaActual = combatiente.vidaAntesDelGolpe ?? 0;

    const overkill = daño - vidaActual;
    const overkillPct = overkill / vidaMax;

    return overkillPct >= umbralOverkill(vidaMax);
}

class CombatUI {
    constructor() {
    }

    evaluarAnimacionFinal(sesion, arrayWinner = [], arrayLosser = []) {
        const allCombatientes = sesion.getAllCombatientes();
        const es1vs1 = allCombatientes.length === 2;
        const perdedor = arrayLosser.find(l => !l.isNPC) || arrayLosser[0];
        const ganador = arrayWinner[0];

        // 1. PRIORIDAD 1: Golpe devastador
        // Exclusivo para 1vs1 (PvP o 1vsNPC). El que debe ser derrotado es el jugador real, no el NPC.
        if (es1vs1 && perdedor && !perdedor.isNPC && esGolpeDevastador(perdedor)) {
            const gif = pickRandom(ANIMACIONES_GOLPE_DEVASTADOR);
            if (gif) {
                return {
                    prioridad: 1,
                    tipo: "golpeDevastador",
                    nombre: "Golpe Devastador",
                    gif
                };
            }
        }

        // 2. PRIORIDAD 2: Animación 1vs1 PvP (daño que recibirá el jugador es mayor a su vida actual)
        // Exclusivo para 1vs1 entre jugadores reales (no NPCs)
        const es1vs1PvP = es1vs1 && perdedor && !perdedor.isNPC && ganador && !ganador.isNPC;
        if (es1vs1PvP && perdedor) {
            const daño = perdedor.ultimoDanioRecibido ?? 0;
            const vidaActual = perdedor.vidaAntesDelGolpe ?? 0;
            if (daño >= vidaActual) {
                const gif = pickRandom(ANIMACIONES_DERROTA_1VS1);
                if (gif) {
                    return {
                        prioridad: 2,
                        tipo: "derrota1vs1",
                        nombre: "Derrota 1vs1 PvP",
                        gif
                    };
                }
            }
        }

        // 3. PRIORIDAD 3: Animación exclusivo de NPC
        // Aplica si el combate es contra NPC y el jugador o equipo humano es derrotado
        const esVsNPC = sesion.type === "npc" || sesion.type === "exploration" || sesion.isNPC || allCombatientes.some(c => c.isNPC);
        const equipoJugadorPerdio = arrayLosser.some(l => !l.isNPC) && arrayWinner.every(w => w.isNPC);
        if (esVsNPC && equipoJugadorPerdio) {
            const gif = pickRandom(ANIMACIONES_DERROTA_NPC);
            if (gif) {
                return {
                    prioridad: 3,
                    tipo: "derrotaNPC",
                    nombre: "Derrota contra NPC",
                    gif
                };
            }
        }

        return null;
    }

    async mostrarAnimacionFinal(sesion, client, animacionData) {
        const gifUrl = typeof animacionData === "string" ? animacionData : animacionData?.gif;
        const tipoAnimacion = typeof animacionData === "object" ? animacionData?.tipo : null;
        if (!gifUrl) return;

        const subComponents = [
            {
                "type": 12,
                "items": [
                    {
                        "media": {
                            "url": gifUrl,
                            "proxy_url": gifUrl
                        },
                        "description": null,
                        "spoiler": false
                    }
                ]
            }
        ];

        // Para golpe devastador (instaKill), mostrar los últimos 3 logs de combate
        if (tipoAnimacion === "golpeDevastador" || animacionData?.tipo === "golpeDevastador") {
            const ultimosLogs = (sesion?.log || [])
                .slice(-3)
                .map(log => asciiText(log))
                .join('\n');

            if (ultimosLogs) {
                subComponents.push(
                    {
                        "type": 14,
                        "divider": true,
                        "spacing": 1
                    },
                    {
                        "type": 10,
                        "content": `-# **Últimas acciones**\n\`\`\`ansi\n${ultimosLogs}\`\`\``
                    }
                );
            }
        }

        const componenteAnimacion = [
            {
                "type": 17,
                "accent_color": null,
                "spoiler": false,
                "components": subComponents
            }
        ];

        // 1. Actualizar mensaje en el canal de espectador
        if (sesion.mensajes?.espectador?.messageId) {
            await this._enviarOeditar(client, sesion.mensajes.espectador, componenteAnimacion, false);
        }

        // 2. Actualizar mensajes por MD a cada jugador humano
        for (const combatiente of sesion.getAllCombatientes()) {
            if (combatiente.isNPC) continue;
            if (!combatiente.ownerId || String(combatiente.ownerId).startsWith("NPC_")) continue;

            const refMsg = sesion.mensajes?.jugadores?.get(String(combatiente.ownerId)) || sesion.mensajes?.jugadores?.get(combatiente.ownerId);
            if (refMsg?.messageId) {
                await this._enviarOeditar(client, refMsg, componenteAnimacion, false, combatiente.ownerId);
            }
        }
    }

    formatEfectos(c, sesion) {
        // Las marcas internas del motor (inmunidad tras control, anti-Estasis) no se muestran
        const activos = (c.statusEffect || []).filter(e => !e.interno && (Number(e.duracion) || 0) > 0).map(e => {
            const name = e.Nombre || e.nombre || e.id || "Efecto";
            return `${name} (${e.duracion} turnos)`;
        });
        if (c.activeCast) {
            activos.unshift(`Canalizando ${c.activeCast.baseSpell?.Nombre || "un hechizo"} (${c.activeCast.remainingTurns})`);
        }

        const pendientes = [];
        if (sesion && sesion.pendingEffects) {
            sesion.pendingEffects.forEach(e => {
                if (String(e.objetivo) === String(c.ID)) {
                    const name = e.Nombre || e.nombre || e.id || "Efecto";
                    if (!pendientes.some(p => p.startsWith(name))) {
                        pendientes.push(`${name} (Pendiente)`);
                    }
                }
            });
        }

        const total = [...activos, ...pendientes];
        if (total.length === 0) return "Ninguno";
        return total.join(", ");
    }

    /**
     * Redibuja el combate (canal espectador y MD de cada jugador).
     * Las llamadas llegan en paralelo (antes y después de cada turno de NPC, al pulsar botones...).
     * Si dos ediciones del mismo mensaje se cruzaban, una vista vieja —armada cuando le tocaba a otro,
     * sin botones— podía llegar a Discord DESPUÉS de la nueva y borrar los botones de quien tiene el
     * turno. Por eso se serializan por sesión: mientras una actualización corre, las demás se
     * agrupan en una sola que se vuelve a armar con el estado más reciente al terminar.
     */
    update(sesion, client) {
        if (sesion._uiFinal) return Promise.resolve()
        if (sesion._uiEnCurso) {
            sesion._uiPendiente = true
            return sesion._uiEnCurso
        }
        // `let` (no `const`): el finally la lee; siempre después de al menos un await, así que para
        // entonces ya está asignada
        let vuelta = null
        vuelta = (async () => {
            try {
                do {
                    sesion._uiPendiente = false
                    if (sesion._uiFinal) break
                    await this._actualizarAhora(sesion, client)
                } while (sesion._uiPendiente)
            } finally {
                // La cola se libera EN EL MISMO instante en que el bucle decide terminar. Antes se
                // liberaba en un .finally() posterior: un update() que llegaba en ese hueco (p. ej.
                // cuando empezaba el turno del jugador) solo marcaba _uiPendiente y nadie lo
                // atendía → el jugador en turno se quedaba sin botones hasta el AFK.
                if (sesion._uiEnCurso === vuelta) sesion._uiEnCurso = null
            }
            // Red de seguridad: si algo quedó pendiente (o un dibujo falló), se vuelve a dibujar
            if (sesion._uiPendiente && !sesion._uiFinal) this.update(sesion, client).catch(e => console.error("[CombatUI] Error al redibujar:", e))
        })()
        sesion._uiEnCurso = vuelta
        return vuelta
    }

    async _actualizarAhora(sesion, client) {
        console.log("=== CombatUI.update ===")
        console.log("Sesion ID:", sesion.sessionId)
        console.log("Teams:", sesion.teams.map(t => t.map(c => c.Nombre)))
        console.log("Actor actual:", sesion.getCurrentActor()?.Nombre)
        // El actor del turno abierto, no el que toque en la cola: una actualización de fondo no
        // puede borrarle los botones a quien está esperando para actuar
        const actor = sesion.actorEnTurno ? sesion.actorEnTurno() : sesion.getCurrentActor()
        const primeraVez = !sesion.mensajes.espectador.messageId

        //Espectador (canal público)
        let fallo = false
        try {
            const componenteEspectador = this.buildEspectador(sesion, actor)
            if (!(await this._enviarOeditar(client, sesion.mensajes.espectador, componenteEspectador, primeraVez))) fallo = true
        } catch (e) {
            console.error("[CombatUI] Error al armar la vista del espectador:", e)
            fallo = true
        }

        //Mensajes individuales (MD de cada jugador, incluyendo derrotados)
        // Cada jugador por separado: un error con uno ya no deja sin actualizar a los demás
        for (const combatiente of sesion.getAllCombatientes()) {
            if (combatiente.isNPC) continue
            if (!combatiente.ownerId || String(combatiente.ownerId).startsWith("NPC_")) continue
            try {
                const esSuTurno = !combatiente.defeated && String(actor?.ID) === String(combatiente.ID)
                const esEquipo1 = sesion.teams[0].some(c => String(c.ID) === String(combatiente.ID))
                const rivales = esEquipo1 ? sesion.teams[1] : sesion.teams[0]

                const componente = this.buildActorMessages(sesion, null, esSuTurno, combatiente, rivales)

                const ok = await this._enviarOeditar(
                    client,
                    sesion.mensajes.jugadores.get(combatiente.ownerId),
                    componente,
                    primeraVez,
                    combatiente.ownerId
                )
                if (!ok) fallo = true
            } catch (e) {
                console.error(`[CombatUI] Error al armar el panel de ${combatiente.Nombre}:`, e)
                fallo = true
            }
        }

        // Si alguna vista no llegó a Discord, se redibuja en un momento (una sola vez a la vez):
        // así un fallo puntual no deja al jugador en turno sin botones hasta el AFK
        if (fallo && !sesion._uiFinal && !sesion._uiRescate) {
            sesion._uiRescate = setTimeout(() => {
                sesion._uiRescate = null
                if (!sesion._uiFinal) this.update(sesion, client).catch(e => console.error("[CombatUI] Error al redibujar:", e))
            }, 2500)
            sesion._uiRescate.unref?.()
        }
    }

    async updateGameOver(sesion, client, datosVictoria, rewardsMap) {
        console.log("=== CombatUI.updateGameOver ===")
        // Ninguna actualización en cola puede pisar la pantalla final
        await sesion._uiEnCurso?.catch(() => { })
        sesion._uiFinal = true
        const { sessionId, winners, arrayWinner = [], lossers, arrayLosser = [], typeWin } = datosVictoria || {};

        const winArr = arrayWinner || [];
        const lossArr = arrayLosser || [];
        const rMap = rewardsMap || { recompensas: new Map() };

        const contextoPublico = { type: typeWin, isWinner: true, vista: 1 };
        const componenteEspectador = this.buildEndMessage(sesion, null, null, winArr, lossArr, contextoPublico, rMap);

        await this._enviarOeditar(
            client,
            sesion.mensajes.espectador,
            componenteEspectador,
            false // Asumimos que no es primera vez porque el combate ya estaba activo
        );

        for (const combatiente of sesion.getAllCombatientes()) {
            if (combatiente.isNPC) continue;

            const esGanador = winArr.some(w => w.ID === combatiente.ID);
            const contextoDM = { type: typeWin, isWinner: esGanador, vista: 2 };

            const componenteDM = this.buildEndMessage(sesion, combatiente, esGanador, winArr, lossArr, contextoDM, rMap);

            const refMsg = sesion.mensajes.jugadores.get(String(combatiente.ownerId)) || sesion.mensajes.jugadores.get(combatiente.ownerId);

            await this._enviarOeditar(
                client,
                refMsg,
                componenteDM,
                false,
                combatiente.ownerId
            );
        }
    }

    async _enviarOeditar(client, referencia, componente, primeraVez, userId = null) {
        if (userId && (typeof userId !== 'string' || userId.startsWith('NPC_') || isNaN(Number(userId)))) {
            return true; // No enviar MD a NPCs (no es un fallo: no hay nada que reintentar)
        }
        if (!referencia) return false

        // Reintenta los fallos puntuales (5xx, tiempo de espera): una vista perdida podía dejar al
        // jugador en turno sin botones. Devuelve si la vista llegó a Discord.
        const ESPERAS_MS = [0, 600, 1500]
        let ultimoError = null
        for (const espera of ESPERAS_MS) {
            if (espera) await new Promise(r => setTimeout(r, espera))
            try {
                if (primeraVez || !referencia?.messageId) {
                    let message
                    if (userId) {
                        // MD del jugador
                        const user = await client.users.fetch(userId)
                        const dm = await user.createDM()
                        message = await dm.send({ components: componente, flags: ["IsComponentsV2"] })
                    } else {
                        // Canal del espectador — primera vez: SEND no fetch
                        const channel = await client.channels.fetch(referencia.channelId)
                        message = await channel.send({ components: componente, flags: ["IsComponentsV2"] })
                    }
                    referencia.messageId = message.id
                    referencia.channelId = message.channelId
                } else {
                    // Editar el mensaje existente con una sola llamada (antes: fetch forzado + edit = 2)
                    const channel = await client.channels.fetch(referencia.channelId)
                    await channel.messages.edit(referencia.messageId, { components: componente, flags: ["IsComponentsV2"] })
                }
                return true
            } catch (e) {
                ultimoError = e
                // Mensaje borrado o sin permisos: reintentar no sirve
                if ([10003, 10008, 50001, 50007, 50013].includes(e?.code)) break
            }
        }
        console.error("CombatUI._enviarOEditar error:", ultimoError)
        return false
    }

    /**
     * Vista pública del canal espectador mientras el combate está en curso.
     * 1vs1 → plantilla completa basada en endEspectador1vs1 (avatar por luchador, HP, Mana, efectos).
     * Equipos → una sección por equipo con el estado de cada integrante.
     * (El final del combate lo construye buildEndMessage/updateGameOver.)
     */
    buildEspectador(sesion, targetActor) {
        const actor = (targetActor && typeof targetActor === 'object' && targetActor.Nombre) ? targetActor : sesion.getCurrentActor();
        const actorLabel = actor
            ? (actor.isNPC || !actor.ownerId || String(actor.ownerId).startsWith("NPC_") || isNaN(Number(actor.ownerId))
                ? `**${actor.Nombre}**`
                : `<@!${actor.ownerId}>`)
            : "Nadie";

        const info = {
            actorLabel,
            actorId: actor?.ID ?? null,
            ambiente: this.mensajeAmbiente(sesion, null),
            ultimasAcciones: sesion.log.slice(-6).map(log => asciiText(log)).join('\n'),
            efectos: (c) => this.formatEfectos(c, sesion)
        };
        // Disonancia: de los NPC el espectador solo ve la pista cualitativa (como sin Mirar fijo).
        // Si no, cualquier participante podría mirar el canal público para leer sus estadísticas.
        const Dis = require("../Disonancia")
        if (Dis.activo(sesion)) info.ocultar = (c) => (c.isNPC && !c.defeated ? Dis.pista(c) : null)

        const [equipo1, equipo2] = sesion.teams;
        if (equipo1.length === 1 && equipo2.length === 1) {
            return plantillasDuelo.espectadorEnCurso1vs1(sesion, equipo1[0], equipo2[0], info);
        }
        return plantillasDuelo.espectadorEnCursoNvsN(sesion, equipo1, equipo2, info);
    }

    espectadorComponents(sesion, teams, teamsLength) {
        if (teamsLength > 1) {
            const teamsFormat = this._listaPersonajes(teams)
            const imageTeams = "https://i.pinimg.com/1200x/e5/38/67/e53867f8979e6df0b3dd73728feabf08.jpg" // Modificar, placeholder para imagen de equipo global o clan
            return { image: imageTeams, teamText: teamsFormat }
        } else {
            const imageTeams = teams[0].avatarURL
            const levelTag = etiquetaPoder(teams[0], "Lv");
            const teamsFormat = `- **${teams[0].Nombre} \`(${levelTag})\`**` + `\n HP: ${barraCustom(teams[0].HP, teams[0].stats?.hpMax ?? teams[0].HP, 1, 10)}\n`
            return { image: imageTeams, teamText: teamsFormat }
        }
    }

    buildActorMessages(sesion, type, isTurn, actor, rivales, adicional = {}) {

        const { titulo, ambiente, ronda, turnoActualLabel, labelRivales, labelPlayer, imagenURL, statsPlayer, statsRivales, ultimaAccionPersonalited } = adicional
        const mensajeAmbiente = this.mensajeAmbiente(sesion, actor[0] || actor)
        const turnoActual = sesion.getCurrentActor() || { Nombre: "Ninguno", ID: null, avatarURL: "https://i.pinimg.com/736x/bc/30/6b/bc306bced5860828cf4f38273805a607.jpg" }

        // Disonancia: sin Mirar fijo el HP de un NPC solo se muestra como pista cualitativa
        const Dis = require("../Disonancia")
        const conDis = Dis.activo(sesion) && !Array.isArray(actor)
        const rivalesArray = conDis ? this.listaRivalesDisonancia(sesion, actor, rivales || []) : this._listaPersonajes(rivales || [])

        const labelRivalesFinal = labelRivales ? `### ${labelRivales}` : `### ${(rivales && rivales.length > 1) ? "Tus rivales" : "Tu rival"}`
        const formatStatsRivales = statsRivales ? `${statsRivales}` : rivalesArray

        const playerLevelTag = etiquetaPoder(actor, "Lv");
        const formatStatsPlayer = statsPlayer ? `${statsPlayer}` : `❧ **${actor.Nombre} (${playerLevelTag})**:\n` +
            `-# ${barraCustom(actor.HP, actor.stats?.hpMax ?? actor.HP, 1, 10)}` +
            `\n-# Mana: ${barraCustom(actor.Mana, actor.stats?.manaMax ?? actor.Mana, 2, 5)}` +
            this.lineaContenedor(actor) +
            (conDis ? this.lineaDisonanciaJugador(actor) : "") +
            `\n\nEfectos: ${this.formatEfectos(actor, sesion)}`
        const statsConEquipo = `${formatStatsPlayer}${this.lineaAliados(sesion, actor)}`

        const ultimasAcciones = sesion.log
            .slice(-6)
            .map(log => asciiText(log))
            .join('\n')
        const textoColoreado = ultimaAccionPersonalited ? this.asciiText(ultimaAccionPersonalited) : ultimasAcciones

        let tituloCalculado = titulo;
        if (!tituloCalculado) {
            if (actor.defeated || actor.HP <= 0) {
                tituloCalculado = "Has sido derrotado en combate 💀";
            } else if (turnoActual && turnoActual.ID && String(actor.ID) === String(turnoActual.ID)) {
                tituloCalculado = "¡Es tu turno!";
            } else if (sesion.npcPensando) {
                tituloCalculado = `${sesion.npcPensando} está pensando...`;
            } else if (turnoActual?.ID != null && !(rivales || []).some(r => String(r.ID) === String(turnoActual.ID))) {
                // Le toca a alguien de tu equipo: no estás esperando al enemigo
                tituloCalculado = `Esperando a ${turnoActual.Nombre}...`;
            } else {
                tituloCalculado = "Esperando la acción del rival...";
            }
        }

        const component = [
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
                                "url": imagenURL ?? (turnoActual.avatarURL || "https://i.pinimg.com/736x/bc/30/6b/bc306bced5860828cf4f38273805a607.jpg")
                            },
                            "description": null,
                            "spoiler": false
                        },
                        "components": [
                            {
                                "type": 10,
                                "content": `# ${tituloCalculado}`
                            },
                            {
                                "type": 10,
                                "content": `-# 〝${ambiente ?? mensajeAmbiente}〞\n\n-# ⁍  *Ronda: ${ronda ?? sesion.ronda}*\n-# ⁍  *Turno actual: ${turnoActualLabel ?? turnoActual.Nombre}*`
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
                        "content": `### ${labelRivales ?? "Tus rivales"}`
                    },
                    {
                        "type": 10,
                        "content": `${formatStatsRivales}`
                    },
                    {
                        "type": 14,
                        "divider": true,
                        "spacing": 1
                    },
                    {
                        "type": 9,
                        "accessory": {
                            "type": 11,
                            "media": {
                                "url": imagenURL ?? (actor.avatarURL || "https://i.pinimg.com/736x/bc/30/6b/bc306bced5860828cf4f38273805a607.jpg")
                            },
                            "description": null,
                            "spoiler": false
                        },
                        "components": [
                            {
                                "type": 10,
                                "content": "### Tu personaje"
                            },
                            {
                                "type": 10,
                                "content": `${statsConEquipo}`
                            },
                        ]
                    },

                    {
                        "type": 14,
                        "divider": true,
                        "spacing": 1
                    },
                    {
                        "type": 10,
                        "content": `-# **Últimas acciones**\n\`\`\`ansi\n${textoColoreado}\`\`\``
                    }
                ]
            }
        ]


        if (isTurn) {
            const buttons = this.createActionButtons(sesion, actor)
            component[0].components.push(...buttons)
        }

        return component
    }

    /**
     * Vida de tus aliados, en pequeño, debajo de tus estadísticas: barra mini (5 corazones) y
     * vida actual/máxima. Lo justo para saber a quién hay que curar sin salir de tu panel.
     */
    lineaAliados(sesion, actor) {
        const yo = Array.isArray(actor) ? actor[0] : actor
        if (!yo || !Array.isArray(sesion?.teams)) return ""
        const equipo = sesion.teams.find(t => t.some(c => String(c.ID) === String(yo.ID))) || []
        const aliados = equipo.filter(c => String(c.ID) !== String(yo.ID))
        if (!aliados.length) return ""
        const lineas = aliados.map(a => {
            const max = a.stats?.hpMax ?? a.HP
            // barraCustom ya escribe la vida actual/máxima al final de la barra
            const estado = (a.defeated || a.HP <= 0)
                ? (a.dis?.estado === "afinado" ? `${emojiTexto(EMOJI_DIS.afinar)} *afinada*` : "💀 *derrotado*")
                : barraCustom(a.HP, max, 1, 5)
            // Disonancia: criatura incapacitada por Desprendimiento (no actúa; hay que protegerla)
            let extra = ""
            if (a.dis?.estado === "incapacitado" && !a.defeated) {
                const prot = require("../Disonancia").protegerMod.protectorDe(sesion, a.ID)
                extra = prot ? ` · *protegida por ${prot.Nombre}*` : " · *incapacitada, sin protección*"
            }
            return `- -# **${a.Nombre}**: ${estado}${extra}`
        })
        return `\n\n-# **Tu equipo**\n${lineas.join("\n")}`
    }

    // ─── Disonancia en combate (functions/Disonancia) ────────────────────────

    /** Barra de texto simple: ▰▰▱▱▱ actual/máx. */
    _barraDis(valor, max, tam = 5) {
        const llenos = max > 0 ? Math.max(0, Math.min(tam, Math.round((valor / max) * tam))) : 0
        return `${"▰".repeat(llenos)}${"▱".repeat(tam - llenos)} ${Math.round(valor)}/${Math.round(max)}`
    }

    /** En combate solo se ve la barra D_j (la D_base solo fuera de combate, DECIDIDO). */
    lineaDisonanciaJugador(actor) {
        const e = actor?.disJugador
        if (!e) return ""
        const Dis = require("../Disonancia")
        const fuera = actor.disCombate?.fuera ? " · *fuera del combate*" : ""
        return `\n-# Disonancia: ${this._barraDis(e.dj, Dis.jugador.umbral(e.dBase), 5)}${fuera}`
    }

    /** Rivales: con Mirar fijo, todo (HP, D, Arraigo, estado); sin fijar, solo la pista de HP. */
    listaRivalesDisonancia(sesion, actor, rivales) {
        const Dis = require("../Disonancia")
        const iconos = { pasivo: "🕊️ en calma", vacilante: "🌀 vacilante", afinado: `${emojiTexto(EMOJI_DIS.afinar)} afinado`, dejado: "🕊️ se aleja", muerto: "💀", destruido: "💨 deshecho" }
        return rivales.map(r => {
            const levelTag = etiquetaPoder(r, "Lv")
            if (r.defeated && r.dis) return `❧ **${r.Nombre}**: ${iconos[r.dis.estado] ?? "💀"}`
            if (r.defeated) return `❧ **${r.Nombre} (${levelTag})**: 💀`
            const info = Dis.infoObjetivo(sesion, actor, r)
            if (!info.completa) {
                const fijo = actor?.disCombate?.mirada?.postura === "lado" ? ` · ${emojiTexto(EMOJI_DIS.mirada)} de reojo` : ""
                return `❧ **${r.Nombre} (${levelTag})**:\n-# *${info.pista}*${fijo}`
            }
            let s = `❧ **${r.Nombre} (${levelTag})** · ${emojiTexto(EMOJI_DIS.mirada)} *mirada fija*\n-# ${barraCustom(info.hp, info.hpMax, 1, 10)}`
            if (info.dMax) s += `\n-# Disonancia: ${this._barraDis(info.d, info.dMax, 5)}`
            if (info.arraigoTexto) s += `\n-# Arraigo: ${info.arraigoTexto}`
            if (info.estado && iconos[info.estado]) s += `\n-# Estado: ${iconos[info.estado]}`
            if (info.clase === "B") s += "\n-# *No se puede afinar: solo destruir.*"
            if (info.aviso) s += `\n-# *${info.aviso}*`
            return s
        }).join("\n")
    }

    /** Botones de Disonancia del panel principal: Actuar, Afinar, Proteger / Dejar de proteger y Dejar ir. */
    botonesDisonancia(sesion, actor) {
        const Dis = require("../Disonancia")
        if (!Dis.activo(sesion) || !actor?.disCombate || actor.isNPC) return []
        const id = (accion) => crearCustomId({ action: "DuelAct", userId: actor.ownerId, characterId: actor.ID, extras: [accion, `${sesion.sessionId}`] })
        const c = actor.disCombate
        const enemigos = Dis.sesion.enemigosActivos(sesion)
        const afinables = enemigos.filter(e => e.dis?.clase === "A")
        const incaps = Dis.sesion.incapacitados(sesion).filter(i => !Dis.protegerMod.protectorDe(sesion, i.ID))
        // Mirar no va aquí: está dentro de Instinto
        const fila = [
            { type: 2, style: 2, label: "Actuar", emoji: EMOJI_DIS.actuar, disabled: false, custom_id: id("dis_actuar") },
            { type: 2, style: 3, label: "Afinar", emoji: EMOJI_DIS.afinar, disabled: c.afinoEsteTurno || !afinables.length || !Dis.jugador.puedeAfinar(actor.disJugador), custom_id: id("dis_afinar") },
            c.protegiendo
                ? { type: 2, style: 2, label: "Dejar de proteger", emoji: EMOJI_DIS.proteger, disabled: false, custom_id: id("dis_dejar_proteger") }
                : { type: 2, style: 2, label: "Proteger", emoji: EMOJI_DIS.proteger, disabled: !incaps.length, custom_id: id("dis_proteger") },
        ]
        // Huir no va aquí: está dentro de Instinto (solo en exploración)
        if (Dis.puedeDejarIr(sesion)) {
            fila.push({ type: 2, style: 3, label: "Dejar ir", emoji: EMOJI_DIS.dejarIr, disabled: false, custom_id: id("dis_dejar_ir") })
        }
        return fila
    }

    /**
     * Selector de Disonancia ('mirar' | 'actuar' | 'afinar' | 'proteger'). Lo resuelve
     * interaction/selectMenus/Rol/DuelDisonancia.js.
     * @returns {Object[]|string} componentes, o un texto si no hay opciones
     */
    buildDisMenu(sesion, actor, tipo) {
        const Dis = require("../Disonancia")
        const { ACCIONES_ACTUAR } = Dis.plantillas
        const enemigos = Dis.sesion.enemigosActivos(sesion)
        let titulo, placeholder, opciones = []
        if (tipo === "mirar") {
            // Se empieza mirando de reojo: esa opción solo vuelve a aparecer tras fijar a alguien
            const m = actor.disCombate?.mirada
            const fijoEn = m?.postura === "fijo" ? String(m.objetivoId) : null
            titulo = fijoEn
                ? "### Mirar\n-# Un cambio gratis por turno. Vuelve a mirar de reojo o fija la mirada en otro (eso gasta tu turno)."
                : "### Mirar\n-# Estás mirando de reojo. Un cambio gratis por turno: con la mirada fija ves todo de tu objetivo, mientras la mantengas."
            placeholder = "¿Hacia dónde miras?"
            opciones = [
                ...(fijoEn ? [{ label: "Mirar de reojo", value: "lado", emoji: EMOJI_DIS.mirada, description: "Vuelve a la postura inicial (gratis)" }] : []),
                ...enemigos.filter(e => String(e.ID) !== fijoEn)
                    .map(e => ({ label: `Fijar la mirada en ${e.Nombre}`.substring(0, 100), value: `fijo*${e.ID}`, emoji: EMOJI_DIS.mirada })),
            ]
        } else if (tipo === "actuar") {
            titulo = "### Actuar\n-# Consume tu turno. Fija la mirada en alguien para ver sus acciones propias."
            placeholder = "¿Qué haces?"
            opciones = Dis.accionesDisponibles(sesion, actor).map(a => ({
                label: ACCIONES_ACTUAR[a]?.nombre ?? a,
                value: a,
                description: ACCIONES_ACTUAR[a]?.distancia === "cercana" ? "Cercana" : "A distancia",
            }))
        } else if (tipo === "afinar") {
            titulo = "### Afinar\n-# Consume tu turno. Un intento por turno."
            placeholder = "¿A quién intentas afinar?"
            opciones = enemigos.filter(e => e.dis?.clase === "A").map(e => ({ label: e.Nombre.substring(0, 100), value: String(e.ID), emoji: EMOJI_DIS.afinar }))
        } else if (tipo === "proteger") {
            titulo = "### Proteger\n-# Recibes los golpes dirigidos a la criatura. Solo puedes usar hechizos de un turno, Defender y Actuar a distancia."
            placeholder = "¿A quién proteges?"
            opciones = Dis.sesion.incapacitados(sesion)
                .filter(i => !Dis.protegerMod.protectorDe(sesion, i.ID))
                .map(i => ({ label: i.Nombre.substring(0, 100), value: String(i.ID), emoji: EMOJI_DIS.proteger }))
        }
        if (!opciones.length) return "No hay opciones disponibles ahora mismo."
        return [{
            type: 17, accent_color: null, spoiler: false,
            components: [
                { type: 10, content: titulo },
                { type: 14, divider: true, spacing: 1 },
                {
                    type: 1,
                    components: [{
                        type: 3,
                        custom_id: crearCustomId({ action: "DuelDisonancia", userId: actor.ownerId, characterId: actor.ID, extras: [`${sesion.sessionId}`, tipo] }),
                        options: opciones.slice(0, 25).map(o => ({ ...o, default: false })),
                        placeholder, min_values: 1, max_values: 1, disabled: false,
                    }]
                },
                {
                    type: 1,
                    components: [{
                        type: 2, style: 4, label: "Cancelar", emoji: null, disabled: false,
                        custom_id: crearCustomId({ action: "DuelAct", userId: actor.ownerId, characterId: actor.ID, extras: ["cancelar", `${sesion.sessionId}`] }),
                    }]
                }
            ]
        }]
    }

    /**
     * Estado del contenedor de un Alma Desafinada: barra de durabilidad, etapa y elemento activo.
     * Es información privada: solo se usa en el mensaje directo del portador, nunca en la vista
     * de espectadores ni en la de sus rivales.
     */
    lineaContenedor(actor) {
        if (!contenedores.esDesafinado(actor)) return ""
        const c = actor.contenedor
        if (!c) return "\n-# Contenedor: *no llevas ninguno* — sin magia elemental"
        const roto = c.durabilidad.actual <= 0
        return `\n-# ${c.nombre}: ${contenedores.barraDurabilidad(c.durabilidad)}` +
            (roto ? "\n-# *Roto: solo te quedan Golpe, Guardia e ítems.*" : `\n-# Elemento activo: **${actor.elementoActivo}**`)
    }

    /** Selector privado para cambiar el elemento activo (consume el turno). */
    buildElementSelect(sesion, actor) {
        const emojis = { "Pyrós": "🔥", Aqua: "💧", Lux: "✨", Rakau: "🌳", Lapis: "🪨", Electro: "⚡", Wind: "🍃", Kryo: "❄️" }
        const opciones = contenedores.ELEMENTOS_JUGABLES
            .filter(e => e !== actor.elementoActivo)
            .map(e => ({ label: e, value: e, emoji: { name: emojis[e] || "🌟" }, default: false }))
        return [{
            type: 17, accent_color: null, spoiler: false,
            components: [
                {
                    type: 10,
                    content: `### Cambiar de elemento\n-# Tu contenedor traduce ahora **${actor.elementoActivo}**.\n-# Cambiar **consume tu turno**; no cuesta maná ni toca la carga. Tus rivales solo verán que los miras fijamente.`
                },
                { type: 14, divider: true, spacing: 1 },
                {
                    type: 1,
                    components: [{
                        type: 3,
                        custom_id: crearCustomId({ action: "DuelElemento", userId: actor.ownerId, characterId: actor.ID, extras: [`${sesion.sessionId}`] }),
                        options: opciones,
                        placeholder: "¿Qué elemento traducirá tu contenedor?",
                        min_values: 1, max_values: 1, disabled: false
                    }]
                },
                {
                    type: 1,
                    components: [{
                        type: 2, style: 4, label: "Cancelar", emoji: null, disabled: false,
                        custom_id: `DuelAct-${actor.ownerId}-${actor.ID}-cancelar-${sesion.sessionId}`
                    }]
                }
            ]
        }]
    }

    _listaPersonajes(arrayPersonajes) {
        return arrayPersonajes.map(pj => {
            const levelTag = etiquetaPoder(pj, "Lv");
            return `❧ **${pj.Nombre} (${levelTag})**:\n` +
                `-# ${barraCustom(pj.HP, pj.stats?.hpMax ?? pj.HP, 1, 10)}`;
        }).join("\n\n")
    }

    buildEndMessage(sesion, combatiente, esGanador, arrayWinner = [], arrayLosser = [], context, rewardsMap = null) {
        const winList = Array.isArray(arrayWinner) ? arrayWinner : [];
        const lossList = Array.isArray(arrayLosser) ? arrayLosser : [];

        // Final neutral (todos AFK): no hay ganador ni perdedor, se muestran los equipos tal cual
        const esEmpate = context.type === "afk" || (winList.length === 0 && lossList.length === 0);
        context.empate = esEmpate;
        const [equipoA = [], equipoB = []] = sesion?.teams || [];
        const ladoA = esEmpate ? equipoA : winList;
        const ladoB = esEmpate ? equipoB : lossList;

        const esGrupo = (ladoA.length > 1) || (ladoB.length > 1);
        const loserNombre = lossList.map(c => c ? c.Nombre : "").filter(Boolean).join(", ") || "Nadie";
        const winnerNombre = winList.map(c => c ? c.Nombre : "").filter(Boolean).join(", ") || "Nadie";

        context.turno = context.turno || context.ronda || sesion?.ronda || 1;

        if (!context.logs) {
            const ultimasAcciones = (sesion?.log || [])
                .slice(-6)
                .map(log => {
                    const ascii = asciiText(log);
                    return Array.isArray(ascii) ? ascii.join('\n') : ascii;
                })
                .filter(Boolean)
                .join('\n');

            context.logs = ultimasAcciones
                ? `\`\`\`ansi\n${ultimasAcciones}\n\`\`\``
                : "```ansi\n\u001b[2;34m- El combate ha finalizado\n```";
        }

        const message = this.messagesSelects(context.type, {
            ...context,
            winner: winnerNombre,
            defeated: loserNombre
        }, esGanador)


        let componente;

        console.log(context.vista)
        if (context.vista === 1) {
            console.log("Generando mensaje espectador")
            componente = !esGrupo
                ? plantillasDuelo.endEspectador1vs1(sesion, ladoA[0], ladoB[0], context, message, rewardsMap)
                : plantillasDuelo.endEspectadorNvsN(sesion, ladoA, ladoB, context, message, rewardsMap)
            return this._agregarResumenDisonancia(sesion, componente)
        } else {
            let rivales;
            if (esEmpate) {
                const enEquipoA = equipoA.some(c => String(c.ID) === String(combatiente?.ID));
                rivales = enEquipoA ? equipoB : equipoA;
            } else {
                rivales = esGanador ? lossList : winList;
            }
            componente = plantillasDuelo.endGameDuel(sesion, combatiente, winList, rivales, context, message, rewardsMap)
            return this._agregarResumenDisonancia(sesion, componente)
        }
    }

    messagesSelects(type, context = {}, win) {
        const endDuelAssets = {
            hp0: {
                victory: {
                    titles: [
                        "¡Victoria aplastante!",
                        "¡Triunfo absoluto!",
                        "¡Te alzas como vencedor!",
                        "¡Dominio total!",
                        "✧˖° La melodía fue tuya ✧˖°"
                    ],
                    description: [
                        "*¡La estrella del duelo brilla para ti! {{defeated}} se inclina ante tu dominio*",
                        "*¡Victoria Épica! {{winner}} Celebra con emoción!*",
                        "*¡Increible dominio! {{defeated}}  no pudo descifrar tus runas de combate*",
                    ],
                    gifs: [
                        "https://c.tenor.com/YXXkNqv16AgAAAAd/tenor.gif",
                        "https://c.tenor.com/oTCZi_rw6FsAAAAd/tenor.gif",
                        "https://c.tenor.com/mjTBpxxGig8AAAAd/tenor.gif",
                        "https://c.tenor.com/cegQvCIt34UAAAAd/tenor.gif",
                        "https://c.tenor.com/8Gu7ihnHlr8AAAAd/tenor.gif",
                        "https://c.tenor.com/uYUQPKe2S3QAAAAd/tenor.gif",
                        "https://c.tenor.com/CcjgaZNW_rkAAAAd/tenor.gif",
                        "https://c.tenor.com/S4e7zz52p8gAAAAd/tenor.gif",
                        "https://c.tenor.com/lvlf2XuFYrIAAAAd/tenor.gif",
                        "https://c.tenor.com/uiak6BECN_sAAAAd/tenor.gif",
                        "https://c.tenor.com/hogpCcg50NIAAAAC/tenor.gif",
                        "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/ff/39/axaqy9V7haBdOqj54S.gif",
                        "https://static2.klipy.com/ii/9ed0121ed465c12e1f3dda331ed33f0e/b7/d0/EEC18Ld2znSNRObI6oT.gif",
                        "https://static2.klipy.com/ii/c3a19a0b747a76e98651f2b9a3cca5ff/25/5e/HmdwWBVt.gif",
                        "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/7b/59/igZuz2mbcxjeyJUHm77w.gif",
                        "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/73/ac/LUMOOWjuj5ClDX8.gif",
                        "https://static2.klipy.com/ii/bea85337777ad0e23e63683391435543/fb/62/zqnw5Ru0.gif",
                        "https://static2.klipy.com/ii/a8ada81afc59159ea5c8927feffa2e31/65/4c/eSSeXk8vwVExCp1E8sW8.gif",
                        "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/73/53/3Qy9RDVUMcaDrZpj0Uj.gif",
                        "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/c4/8a/KeHPcTRybaKEM2BpCf0.gif",
                        "https://static2.klipy.com/ii/e1b92bb53e0c9e442408bc677a56c789/fa/3c/FMnZ3zd2nllg2KY.gif"
                    ]
                },

                defeated: {
                    titles: [
                        "Has caído en combate...",
                        "Tu fuerza no fue suficiente esta vez.",
                        "Te has desplomado ante el poder rival.",
                        "Una amarga derrota...",
                        "Has sido superado en esta danza de hechizos.",
                    ],
                    description: [
                        `*Tu varita se apaga... {{winner}} te ha superado en esta batalla. Suerte la proxima vez*`,
                        `*Tu personaje no puede más... {{winner}} ha agotado toda tu energia. ¡Recupera fuerzas para la revancha!*`,
                        `*El oraculo predijo esta derrota... {{winner}} ha hecho que esta profecia se cumpliera*`,
                    ],
                    gifs: [
                        "https://c.tenor.com/y0dPmn6pPF8AAAAd/tenor.gif",
                        "https://c.tenor.com/sho2lF0Ai2EAAAAd/tenor.gif",
                        "https://c.tenor.com/qEBvxi73QRYAAAAd/tenor.gif",
                        "https://c.tenor.com/Sm05Mnf5Rr4AAAAd/tenor.gif",
                        "https://c.tenor.com/8Gu7ihnHlr8AAAAd/tenor.gif",
                        "https://c.tenor.com/ZtMsZWD9jEcAAAAd/tenor.gif",
                        "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/e4/e4/gpNGcKGFMWOa7wRi7.gif",
                        "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/a6/37/ubV4ispWkyJ0oMner.gif",
                        "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/a5/d2/RyYx2cXbFC2uTmDZep.gif",

                    ]
                },

                espectador: {
                    titles: [
                        "¡El duelo ha finalizado!"
                    ],
                    description: [
                        `¡El piso tiembla! {{winner}} dejó enterrado a {{defeated}} en escombros`,
                        `¡DUELO LEGENDARIO! {{winner}} y {{defeated}} chocaron como titanes, pero solo uno pudo alzarse a la victoria ({{winner}})`,
                        `¡Historia en cada hechizo! Luego de {{turnos}} rondas, {{winner}} se alza con el triunfo`,
                        `¿Eso fue un duelo o un tutorial? {{winner}} gano en {{turnos}} rondas. ¡Los espectadores bostezaron!`,
                    ],
                    gifs: [
                        "https://c.tenor.com/L-9qPsfXVRsAAAAC/tenor.gif"
                    ],
                }
            },

            surrender: {
                victory: {
                    titles: ["El enemigo se ha rendido"],
                    description: [
                        `¡VICTORIA POR DEFAULT! {{defeated}} ha huido del campo de batalla. La gloria es tuya, aunque el combate quedó inconcluso`,
                        `¿Miedo o sabiduría? Aceptas la rendición de {{defeated}} con un gesto noble, pero tu ego pide más acción`,
                        `¡LA ARENA CORONA A SU CAMPÉON! Recibes una lluvia de petalos al aceptar la rendición de {{defeated}}`,
                        `¡JAQUE MATE PSICOLÓGICO! {{defeated}} no soportó tu mirada intimidante y huyó`,
                        `¡BRILLO TÁCTICO! {{defeated}} se rindio al ver tu sonrisa de confianza. ¿Estrategia o suerte?`
                    ],
                    gifs: [
                        "https://c.tenor.com/QyxNhEWGZmgAAAAd/tenor.gif",
                        "https://c.tenor.com/rKqdDp_s0oYAAAAd/tenor.gif",
                        "https://c.tenor.com/fjgE4PiJdAMAAAAd/tenor.gif",
                        "https://c.tenor.com/ZE1DnkL3qigAAAAd/tenor.gif",
                        "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/48/bd/S804248QfcBjCVb98HM.gif",
                        "https://static2.klipy.com/ii/c3a19a0b747a76e98651f2b9a3cca5ff/33/00/fuDEhqLg.gif",
                        "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/0d/c6/ycbUnoBjXlljbKN74b.gif",
                        "https://static2.klipy.com/ii/e1b92bb53e0c9e442408bc677a56c789/f5/b7/U5Y2BVFCrko4QPVIwM.gif",
                    ]
                },
                defeated: {
                    titles: [
                        "Te rindes ante la adversidad.",
                        "El orgullo duele más que las heridas.",
                        "La derrota voluntaria… aún respiras.",
                        "Has soltado tu varita."
                    ],
                    description: [
                        "A veces es mejor saber cuando retirarse..."
                    ],
                    gifs: [

                        "https://c.tenor.com/QflxuGwf_IwAAAAd/tenor.gif", //Apartir de este gif empiezan retiradas normales
                        "https://c.tenor.com/sigrrzQkKi4AAAAd/tenor.gif",
                        "https://c.tenor.com/ScWPoTxfu5cAAAAd/tenor.gif",
                        "https://c.tenor.com/5lvXZOwWSq0AAAAd/tenor.gif",                        
                    ],
                },

                espectador: {
                    titles: ["¡El duelo ha finalizado por rendicion!"],
                    description: ["¡¿Que acaba de pasar?!, {{defeated}} se acaba de rendir"],
                    gifs: ["https://c.tenor.com/5lvXZOwWSq0AAAAC/tenor.gif"],
                },
            },

            afk: {
                titles: [
                    "Una pausa eterna",
                    "El tiempo se detuvo",
                    "Atrapados en el limbo",
                    "El duelo fue cancelado"
                ],
                description: [
                    `*"El tiempo magico se congeló... el duelo se ha cancelado debido a que los dos jugadores se quedaron afk*`,
                    `*¿Siguen ahi? El duelo fue cancelado debido a que los jugadores se quedaron AFK*`,
                    `*Fueron enviado al reino de los AFK.  El duelo fue cancelado debido a que los jugadores se quedaron AFK`,
                ],
                gifs: [
                    "https://c.tenor.com/wI_7nfZiX2UAAAAd/tenor.gif",
                    "https://c.tenor.com/urs-gwqkOV8AAAAd/tenor.gif",
                    "https://c.tenor.com/4o5tuOdYvTAAAAAd/tenor.gif",
                    "https://c.tenor.com/2TowZVLGj2oAAAAd/tenor.gif",
                    "https://c.tenor.com/UVHo2m3hHckAAAAd/tenor.gif",
                    "https://c.tenor.com/gjBx2zbdJjAAAAAd/tenor.gif",
                    "https://c.tenor.com/MUh5wIdD-E0AAAAd/tenor.gif",
                    "https://c.tenor.com/1fgzvqahPHAAAAAd/tenor.gif",
                    "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/88/c0/659NxWpjJsAr.gif",
                    "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/a9/62/flK1Hx1qzYwelH3LhFo.gif",
                    "https://static2.klipy.com/ii/4e7bea9f7a3371424e6c16ebc93252fe/b7/62/5CSoaNAxPigC0BU1moA.gif",
                    "https://static2.klipy.com/ii/925f17378dd1893b674a723c07535afe/b7/a3/B972pNVJ.gif",
                    "https://static2.klipy.com/ii/da290b156d64898341638f3c299e7478/1d/3f/Q7CqlKqw.gif",
                    "https://static2.klipy.com/ii/4493325008d34b7bf8cd6813cd5c1619/c2/91/Uer6kwS7RPQ9bNHk8mC.gif"
                ]
            },
        }

        let title;
        let descr;
        let gif;


        const getMessage = endDuelAssets[type]
        if (!getMessage) throw new Error(`Tipo de fin de duelo desconocido ${type}`)

        const typeSelect = win === null ? "espectador" : win ? "victory" : "defeated"


        if (type === "afk") {
            title = pickRandom(getMessage.titles)
            descr = pickRandom(getMessage.description)
            gif = pickRandom(getMessage.gifs)
        } else {
            title = pickRandom(getMessage[typeSelect].titles)
            descr = pickRandom(getMessage[typeSelect].description)
            gif = pickRandom(getMessage[typeSelect].gifs)

        }




        const turnosVal = context.turno || context.ronda || context.turnos || sesion?.ronda || 1;
        const winnerVal = context.winner || "Vencedor";
        const defeatedVal = context.defeated || "Perdedor";

        descr = descr
            .replaceAll("{{winner}}", winnerVal)
            .replaceAll("{{defeated}}", defeatedVal)
            .replaceAll("{{turnos}}", String(turnosVal));

        title = title
            .replaceAll("{{winner}}", winnerVal)
            .replaceAll("{{defeated}}", defeatedVal)
            .replaceAll("{{turnos}}", String(turnosVal));

        return { title, descr, gif }
    }


    // Funciones auxiliares para construir componentes específicos, como barras de vida, mensajes de ambiente, etc. **** 

    // Modificar diseño final, estado incompleto.
    mensajeAmbiente(sesion, yo = null) {
        const actor = sesion.getCurrentActor()
        const todos = sesion.getAllCombatientes()

        // ── Variables del estado ──────────────────────────────────────────────
        const hpPromedioGeneral = todos.reduce((s, c) => s + (c.HP / c.stats.hpMax), 0) / todos.length
        const hpYo = yo ? yo.HP / yo.stats.hpMax : null
        const hpActor = actor ? actor.HP / actor.stats.hpMax : null
        const esUltimaRonda = sesion.compasMax < 100
        const hayEfectos = todos.some(c => c.statusEffect.length > 0)
        const alguienCritico = todos.some(c => (c.HP / c.stats.hpMax) < 0.15)
        const esMiTurno = yo && String(actor?.ID) === String(yo.ID)
        const rivalCritico = yo
            ? sesion.teams.find(t => !t.some(c => String(c.ID) === String(yo.ID)))
                ?.some(c => (c.HP / c.stats.hpMax) < 0.15)
            : false

        // ── Prioridad de mensajes (de más específico a más general) ──────────

        // Situaciones muy específicas — estas son las "mágicas"
        if (esMiTurno && hpYo < 0.15) return this._random([
            "El peso de tus heridas amenaza con apagarte... ¿Tienes algo guardado?",
            "Tu cuerpo grita que pares. Tu alma dice lo contrario.",
            "Un último aliento. Úsalo bien."
        ])

        if (rivalCritico && esMiTurno) return this._random([
            "Hueles la victoria. No la dejes escapar.",
            "Está a punto de caer. Un golpe más.",
            "La batalla casi termina... ¿O eso crees?"
        ])

        if (esUltimaRonda && alguienCritico) return this._random([
            "El tiempo se agota. Alguien no verá el próximo compás.",
            "La ronda llega a su fin... y alguien también.",
        ])

        if (hayEfectos && alguienCritico) return this._random([
            "El veneno hace su trabajo silenciosamente.",
            "Los efectos cobran su precio. El campo de batalla huele a desesperación.",
        ])

        if (sesion.ronda === 1) return this._random([
            "El primer compás siempre define el resto.",
            "Nadie sabe aún quién dominará este campo.",
            "La tensión antes del primer golpe es casi tangible.",
        ])

        if (hayEfectos) return this._random([
            "El campo de batalla está lleno de efectos activos. La magia cruje en el aire.",
            "Los hechizos reverberan entre los combatientes.",
        ])

        // General según HP promedio
        if (hpPromedioGeneral > 0.75) return this._random([
            "La batalla apenas comienza. Nadie cede terreno.",
            "Ambos lados conservan sus fuerzas. Por ahora.",
            "El equilibrio es frágil. Cualquier error lo rompe.",
        ])

        if (hpPromedioGeneral > 0.4) return this._random([
            "La batalla se intensifica lentamente.",
            "Las heridas comienzan a acumularse.",
            "El cansancio empieza a notarse en cada movimiento.",
        ])

        return this._random([
            "La desesperación flota en el aire.",
            "Nadie saldrá ileso de esto.",
            "El final se acerca para alguien.",
        ])
    }

    _random(arr) {
        return arr[Math.floor(Math.random() * arr.length)]
    }

    // Funciones de interacción para interfaz de combate, interactuar con la sesión, construir componentes dinámicos según el estado del combate, etc. ****

    createActionButtons(sesion, actor) {
        if (!actor) return [];
        const esNPC = actor.isNPC
        const restrictions = esNPC ? actor.restrictions : {}
        // Golpe, Guardia y objetos exigen movimiento: si está bloqueado, el botón se deshabilita
        const { evaluarCasteo, ACCIONES } = require("./hechizos/casteo")
        const sinMovimiento = !evaluarCasteo(actor, ACCIONES.GOLPE).ok

        // Alma Desafinada: cambiar de elemento activo es una acción de combate más (consume el turno)
        const filaElemento = contenedores.esDesafinado(actor) ? [{
            type: 1,
            components: [{
                type: 2, style: 2,
                label: "Cambiar elemento",
                emoji: { name: "🔮" },
                disabled: !contenedores.contenedorFunciona(actor) || require("./hechizos/estados").enEstasis(actor),
                custom_id: `DuelAct-${actor.ownerId}-${actor.ID}-elemento-${sesion.sessionId}`
            }]
        }] : []

        // El Anfitrión puede robar botones enteros: mientras dure el robo, desaparecen
        const R = require("./habilidadesNPC/robos")
        const visible = (b) => !(b.custom_id.includes("-attack-") && R.estaRobado(actor, "attack"))
            && !(b.custom_id.includes("-defend-") && R.estaRobado(actor, "defend"))
        // Disonancia: mientras protege no puede Atacar (11.2)
        const protegiendo = Boolean(actor.disCombate?.protegiendo)
        const Dis = require("../Disonancia")

        // ── Submenú Instinto: Atacar, Defenderse, Inventario, Mirar (con Disonancia) y Huir (o
        // Rendirse si no hay Huir).
        // "Regresar" va en otra fila para no pulsar Rendirse/Huir por error.
        if (actor._menuInstinto) {
            const huir = this.huirDisponible(sesion, actor)
            const salida = huir
                ? {
                    type: 2, style: 4, label: "Huir", emoji: EMOJI_DIS.huir,
                    disabled: protegiendo,
                    custom_id: crearCustomId({ action: "DuelAct", userId: actor.ownerId, characterId: actor.ID, extras: ["dis_huir", `${sesion.sessionId}`] })
                }
                : {
                    type: 2, style: 4,
                    label: "Rendirse",
                    emoji: { name: "whiteflagpepo", id: "1370631336536047737" },
                    // Tras la Ruptura del Anfitrión no se puede huir
                    disabled: restrictions.Surrender === true || sesion?.sinRendicion === true,
                    custom_id: `DuelAct-${actor.ownerId}-${actor.ID}-surrender-${sesion.sessionId}`
                }
            return [
                { type: 14, divider: true, spacing: 1 },
                {
                    type: 1,
                    components: [
                        {
                            type: 2, style: 2,
                            label: "Atacar",
                            emoji: { name: "sword", id: "1370631600454504498" },
                            disabled: restrictions.Attack === true || sinMovimiento || protegiendo,
                            custom_id: `DuelAct-${actor.ownerId}-${actor.ID}-attack-${sesion.sessionId}`
                        },
                        {
                            type: 2, style: 2,
                            label: "Defenderse",
                            emoji: { name: "yellowShield", id: "1370631300616159233" },
                            disabled: restrictions.Defend === true || sinMovimiento,
                            custom_id: `DuelAct-${actor.ownerId}-${actor.ID}-defend-${sesion.sessionId}`
                        },
                        {
                            type: 2, style: 2,
                            label: (sesion?.type === "exploration" || sesion?.duelType === "exploration" || sesion?.isExploracion === true) ? "Mochila" : "Inventario",
                            emoji: { name: "EmuNui", id: "1370631281028890727" },
                            disabled: restrictions.Bag === true || sinMovimiento,
                            custom_id: `DuelAct-${actor.ownerId}-${actor.ID}-bag-${sesion.sessionId}`
                        },
                        // Mirar es gratis (1 cambio por turno): tras elegir, el panel sigue en Instinto
                        ...(Dis.activo(sesion) && actor.disCombate ? [{
                            type: 2, style: 1, label: "Mirar", emoji: EMOJI_DIS.mirada, disabled: false,
                            custom_id: crearCustomId({ action: "DuelAct", userId: actor.ownerId, characterId: actor.ID, extras: ["dis_mirar", `${sesion.sessionId}`] })
                        }] : []),
                        salida,
                    ].filter(visible)
                },
                {
                    type: 1,
                    components: [{
                        type: 2, style: 2, label: "Regresar", emoji: EMOJI_DIS.regresar, disabled: false,
                        custom_id: crearCustomId({ action: "DuelAct", userId: actor.ownerId, characterId: actor.ID, extras: ["instinto_regresar", `${sesion.sessionId}`] })
                    }]
                }
            ]
        }

        // ── Panel principal: Instinto, Hechizos y (con Disonancia) Actuar, Afinar, Proteger
        const principales = [
            {
                type: 2, style: 2, label: "Instinto", emoji: EMOJI_DIS.instinto, disabled: false,
                custom_id: crearCustomId({ action: "DuelAct", userId: actor.ownerId, characterId: actor.ID, extras: ["instinto", `${sesion.sessionId}`] })
            },
            {
                type: 2, style: 2,
                label: "Hechizos",
                emoji: { name: "SpellBook", id: "1370631319910092811" },
                disabled: restrictions.Spells === true,
                custom_id: `DuelAct-${actor.ownerId}-${actor.ID}-spells-${sesion.sessionId}`
            },
            ...(Dis.activo(sesion) ? this.botonesDisonancia(sesion, actor) : []),
        ]
        const filas = []
        for (let i = 0; i < principales.length; i += 5) filas.push({ type: 1, components: principales.slice(i, i + 5) })
        return [
            { type: 14, divider: true, spacing: 1 },
            ...filas,
            ...filaElemento
        ]
    }

    /**
     * Resumen de Disonancia al final del combate: quién fue afinado y quién fue salvado (afinado
     * tras destruir el Remanente que salió de su cuerpo). Va justo antes del pie "Finalizado en la ronda".
     */
    _agregarResumenDisonancia(sesion, componente) {
        const Dis = require("../Disonancia")
        if (!Dis.activo(sesion) || !Array.isArray(componente)) return componente
        const criaturas = sesion.getAllCombatientes().filter(c => c.dis && c.dis.plantilla !== "remanente")
        const afinados = criaturas.filter(c => c.dis.estado === "afinado" && !c.dis.desprendido).map(c => c.Nombre)
        const salvados = criaturas.filter(c => c.dis.estado === "afinado" && c.dis.desprendido).map(c => c.Nombre)
        if (!afinados.length && !salvados.length) return componente
        const lineas = []
        if (afinados.length) lineas.push(`-# ${emojiTexto(EMOJI_DIS.afinar)} **Afinado${afinados.length > 1 ? "s" : ""}:** ${afinados.join(", ")}`)
        if (salvados.length) lineas.push(`-# ${emojiTexto(EMOJI_DIS.proteger)} **Salvado${salvados.length > 1 ? "s" : ""}:** ${salvados.join(", ")}`)
        const bloque = [{ type: 10, content: lineas.join("\n") }, { type: 14, divider: true, spacing: 1 }]

        // Justo después de la información del rival: antes del GIF final (o del pie, si no hay GIF)
        const contenedor = componente.find(c => c?.type === 17) ?? null
        const lista = contenedor?.components ?? componente
        let i = lista.findIndex(c => c?.type === 12)
        if (i < 0) i = lista.findIndex(c => c?.type === 10 && String(c.content || "").includes("Finalizado en la ronda"))
        lista.splice(i >= 0 ? i : lista.length, 0, ...bloque)
        return componente
    }

    /** Huir (Instinto) solo existe en exploración con Disonancia; en el resto se muestra Rendirse. */
    huirDisponible(sesion, actor) {
        const Dis = require("../Disonancia")
        return Dis.activo(sesion) && String(sesion.type) === "exploration" && Boolean(actor?.disCombate) && !actor.isNPC
    }

    buildTarget(sesion, actor, rivales, action, spellId = null) {
        // Provocar: si algún rival provoca, solo se le puede atacar a él
        if (action === "attack") rivales = require("./hechizos/efectos").filtrarProvocados(rivales)

        const opciones = rivales.map(target => {
            const levelTag = etiquetaPoder(target, "Lv");
            return {
                label: `${target.Nombre} (${levelTag})`,
                value: `duel_target*${spellId}*${target.ID}`,
                description: `HP: ${target.HP}/${target.stats?.hpMax ?? target.HP}`,
                emoji: null,
                default: false,
            };
        })

        const rivalesVivos = rivales.filter(t => !t.defeated)
        const rivalesMessage = rivalesVivos.map(t => {
            const levelTag = etiquetaPoder(t, "Lv");
            return `❧ **${t.Nombre} (${levelTag})**\n` +
                `-# HP: ${barraCustom(t.HP, t.stats?.hpMax ?? t.HP, 1, 10)}`;
        }).join("\n\n")

        const jsonMessage = [
            {
                type: 17,
                accent_color: null,
                spoiler: false,
                components: [
                    {
                        type: 10,
                        content: `Selecciona tu objetivo para ${action === "attack" ? "atacar" : "lanzar el hechizo"}:`

                    },
                    {
                        type: 10,
                        content: rivalesMessage || "No hay rivales disponibles para seleccionar. (Si el error persiste, crea una publicación en <#1319812744035438642>.)"
                    },
                    {
                        type: 14,
                        divider: true,
                        spacing: 1
                    },
                    {
                        type: 1,
                        components: [
                            {
                                type: 3,
                                // El router parte el customId en [acción, userId, characterId, ...extras]:
                                // sin el personaje, la sesión caía en characterId y el handler no la encontraba
                                custom_id: crearCustomId({ action: "UseSpell", userId: actor.ownerId, characterId: actor.ID, extras: [`${sesion.sessionId}`] }),
                                options: opciones,
                                placeholder: "¿A quién atacas?",
                                min_values: 1,
                                max_values: 1,
                                disabled: false
                            }
                        ]
                    },
                    {
                        type: 1,
                        components: [
                            {
                                type: 2,
                                style: 4,
                                label: "Cancelar",
                                emoji: null,
                                disabled: false,
                                custom_id: `DuelAct-${actor.ownerId}-${actor.ID}-cancelar-${sesion.sessionId}`
                            }
                        ]
                    }
                ]
            }
        ]

        console.log("Depuración 1:", jsonMessage[0].components[1].content)
        console.log("Depuración 2:", jsonMessage[0].components[4].components[0])

        return jsonMessage
    }

    createObjetivesModal(sesion, actor, arg3, arg4, arg5 = null) {
        if (arg5 && !arg5.Mecanicas && !arg5.ID && !arg5._id) {
            return arg5;
        }

        if (Array.isArray(arg4) || (arg5 && (arg5.Mecanicas || arg5._id))) {
            const candidatosDamage = arg3 || [];
            const candidatosHealing = arg4 || [];
            const hechizo = arg5;

            const modal = new ModalBuilder()
                .setTitle(`Objetivos (${hechizo.Nombre})`)
                .setCustomId(`ObjetivesModal-${actor.ownerId}-${sesion.sessionId}`);

            if (candidatosDamage.length > 0) {
                const options = candidatosDamage.map(target => {
                    const levelTag = etiquetaPoder(target, "Lv");
                    return {
                        label: `${target.Nombre} (${levelTag})`,
                        value: String(target.ID),
                        description: `HP: ${target.HP}/${target.stats.hpMax}`
                    };
                });

                const checkGroup = new CheckboxGroupBuilder()
                    .setCustomId('targets_damage')
                    .setMaxValues(hechizo.Mecanicas?.cantidad || 1)
                    .addOptions(options);


                const checkLabel = new LabelBuilder()
                    .setLabel('Objetivos para el Daño:')
                    .setCheckboxGroupComponent(checkGroup);

                modal.addLabelComponents(checkLabel);
            }

            if (candidatosHealing.length > 0) {
                const options = candidatosHealing.map(target => {
                    const levelTag = etiquetaPoder(target, "Lv");
                    return {
                        label: `${target.Nombre} (${levelTag})`,
                        value: String(target.ID),
                        description: `HP: ${target.HP}/${target.stats.hpMax}`
                    };
                });

                const checkGroup = new CheckboxGroupBuilder()
                    .setCustomId('targets_healing')
                    .setMaxValues(hechizo.Mecanicas?.cantidad || 1)
                    .addOptions(options);

                const checkLabel = new LabelBuilder()
                    .setLabel('Objetivos para la Curación:')
                    .setCheckboxGroupComponent(checkGroup);

                modal.addLabelComponents(checkLabel);
            }

            return modal;
        }

        const candidatos = arg3;
        const cantidad = arg4;
        const preSelectedIds = arg5;

        if (preSelectedIds && preSelectedIds.length > 0) {
            return preSelectedIds;
        }
        if (candidatos && candidatos.length > 0) {
            return candidatos.slice(0, cantidad).map(c => c.ID);
        }
        return null;
    }

    async duelBattleMessage(duel, player, rivalTeam, isEspectador = false) {


        if (player.statusEffect?.length > 0) {
            const efectosActivos = player.statusEffect.map(effect => `- -# ${effect.Nombre} [Duracion: ${effect.duracion}]`).join('\n');
            effectsActivesU = `${efectosActivos}`
        }

        if (rivalTeam.statusEffect?.length > 0) {
            const efectosActivos = rivalTeam.statusEffect.map(effect => `- -# ${effect.Nombre} [Duracion: ${effect.duracion}]`).join('\n');
            effectsActivesR = `${efectosActivos}`
        }

        const isTurn = duel.turnoActual.ID === player.ID ? "¡Es tu turno!" : "Esperando la acción del rival..."



        if (rivalTeam.length > 1) {
            for (const pj of rivalTeam) {
                const levelTag = etiquetaPoder(pj, "Lv");
                rivalTeams += `- **${pj.Nombre} \`(${levelTag})\`**` + `| HP: ${await this.characterComponents(pj, true, true)}\n`
            }
        } else if (rivalTeam.length === 1) {
            for (const pj of rivalTeam) {
                const levelTag = etiquetaPoder(pj, "Lv");
                rivalTeams = `- **${pj.Nombre} \`(${levelTag})\` **` + `\n-# HP: ${await this.characterComponents(pj, false, true)}`
            }

        } else {
            rivalTeams = "No hay rivales.";
        }

        const userDuelsMini = [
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
                                "url": duel.turnoActual.avatarURL
                            },
                            "description": null,
                            "spoiler": false
                        },
                        "components": [
                            {
                                "type": 10,
                                "content": `${messageTitle}` + `\n\n${rivalTeam.length > 1 ? "Tus rivales:" : "**Tu rival**"}`
                            }
                        ]
                    },
                    {
                        "type": 10,
                        "content": rivalTeams
                    },
                    {
                        "type": 14,
                        "divider": true,
                        "spacing": 1
                    },
                    {
                        "type": 10,
                        "content": `Tu personaje: **${player.Nombre} \`(${etiquetaPoder(player, "Lv")})\`**` + `\n-# HP: ${await this.characterComponents(player, false, true)}` +
                            `\n-# Mana: ${barraCustom(player.Mana, player.stats.manaMax, 2, 5)}` + `\n\nEfectos: ${this.formatEfectos(player, duel)}`
                    },
                    {
                        "type": 14,
                        "divider": true,
                        "spacing": 1
                    },
                    {
                        "type": 10,
                        "content": "-# **Ultimas acciones**:\n" + `\`\`\`ansi\n${lastActions}\`\`\``
                    },
                ]
            }
        ]


        if (duel.turnoActual.ID === player.ID) {
            const buttons = this.createActionButtons(duel)

            userDuelsMini[0].components.push(...buttons)
        }

        return userDuelsMini
    }


    /**
     * 
     * @param {Object} author El autor de la sala
     * @param {boolean} isPrivate  La sala es privada o publica
     * @param {Object} data - Información de la sala: Character, Soul, codeSala, nombreSala, modoDuelo
     * @param {boolean} waiting - Solo para jugadores que se unen y que son diferentes al creador de la sala, si es true, se mostrará un mensaje de espera
     * @returns {Array} - Componente de mensaje para la sala de duelo
     */
    buildSalaMessage(author, isPrivate, data, waiting = false, interaction_user) {
        const { character, soul, imageSala, apuestas, tipoApuesta } = data
        const codeSala = data.codeSala || data.code;
        const nombreSala = data.nombreSala;
        const modoDuelo = data.modoDuelo || (data.limitTeam1 && data.limitTeam2 ? `${data.limitTeam1} vs ${data.limitTeam2}` : '1 vs 1');
        const modoDueloTxt = modoDuelo + (String(data.duelType || "").toLowerCase() === "amistoso" ? " (Amistoso)" : "");
        const creatorName = character?.perfil?.Nombre || data.autorCharacter || 'Personaje';

        const t1Count = data.team1 ? Object.keys(data.team1).length : 1;
        const t2Count = data.team2 ? Object.keys(data.team2).length : 0;
        const totalPlayers = t1Count + t2Count;
        const disableStart = totalPlayers <= 1 || (data.isNPC && (data.estado === "Configurando NPCs..." || !data.npcLobbyStarted));

        const imageDefault = "https://i.pinimg.com/1200x/16/f7/00/16f70096006f074ddba8b9d390e52ac6.jpg"
        const mediaUrl = imageSala || imageDefault;

        const nombresMap = {
            espejo: 'Apuesta Espejo',
            equivalente: 'Rareza Equivalente',
            fijo: 'Lumens Fijos',
            libre: 'Entrada Libre'
        };
        const nombreTipo = nombresMap[tipoApuesta] || null;
        const tipoApuestaStr = nombreTipo ? `\n-# \`Tipo apuesta:\` ${nombreTipo}` : '';

        if (waiting) {
            const waitingMessage = [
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
                                    "url": "https://i.pinimg.com/736x/77/23/82/7723822ab96ea5be434c8b9f6d42c7f7.jpg"
                                },
                                "description": null,
                                "spoiler": false
                            },
                            "components": [
                                {
                                    "type": 10,
                                    "content": "# Esperando combate..."
                                },
                                {
                                    "type": 10,
                                    "content": "-# Aquí debería ir un mensaje curioso, sin embargo... Aún no hay nada "
                                }
                            ]
                        },
                        {
                            "type": 14,
                            "divider": true,
                            "spacing": 1
                        },
                        {
                            "type": 1,
                            "components": [
                                {
                                    "type": 2,
                                    "style": 4,
                                    "label": "Salir de la sala",
                                    "emoji": null,
                                    "disabled": false,
                                    "custom_id": crearCustomId({
                                        action: "preDuel",
                                        userId: interaction_user.id,
                                        extras: ["salirse", `${codeSala}`]
                                    })
                                }
                            ]
                        }
                    ]
                }
            ]
            return waitingMessage
        }

        // Generar listas dinámicas de Retadores (Equipo 1) y Contrincantes (Equipo 2)
        let retadoresContent = "";
        if (data.team1 && Object.keys(data.team1).length > 0) {
            const list = Object.values(data.team1).map(char => {
                const isNPC = !!(char.isNPC || (typeof char._id === 'string' && char._id.startsWith("NPC-")));
                const nombre = char.perfil?.Nombre || char.Nombre || 'Combatiente';
                return `- -# ${nombre}${isNPC ? " [NPC]" : ""} (${etiquetaPoder(char)})`;
            }).join('\n');
            retadoresContent = `**Retadores:**\n${list}`;
        } else {
            retadoresContent = `**Retadores:**\n- -# ${creatorName} (${etiquetaPoder(soul || {})})`;
        }

        let contrincantesContent = "";
        if (data.team2 && Object.keys(data.team2).length > 0) {
            const list = Object.values(data.team2).map(char => {
                const isNPC = !!(char.isNPC || (typeof char._id === 'string' && char._id.startsWith("NPC-")));
                const nombre = char.perfil?.Nombre || char.Nombre || 'Combatiente';
                return `- -# ${nombre}${isNPC ? " [NPC]" : ""} (${etiquetaPoder(char)})`;
            }).join('\n');
            contrincantesContent = `**Contrincantes:**\n${list}`;
        } else {
            contrincantesContent = `**Contrincantes:**\n- -# Aún sin contrincantes...`;
        }

        // Construir componentes para salaMessage
        const salaComponents = [
            {
                "type": 9,
                "accessory": {
                    "type": 11,
                    "media": {
                        "url": mediaUrl
                    },
                    "description": null,
                    "spoiler": false
                },
                "components": [
                    {
                        "type": 10,
                        "content": nombreSala ? `# ${nombreSala}` : `# Sala de duelo | ${creatorName}`
                    },
                    {
                        "type": 10,
                        "content": "-# `Estado:` *En espera...*\n-# `Creador:` " + `${author}` + "\n-# `Codigo de sala:` " + `||${codeSala}||` + `\n-# \`Modo de duelo:\` ${modoDueloTxt}` + tipoApuestaStr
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
                "content": retadoresContent
            },
            {
                "type": 14,
                "divider": true,
                "spacing": 1
            },
            {
                "type": 10,
                "content": contrincantesContent
            }
        ];

        // Construir componentes para serverMessage
        const serverComponents = [
            {
                "type": 9,
                "accessory": {
                    "type": 11,
                    "media": {
                        "url": mediaUrl
                    },
                    "description": null,
                    "spoiler": false
                },
                "components": [
                    {
                        "type": 10,
                        "content": nombreSala ? `# ${nombreSala}` : `# Sala de duelo | ${creatorName}`
                    },
                    {
                        "type": 10,
                        "content": "-# `Estado:` *En espera...*\n-# `Creador:` " + `${author}` + "\n-# `Codigo de sala:` " + `${isPrivate ? `Privada` : codeSala}` + `\n-# \`Modo de duelo:\` ${modoDueloTxt}` + tipoApuestaStr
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
                "content": retadoresContent
            },
            {
                "type": 14,
                "divider": true,
                "spacing": 1
            },
            {
                "type": 10,
                "content": contrincantesContent
            }
        ];

        // Añadir apuestas si existen y tienen valor
        if (apuestas && (apuestas.lumens > 0 || (apuestas.objetos && apuestas.objetos.length > 0))) {
            const blockApuestas = [
                {
                    "type": 14,
                    "divider": true,
                    "spacing": 1
                },
                {
                    "type": 10,
                    "content": "### Apuestas:"
                }
            ];

            let contentApuestas = "";
            if (apuestas.lumens > 0) {
                contentApuestas += `- -# Lumens: ${apuestas.lumens}\n`;
            }
            if (apuestas.objetos && apuestas.objetos.length > 0) {
                apuestas.objetos.forEach(obj => {
                    contentApuestas += `- -# ${obj.nombre} x ${obj.cantidad}\n`;
                });
            }
            contentApuestas = contentApuestas.trim();

            blockApuestas.push({
                "type": 10,
                "content": contentApuestas
            });

            salaComponents.push(...blockApuestas);
            serverComponents.push(...blockApuestas);
        }

        // Añadir footer final de combate V3
        const blockFooter = [
            {
                "type": 14,
                "divider": true,
                "spacing": 1
            },
            {
                "type": 10,
                "content": `-# Sistema de combate V3 - Creado hace: <t:${Math.floor(Date.now() / 1000)}:R>`
            }
        ];

        salaComponents.push(...blockFooter);
        serverComponents.push(...blockFooter);

        const salaMessage = [
            {
                "type": 17,
                "accent_color": null,
                "spoiler": false,
                "components": salaComponents
            },
            {
                "type": 1,
                "components": [
                    {
                        "type": 2,
                        "style": 2,
                        "label": isPrivate ? "Privada" : "Publica",
                        "emoji": null,
                        "disabled": false,
                        "custom_id": isPrivate ? crearCustomId({
                            action: "preDuel",
                            userId: author.id,
                            extras: ["publica", `${codeSala}`]
                        }) : crearCustomId({
                            action: "preDuel",
                            userId: author.id,
                            extras: ["privada", `${codeSala}`]
                        })
                    },
                    {
                        "type": 2,
                        "style": 3,
                        "label": "Iniciar Duelo",
                        "emoji": null,
                        "disabled": disableStart,
                        "custom_id": crearCustomId({
                            action: "preDuel",
                            userId: author.id,
                            extras: ["start", `${codeSala}`]
                        }) 
                    },
                    {
                        "type": 2,
                        "style": 4,
                        "label": "Eliminar sala",
                        "emoji": null,
                        "disabled": false,
                        "custom_id": crearCustomId({
                            action: "preDuel",
                            userId: author.id,
                            extras: ["delete", `${codeSala}`]
                        }) 
                    }
                ]
            }
        ];

        const serverMessage = [
            {
                "type": 17,
                "accent_color": null,
                "spoiler": false,
                "components": serverComponents
            }
        ];



        return { salaMessage, serverMessage }
    }

    async buildBagMessage(sesion, actor, page = 1) {
        const catalogoObjetos = require("../catalogoObjetos");
        const character = await characters.findOne({ _id: Number(actor.ID) });
        const isExploracion = Boolean(sesion?.type === "exploration" || sesion?.duelType === "exploration" || sesion?.isExploracion === true);
        const inventario = isExploracion
            ? (character?.economia?.Mochila || [])
            : (character?.economia?.Inventario || character?.Inventario || []);

        const noItemsMsg = isExploracion
            ? "No tienes objetos en tu mochila para usar en este combate"
            : "No tienes objetos en tu inventario para usar en este combate";

        if (!inventario || inventario.length === 0) {
            return noItemsMsg;
        }

        const filteredItems = [];
        for (const item of inventario) {
            const itemId = Number(item.ID || item.id);
            const itemRegion = item.Region || item.region;
            const globalObj = catalogoObjetos.getObjetoPorId(itemRegion, itemId);
            // Solo lo que se puede usar en combate y hace algo: un objeto sin efectos (mascotas,
            // bolsas, objetos de lore...) solo se gastaba con un "no ha sucedido nada"
            const inCombat = (globalObj?.uso?.contexto === "combate" ||
                globalObj?.uso?.contexto === "ambos" ||
                globalObj?.restricciones?.InCombat === true) &&
                (globalObj?.efectos || []).length > 0;
            // Un objeto que El Anfitrión te robó desaparece de la lista hasta que lo use
            const robado = sesion && require("./habilidadesNPC/robos").estaRobado(actor, require("./habilidadesNPC/robos").claveObjeto(itemRegion || globalObj?.Region, itemId))
            if ((!sesion || inCombat) && !robado) {
                filteredItems.push({
                    ...item,
                    ID: itemId,
                    Nombre: item.Nombre || globalObj?.Nombre || "Objeto Desconocido",
                    Region: item.Region || globalObj?.Region || "",
                    Tipo: item.Tipo || globalObj?.Tipo || [],
                    Descripcion: globalObj?.Descripcion || "Sin descripción",
                    Rareza: globalObj?.Rareza || "Común"
                });
            }
        }

        if (filteredItems.length === 0) {
            return noItemsMsg;
        }

        const itemsPerPage = 7;
        const totalPages = Math.ceil(filteredItems.length / itemsPerPage) || 1;
        const currentPage = Math.max(1, Math.min(totalPages, page));
        const startIndex = (currentPage - 1) * itemsPerPage;
        const endIndex = startIndex + itemsPerPage;
        const paginatedItems = filteredItems.slice(startIndex, endIndex);

        const listText = paginatedItems.map(item => {
            const cant = item.Cantidad ?? item.cantidad ?? 1;
            return `-# **${item.Nombre}** (x${cant}) - *${item.Rareza}*`;
        }).join("\n");

        const contentDescription = `**Página ${currentPage}/${totalPages}**\n\nContenido:\n${listText || "- No hay objetos en esta página"}`;

        const dropdownOptions = paginatedItems.map(item => {
            return {
                label: item.Nombre.substring(0, 100),
                value: `duelo*${item.ID}*${item.Region}`,
                description: item.Descripcion ? (item.Descripcion.length > 100 ? item.Descripcion.substring(0, 97) + "..." : item.Descripcion) : "Sin descripción",
                emoji: null,
                default: false
            };
        });

        const sesId = sesion ? (sesion.sessionId || sesion.id) : "backpack";
        const titleHeader = isExploracion ? "### Mochila" : "### Inventario";
        const labelCerrar = isExploracion ? "Cerrar mochila" : "Cerrar inventario";

        const jsonPlantilla = [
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
                                "content": titleHeader
                            },
                            {
                                "type": 10,
                                "content": contentDescription
                            }
                        ]
                    },
                    {
                        "type": 1,
                        "components": [
                            {
                                "type": 3,
                                "custom_id": `UseItem-${actor.ownerId}-${actor.ID}-${sesId}`,
                                "options": dropdownOptions,
                                "placeholder": "Selecciona un objeto",
                                "min_values": 1,
                                "max_values": 1,
                                "disabled": dropdownOptions.length === 0
                            }
                        ]
                    },
                    {
                        "type": 1,
                        "components": [
                            {
                                "type": 2,
                                "style": 2,
                                "label": "<",
                                "emoji": null,
                                "disabled": currentPage <= 1,
                                "custom_id": `DuelAct-${actor.ownerId}-${actor.ID}-bag_atras-${sesId}-${currentPage}`
                            },
                            {
                                "type": 2,
                                "style": 2,
                                "label": ">",
                                "emoji": null,
                                "disabled": currentPage >= totalPages,
                                "custom_id": `DuelAct-${actor.ownerId}-${actor.ID}-bag_adelante-${sesId}-${currentPage}`
                            },
                            {
                                "type": 2,
                                "style": 4,
                                "label": labelCerrar,
                                "emoji": null,
                                "disabled": false,
                                "custom_id": `DuelAct-${actor.ownerId}-${actor.ID}-bag_cerrar-${sesId}`
                            }
                        ]
                    }
                ]
            }
        ];

        return jsonPlantilla;
    }

    async buildSpellList(sesion, actor, page = 1) {
        const { normalizarElemento } = require("./hechizos/elementos")
        const { evaluarCasteo, enKit, elementoActivo, nivelMaestria, datosNivel } = require("./hechizos/casteo")
        const { nombreEscalon } = require("./hechizos/adaptador")
        const { MENU, UNIVERSALES_INICIALES } = require("./hechizos/config")
        const cacheHechizos = require("./hechizos/cache")
        const TurnProcessor = require("./turnProcessor");

        const emojiMap = {
            "Pyrós": "🔥", "Kryo": "❄️", "Rakau": "🌳", "Electro": "⚡",
            "Lux": "✨", "Wind": "🍃", "Aqua": "💧", "Lapis": "🪨",
        }
        const emojiDe = (h) => h.Elemento ? (emojiMap[normalizarElemento(h.Elemento)] || '❓') : '🌟'
        const ICONO_VIA = { hablado: "🗣️", movimiento: "✋", escritura: "✍️", mental: "🧠", instinto: "🐾" }

        // Golpe y Guardia ya son los botones "Atacar" y "Defenderse": no se listan
        // Los hechizos que El Anfitrión te robó desaparecen hasta que los use
        const R = require("./habilidadesNPC/robos")
        const ids = [...new Set([...(actor.hechizos || []).map(h => h?.ID ?? h), ...UNIVERSALES_INICIALES])]
            .filter(id => id && id !== "default_001" && id !== "univ-001" && !R.estaRobado(actor, R.claveHechizo(id)))

        if (ids.length === 0) {
            return "No tienes hechizos disponibles en tu grimorio";
        }

        // Un desafinado puede conocer más de 25 hechizos: solo se lista su kit (elemento activo + universales)
        const conocidos = await cacheHechizos.obtenerVarios(ids);
        const kit = conocidos.filter(h => h.isActive && enKit(actor, h));
        if (kit.length === 0) {
            return `No conoces hechizos de tu elemento activo (${elementoActivo(actor)}).`;
        }

        // Los bloqueados NO se esconden: se muestran deshabilitados con el motivo
        const filas = [];
        for (const spell of kit) {
            const check = await TurnProcessor.checkSpellRequirements(actor, spell, sesion);
            const ev = check.evaluacion?.ok ? check.evaluacion : evaluarCasteo(actor, spell, { ignorarCostos: true });
            const motivo = check.success ? null : (check.evaluacion && !check.evaluacion.ok ? check.evaluacion.motivo : check.message);
            filas.push({ spell, ok: check.success, motivo, ev });
        }
        filas.sort((a, b) => (Number(b.ok) - Number(a.ok)) || ((a.spell.Escalon ?? 9) - (b.spell.Escalon ?? 9)));

        const itemsPerPage = Math.min(MENU.POR_PAGINA, MENU.MAX_OPCIONES);
        const totalPages = Math.ceil(filas.length / itemsPerPage) || 1;
        const currentPage = Math.max(1, Math.min(totalPages, page));
        const startIndex = (currentPage - 1) * itemsPerPage;
        const pagina = filas.slice(startIndex, startIndex + itemsPerPage);

        const listText = pagina.map(({ spell, ok, motivo, ev }) => {
            const manaCost = ev?.ok ? ev.costoMana : (spell.Costos?.mana ?? 0);
            const castTime = ev?.ok ? ev.tiempo : (spell.Mecanicas?.cast?.tiempo ?? 1);
            const vias = (ev?.ok ? ev.usadas : spell.Mecanicas?.cast?.vias || []).map(v => ICONO_VIA[v] || v).join("");
            const nivel = datosNivel(nivelMaestria(actor, spell._id)).nombre;

            const effectsList = [];
            if (spell.Mecanicas?.damage) effectsList.push(`Daño base: ${spell.Mecanicas.damage.base}${spell.Mecanicas.damage.alcance !== "single" ? ` (${spell.Mecanicas.damage.alcance})` : ""}`);
            if (spell.Mecanicas?.healing) effectsList.push(`Curación base: ${spell.Mecanicas.healing.base}${spell.Mecanicas.healing.alcance !== "single" ? ` (${spell.Mecanicas.healing.alcance})` : ""}`);
            for (const e of (spell.Mecanicas?.Efectos || [])) {
                effectsList.push(e.duracion ? `${e.nombre || e.tipo} (${e.duracion} turnos)` : `${e.nombre || e.tipo}`);
            }
            const effectsStr = effectsList.length > 0 ? effectsList.join(', ') : 'Ninguno';

            let desc = spell.Descripcion || 'Sin descripción';
            if (desc.length > 100) desc = desc.substring(0, 97) + '...';

            const cabecera = ok
                ? `-# ➺ ${emojiDe(spell)} | **${spell.Nombre}** · ${nombreEscalon(spell.Escalon)} ${vias} [${manaCost} de mana] - [\`⏳\`: ${castTime}]${ev?.modo === "mental" ? " · 🧠 solo mental" : ""}`
                : `-# ➺ 🔒 | ~~**${spell.Nombre}**~~ · ${nombreEscalon(spell.Escalon)} ${vias} — *${motivo}*`;
            return `${cabecera}\n-# *${desc}*\n-# *Efectos: [${effectsStr}]* · Maestría: ${nivel}`;
        }).join('\n');

        const hpMax = actor.stats?.hpMax ?? actor.perfil?.HP ?? actor.HP ?? 100;
        const manaMax = actor.stats?.manaMax ?? actor.perfil?.Mana ?? actor.Mana ?? 100;

        const lineaContenedor = contenedores.esDesafinado(actor) && actor.contenedor
            ? `\n- -# ${actor.contenedor.nombre}: ${contenedores.barraDurabilidad(actor.contenedor.durabilidad)}`
            : "";
        const mainContent = `### Hechizos Disponibles\n\n- -# Mana Disponible: ${actor.Mana}/${manaMax}\n- -# HP disponible: ${actor.HP}/${hpMax}\n- -# Elemento activo: ${elementoActivo(actor)}${lineaContenedor}`;

        // Discord: máximo 25 opciones por select. Un bloqueado aparece con el motivo en la descripción.
        const dropdownOptions = pagina.slice(0, MENU.MAX_OPCIONES).map(({ spell, ok, motivo, ev }) => {
            const manaCost = ev?.ok ? ev.costoMana : (spell.Costos?.mana ?? 0);
            const castTime = ev?.ok ? ev.tiempo : (spell.Mecanicas?.cast?.tiempo ?? 1);
            return {
                label: `${ok ? "" : "🔒 "}${spell.Nombre}`.substring(0, 100),
                value: `duelo${MENU.SEPARADOR}${spell._id}`,
                description: (ok ? `Costo mana: ${manaCost}, ⏳: ${castTime}.` : `Bloqueado: ${motivo}`).substring(0, 100),
                emoji: ok ? emojiDe(spell) : '🔒',
                default: false
            };
        });

        const sesId = sesion ? (sesion.sessionId || sesion.id) : "grimorio";
        const firstSpellImg = pagina[0]?.spell?.imagenURL || pagina[0]?.spell?.imagen || 'https://i.pinimg.com/1200x/93/ac/38/93ac3824d9c66ee139aa873a13feed33.jpg';

        const boton = (label, style, extra, disabled) => ({
            "type": 2,
            "style": style,
            "label": label,
            "emoji": null,
            "disabled": disabled,
            "custom_id": crearCustomId({
                action: "DuelAct",
                characterId: actor.ID,
                userId: actor.ownerId,
                extras: [extra, `${sesId}`, `${currentPage}`]
            })
        });

        return [
            {
                "type": 17,
                "accent_color": null,
                "spoiler": false,
                "components": [
                    { "type": 10, "content": mainContent },
                    { "type": 14, "divider": true, "spacing": 1 },
                    {
                        "type": 9,
                        "accessory": {
                            "type": 11,
                            "media": { "url": firstSpellImg },
                            "description": "Imagen del hechizo",
                            "spoiler": false
                        },
                        "components": [{ "type": 10, "content": listText.slice(0, 3900) }]
                    },
                    {
                        "type": 1,
                        "components": [
                            {
                                "type": 3,
                                "custom_id": crearCustomId({
                                    action: "UseSpell",
                                    characterId: actor.ID,
                                    userId: actor.ownerId,
                                    extras: [`${sesId}`]
                                }),
                                "options": dropdownOptions,
                                "placeholder": "Selecciona tu hechizo",
                                "min_values": 1,
                                "max_values": 1,
                                "disabled": dropdownOptions.length === 0
                            }
                        ]
                    }
                ]
            },
            {
                "type": 1,
                "components": [
                    boton("<", 2, "spells_atras", currentPage <= 1),
                    boton(">", 2, "spells_adelante", currentPage >= totalPages),
                    boton("Cerrar grimorio", 4, "spells_cerrar", false),
                    boton("¿Suerte?", 3, "spells_suerte", !filas.some(f => f.ok)),
                ]
            }
        ];
    }
}

module.exports = new CombatUI()
