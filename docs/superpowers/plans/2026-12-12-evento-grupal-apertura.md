# Evento grupal de la apertura — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Objetivo:** un motor de eventos grupales guardado en la base. Su primer uso es la
ceremonia de apertura: se publica un mensaje colaborativo con «Cerrar tus ojos», el panel
lanza el diálogo por MD a todos a la vez y cuenta quién terminó, y la Campana (manual)
abre todos los comandos. En Navi, la Campana es de prueba.

**Arquitectura:** las reglas sin estado (documento, conteos, mensaje, validaciones) viven
en `functions/EventosGrupales/nucleo.js`. El servicio con Mongo y Discord reemplaza a
`functions/eventosManager.js` y recibe sus dependencias inyectadas, para poder probarlo sin
Discord. La Campana de prueba vive en memoria, dentro de `functions/Apertura/apertura.js`.
`accesoComandos.puedeUsar` le pregunta a la Apertura si los comandos están abiertos. El
panel de Apertura del dashboard añade el bloque «Ceremonia».

**Stack:** Node (CommonJS), discord.js v14, MongoDB, `node:test`. Dashboard: Vite + JS
vanilla (módulos ES).

**Spec:** `docs/superpowers/specs/2026-12-12-evento-grupal-apertura-design.md` (en Navi/navi).

## Restricciones globales

- Navi y Shuciika comparten la base de datos. **En Navi nada escribe `campanaSonada`, ni
  corre el trabajo de cartas, ni manda avisos de la Campana.** Tampoco
  `reiniciarCampana` persiste nada en Navi.
- Documento del evento: `Server_db.eventos_grupales`, `_id: "<eventoId>:<entorno.nombre>"`
  (por ejemplo `"apertura:navi"`).
- El personaje siempre sale de `usuarios_server.nix.personajeActivo` (vía
  `dialogoManager.obtenerPersonajeActivo`), nunca del ID de Discord.
- El log guarda como mucho 500 entradas (`$push` con `$slice: -500`). En consola sale así:
  `[EventoGrupal:<eventoId>] <tipo> · <nombre> (<userId>) · <texto>`.
- El contador del mensaje se edita como mucho una vez cada 10 s. Los envíos van con
  `enTandas(..., { porSegundo: 10 })`.
- La Campana nunca suena sola. El diálogo de la ceremonia no usa el hook `sonar_campana`.
- Los endpoints usan `guardiaPanel(req, res)`.
- Los módulos nuevos no hacen `require("../Server")` arriba del archivo, para que las
  pruebas puedan cargarlos.
- Commits: siempre por ruta (`git commit -- <rutas>`), nunca `-a`. Navi está en la rama
  `dev` y tiene un archivo ajeno modificado (`Boton crear_fichas.js`) que no se toca. En
  webDiscord, `main` despliega a Netlify: no se hace push del panel hasta que el bot con los
  endpoints esté desplegado.

## Puntos a vigilar en la revisión

1. Dos clics casi simultáneos en «Cerrar tus ojos»: la persona queda apuntada una sola vez
   y el segundo clic responde «ya dentro». Prueba en la Tarea 3.
2. Pulsar «Cerrar tus ojos» después del lanzamiento (porque el mensaje aún no se editó):
   responde «cerrado» y no apunta a nadie. Prueba en la Tarea 3.
3. Doble clic en «Lanzar»: el segundo devuelve «Ya se lanzó.» y nadie recibe el diálogo
   dos veces. Prueba en la Tarea 3.
4. Reiniciar la Campana desde Navi cuando la real ya sonó en Shuciika (`campanaSonada: true`
   cargado de la base): no se escribe nada y `campanaSonada` sigue en `true`. Prueba en la
   Tarea 2.
5. Termina el diálogo alguien que no está en `enviado` (por ejemplo, está en `fallo`), o
   `marcarTerminado` lanza un error: no cambia nada y el diálogo no se rompe. Prueba en la
   Tarea 4.

---

### Task 1: Núcleo puro de eventos grupales

