const crypto = require("crypto");
const clientdb = require("../../Server")
const interfazCreate = require('./combateUI');
const client = require("../../bot")
const sesionesCombate = require("./sesionesCombate")
const rewardCalculator = require("../Economia/rewardCalculator")

/** Suma el duelo al documento de amistad de la pareja si fue 1 vs 1 entre dos jugadores. */
async function registrarDueloAmistad(sesion, arrayWinner = []) {
    if (sesion.modeTest || sesion.teams?.length !== 2) return
    const [[a], [b]] = sesion.teams
    if (sesion.teams.some(t => t.length !== 1) || !a || !b || a.isNPC || b.isNPC) return
    const ganador = arrayWinner?.[0]?.ID ?? null
    const { registrarDuelo } = require("../Amistad/amistades")
    await registrarDuelo({ _id: a.ID, ownerID: a.ownerId }, { _id: b.ID, ownerID: b.ownerId }, ganador)
}

class duelManager {
    constructor() {
        this.sesiones = new Map()       // sessionId → sesionCombate
        this.enProceso = new Set()      // userIds con acción en curso
        this.enCombate = new Set()      // userIds que están en un combate activo
        this.client = null
    }

    init(client) {
        this.client = client;
        console.log("DuelManager conectado al Client exitosamente.");
    }

    /**
     * ID único por combate (alfanumérico, apto para customIds). Antes se usaba el ID
     * del canal espectador, lo que impedía tener más de un combate a la vez en todo el bot.
     */
    generarSessionId(longitud = 10) {
        const caracteres = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
        let id
        do {
            const bytes = crypto.randomBytes(longitud)
            id = Array.from(bytes, b => caracteres[b % caracteres.length]).join('')
        } while (this.sesiones.has(id))
        return id
    }

    crearSesion({sessionId = null, duelType, teams, apuestas = null, tipoApuesta = null, modeTest = false}) {
        sessionId = sessionId || this.generarSessionId()
        const sesionExistente = this.sesiones.get(sessionId)
        if (sesionExistente) {
            if (sesionExistente.state === "FINALIZADO") {
                this.destruirSesion(sessionId)
            } else {
                return null
            }
        }

        // Hechizos en memoria antes del primer turno (el combate nunca consulta Mongo por cast)
        require("./hechizos/cache").asegurar().catch(e => console.error("[duelManager] No se pudo precargar la caché de hechizos:", e.message))

        const sesion = new sesionesCombate({ sessionId, type: duelType, teams, apuestas, tipoApuesta, modeTest })
        sesion.on('jugadorDerrotado', (datos) => {
            console.log(`[Combate ${sessionId}] ${datos.victima?.Nombre} fue derrotado por ${datos.atacante?.Nombre}`)
        })

        sesion.on('combateFinalizado', async (datos) => {
          // try/finally: si la UI o las recompensas fallan, la sesión se destruye igual
          // (antes los jugadores quedaban marcados "en combate" hasta reiniciar el bot)
          try {
            const {sessionId, winners, arrayWinner = [], lossers, arrayLosser = [], typeWin} = datos || {};

            // Historial de duelos de la pareja (/rol amistad). Solo 1 vs 1 entre jugadores.
            registrarDueloAmistad(sesion, arrayWinner).catch(e => console.error("[duelManager] Error al registrar el duelo en amistades:", e.message));

            // Maestría de hechizos: usos contados en este combate (con topes anti-farmeo)
            require("./hechizos/maestria").persistirSesion(sesion).catch(e => console.error("[duelManager] Error al guardar la maestría:", e.message));

            // Contenedores: desgaste y carga reales contra NPCs; en duelos vuelven al estado inicial
            await require("../Contenedores/servicio").persistirSesion(sesion).catch(e => console.error("[duelManager] Error al guardar los contenedores:", e.message));

            // Disonancia: D_j de cada jugador (Soul.disonanciaJugador) y Recelo de la subzona
            if (!sesion.modeTest) await require("../Disonancia/integracion").persistirSesion(sesion).catch(e => console.error("[duelManager] Error al guardar la Disonancia:", e.message));

            // 1. Mostrar estado de 0 HP y log de derrota "sucumbido 💀" en la UI regular
            await interfazCreate.update(sesion, this.client);

            // 2. Evaluar si corresponde ejecutar una animación final según el orden de prioridades:
            // 1. Golpe devastador (1vs1 PvP o 1vsNPC)
            // 2. Derrota 1vs1 PvP (daño superior a su vida actual)
            // 3. Derrota exclusiva de NPC
            const animacionFinal = interfazCreate.evaluarAnimacionFinal(sesion, arrayWinner, arrayLosser);

            if (animacionFinal?.gif) {
                await interfazCreate.mostrarAnimacionFinal(sesion, this.client, animacionFinal);
                await new Promise(resolve => setTimeout(resolve, 5000));
            } else {
                // Cooldown regular de 4 segundos para visualizar las últimas acciones antes de cerrar el combate
                await new Promise(resolve => setTimeout(resolve, 4000));
            }

            // 3. Resolver recompensas y enviar la pantalla de GameOver final
            const rewardsMap = await rewardCalculator.resolve(sesion, arrayWinner, arrayLosser, client);

            // Salón de los Espejos: contador de Sosias, Invitación y recompensas del Anfitrión
            const encuentros = require("./habilidadesNPC/anfitrion/encuentros");
            const extrasAnfitrion = await encuentros.cerrarEncuentro(sesion).catch(e => { console.error("[duelManager] Error al cerrar el encuentro del Salón:", e.message); return new Map(); });
            encuentros.fusionarRecompensas(rewardsMap, extrasAnfitrion);

            await interfazCreate.updateGameOver(sesion, this.client, datos, rewardsMap);

            // Aviso para quien espera las recompensas (p. ej. reanudar la exploración)
            sesion.emit('recompensasListas', rewardsMap);
          } catch (error) {
            console.error(`[duelManager] Error al finalizar el combate ${sessionId}:`, error);
          } finally {
            // 4. Limpiar y destruir la sesión finalizada
            await this.destruirSesion(sessionId);
          }
        });

        sesion.on('actualizarUI', () => {
            interfazCreate.update(sesion, this.client).catch(e => console.error("[duelManager] Error al actualizar UI:", e))
        })

        this.sesiones.set(sessionId, sesion)

        // Registrar a todos los participantes como "en combate" (tanto ID de personaje como ownerId de usuario)
        sesion.getAllCombatientes().forEach(c => {
            if (c.ID) {
                this.enCombate.add(c.ID)
                this.enCombate.add(String(c.ID))
                if (!isNaN(Number(c.ID))) this.enCombate.add(Number(c.ID))
            }
            if (c.ownerId) {
                this.enCombate.add(c.ownerId)
                this.enCombate.add(String(c.ownerId))
            }
        })

        return sesion
    }

