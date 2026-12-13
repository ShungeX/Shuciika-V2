const path = require('path');

const apertura = require(path.join(__dirname, '..', '..', '..', 'functions', 'Apertura', 'apertura.js'));

module.exports = {
    id: "sonar_campana",
    nombre: "Apertura — Sonar la Campana",
    descripcion: "Suena la Campana de la apertura (cartas finales, edición de cartas pre-apertura y avisos). Solo suena una vez. NO usar en el diálogo de la ceremonia: ahí la Campana se suena solo desde el panel y este hook no hace nada.",

    ejecutar: async function (payload = {}) {
        if (payload.context?.eventoGrupal) {
            console.log('[Hook: sonar_campana] Ignorado: el diálogo es de un evento grupal; la Campana se suena solo desde el panel.');
            return;
        }
        const r = await apertura.sonarCampana({ origen: 'dialogo' });
        if (r.yaSonada) console.log('[Hook: sonar_campana] La Campana ya había sonado; no se repite.');
    }
};