**Archivos:**
- Crear: `functions/EventosGrupales/nucleo.js`
- Crear: `tests/eventosGrupales/nucleo.test.js`
- Modificar: `package.json` (script `"test:eventos-grupales": "node --test --test-force-exit \"tests/eventosGrupales/*.test.js\""`)

**Interfaces que produce** (todas puras; no leen ni escriben la base):
- `MARCADOR = "{apuntados}"`, `TOPE_LOG = 500`
- `idDoc(eventoId: string, entorno: string): string` → `"apertura:navi"`
- `docNuevo(eventoId, entorno, { dialogoId = null, mensajeArchivo = null } = {}): Doc`.
  Devuelve `{ _id, eventoId, entorno, dialogoId, mensajeArchivo, estado: "abierto", mensaje: null, lanzadoEn: null, participantes: [], log: [] }`.
- `participanteNuevo({ userId, usuario, charId, nombre, ahora }): Participante`.
  Devuelve `{ userId, usuario, charId, nombre, apuntadoEn: ahora, estado: "apuntado", motivo: null }`.
- `entradaLog({ t, tipo, texto, userId = null, nombre = null }): { t, tipo, texto, userId, nombre }`
- `lineaConsola(eventoId, entrada): string` → `[EventoGrupal:apertura] apuntado · Ana (123) · texto`.
  Si falta el usuario, se omite el tramo `· nombre (id)`.
- `conteos(doc): { apuntados, recibieron, fallaron, terminaron }`. `apuntados` es el total
  de participantes. `recibieron` cuenta los `enviado` más los `terminado`.
- `filtroApuntar(id, userId)` → `{ _id: id, estado: "abierto", "participantes.userId": { $ne: userId } }`
- `rellenarMensaje(components, { apuntados, lanzado = false }): components`. Trabaja sobre
  una copia profunda.
  - Sin lanzar: cambia `MARCADOR` por el número en cada `content`.
  - Lanzado: quita todo botón (type 2) cuyo `custom_id` termine en `-cerrar_ojos`, quita las
    filas (type 1) que se queden vacías, y cambia el `content` que trae `MARCADOR` por
    `-# La ceremonia ha comenzado · ${apuntados} asistentes`.
- `validarDialogo(dialogo): string|null`. Devuelve:
  - `"No existe ese diálogo."` si es null;
  - `"Es un diálogo de servidor; hace falta uno MD."` si `modo === "servidor"`;
  - `"El diálogo está en borrador."` si `estado === "borrador"`;
  - `null` si todo está bien.
- `motivoNoReiniciar(doc, esProduccion): string|null` →
  `"En Shuciika solo se puede reiniciar antes de lanzar."` si `esProduccion && doc.estado === "lanzado"`.
- `publico(doc): { eventoId, entorno, dialogoId, estado, mensaje, lanzadoEn, conteos, participantes, log }`.
  El `log` trae las últimas 100 entradas, la más nueva primero.

- [ ] **Paso 1: Escribir las pruebas** en `tests/eventosGrupales/nucleo.test.js`:
  - `idDoc("apertura","navi") === "apertura:navi"`.
  - `docNuevo` empieza en `estado: "abierto"`, sin participantes ni log.
  - `conteos` de un documento con `[apuntado, enviado, terminado, fallo]` da `{ apuntados: 4, recibieron: 2, fallaron: 1, terminaron: 1 }`.
  - `filtroApuntar("apertura:navi","1")` es exactamente el objeto de arriba.
  - Para `rellenarMensaje` se usa un contenedor con
    `{type:10, content:"-# Han cerrado los ojos: {apuntados}"}` y una fila con los botones
    `evento---ceremonia_apertura-cerrar_ojos` y `evento---ceremonia_apertura-observar`:
    - con `{apuntados: 3}`, el texto queda `"-# Han cerrado los ojos: 3"` y siguen los dos botones;
    - con `{apuntados: 3, lanzado: true}`, queda solo «observar» y el texto es `"-# La ceremonia ha comenzado · 3 asistentes"`;
    - el objeto original no cambia.
  - Las cuatro salidas de `validarDialogo` y las dos de `motivoNoReiniciar` (en producción y
    lanzado da el mensaje; fuera de producción da `null`).
  - `publico` con 120 entradas de log devuelve 100, y la primera es la más nueva.
  - `lineaConsola` con usuario y sin usuario.
