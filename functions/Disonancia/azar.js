// ─── Aleatoriedad inyectable ─────────────────────────────────────────────────
// Todo el módulo tira dados con un `rng` (función que devuelve [0, 1)). En combate real es
// Math.random; en pruebas se usa una semilla o una secuencia fija.

/** Generador sembrado (mulberry32): misma semilla, misma secuencia. */
function crearAzar(semilla = Date.now()) {
    let a = (Number(semilla) >>> 0) || 1
    return function () {
        a = (a + 0x6D2B79F5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/** Secuencia fija para pruebas: devuelve los valores en orden y luego repite el último. */
function secuencia(...valores) {
    let i = 0
    return () => valores[Math.min(i++, valores.length - 1)]
}

/** ¿Sale una tirada de `pct` (0–100)? */
function tirada(rng, pct) {
    const p = Math.max(0, Math.min(100, Number(pct) || 0))
    if (p <= 0) return false
    if (p >= 100) return true
    return rng() * 100 < p
}

/** Elemento al azar de una lista (o null si está vacía). */
function elegir(rng, lista) {
    if (!lista?.length) return null
    return lista[Math.min(lista.length - 1, Math.floor(rng() * lista.length))]
}

/** Entero al azar en [min, max]. */
function entre(rng, min, max) {
    return min + Math.min(max - min, Math.floor(rng() * (max - min + 1)))
}

module.exports = { crearAzar, secuencia, tirada, elegir, entre, porDefecto: Math.random }
