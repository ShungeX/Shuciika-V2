const { crearCustomId } = require("../../../utils/constructores/customId");

// Mostrador de la Recepción del AIBO. Botones: interaction/eventos/recepcion_aibo.js
[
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
                        "url": "https://i.pinimg.com/1200x/ba/6a/1f/ba6a1f32178f9e49cfc97ea517934900.jpg"
                    },
                    "description": null,
                    "spoiler": false
                },
                "components": [
                    {
                        "type": 10,
                        "content": "# Recepción - AIBO"
                    },
                    {
                        "type": 10,
                        "content": "-# Ante ti hay un timbre diminuto, tan pequeña que te cuestionas si realmente sonara al presionar."
                    }
                ]
            },
            {
                "type": 1,
                "components": [
                    {
                        "type": 2,
                        "style": 2,
                        "label": "Tocar timbre",
                        "emoji": null,
                        "disabled": false,
                        "custom_id": crearCustomId({
                            action: "evento",
                            extras: ["recepcion_aibo", "tocar"]
                        })
                    },
                    {
                        "type": 2,
                        "style": 2,
                        "label": "Observar",
                        "emoji": null,
                        "disabled": false,
                        "custom_id": crearCustomId({
                            action: "evento",
                            extras: ["recepcion_aibo", "observar"]
                        })
                    }
                ]
            }
        ]
    }
]