- [ ] **Paso 2:** `npm run test:eventos-grupales`. Esperado: falla con `Cannot find module`.
- [ ] **Paso 3:** implementar `functions/EventosGrupales/nucleo.js` con las firmas de arriba.
- [ ] **Paso 4:** `npm run test:eventos-grupales`. Esperado: todo pasa.
- [ ] **Paso 5:** commit, incluyendo el spec y este plan:
  `git add -- functions/EventosGrupales/nucleo.js tests/eventosGrupales/nucleo.test.js package.json docs/superpowers && git commit -m "Eventos grupales: núcleo puro" -- functions/EventosGrupales/nucleo.js tests/eventosGrupales/nucleo.test.js package.json docs/superpowers`

---

### Task 2: La Campana abre los comandos y Campana de prueba en Navi

**Archivos:**
- Modificar: `functions/Apertura/apertura.js`
- Modificar: `config/accesoComandos.js` (`puedeUsar`)
- Crear: `tests/eventosGrupales/campana.test.js`

**Interfaces:**
- Produce en `apertura.js`:
  - `comandosAbiertos(): boolean` → `Boolean(estado.campanaSonada || campanaPrueba)`, donde
    `campanaPrueba` es una variable del módulo que solo vive en memoria.
  - `sonarCampana({ origen })`:
    - Si `entorno.esProduccion` es `false`: si ya estaba abierta (`comandosAbiertos()`)
      devuelve `{ ok:false, yaSonada:true, estado }`. Si no, hace `campanaPrueba = true`,
      escribe en consola `🔔 [Apertura] Campana DE PRUEBA (origen)` y devuelve
      `{ ok:true, prueba:true, estado: publico() }`. No llama a `persistir`, ni a cartas,
      ni a avisos.
    - En producción se comporta como hoy.
  - `reiniciarCampana()`: en Navi solo hace `campanaPrueba = false` y devuelve
    `{ ok:true, estado }`, sin `persistir`. En producción se comporta como hoy.
  - `publico()` añade `entorno: entorno.nombre` y `campanaPrueba`.
  - El `entorno` se lee con `require("../../config/entorno")` dentro de cada función, como
    ya hace `tick`.
- Produce en `accesoComandos.js`: `puedeUsar` devuelve `true` si
  `require("../functions/Apertura/apertura").comandosAbiertos()` es verdadero. Ese
  `require` va dentro de la función. `esT0` no cambia.

- [ ] **Paso 1: Escribir las pruebas** en `tests/eventosGrupales/campana.test.js`. Antes
  de cargar los módulos se pone `process.env.BOT_ENTORNO = "navi"`, y en `require.cache` se
  mete un `./cartas` falso que registra si lo llaman:
  - `test("Navi: la Campana de prueba abre comandos sin tocar la base")`:
    - `accesoComandos.refrescar({ categorias: { rol: { bloqueado: true } } })`;
    - antes de sonarla, `puedeUsar("111","rol",null) === false`;
    - `sonarCampana({origen:"test"})` da `ok` y `prueba`;
    - después, `puedeUsar(...) === true` y `apertura.estado.campanaSonada === false`;
    - tras `setImmediate`, las cartas falsas no se llamaron.
  - `test("Navi: sonar dos veces da yaSonada")`.
  - `test("Navi: reiniciar vuelve a bloquear")`: después, `puedeUsar(...) === false`.
  - `test("Navi: reiniciar no deshace una Campana real")` (punto 4 a vigilar): con
    `apertura.estado.campanaSonada = true`, llamar a `reiniciarCampana()` y comprobar que
    `campanaSonada` sigue en `true` y que `comandosAbiertos() === true`.
  - `test("esT0 no cambia con la Campana")`.
