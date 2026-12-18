const { crearStringSelectMenu } = require("../../../utils/constructores/crearComponente");
const servicio = require("../../../functions/Mascotas/servicio");
const pantallas = require("../../../functions/Mascotas/pantallas");
const vista = require("../../../functions/Mascotas/vista");
const N = require("../../../functions/Mascotas/nucleo");
const catalogoObjetos = require("../../../functions/catalogoObjetos");

// Selectores del sistema de mascotas (characterId vacío → personaje activo de quien pulsa):
//   activar → cambia la mascota activa             pets-{userId}--activar-{origen}
//   especie → huevo administrador: elige especie   pets-{userId}--especie-[{region}]-{id}
module.exports = crearStringSelectMenu({
    customId: "pets",
    soloAutor: true,
    requirements: {
        character: { obtener: true, required: true },
        soul: { obtener: true, required: false }
    },
    optionNames: ["petId"],

    ejecutar: async ({ interaction, character, soul, componentData: { extras }, options: { petId } }) => {
        const [accion, origenRaw, idObjeto] = extras;
        const userId = interaction.user.id;
        const origen = origenRaw === "e" ? "e" : "p";
        const efimero = (content) => interaction.reply({ content, flags: ["Ephemeral"], allowedMentions: { parse: [] } });

        if (accion === "especie") {
            // Solo cambia el panel: el huevo se consume al pulsar «Cuidarlo yo» o «Usar incubadora»
            const def = catalogoObjetos.getObjetoPorId(origenRaw, idObjeto);
            if (!def || !N.esHuevoAdmin({ ...def, Region: def.Region || origenRaw })) return efimero(vista.mensajeDe({ motivo: "no_es_huevo" }));
            const pantalla = await pantallas.nuevoHuevo({ userId, character, soul, def: { ...def, Region: def.Region || origenRaw }, especieId: petId });
            return interaction.update({ components: pantalla.components, allowedMentions: { parse: [] } });
        }

        if (accion !== "activar") return efimero(vista.mensajeDe({ motivo: "accion_invalida" }));

        const r = await servicio.activar({ character, petId });
        if (!r.ok) return efimero(vista.mensajeDe(r));

        const pantalla = await pantallas.mascotas({
            userId, character, puedeCuidar: true, origen,
            aviso: `\`[🐾]\` **${r.pet.Nombre}** te acompaña ahora.`,
            momento: "activar",
        });
        await interaction.update({ components: pantalla.components, allowedMentions: { parse: [] } });
        return pantallas.anunciar(interaction, pantalla);
    }
});
