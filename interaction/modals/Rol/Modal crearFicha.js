const { ChatInputCommandInteraction, ModalBuilder, ButtonBuilder, ActionRowBuilder, ButtonStyle, EmbedBuilder, Client } = require("discord.js")
const clientdb = require("../../../Server");
const db = clientdb.db("Server_db")
const userdb = db.collection("usuarios_server")
const db2 = clientdb.db("Rol_db")
const characters = db2.collection("Personajes")
const Cachedb = db2.collection("CachePJ")
const dataCache = new Map()
const { formatearTextoLim } = require("../../../utils/textStrings")
const { crearModal } = require("../../../utils/constructores/crearComponente");
const { crearCustomId } = require("../../../utils/constructores/customId");
const { construirJsonV2Personalidad } = require("../../../utils/constructores/construirPersonalidad");
const { marcarCorreccionUsada, construirEditorFichaCorreccion } = require("../../selectMenus/Rol/verificar_ficha");
const { parsearEspecialidades } = require("../../../utils/especialidades");
const { leerRespuestasOpinion, MENSAJE_YA_ENVIADA } = require("../../../utils/opinionFicha");
const CANAL_OPINIONES = "1009685257215287346";

module.exports = crearModal({
    customId: "actualizarPerfil",
    formatearTextoLim,

    ejecutar: async function ({ client, interaction, componentData: { extras }, options: { defaultField } }) {

        const [selectOption, messageIds] = extras
        const userfind = await userdb.findOne({ _id: interaction.user.id })
        const fechaRegex = /^(\d{1,2})[\/\-](\d{1,2})$/;

        // Validar y formatear elementos de la ficha
        if (messageIds) {
            const messag = await interaction.channel.messages.fetch(messageIds)
            switch (selectOption) {
                case "nombre":
                    const nombre = interaction.fields.getTextInputValue("nombrepj")

                    if (await Badwords()) {
                        return interaction.reply({ content: `¡Hey! El nombre **${nombre}** contiene malas palabras（︶^︶）\n-# [Verifica el nombre de tu personaje]`, flags: ["Ephemeral"] })
                    }

                    try {
                        await characters.updateOne({ _id: interaction.user.id }, {
                            $setOnInsert: {
                                created: Date.now(),
                            },
                            $set: {
                                Nombre: nombre,
                            }
                        }, { upsert: true })


                        await interaction.deferUpdate()

                        await this.updateMessage(interaction, messag, "character")

                    } catch (error) {
                        console.log("Error al actualizar el nombre", error)
                    }

                    return

                    break;
                case "apodo":
                    const apodo = interaction.fields.getTextInputValue("apodopj")

                    if (await Badwords(apodo)) {
                        return interaction.reply({ content: `¡Hey! El apodo **${apodo}** contiene malas palabras（︶^︶）\n-# [Verifica el apodo de tu personaje]`, flags: ["Ephemeral"] })
                    }

                    try {
                        await characters.updateOne({ _id: interaction.user.id }, {
                            $setOnInsert: {
                                created: Date.now(),
                            },
                            $set: {
                                Apodo: apodo,
                            }
                        }, { upsert: true })


                        await interaction.deferUpdate()

                        await this.updateMessage(interaction, messag, "character")
                    } catch (error) {
                        console.log("Error al actualizar el apodo", error)
                    }
                    break;
                case "edad":
                    const edadpj = interaction.fields.getTextInputValue("edadpj")

                    if (isNaN(edadpj)) {
                        return interaction.reply({ content: "Colocaste un valor incorrecto en **`Edad`** (・・;).\n `[Solo se admiten valores numericos]`", flags: ["Ephemeral"] })
                    }

                    const charDoc = await characters.findOne({ _id: interaction.user.id });
                    const esProfesorChar = charDoc?.estado?.Rol === "Docente" || charDoc?.estado?.Rol === "Profesor";
                    const minEdadChar = esProfesorChar ? 22 : 13;
                    const maxEdadChar = esProfesorChar ? 50 : 22;
                    const edadNum = parseInt(edadpj, 10);

                    if (edadNum < minEdadChar || edadNum > maxEdadChar) {
                        return interaction.reply({ content: `Colocaste un valor incorrecto en **\`Edad\`** (・・;).\n \`[Solo se permiten edades entre ${minEdadChar} y ${maxEdadChar}]\``, flags: ["Ephemeral"]   })
                    }

                    try {
                        await characters.updateOne({ _id: interaction.user.id }, {
                            $setOnInsert: {
                                created: Date.now(),
                            },
                            $set: {
                                Edad: edadpj,
                            }
                        }, { upsert: true })

                        await interaction.deferUpdate()

                        await this.updateMessage(interaction, messag, "character")
                    } catch (error) {
                        console.error("Error al actualizar la edad", error)
                    }



                    break;
                case "cumpleaños": {
                    const DIAS_POR_MES = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

                    function validarCumple(mes, dia) {
                        return Number.isInteger(mes) && mes >= 1 && mes <= 12
                            && Number.isInteger(dia) && dia >= 1 && dia <= DIAS_POR_MES[mes - 1];
                    }

                    let mes = null;
                    let dia = null;

                    try {
                        const rawMes = interaction.fields.getStringSelectValues("cumple_mes")?.[0];
                        if (rawMes) mes = parseInt(rawMes, 10);
                    } catch (e) {}

                    try {
                        const rawDia = interaction.fields.getTextInputValue("cumple_dia");
                        if (rawDia) dia = parseInt(rawDia, 10);
                    } catch (e) {}

                    if ((!mes || !dia)) {
                        try {
                            const rawCumple = interaction.fields.getTextInputValue("cumplepj");
                            const match = rawCumple?.match(/^(\d{1,2})[\/\-](\d{1,2})$/);
                            if (match) {
                                dia = parseInt(match[1], 10);
                                mes = parseInt(match[2], 10);
                            }
                        } catch (e) {}
                    }

                    if (!validarCumple(mes, dia)) {
                        return interaction.reply({ content: "Ese día no existe para ese mes, revísalo. ＞﹏＜", flags: ["Ephemeral"] });
                    }

                    const cumpleFormateado = `${String(dia).padStart(2, "0")}/${String(mes).padStart(2, "0")}`;

                    try {
                        await characters.updateOne({ _id: interaction.user.id }, {
                            $setOnInsert: {
                                created: Date.now(),
                            },
                            $set: {
                                Cumpleaños: cumpleFormateado,
                                cumpleaños: cumpleFormateado,
                                CumpleMes: mes,
                                cumpleMes: mes,
                                CumpleDia: dia,
                                cumpleDia: dia
                            }
                        }, { upsert: true });

                        await interaction.deferUpdate();

                        await this.updateMessage(interaction, messag, "character");
                    } catch (error) {
                        console.error("Error al actualizar el cumpleaños", error);
                    }

                    break;
                }
                case "ciudadorg":
                    const ciudadOrg = interaction.fields.getTextInputValue("ciudadpj")

                    if (await Badwords(ciudadOrg)) {
                        return interaction.reply({ content: `¡Hey! la ciudad **${ciudadOrg}** contiene malas palabras（︶^︶）\n-# [Verifica la ciudad de tu personaje]`, flags: ["Ephemeral"] })
                    }

                    try {
                        await characters.updateOne({ _id: interaction.user.id }, {
                            $setOnInsert: {
                                created: Date.now(),
                            },
                            $set: {
                                CiudadOrg: ciudadOrg,
                            }
                        }, { upsert: true })


                        await interaction.deferUpdate()

                        await this.updateMessage(interaction, messag, "character")

                    } catch (error) {
                        console.log("Error al actualizar la ciudad de origen", error)
                    }
                    break;
                case "personalidad":
                    if (extra) {
                        try {
                            await characters.updateOne({ _id: interaction.user.id }, {
                                $setOnInsert: {
                                    created: Date.now(),
                                },
                                $set: {
                                    Personalidad: extra,
                                }
                            }, { upsert: true })


                            const personalidadV2 = construirJsonV2Personalidad(interaction.user.id, extra, "crear_ficha");
                            if (!interaction.deferred && !interaction.replied) {
                                await interaction.update({ components: personalidadV2 });
                            } else {
                                await interaction.editReply({ components: personalidadV2 });
                            }

                            await this.updateMessage(interaction, messag, "character");
                        } catch (error) {
                            console.log("Error al actualizar la personalidad", error);
                        }
                        return;
                    }

                    const char = await characters.findOne({ _id: interaction.user.id });
                    const personalidadV2 = construirJsonV2Personalidad(interaction.user.id, char?.perfil?.Personalidad, "crear_ficha");
                    return interaction.reply({ components: personalidadV2, flags: ["Ephemeral", "IsComponentsV2"] });
                case "apellido":
                    const family = interaction.fields.getTextInputValue("familiapj")

                    if (await Badwords(family)) {
                        return interaction.reply({ content: `¡Hey! el apellido **${family}** contiene malas palabras（︶^︶）\n-# [Verifica el apellido de tu personaje]`, flags: ["Ephemeral"] })
                    }

                    try {
                        await characters.updateOne({ _id: interaction.user.id }, {
                            $setOnInsert: {
                                created: Date.now(),
                            },
                            $set: {
                                Familia: family,
                            }
                        }, { upsert: true })


                        await interaction.deferUpdate()

                        await this.updateMessage(interaction, messag, "character")

                    } catch (error) {
                        console.log("Error al actualizar el apellido", error)
                    }
                    break;
                case "especialidades":
                    const resultadoEsp = parsearEspecialidades(interaction.fields.getTextInputValue("especialidadpj"))
                    if (!resultadoEsp.ok) {
                        return interaction.reply({ content: `¡Ups! ${resultadoEsp.error}（︶^︶）\n-# [Escríbelas separadas por comas. Ej: Cocina, Deportes]`, flags: ["Ephemeral"] })
                    }
                    if (resultadoEsp.valor && await Badwords(resultadoEsp.lista.join(" "))) {
                        return interaction.reply({ content: `¡Hey! Tus especialidades contienen malas palabras（︶^︶）\n-# [Verifica las especialidades de tu personaje]`, flags: ["Ephemeral"] })
                    }
                    const especialidad = resultadoEsp.valor

                    try {
                        await characters.updateOne({ _id: interaction.user.id }, {
                            $setOnInsert: {
                                created: Date.now(),
                            },
                            $set: {
                                Especialidad: especialidad,
                            }
                        }, { upsert: true })


                        await interaction.deferUpdate()

                        await this.updateMessage(interaction, messag, "character")

                    } catch (error) {
                        console.log("Error al actualizar las especialidades", error)
                    }

                    break;
                case "historia":

                    const historia = interaction.fields.getTextInputValue("historiapj")

                    try {
                        await characters.updateOne({ _id: interaction.user.id }, {
                            $setOnInsert: {
                                created: Date.now(),
                            },
                            $set: {
                                Historia: historia,
                            }
                        }, { upsert: true })


                        await interaction.deferUpdate()

                        await this.updateMessage(interaction, messag, "character")

                    } catch (error) {
                        console.log("Error al actualizar la historia", error)
                    }

                    break;
                case "aspiracion":
                    const aspiracion = interaction.fields.getTextInputValue("aspiracion")

                    try {
                        await characters.updateOne({ _id: interaction.user.id }, {
                            $setOnInsert: {
                                created: Date.now(),
                            },
                            $set: {
                                aspiracion: aspiracion
                            }
                        }, { upsert: true })

                        await interaction.deferUpdate()
                        await this.updateMessage(interaction, messag, "character")
                    } catch (error) {
                        console.log("Error al actualizar aspiracion", error)
                    }
                    break;
                case "descripcion":

                    const descripcion = interaction.fields.getTextInputValue("descripcionset")
                    try {
                        await characters.updateOne({ _id: interaction.user.id }, {
                            $setOnInsert: {
                                created: Date.now(),
                            },
                            $set: {
                                Descripcion: descripcion,
                            }
                        }, { upsert: true })


                        await interaction.deferUpdate()

                        await this.updateMessage(interaction, messag, "character")

                    } catch (error) {
                        console.log("Error al actualizar la descripción", error)
                    }

                default:
            }

            return;
        }

        // La opinión no toca el mensaje de la ficha: se atiende antes de buscarlo
        if (selectOption === "opinion") {
            return this.enviarOpinion(client, interaction)
        }

        const messageId = userfind?.fichaStatus?.messageTemp
        const channel = await client.channels.fetch(userfind?.fichaStatus?.channelTemp)
        const msg = await channel.messages.fetch(messageId)
        let cacheCharacter = dataCache.get(interaction.user.id)


        if (!cacheCharacter) {
            const dbcharacter = await Cachedb.findOne({ _id: interaction.user.id });

            const obj = {
                nombre: dbcharacter?.nombre,
                apodo: dbcharacter?.apodo,
                edad: dbcharacter?.edad,
                sexo: dbcharacter?.sexo,
                pronombres: dbcharacter?.pronombres,
                cumpleaños: dbcharacter?.cumpleaños || (dbcharacter?.cumpleDia && dbcharacter?.cumpleMes ? `${String(dbcharacter.cumpleDia).padStart(2, '0')}/${String(dbcharacter.cumpleMes).padStart(2, '0')}` : null),
                cumpleMes: dbcharacter?.cumpleMes,
                cumpleDia: dbcharacter?.cumpleDia,
                ciudadOrg: dbcharacter?.ciudadOrg,
                personalidad: dbcharacter?.personalidad,
                familia: dbcharacter?.familia,
                especialidad: dbcharacter?.especialidad,
                historia: dbcharacter?.historia,
                peso: dbcharacter?.peso,
                estatura: dbcharacter?.estatura,
                gustos: dbcharacter?.gustos,
                avatarURL: dbcharacter?.avatarURL,
                rol: dbcharacter?.rol || "Estudiante",
            }

            dataCache.set(interaction.user.id, obj)

            cacheCharacter = dataCache.get(interaction.user.id)

        } else if (!cacheCharacter.rol) {
            const dbcharacter = await Cachedb.findOne({ _id: interaction.user.id });
            cacheCharacter.rol = dbcharacter?.rol || "Estudiante";
        }

        switch (selectOption) {
            case "nombre":
                const nombre = interaction.fields.getTextInputValue("nombrepj")

                if (await Badwords(nombre)) {
                    return interaction.reply({ content: `¡Hey! El nombre **${nombre}** contiene malas palabras（︶^︶）\n-# [Verifica el nombre de tu personaje]`, flags: ["Ephemeral"] })
                }

                try {
                    cacheCharacter.nombre = nombre
                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            nombre: nombre,
                        }
                    }, { upsert: true })


                    await interaction.deferUpdate()

                    await marcarCorreccionUsada(interaction.user.id, "nombre")
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "nombre")

                } catch (error) {
                    console.log("Error al actualizar el nombre", error)
                }

                return

                break;
            case "apodo":
                const apodo = interaction.fields.getTextInputValue("apodopj")

                if (await Badwords(apodo)) {
                    return interaction.reply({ content: `¡Hey! El apodo **${apodo}** contiene malas palabras（︶^︶）\n-# [Verifica el apodo de tu personaje]`, flags: ["Ephemeral"] })
                }

                try {
                    cacheCharacter.apodo = apodo
                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            apodo: apodo,
                        }
                    }, { upsert: true })


                    await interaction.deferUpdate()

                    await marcarCorreccionUsada(interaction.user.id, "apodo")
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "apodo")
                } catch (error) {
                    console.log("Error al actualizar el apodo", error)
                }
                break;
            case "edad":
                const edadpj = interaction.fields.getTextInputValue("edadpj")

                if (isNaN(edadpj)) {
                    return interaction.reply({ content: "Colocaste un valor incorrecto en **`Edad`** (・・;).\n `[Solo se admiten valores numericos]`", flags: ["Ephemeral"] })
                }

                const esProfesor = (cacheCharacter?.rol || userfind?.fichaStatus?.rol) === "Docente" || (cacheCharacter?.rol || userfind?.fichaStatus?.rol) === "Profesor";
                const minEdad = esProfesor ? 22 : 13;
                const maxEdad = esProfesor ? 50 : 22;
                const edadNum = parseInt(edadpj, 10);

                if (edadNum < minEdad || edadNum > maxEdad) {
                    return interaction.reply({ content: `Colocaste un valor incorrecto en **\`Edad\`** (・・;).\n \`[Solo se permiten edades entre ${minEdad} y ${maxEdad}]\``, flags: ["Ephemeral"] })
                }

                try {
                    cacheCharacter.edad = edadpj
                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            edad: edadpj,
                        }
                    }, { upsert: true })

                    await interaction.deferUpdate()

                    await marcarCorreccionUsada(interaction.user.id, "edad")
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "edad")
                } catch (error) {
                    console.error("Error al actualizar la edad", error)
                }



                break;
            case "cumpleaños": {
                const DIAS_POR_MES = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

                function validarCumple(mes, dia) {
                    return Number.isInteger(mes) && mes >= 1 && mes <= 12
                        && Number.isInteger(dia) && dia >= 1 && dia <= DIAS_POR_MES[mes - 1];
                }

                let mes = null;
                let dia = null;

                try {
                    const rawMes = interaction.fields.getStringSelectValues("cumple_mes")?.[0];
                    if (rawMes) mes = parseInt(rawMes, 10);
                } catch (e) {}

                try {
                    const rawDia = interaction.fields.getTextInputValue("cumple_dia");
                    if (rawDia) dia = parseInt(rawDia, 10);
                } catch (e) {}

                if ((!mes || !dia)) {
                    try {
                        const rawCumple = interaction.fields.getTextInputValue("cumplepj");
                        const match = rawCumple?.match(/^(\d{1,2})[\/\-](\d{1,2})$/);
                        if (match) {
                            dia = parseInt(match[1], 10);
                            mes = parseInt(match[2], 10);
                        }
                    } catch (e) {}
                }

                if (!validarCumple(mes, dia)) {
                    return interaction.reply({ content: "Ese día no existe para ese mes, revísalo.  ＞﹏＜", flags: ["Ephemeral"] });
                }

                const cumpleFormateado = `${String(dia).padStart(2, "0")}/${String(mes).padStart(2, "0")}`;

                try {
                    cacheCharacter.cumpleaños = cumpleFormateado;
                    cacheCharacter.cumpleMes = mes;
                    cacheCharacter.cumpleDia = dia;

                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            cumpleaños: cumpleFormateado,
                            cumpleMes: mes,
                            cumpleDia: dia
                        }
                    }, { upsert: true });

                    await interaction.deferUpdate();

                    await marcarCorreccionUsada(interaction.user.id, "cumpleaños");
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "cumpleaños");
                } catch (error) {
                    console.error("Error al actualizar el cumpleaños", error);
                }

                break;
            }
            case "ciudadorg":
                const ciudadOrg = interaction.fields.getTextInputValue("ciudadpj")

                if (await Badwords(ciudadOrg)) {
                    return interaction.reply({ content: `¡Hey! la ciudad **${ciudadOrg}** contiene malas palabras（︶^︶）\n-# [Verifica la ciudad de tu personaje]`, flags: ["Ephemeral"] })
                }

                try {
                    cacheCharacter.ciudadOrg = ciudadOrg
                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            ciudadOrg: ciudadOrg,
                        }
                    }, { upsert: true })


                    await interaction.deferUpdate()

                    await marcarCorreccionUsada(interaction.user.id, "ciudadorg")
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "ciudadorg")

                } catch (error) {
                    console.log("Error al actualizar el ciudad origen", error)
                }
                break;
            case "personalidad":
                if (extra) {
                    try {
                        cacheCharacter.personalidad = extra
                        await Cachedb.updateOne({ _id: interaction.user.id }, {
                            $setOnInsert: {
                                created: Date.now(),
                            },
                            $set: {
                                personalidad: extra,
                            }
                        }, { upsert: true });

                        const personalidadV2 = construirJsonV2Personalidad(interaction.user.id, extra, "crear_ficha");
                            if (!interaction.deferred && !interaction.replied) {
                                await interaction.update({ components: personalidadV2 });
                            } else {
                                await interaction.editReply({ components: personalidadV2 });
                            }

                            await marcarCorreccionUsada(interaction.user.id, "personalidad");
                            await this.updateMessage(interaction, msg, cacheCharacter, false, null, "personalidad");
                        } catch (error) {
                            console.log("Error al actualizar la personalidad", error);
                        }
                    return;
                }

                const personalidadV2 = construirJsonV2Personalidad(interaction.user.id, cacheCharacter?.personalidad, "crear_ficha");
                return interaction.reply({ components: personalidadV2, flags: ["Ephemeral", "IsComponentsV2"] });
            case "apellido":
                const family = interaction.fields.getTextInputValue("familiapj")

                if (await Badwords(family)) {
                    return interaction.reply({ content: `¡Hey! el apellido **${family}** contiene malas palabras（︶^︶）\n-# [Verifica el apellido de tu personaje]`, flags: ["Ephemeral"] })
                }

                try {
                    cacheCharacter.familia = family
                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            familia: family,
                        }
                    }, { upsert: true })


                    await interaction.deferUpdate()

                    await marcarCorreccionUsada(interaction.user.id, "apellido")
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "apellido")

                } catch (error) {
                    console.log("Error al actualizar el apellido", error)
                }
                break;
            case "especialidades":
                const resultadoEsp = parsearEspecialidades(interaction.fields.getTextInputValue("especialidadpj"))
                if (!resultadoEsp.ok) {
                    return interaction.reply({ content: `¡Ups! ${resultadoEsp.error}（︶^︶）\n-# [Escríbelas separadas por comas. Ej: Cocina, Deportes]`, flags: ["Ephemeral"] })
                }
                if (resultadoEsp.valor && await Badwords(resultadoEsp.lista.join(" "))) {
                    return interaction.reply({ content: `¡Hey! Tus especialidades contienen malas palabras（︶^︶）\n-# [Verifica las especialidades de tu personaje]`, flags: ["Ephemeral"] })
                }
                const especialidad = resultadoEsp.valor

                try {
                    cacheCharacter.especialidad = especialidad
                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            especialidad: especialidad,
                        }
                    }, { upsert: true })


                    await interaction.deferUpdate()

                    await marcarCorreccionUsada(interaction.user.id, "especialidades")
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "especialidades")

                } catch (error) {
                    console.log("Error al actualizar las especialidades", error)
                }

                break;
            case "historia":

                const historia = interaction.fields.getTextInputValue("historiapj")

                // En corrección, un modal vacío no debe borrar la historia existente
                if (!historia.trim()) {
                    const pjActual = await Cachedb.findOne({ _id: interaction.user.id }, { projection: { historia: 1, status: 1 } })
                    if (pjActual?.status?.estado === "solicita_cambio" && pjActual?.historia) {
                        return interaction.reply({ content: "Dejaste la historia vacía (・・;)\n-# Si no quieres cambiarla, vuelve a abrirla y envíala tal como está.", flags: ["Ephemeral"] })
                    }
                }

                try {
                    cacheCharacter.historia = historia
                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            historia: historia,
                        }
                    }, { upsert: true })


                    await interaction.deferUpdate()

                    await marcarCorreccionUsada(interaction.user.id, "historia")
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "historia")

                } catch (error) {
                    console.log("Error al actualizar la historia", error)
                }

                break;
            case "aspiracion":
                const aspiracion = interaction.fields.getTextInputValue("aspiracion")

                cacheCharacter.aspiracion = aspiracion
                try {
                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            aspiracion: aspiracion
                        }
                    }, { upsert: true })

                    await interaction.deferUpdate()
                    await marcarCorreccionUsada(interaction.user.id, "aspiracion")
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "aspiracion")
                } catch (error) {
                    console.log("Error al actualizar aspiracion", error)
                }
                break
            case "peso":
                const peso = interaction.fields.getTextInputValue("peso")

                if (isNaN(peso)) {
                    return interaction.reply({ content: "Colocaste un valor incorrecto en **`estatura`** (・・;).\n `[Solo se admiten valores numericos]`", flags: ["Ephemeral"] })
                }

                if (peso < 20 || peso > 120) {
                    return interaction.reply({ content: "Colocaste un valor incorrecto en **`peso`** (・・;).\n `[Solo se permiten pesos mayores a 20 y menores a 120]`", flags: ["Ephemeral"] })
                }

                cacheCharacter.peso = peso
                try {
                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            peso: peso
                        }
                    }, { upsert: true })

                    await interaction.deferUpdate()
                    await marcarCorreccionUsada(interaction.user.id, "peso")
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "peso")
                } catch (error) {
                    console.log("Error al actualizar peso", error)
                }
                break
            case "estatura":
                const estatura = interaction.fields.getTextInputValue("estatura")

                if (isNaN(estatura)) {
                    return interaction.reply({ content: "Colocaste un valor incorrecto en **`estatura`** (・・;).\n `[Solo se admiten valores numericos]`", flags: ["Ephemeral"] })
                }

                if (estatura < 120 || estatura > 210) {
                    return interaction.reply({ content: "Colocaste un valor incorrecto en **`estatura`** (・・;).\n `[Solo se permiten estaturas menores a 210 y mayores a 120]`", flags: ["Ephemeral"] })
                }


                cacheCharacter.estatura = estatura
                try {
                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            estatura: estatura
                        }
                    }, { upsert: true })

                    await interaction.deferUpdate()
                    await marcarCorreccionUsada(interaction.user.id, "estatura")
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "estatura")
                } catch (error) {
                    console.log("Error al actualizar estatura", error)
                }
                break
            case "gustos":
                const gustos = interaction.fields.getTextInputValue("gustos")

                cacheCharacter.gustos = gustos
                try {
                    await Cachedb.updateOne({ _id: interaction.user.id }, {
                        $setOnInsert: {
                            created: Date.now(),
                        },
                        $set: {
                            gustos: gustos
                        }
                    }, { upsert: true })

                    await interaction.deferUpdate()
                    await marcarCorreccionUsada(interaction.user.id, "gustos")
                    await this.updateMessage(interaction, msg, cacheCharacter, false, null, "gustos")
                } catch (error) {
                    console.log("Error al actualizar gustos", error)
                }
                break
            default:
        }



        async function Badwords(text) {
            const badwords = await import("bad-words");
            const filter = new badwords.Filter()



            if (filter.isProfane(text)) {
                return true
            } else {
                return false
            }
        }

        function validarYformatearFecha(input) {
            const diasPorMes = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // indice 0,  valor (0) dummy

            if (!fechaRegex.test(input)) {
                return { error: "Formato inválido. Usa DD/MM ＞﹏＜" };
            }

            let [_, diaStr, mesStr] = fechaRegex.exec(input);
            let dia = parseInt(diaStr);
            let mes = parseInt(mesStr);

            let posiblesFechas = [
                { dia: dia, mes: mes }, // Interpretación original
                { dia: mes, mes: dia }  // Interpretación intercambiada
            ];

            let fechaValida = posiblesFechas.find(f =>
                f.mes >= 1 && f.mes <= 12 && f.dia >= 1 && f.dia <= 31
            );

            if (!fechaValida) {
                return { error: "Fecha inválida. ¿Intentaste día/mes?" };
            }

            dia = fechaValida.dia;
            mes = fechaValida.mes;


            const maxDias = diasPorMes[mes];
            if (dia > maxDias) {
                const mensajeFeb = mes === 2 ? "\n¡Recuerda! Febrero tiene máximo 28 días (29 en año bisiesto) ＞﹏＜" : "";
                return { error: `Día inválido para ${nombreMes(mes)} (1-${maxDias})${mensajeFeb}` };
            }

            return `${diaStr.padStart(2, '0')}/${mesStr.padStart(2, '0')}`
        }

        function nombreMes(mes) {
            const meses = [
                "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
                "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
            ];
            return meses[mes - 1];
        }

    },

    // Opinión de "Da tu opinión": una sola vez por ficha (CachePJ.opinionEnviada)
    enviarOpinion: async function (client, interaction) {
        const userId = interaction.user.id
        const respuestas = leerRespuestasOpinion(interaction.fields)
        const ficha = await Cachedb.findOne({ _id: userId }, { projection: { nombre: 1 } })

        if (ficha) {
            // Marca atómica: si el modal se envía dos veces, solo una pasa
            const marca = await Cachedb.updateOne(
                { _id: userId, opinionEnviada: { $ne: true } },
                { $set: { opinionEnviada: true, opinionFecha: Date.now() } }
            )
            if (marca.modifiedCount === 0) {
                return interaction.reply({ content: MENSAJE_YA_ENVIADA, flags: ["Ephemeral"] })
            }
        }

        const color = !respuestas.puntuacion ? 0x99AAB5 : respuestas.puntuacion <= 2 ? 0xED4245 : respuestas.puntuacion === 3 ? 0xFEE75C : 0x57F287

        const embed = new EmbedBuilder()
            .setTitle("Opinión · Crear ficha")
            .setColor(color)
            .addFields(
                { name: "¿Qué tan fácil fue?", value: respuestas.facilidad, inline: false },
                { name: "¿Algo le trabó?", value: respuestas.trabas, inline: false },
                { name: "¿Qué cambiaría o agregaría?", value: respuestas.comentario || "-# Sin comentario", inline: false },
                { name: "Usuario", value: `${interaction.user.username} (<@${userId}>)`, inline: true },
            )
            .setTimestamp()

        if (ficha?.nombre) embed.addFields({ name: "Personaje", value: `${ficha.nombre}`, inline: true })

        try {
            const canal = await client.channels.fetch(CANAL_OPINIONES)
            await canal.send({ embeds: [embed] })
        } catch (error) {
            console.log("Error al enviar la opinión de crear ficha", error)
            // Si no llegó, se libera la marca para que pueda intentarlo de nuevo
            if (ficha) await Cachedb.updateOne({ _id: userId }, { $unset: { opinionEnviada: "", opinionFecha: "" } }).catch(() => { })
            return interaction.reply({ content: "No pude enviar tu opinión ahora mismo (；′⌒`) Inténtalo de nuevo en un rato.", flags: ["Ephemeral"] })
        }

        return interaction.reply({ content: "¡Gracias por contarnos cómo te fue! Apreciamos a todas las personitas que se toman el tiempo de hacerlo (✿◡‿◡)", flags: ["Ephemeral"] })
    },

    updateMessage: async function (interaction, message, data, externo, info, campoModificado) {
        const { messageBuild } = require("../../../handlers/CMDHandler/Rol/Personajes/Configurar personaje");
        if (data === "character") {
            const userCache = await userdb.findOne({ _id: interaction.user.id })
            const char = await characters.findOne({ _id: interaction.user.id })

            const previewCharacter = await messageBuild(char, userCache, interaction, message.id)

            try {
                await message.edit({ components: previewCharacter })
            } catch (error) {
                console.log("Ocurrio un error al intentar mostrar el mensaje", error)
            }

            return;
        }

        // Si se actualizó un campo de una ficha, marcar el permiso de corrección correspondiente
        const campoAfectado = campoModificado || (externo ? info?.action : null);
        if (campoAfectado) {
            await marcarCorreccionUsada(interaction.user.id, campoAfectado);
        }

        if (!message) {
            try {
                const userfind = await userdb.findOne({ _id: interaction.user.id });
                if (userfind?.fichaStatus?.channelTemp && userfind?.fichaStatus?.messageTemp) {
                    const ch = await interaction.client.channels.fetch(userfind.fichaStatus.channelTemp);
                    message = await ch.messages.fetch(userfind.fichaStatus.messageTemp);
                }
            } catch (e) {
                console.log("No se pudo obtener message en updateMessage:", e.message);
            }
        }

        // Si la ficha está en estado "solicita_cambio", actualizar usando construirEditorFichaCorreccion
        const dbpj = await Cachedb.findOne({ _id: interaction.user.id });
        if (dbpj?.status?.estado === "solicita_cambio") {
            const editorComponents = construirEditorFichaCorreccion(dbpj, interaction.user.id);
            try {
                if (message) {
                    await message.edit({ components: editorComponents });
                }
            } catch (error) {
                console.log("Ocurrio un error al intentar mostrar el mensaje de corrección", error);
            }
            return;
        }

        if (externo) {
            data = dataCache.get(info.userId)

            if (!data) {
                const dbcharacter = await Cachedb.findOne({ _id: interaction.user.id });

                const obj = {
                    nombre: dbcharacter?.nombre,
                    apodo: dbcharacter?.apodo,
                    edad: dbcharacter?.edad,
                    sexo: dbcharacter?.sexo,
                    pronombres: dbcharacter?.pronombres,
                    cumpleaños: dbcharacter?.cumpleaños || (dbcharacter?.cumpleDia && dbcharacter?.cumpleMes ? `${String(dbcharacter.cumpleDia).padStart(2, '0')}/${String(dbcharacter.cumpleMes).padStart(2, '0')}` : null),
                    cumpleMes: dbcharacter?.cumpleMes,
                    cumpleDia: dbcharacter?.cumpleDia,
                    ciudadOrg: dbcharacter?.ciudadOrg,
                    personalidad: dbcharacter?.personalidad,
                    familia: dbcharacter?.familia,
                    especialidad: dbcharacter?.especialidad,
                    historia: dbcharacter?.historia,
                    peso: dbcharacter?.peso,
                    estatura: dbcharacter?.estatura,
                    gustos: dbcharacter?.gustos,
                    avatarURL: dbcharacter?.avatarURL,
                    rol: dbcharacter?.rol || "Estudiante",
                }

                dataCache.set(interaction.user.id, obj)

                data = dataCache.get(interaction.user.id)

            }

            data[info.action] = info.option
            if (info.pronombres !== undefined) {
                data.pronombres = info.pronombres
            }
        }

        const esProfesor = data?.rol === "Docente" || data?.rol === "Profesor";
        const camposRequeridos = ["nombre", "edad", "sexo", "cumpleaños", "ciudadOrg", "personalidad"];
        if (esProfesor) {
            camposRequeridos.push("aspiracion");
        }
        const validSend = camposRequeridos.every(campo => data?.[campo])

        const previewCharacter = [
            {
                "type": 10,
                "content": `${interaction.user}`
            },
            {
                "type": 17,
                "accent_color": 8211391,
                "spoiler": false,
                "components": [
                    {
                        "type": 9,
                        "accessory": {
                            "type": 11,
                            "media": {
                                "url": `${data?.avatarURL || "https://res.cloudinary.com/dn1cubayf/image/upload/f_auto,q_auto/v1/Resources/unknowncharacter"}`
                            },
                            "description": null,
                            "spoiler": false
                        },
                        "components": [
                            {
                                "type": 10,
                                "content": `# ${data?.nombre || "**Tu nombre estara aqui**"} *[${data?.apodo || "Sin apodo"}]* `
                            },
                            {
                                "type": 10,
                                "content": data?.historia ? "-# `Historia:`\n\n" + `${formatearTextoLim(data?.historia, 270)}` :
                                    "-# `Historia:`\n-# *in rol / no establecida*"
                            }
                        ]
                    },
                    {
                        "type": 9,
                        "accessory": {
                            "type": 2,
                            "style": 2,
                            "label": "Establecer foto",
                            "emoji": null,
                            "disabled": false,
                            "custom_id": crearCustomId({
                                action: "crear_ficha",
                                userId: interaction.user.id,
                                extras: ["foto"]
                            })
                        },
                        "components": [
                            {
                                "type": 10,
                                "content": "** **"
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
                        "content": "# Información: \n-# `🎎` **Sexo Biológico:** " + (data?.sexo ? `${data.sexo}${data?.pronombres ? ` (${data.pronombres})` : ''}` : "** **") +
                            "\n-# `🍭` **Edad:** " + `${data?.edad || "** **"}` + "\n-# `🎂` **Cumple:** " + `${data?.cumpleaños || (data?.cumpleDia && data?.cumpleMes ? `${String(data.cumpleDia).padStart(2, '0')}/${String(data.cumpleMes).padStart(2, '0')}` : "** **")}` + "\n-# `🛫` **C/Org:** "
                            + `${data?.ciudadOrg || "** **"}` + "\n-# `👑` **Linaje Familiar:** " + `${data?.familia || "** **"}` +
                            "\n-# `🎭` **Personalidad:** " + `${data?.personalidad || "** **"}` + "\n-# `🏈` **Especialidades:** " + `${data?.especialidad || "** **"}` +
                            "\n\n-# `📏` **Estatura:** " + `${data?.estatura ? `${data.estatura}cm` : "** **"}` +
                            "\n-# `🪨` **Peso:** " + `${data?.peso ? `${data.peso}kg` : "** **"}`
                    },
                    {
                        "type": 10,
                        "content": "-# `Más opciones se irán agregando en un futuro`"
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
                                "type": 3,
                                "custom_id": `crear_ficha-${interaction.user.id}`,
                                "options": [
                                    {
                                        "label": "» Nombre .ᐟ.ᐟ",
                                        "value": `nombre`,
                                        "description": "El nombre de tu personaje",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": "» Apodo (opcional) .ᐟ.ᐟ",
                                        "value": `apodo`,
                                        "description": "El apodo de tu personaje",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": "» Sexo & Pronombres .ᐟ.ᐟ",
                                        "value": `sexo`,
                                        "description": "Sexo biológico y pronombres de tu personaje",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": "» Edad .ᐟ.ᐟ",
                                        "value": `edad`,
                                        "description": "La edad de tu personaje",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": "» Cumpleaños .ᐟ.ᐟ",
                                        "value": `cumpleaños`,
                                        "description": "Día de cumpleaños (DD/MM)",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": "» Ciudad de origen .ᐟ.ᐟ",
                                        "value": `ciudadorg`,
                                        "description": "Ciudad en la que nació",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": "» Linaje Familiar (opcional) .ᐟ.ᐟ",
                                        "value": `apellido`,
                                        "description": "Apellido ",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": "» Personalidad .ᐟ.ᐟ",
                                        "value": `personalidad`,
                                        "description": "Estructura MBTI",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": "» Especialidades (opcional).ᐟ.ᐟ",
                                        "value": `especialidades`,
                                        "description": "Actividades en las que es bueno",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": "» Peso (opcional).ᐟ.ᐟ",
                                        "value": `peso`,
                                        "description": "El peso de tu personaje (kg)",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": "» estatura (opcional).ᐟ.ᐟ",
                                        "value": `estatura`,
                                        "description": "Que tan alto o bajo es tu personaje",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": "» Establecer historia (opcional)",
                                        "value": `historia`,
                                        "description": "El transfondo del personaje",
                                        "emoji": null,
                                        "default": false
                                    },
                                    {
                                        "label": esProfesor ? "» Argumentación .ᐟ.ᐟ" : "» Aspiración (opcional)",
                                        "value": `aspiracion`,
                                        "description": esProfesor ? "Explica por qué deseas ser docente" : "¿Cual es tu proposito?",
                                        "emoji": null,
                                        "default": false
                                    }
                                ],
                                "placeholder": "Personaliza tu personaje",
                                "min_values": 1,
                                "max_values": 1,
                                "disabled": false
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
                                "style": 3,
                                "label": "Guía / Tutorial",
                                "emoji": null,
                                "disabled": false,
                                "custom_id": crearCustomId({
                                    action: "crear_ficha",
                                    userId: interaction.user.id,
                                    extras: ["guia"]
                                })
                            },
                            {
                                "type": 2,
                                "style": 2,
                                "label": "Da tu opinión",
                                "emoji": null,
                                "disabled": false,
                                "custom_id": crearCustomId({
                                    action: "crear_ficha",
                                    userId: interaction.user.id,
                                    extras: ["opinion"]
                                })
                            },
                            {
                                "type": 2,
                                "style": 1,
                                "label": "Enviar ficha",
                                "emoji": null,
                                "disabled": !validSend,
                                "custom_id": crearCustomId({
                                    action: "crear_ficha",
                                    userId: interaction.user.id,
                                    extras: ["enviar_Ficha"]
                                })
                            }
                        ]
                    }
                ]
            }
        ]

        try {
            await message.edit({ components: previewCharacter })
        } catch (error) {
            console.log("Ocurrio un error al intentar mostrar el mensaje", error)
        }


    }
},
)