- [ ] **Paso 2:** `npm run test:eventos-grupales`. Esperado: fallan las pruebas nuevas.
- [ ] **Paso 3:** implementar los cambios en `apertura.js` y `accesoComandos.js`.
- [ ] **Paso 4:** `npm run test:eventos-grupales`. Esperado: todo pasa.
- [ ] **Paso 5:** commit:
  `git commit -m "Apertura: la Campana abre los comandos; Campana de prueba en Navi" -- functions/Apertura/apertura.js config/accesoComandos.js tests/eventosGrupales/campana.test.js`
  (antes, `git add` de esas mismas rutas).

---

### Task 3: Servicio del motor (`eventosManager.js` reescrito)

**Archivos:**
- Reescribir: `functions/eventosManager.js` (se borra la clase vieja)
- Modificar: `bot.js:150`. Justo después de `apertura.iniciar(...)`:
  `require('./functions/eventosManager').iniciar(client, clientdb);`
- Modificar: `interaction/buttons/Rol/eventos_registros.js`. Las ramas `staff_accept` y la
  de registro (`registerParticipant`) responden en efímero
  `"Este evento ya no está disponible 〒▽〒"`. La rama `startDialogue` queda igual. Se quita
  el `require` de `eventosManager`.
- Modificar: `functions/Apertura/apertura.js`. Si `sonarCampana` sale bien, llama a
  `require("../eventosManager").log("apertura", "campana", ...)` sin esperarlo y con
  `.catch`. El texto es `Campana ${prueba ? "de prueba " : ""}sonada (${origen}) · terminaron ${terminaron}/${recibieron}`.
- Crear: `tests/eventosGrupales/servicio.test.js`