    getSesion(sessionId) {
        return this.sesiones.get(sessionId) ?? null
    }

    async destruirSesion(sessionId) {
        const sesion = this.sesiones.get(sessionId)
        if (!sesion) return

        // 1. Cancelar watchdog de turnos
        sesion.limpiarWatchdog?.()

        // 2. Liberar a todos los participantes tanto de sets en memoria como de transaccionCache
        const transaccionCache = require("../../utils/cache")
        for (const c of sesion.getAllCombatientes()) {
            if (c.ID) {
                this.enCombate.delete(c.ID)
                this.enCombate.delete(String(c.ID))
                if (!isNaN(Number(c.ID))) this.enCombate.delete(Number(c.ID))
                this.enProceso.delete(c.ID)
                this.enProceso.delete(String(c.ID))
                if (!isNaN(Number(c.ID))) this.enProceso.delete(Number(c.ID))
                await transaccionCache.deleteStatus(c.ID)
            }
            if (c.ownerId) {
                this.enCombate.delete(c.ownerId)
                this.enCombate.delete(String(c.ownerId))
                this.enProceso.delete(c.ownerId)
                this.enProceso.delete(String(c.ownerId))
            }
        }

        this.sesiones.delete(sessionId)
    }


    // ─── Protección contra acciones duplicadas ────────────────────────────────

    bloquearUsuario(userId) {
        if (!userId) return true
        const strId = String(userId)
        if (this.enProceso.has(userId) || this.enProceso.has(strId)) return false  // ya está procesando
        this.enProceso.add(userId)
        this.enProceso.add(strId)
        return true
    }

    desbloquearUsuario(userId) {
        if (!userId) return
        this.enProceso.delete(userId)
        this.enProceso.delete(String(userId))
        if (!isNaN(Number(userId))) this.enProceso.delete(Number(userId))
    }

    // ─── Consultas ────────────────────────────────────────────────────────────

    estaEnCombate(userId) {
        if (!userId) return false
        const sId = String(userId)
        const nId = Number(userId)
        if (this.enCombate.has(userId) || this.enCombate.has(sId) || (!isNaN(nId) && this.enCombate.has(nId))) {
            return true
        }
        for (const sesion of this.sesiones.values()) {
            if (sesion.state !== "FINALIZADO") {
                if (sesion.getAllCombatientes().some(c => String(c.ID) === sId || String(c.ownerId) === sId || (!isNaN(nId) && Number(c.ID) === nId))) {
                    return true
                }
            }
        }
        return false
    }

