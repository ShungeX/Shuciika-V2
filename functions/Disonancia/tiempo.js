// ─── Día natural de México ───────────────────────────────────────────────────
// DECIDIDO: el Recelo decae por día calendario en hora de Ciudad de México, no por el día del
// sistema ni por ventanas de 24 h.

const { DateTime } = require("luxon")

/** "YYYY-MM-DD" del día calendario de `fecha` en la zona dada. */
function diaMexico(fecha = new Date(), zona = "America/Mexico_City") {
    const dt = fecha instanceof Date ? DateTime.fromJSDate(fecha) : DateTime.fromISO(String(fecha))
    return dt.setZone(zona).toISODate()
}

/** Días calendario completos entre dos claves "YYYY-MM-DD" (b − a, nunca negativo). */
function diasEntre(a, b) {
    if (!a || !b) return 0
    const da = DateTime.fromISO(a, { zone: "utc" })
    const db = DateTime.fromISO(b, { zone: "utc" })
    return Math.max(0, Math.round(db.diff(da, "days").days))
}

module.exports = { diaMexico, diasEntre }