**Interfaces:**
- Usa todo `nucleo.js` (Tarea 1) y `enTandas` de `functions/Apertura/tandas.js`.
- Produce (todas `async`; `eventoId` por defecto `"apertura"`):
  - `EVENTOS = { apertura: { mensajeArchivo: "ceremonia_apertura" } }`
  - `iniciar(client, clientdb)`: arma las dependencias reales.
  - `_usarDependencias(deps)`: solo para pruebas; reemplaza cualquier subconjunto de:
    ```
    coleccion            // colección eventos_grupales: findOne, updateOne
    entorno              // { nombre, esProduccion }
    ahora()              // segundos UNIX
    personajeActivo(userId)          → { _id, Nombre } | null
    dialogos.buscar(dialogoId)       → doc | null   (cache de dialogoManager o Rol_db.Dialogos)
    dialogos.activo(userId)          → boolean      (dialogoManager.activeDialogues.has)
    dialogos.iniciar(dialogoId, user, opciones) → resultado de startDialogue("events", …, null, user, opciones)
    dialogos.limpiarMarca(charIds, dialogoId)   // Personajes: $pull estado.eventosDialogos { ID }
    usuarios.obtener(userId)         → User de discord.js
    mensajes.componentes(archivo)    → eventosMensaje.obtenerComponentesDeEvento(archivo)
    mensajes.enviar(canalId, components) → { channelId, messageId }   (enviarEventoMensaje con GUILD_ID)
    mensajes.editar(mensaje, components)
    mensajes.probarMD(userId)        → boolean   (manda un MD que se borra a los 3 s)
    ```
  - `obtener(eventoId): Doc`: hace `updateOne(..., { $setOnInsert: docNuevo(...) }, { upsert: true })`
    y después `findOne`.
  - `log(eventoId, tipo, texto, { userId, nombre } = {})`: `$push` con
    `$each`/`$slice: -TOPE_LOG` + `console.log(lineaConsola(...))`.
  - `configurar(eventoId, { dialogoId }): { ok, error? }`: pasa por `validarDialogo` y
    registra `configurado · <dialogoId>` en el log.
  - `publicarMensaje(eventoId, canalId): { ok, error?, mensaje? }`: valida `/^\d{17,20}$/`,
    arma con `rellenarMensaje`, guarda `mensaje: { canalId: channelId, mensajeId: messageId }`
    y registra `publicado · <canalId>` en el log.
  - `apuntarUsuario(eventoId, { userId, usuario, character }): { codigo }`, con `codigo` ∈
    `"apuntado" | "cerrado" | "sin_personaje" | "ya_dentro" | "md_cerrado"`. El orden de las
    comprobaciones es el del spec. Todo lo que no termina en `apuntado` queda en el log como
    `rechazado`, con el motivo. Si el `updateOne(filtroApuntar)` modifica 0, se relee: si el
    evento ya no está abierto, es `cerrado`; si no, `ya_dentro`.
  - `actualizarContador(eventoId)`: edita el mensaje publicado. `programarContador(eventoId)`
    junta las ediciones en un `setTimeout` de 10 s (uno por evento).
  - `lanzar(eventoId): { ok, error?, enviados, fallos }`. Errores posibles:
    - `"Falta elegir el diálogo."`;
    - el de `validarDialogo`;
    - `"No hay nadie apuntado."`;
    - `"Ya se lanzó."`, cuando `updateOne({ _id, estado: "abierto" }, { $set: { estado: "lanzado", lanzadoEn } })` modifica 0.

    Para cada apuntado, en tandas, el resultado se guarda con el operador posicional
    `participantes.$`:
    - si `personajeActivo` es null → `fallo`, motivo `"sin personaje activo"`;
    - si `dialogos.activo` → `fallo`, motivo `"estaba en otro diálogo"`;
    - si `usuarios.obtener` lanza un error → `fallo`, motivo `"no se pudo abrir su MD"`;
    - si `iniciar` devuelve `false` o `success:false` → `fallo`, motivo `"el diálogo no arrancó: <error>"`;
    - en cualquier otro caso → `enviado`.

    Opciones de `iniciar`:
    `{ charId, context: { characterId: charId, user_id: userId, character_Nombre: nombre, eventoGrupal: eventoId } }`.
    Al final se edita el mensaje con `lanzado: true` y el log registra
    `lanzado · X enviados, Y fallos`.
  - `marcarTerminado(eventoId, userId)`: `updateOne({ _id, participantes: { $elemMatch: { userId, estado: "enviado" } } }, { $set: { "participantes.$.estado": "terminado" } })`.
    Solo si modifica algo, registra `terminado` en el log.
  - `reiniciar(eventoId): { ok, error? }`:
    - pasa por `motivoNoReiniciar`;
    - si hay `dialogoId`, llama a `dialogos.limpiarMarca(charIds de participantes, dialogoId)`;
    - hace `$set: { estado: "abierto", participantes: [], lanzadoEn: null }` y registra
      `reinicio` en el log;
    - si hay mensaje publicado, llama a `actualizarContador`;
    - en Navi llama a `apertura.reiniciarCampana()`.
  - `publicoDe(eventoId)` → `publico(await obtener(eventoId))`.

- [ ] **Paso 1: Escribir las pruebas** en `tests/eventosGrupales/servicio.test.js`. Se
  inyecta una colección falsa en memoria que entiende **solo** los filtros que usa este
  servicio (`_id`, `estado`, `participantes.userId: {$ne}`, `$elemMatch`, el posicional
  `$`, `$push` con `$each/$slice`, `$set`, `$setOnInsert` con upsert). Los dobles de
  `dialogos`, `usuarios` y `mensajes` registran sus llamadas. Pruebas:
  - `apuntarUsuario`:
    - camino feliz → `apuntado`, con 1 participante y un log `apuntado`;
    - sin `character` → `sin_personaje`;
    - `probarMD` en `false` → `md_cerrado`;
    - la segunda vez → `ya_dentro`;
    - **clic simultáneo**: dos llamadas con `Promise.all` dejan 1 participante (punto 1);
    - **después de lanzar** → `cerrado`, sin participantes nuevos (punto 2).
  - `lanzar`:
    - con 3 apuntados (uno sin personaje y otro con diálogo activo) da `{ enviados:1, fallos:2 }`,
      con los motivos exactos; `iniciar` recibió `context.eventoGrupal === "apertura"`; y
      `mensajes.editar` recibió componentes sin `-cerrar_ojos`;
    - **doble lanzamiento** con `Promise.all` → uno da `ok` y el otro `"Ya se lanzó."`, e
      `iniciar` se llamó una vez por persona (punto 3);
    - sin diálogo → `"Falta elegir el diálogo."`;
    - sin apuntados → `"No hay nadie apuntado."`.
  - `marcarTerminado` pasa de `enviado` a `terminado` y registra en el log; una segunda
    llamada no añade nada al log.
  - `reiniciar`:
    - en Navi deja `abierto`, vacía a los participantes y llama a `limpiarMarca` con sus
      charIds;
    - en producción y lanzado → `"En Shuciika solo se puede reiniciar antes de lanzar."`.
  - `log` con 505 entradas deja 500.