    getSesionDeUsuario(userId) {
        if (!userId) return null
        const sId = String(userId)
        const nId = Number(userId)
        for (const sesion of this.sesiones.values()) {
            if (sesion.state !== "FINALIZADO") {
                if (sesion.getCombatiente(userId) || sesion.getCombatiente(sId) || (!isNaN(nId) && sesion.getCombatiente(nId))) {
                    return sesion
                }
            }
        }
        return null
    }

    getDuel(duelId) {

        console.log(duelId)
        return this.activeDuels.get(duelId);
    }

    endDuel(duelId) {
        this.activeDuels.delete(duelId);
    }

    async sendDuelMessages(duel) {

        const espectadorJSON = await interfazCreate.duelBattleMessage(duel, duel.equipo1, duel.equipo2, true)
        const channel = await client.channels.fetch("1345239393786527784")


        if (!duel.espectador) {
            const message = await channel.send({ components: espectadorJSON, flags: ["IsComponentsV2"] })
            duel.espectador = message
        } else {
            duel.espectador.edit({ components: espectadorJSON, flags: ["IsComponentsV2"] })
        }


        const allPlayers = [...duel.equipo1, ...duel.equipo2]
        const humanPlayers = allPlayers.filter(player => !player.isNPC)

        const dmPromise = humanPlayers.map(async player => {
            try {
                const mdChannel = duel.MDChannels.get(player.ownerId);

                if (!mdChannel) {
                    throw new Error(`Canal MD no encontrado para el jugador ${player.Nombre} con la ID: ${player.ownerId}`)
                }

                const esDelEquipo1 = duel.equipo1.some(miembro => miembro.ID === player.ID);

                const rivales = esDelEquipo1 ? duel.equipo2 : duel.equipo1;

                const message = await interfazCreate.duelBattleMessage(duel, player, rivales, false)

                const messageToEdit = duel?.activeDMMessages?.get(player.ownerId);

                if (messageToEdit) {

                    await messageToEdit.edit({ components: message, flags: ["IsComponentsV2"] })
                } else {
                    const sentMessage = await mdChannel.send({ components: message, flags: ["IsComponentsV2"] })

                   await duel.activeDMMessages.set(player.ownerId, sentMessage);
                }


            } catch (error) {
                console.log(error)
            }
        })

        await Promise.all(dmPromise)
        console.warn("Mensajes enviados correctamente")

    }

    async personajeEnDuelo(playerID) {
        if (!playerID) return false;
        if (this.estaEnCombate(playerID)) return true;
        for (const sesion of this.sesiones.values()) {
            if (sesion.state !== "FINALIZADO") {
                if (sesion.getAllCombatientes().some(c => String(c.ID) === String(playerID) || String(c.ownerId) === String(playerID))) {
                    return true;
                }
            }
        }
        for (const duel of (this.activeDuels?.values() || [])) {
            const playerExist = duel.personajes?.some(p => String(p._id) === String(playerID) || String(p.id) === String(playerID));
            if (playerExist) {
                return true;
            }
        }
        return false;
    }