- [ ] **Paso 2:** `npm run test:eventos-grupales`. Esperado: fallan las pruebas del servicio.
- [ ] **Paso 3:** implementar `functions/eventosManager.js` y los cambios en `bot.js`,
  `eventos_registros.js` y `apertura.js`.
- [ ] **Paso 4:** `npm run test:eventos-grupales` pasa. Revisar la sintaxis con
  `node --check functions/eventosManager.js && node --check bot.js && node --check interaction/buttons/Rol/eventos_registros.js`.
- [ ] **Paso 5:** commit por ruta con esos 5 archivos más la prueba:
  `"Eventos grupales: servicio con apuntados y log en la base"`.

---

### Task 4: El diálogo avisa al motor cuando termina

**Archivos:**
- Modificar: `functions/eventosManager.js`. Se añade `alTerminarDialogo(context, userId): void`:
  si `context?.eventoGrupal` existe, llama a `marcarTerminado(...)` sin esperarla y con
  `.catch(err => console.error("[EventoGrupal] ...", err))`. Nunca lanza.
- Modificar: `functions/dialogoManager.js`, en el cierre normal (~línea 879, justo después
  de `await this.recordDialogueCompletion(user.id, userData.dialogueId, userData.currentStep, true, ...)`):
  `require('./eventosManager').alTerminarDialogo(userData.context, user.id);`
- Modificar: `tests/eventosGrupales/servicio.test.js`

- [ ] **Paso 1: Escribir las pruebas:**
  - `alTerminarDialogo({ eventoGrupal: "apertura" }, "1")` pasa a `terminado` a un
    participante que estaba en `enviado`;
  - con `{}` no toca la colección;
  - con un participante en `fallo` no cambia nada (punto 5);
  - con `marcarTerminado` sustituido por uno que rechaza, `alTerminarDialogo` no lanza y la
    prueba termina sin rechazos sin capturar.
- [ ] **Paso 2:** ejecutar. Esperado: falla (la función no existe).
- [ ] **Paso 3:** implementar `alTerminarDialogo` y añadir la línea en `dialogoManager.js`.
- [ ] **Paso 4:** `npm run test:eventos-grupales` pasa y `node --check functions/dialogoManager.js` no da error.
- [ ] **Paso 5:** commit por ruta: `"Eventos grupales: marcar quién terminó el diálogo"`.

---

### Task 5: Mensaje colaborativo y botones «Cerrar tus ojos» y «Observar»

**Archivos:**
- Crear: `interaction/eventos/_observacionesCampana.js`, que exporta `OBSERVACIONES`
  (la lista de 8 frases, copiada tal cual de `campana_resonancia.js`).
- Modificar: `interaction/eventos/campana_resonancia.js`, que pasa a importar `OBSERVACIONES`
  de ese archivo. Su comportamiento no cambia.
- Crear: `data/UI_ComponentsV2/eventos/ceremonia_apertura.js`, copia de
  `campana_resonancia.js` con estos cambios:
  - tras el divisor de la imagen, un `{ type: 10, content: "-# Han cerrado los ojos: {apuntados}" }`;
  - el botón «Cerrar tus ojos»:
    `crearCustomId({ action: "evento", extras: ["ceremonia_apertura", "cerrar_ojos"] })`;
  - el botón «Observar»: `extras: ["ceremonia_apertura", "observar"]`.
- Crear: `interaction/eventos/ceremonia_apertura.js`:
  `{ id: "ceremonia_apertura", TEXTOS, acciones: { observar, cerrar_ojos } }`.
  - `observar` usa `elegirAleatorio(OBSERVACIONES, ultimaObservacion, userId)` igual que la
    Campana.
  - `cerrar_ojos(ctx)` hace `interaction.deferReply({ flags: ["Ephemeral"] })`, luego
    `eventosManager.apuntarUsuario("apertura", { userId, usuario: interaction.user.username, character: ctx.character })`
    y `editReply({ content: TEXTOS[codigo] })`. Si hay un error, usa `TEXTOS.error`.
- `TEXTOS` (texto exacto):
  - `apuntado`: `"*Cierras los ojos. El murmullo del auditorio se apaga poco a poco…*\n-# Estás dentro. Cuando empiece la ceremonia te llegará por MD."`
  - `ya_dentro`: `"*Ya tienes los ojos cerrados.*\n-# Ya estás apuntado a la ceremonia."`
  - `cerrado`: `"*La ceremonia ya comenzó.*\n-# Ya no es posible unirse."`
  - `sin_personaje`: `"*La campana no reconoce tu presencia.*\n-# Necesitas un personaje activo para participar."`
  - `md_cerrado`: `"*Algo te impide cerrar los ojos.*\n-# Abre tus mensajes directos (MD) con el bot: la ceremonia llega por ahí."`
  - `error`: `"Este evento no está disponible ahora mismo 〒▽〒"`
- Crear: `tests/eventosGrupales/mensaje.test.js`

**Interfaces:** usa `apuntarUsuario` (Tarea 3) y `MARCADOR` (Tarea 1).

- [ ] **Paso 1: Escribir las pruebas:**
  - `eventosMensaje.obtenerComponentesDeEvento("ceremonia_apertura")` carga, contiene
    `MARCADOR`, y sus `custom_id` son exactamente `"evento---ceremonia_apertura-cerrar_ojos"`
    y `"evento---ceremonia_apertura-observar"`;
  - `validarComponentesV2` no da problemas;
  - con `eventosManager.apuntarUsuario` sustituido para devolver cada código,
    `cerrar_ojos` llama a `deferReply` y luego a `editReply` con `TEXTOS[codigo]`;
  - si `apuntarUsuario` lanza un error → `TEXTOS.error`;
  - `campana_resonancia.acciones.observar` sigue respondiendo una de las `OBSERVACIONES`.
- [ ] **Paso 2:** ejecutar. Esperado: falla.
- [ ] **Paso 3:** crear y modificar los archivos.
- [ ] **Paso 4:** `npm run test:eventos-grupales` pasa.
- [ ] **Paso 5:** commit por ruta: `"Ceremonia de apertura: mensaje colaborativo y botones"`.

---

### Task 6: Endpoints del panel (Server.js)

**Archivos:** modificar `Server.js`, junto a los endpoints de `/api/admin/system-config/apertura`
(~6813-6883).

**Interfaces:** usa el servicio (Tarea 3). Las respuestas siguen el estilo de las de al lado
(`{ success: true, ... }` o `status(400).json({ error })`).
- `GET  /api/admin/system-config/apertura/ceremonia` → `{ success, ceremonia: await publicoDe("apertura") }`
- `POST .../ceremonia/config` `{ dialogoId }` → `configurar`
- `POST .../ceremonia/publicar` `{ canalId }` → `publicarMensaje` (503 si el bot no está conectado, como `/campana`)
- `POST .../ceremonia/lanzar` → `lanzar` (503 si el bot no está conectado)
- `POST .../ceremonia/reiniciar` → `reiniciar`
- Todos empiezan con `if (!guardiaPanel(req, res)) return;`, y cada respuesta trae
  `ceremonia` actualizada.
- `POST .../apertura/campana` responde `message: "Campana de prueba: comandos abiertos solo en Navi."`
  cuando `r.prueba`.

- [ ] **Paso 1:** añadir los endpoints.
- [ ] **Paso 2:** `node --check Server.js`. Esperado: sin salida.
- [ ] **Paso 3:** arrancar Navi en local, y con la sesión del panel ya desbloqueada, abrir
  `GET /api/admin/system-config/apertura/ceremonia` desde el navegador. Esperado: JSON con
  `estado: "abierto"` y `entorno: "navi"`. En la base aparece `eventos_grupales` con
  `_id: "apertura:navi"`.