    createActionButtons(duel) {
        let attackDisable = false
        let defendDisable = false
        let bagDisable = false
        let spellsDisable = false
        let surrenderDisable = false

        if (duel.isNPC) {
            const npc = duel.personajes.find(p => p.isNPC === true)
            attackDisable = npc.restrictions.Attack === true
            defendDisable = npc.restrictions.Defend === true
            bagDisable = npc.restrictions.Bag === true
            spellsDisable = npc.restrictions.Spells === true
            surrenderDisable = npc.restrictions.Surrender === true
        }

        const buttonJSON = [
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
                        "style": 2,
                        "label": "Atacar",
                        "emoji": {
                            name: "sword",
                            id: "1370631600454504498"
                        },
                        "disabled": attackDisable,
                        "custom_id": `DuelAct-${duel.turnoActual.userAuthor}-${duel.turnoActual.ID}-attack-${duel.id}`
                    },
                    {
                        "type": 2,
                        "style": 2,
                        "label": "Defenderse",
                        "emoji": {
                            name: "yellowShield",
                            id: "1370631300616159233"
                        },
                        "disabled": defendDisable,
                        "custom_id": `DuelAct-${duel.turnoActual.onwerId}-${duel.turnoActual.ID}-defend-${duel.id}`
                    },
                    {
                        "type": 2,
                        "style": 2,
                        "label": (duel?.type === "exploration" || duel?.duelType === "exploration" || duel?.isExploracion === true) ? "Mochila" : "Inventario",
                        "emoji": {
                            name: "EmuNui",
                            id: "1370631281028890727"
                        },
                        "disabled": bagDisable,
                        "custom_id": `DuelAct-${duel.turnoActual.onwerId}-${duel.turnoActual.ID}-bag-${duel.id}`
                    },
                    {
                        "type": 2,
                        "style": 2,
                        "label": "Hechizos",
                        "emoji": {
                            name: "SpellBook",
                            id: "1370631319910092811"
                        },
                        "disabled": spellsDisable,
                        "custom_id": `DuelAct-${duel.turnoActual.onwerId}-${duel.turnoActual.ID}-spells-${duel.id}`
                    },
                    {
                        "type": 2,
                        "style": 4,
                        "label": "Rendirse",
                        "emoji": {
                            name: "whiteflagpepo",
                            id: "1370631336536047737",
                        },
                        "disabled": surrenderDisable,
                        "custom_id": `DuelAct-${duel.turnoActual.onwerId}-${duel.turnoActual.ID}-surrender-${duel.id}`
                    }
                ]
            }
        ]

        return buttonJSON
    }

    async actionGifSelect(action) {
        const actionGifs = {
            "attack": await getGifs("punch"),
            "defend": [
                "https://c.tenor.com/TeLGX2pYe94AAAAd/tenor.gif",
                "https://c.tenor.com/qkt_l6DMI6sAAAAd/tenor.gif",
                "https://c.tenor.com/rkQm2lOfRa0AAAAd/tenor.gif",
                "https://c.tenor.com/5iJ5pmSxVA4AAAAd/tenor.gif",
                "https://c.tenor.com/dDmhCv5dnTMAAAAd/tenor.gif",
                "https://c.tenor.com/B780LEn87eAAAAAd/tenor.gif",
                "https://c.tenor.com/bDi6iF-AAuQAAAAd/tenor.gif",
            ],
            "spell": [
                "https://c.tenor.com/-J0kOHQMBcYAAAAd/tenor.gif",
                "https://c.tenor.com/06Qk37qmP1wAAAAd/tenor.gif",
                "https://c.tenor.com/1ovlqNMdjsEAAAAd/tenor.gif",
                "https://c.tenor.com/qjzML-7bLkwAAAAd/tenor.gif",
                "https://c.tenor.com/u_SvcUXy2NwAAAAd/tenor.gif",
                "https://c.tenor.com/fHVO05yKkEQAAAAd/tenor.gif",
                "https://c.tenor.com/KuvSZ1kYPFAAAAAd/tenor.gif",
                "https://c.tenor.com/TPLVfoIGoEwAAAAd/tenor.gif"
            ],
            "spellFailed": [
                "https://c.tenor.com/mSqEgKfI3uUAAAAd/tenor.gif",
                "https://c.tenor.com/VQEadG8MqCMAAAAd/tenor.giff",
                "https://c.tenor.com/gjBx2zbdJjAAAAAC/tenor.gif",
                "https://c.tenor.com/W3jM5w2gvfoAAAAd/tenor.gif",
                "https://c.tenor.com/kEVg4dod34sAAAAd/tenor.gif",
                "https://c.tenor.com/pQ9jr5TqhUEAAAAd/tenor.gif",
                "https://c.tenor.com/clPun4-Kdu0AAAAd/tenor.gif",
            ],
            "bag": [
                "https://i.gifer.com/DXw.gif",
                "https://c.tenor.com/wiEN5dcIkHcAAAAd/tenor.gif",
                "https://nihonnoichigo.wordpress.com/wp-content/uploads/2017/07/t0qlw.gif",
                "https://c.tenor.com/vLWDELtNl6wAAAAd/tenor.gif",
                "https://c.tenor.com/0obmPDN7oeAAAAAd/tenor.gif",
                "https://c.tenor.com/HI0UBctzeRoAAAAd/tenor.gif",
                "https://c.tenor.com/E6l7l4t9ut4AAAAd/tenor.gif",
            ],
            "surrender": [
                "https://c.tenor.com/5lvXZOwWSq0AAAAd/tenor.gif"
            ]
        }

        if (action === "attack") {
            const actionAtacar = actionGifs[action]
            return actionAtacar.url
        }

        const gif = actionGifs[action]
        return gif ? gif[Math.floor(Math.random() * gif.length)] : "https://c.tenor.com/4jSSY5iIH-MAAAAC/tenor.gif"
    }

    async createCode(longitud = 6) {
        const caracteres = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
        const longitudCaracteres = caracteres.length;

        const randomValues = crypto.randomBytes(longitud);

        let resultado = "";

        for (let i = 0; i < longitud; i++) {
            const indice = randomValues[i] % longitudCaracteres;
            resultado += caracteres.charAt(indice);
        }

        return resultado;
    }

    async getObjetInfo(region, id) {
        const catalogoObjetos = require("../catalogoObjetos");
        return catalogoObjetos.getObjetoPorId(region, id) ?? null;
    }

    async useItem(session, caster, target, itemData) {
        const TurnProcessor = require("./turnProcessor");
        const targetIds = target ? [target.ID] : [];
        return await TurnProcessor.resolverObjetos(session, caster, itemData, targetIds);
    }

}


const duelSystem = new duelManager()

module.exports = { duelSystem }