- [ ] **Paso 4:** commit por ruta: `"Panel: endpoints de la ceremonia de apertura"`.

---

### Task 7: Bloque «Ceremonia» en el panel de Apertura (webDiscord)

**Archivos (repo webDiscord):**
- Modificar: `dashboard.html`. Dentro de `<section id="js-apx">`, antes de `.apx__acciones`
  (~línea 1798), va el bloque del boceto del spec (sección 6), con estos IDs:
  - `js-apx-cer-entorno` (insignia), `js-apx-cer-dialogo` + `js-apx-cer-guardar`;
  - `js-apx-cer-canal` + `js-apx-cer-publicar`;
  - `js-apx-cer-cifras`, `js-apx-cer-participantes`, `js-apx-cer-log`;
  - `js-apx-cer-lanzar` y `js-apx-cer-reiniciar`.
- Modificar: `js/aperturaConfig.js`:
  - `st.ceremonia`;
  - `cargarCeremonia()`, que llama al GET;
  - `pintarCeremonia()`, que escapa todo con `esc`;
  - un sondeo cada 5 s mientras la sección `js-apx` está visible, que se detiene si no lo está;
  - los botones usan `accion(...)`.
  - La confirmación de la Campana (línea ~178) añade `Terminaron X/Y` y, si
    `apertura.entorno !== "shuciika"`, el título «Campana de prueba (Navi)». En Navi el
    botón de la Campana dice `🔔 Sonar la Campana de prueba`.
  - «Lanzar» confirma con `¿Lanzar la ceremonia a N apuntados?`.
- Modificar: `css/apertura.css`. Estilos de la lista y la bitácora con las clases `apx__`
  que ya existen.

- [ ] **Paso 1:** implementar el HTML, el JS y el CSS.
- [ ] **Paso 2:** con Navi en local, arrancar el preview `dashboard` (`.claude/launch.json`)
  y abrir Configuración del servidor → Apertura. Esperado: se ve el bloque Ceremonia con la
  insignia «Navi · pruebas», las cifras en 0, sin errores en consola, y guardar un diálogo
  inexistente muestra el error del servidor.
- [ ] **Paso 3:** captura de pantalla del bloque.
- [ ] **Paso 4:** commit por ruta en webDiscord:
  `git commit -m "Panel: bloque de la ceremonia de apertura" -- dashboard.html js/aperturaConfig.js css/apertura.css`.
  **No hacer push** hasta desplegar el bot.

---

### Task 8: Prueba completa con 3 cuentas (con el usuario)

Navi en local más el dashboard con Vite. Es la lista del spec, sección 7:

- [ ] **Paso 1:** elegir un diálogo MD publicado y publicar el mensaje en un canal de pruebas.
- [ ] **Paso 2:** la cuenta 1 pulsa «Observar»; la cuenta 2 pulsa «Cerrar tus ojos» dos
  veces; la cuenta 3 lo pulsa con el MD cerrado. En la bitácora: `apuntado`, `rechazado · ya
  estaba dentro` y `rechazado · MD cerrado`. El contador del mensaje sube en ≤10 s.
- [ ] **Paso 3:** reiniciar Navi. Los apuntados siguen en el panel.
- [ ] **Paso 4:** lanzar. Los diálogos llegan a la vez y «Cerrar tus ojos» desaparece del
  mensaje.
- [ ] **Paso 5:** terminar el diálogo con las cuentas que lo recibieron. El panel muestra
  `Terminaron N/N`.
- [ ] **Paso 6:** sonar la Campana de prueba. Los comandos bloqueados (`/navi-…`) ya
  responden a una cuenta que no está en las listas. En la base, el documento `apertura`
  **no** tiene `campanaSonada: true` y no salió ninguna carta ni aviso.
- [ ] **Paso 7:** reiniciar la prueba. Los comandos se bloquean otra vez y se puede repetir
  desde el paso 2.
