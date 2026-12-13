# Evento grupal de la apertura (ceremonia + Campana)

Fecha: 2026-12-12 · Alcance: bot (Navi/navi) y dashboard (webDiscord)

## Intención

La apertura del instituto tiene que ser un momento que todos viven juntos, no algo que
cada quien activa por su cuenta. En un canal se publica un **mensaje colaborativo**:
quien pulsa su botón queda apuntado a un grupo. El administrador lanza el evento desde el
panel de Apertura del dashboard, y a todos los apuntados les llega a la vez, por MD, el
diálogo de la ceremonia. Cuando ve en el panel que ya terminaron, el administrador suena
la **Campana**, y con eso se abren todos los comandos que hoy están bloqueados.

Este tipo de evento (grupal o global) es distinto del individual que ya existe
(`interaction/eventos/*`, donde cada quien lo inicia solo, como la Campana de Resonancia →
`primer_despertar`). El individual queda para los eventos que vienen después de la apertura.

## Objetivos

- Un motor de eventos grupales que guarda en la base de datos a los apuntados y la
  bitácora, de modo que un reinicio del bot no los pierde. Reemplaza al
  `functions/eventosManager.js` actual, que los guarda solo en memoria.
- La apertura es el primer evento que usa ese motor.
- El mensaje colaborativo de la ceremonia: el mismo de la Campana de Resonancia, pero con
  **«Cerrar tus ojos»** (te apunta) y **«Observar»**, más un contador de apuntados.
- Control desde el panel «Apertura del instituto»: publicar el mensaje, ver a los
  apuntados y su estado, lanzar, ver cuántos terminaron, sonar la Campana y reiniciar
  para hacer pruebas.
- Cuando suena la Campana, ningún comando sigue bloqueado.
- Una bitácora del evento en el panel y en la consola, para encontrar problemas.
- Que se pueda probar con 3 cuentas sin tocar a los jugadores reales.

## Fuera de alcance

- Un panel genérico para crear cualquier evento grupal. Se hará cuando llegue el segundo.
- Escribir el diálogo de la ceremonia. Lo escribe el usuario en el editor; para probar
  sirve cualquier diálogo MD publicado.
- Cambiar el mensaje permanente `campana_resonancia` o los eventos individuales.
- Eventos «globales» que se mandan a todos sin apuntarse.
- La opción de salirse del grupo después de apuntarse.

## Lo que no debe pasar (aunque técnicamente funcione)

- Que una prueba edite o mande cartas, o envíe MDs a jugadores reales, o abra los
  comandos en Shuciika.
- Que se pierdan apuntados por un reinicio.
- Que la Campana suene sola: la suena el administrador desde el panel y nada más.

## Restricciones encontradas

- **Navi y Shuciika comparten la base de datos** (el `.env` tiene un solo `MONGODB_URI`).
  Hoy `sonarCampana` no distingue entorno. Sonarla desde Navi guardaría
  `campanaSonada: true` en el documento compartido y correría el trabajo de cartas sobre
  todos los personajes pre-apertura. Navi no puede editar los MDs de Shuciika, así que
  **mandaría cartas nuevas desde Navi a jugadores reales**, y además avisaría por MD a
  todos los que pidieron recordatorio. Nada de eso se puede deshacer.
- El personaje se obtiene siempre de `usuarios_server.nix.personajeActivo`, nunca por el
  ID de Discord.
- Los endpoints del panel usan `guardiaPanel` (como los de Apertura).
- `startDialogue` rechaza el envío si el usuario ya tiene un diálogo activo o si se pasó
  del `limite` del diálogo. Tampoco inicia diálogos en borrador ni de modo servidor.
- Nadie llama a `endDialogue`, así que no hay forma de saber que alguien abandonó a medias.
  Solo se sabe quién terminó (el cierre normal, en `dialogoManager.js` ~867-879).
- Hay que respetar los límites de Discord al mandar y editar mensajes
  (`functions/Apertura/tandas.js` → `enTandas`).

## Enfoques considerados

- **A. Solo para la apertura**, todo dentro del panel de Apertura. Es lo más rápido, pero
  el próximo evento grupal habría que montarlo desde cero.
- **B. Un motor de eventos grupales con el control en el panel de Apertura por ahora.**
  Reescribir `eventosManager.js`, guardar todo en la base, y que cualquier botón de evento
  pueda apuntar a un grupo. **Elegido por el usuario.**
- **C. Motor más un panel genérico desde ya.** Es lo más completo, pero tarda bastante más
  y hoy solo hay un evento que lo use.

La Campana se suena **solo a mano desde el panel**, viendo cuántos terminaron (decisión del
usuario). No suena al terminar el primero ni cuando terminan todos.

## Diseño

### 1. Datos: `Server_db.eventos_grupales`

Un documento por evento y por entorno, para que las pruebas en Navi nunca se mezclen con
el evento real: `_id: "apertura:navi"` o `_id: "apertura:shuciika"`.

```js
{
  _id: "apertura:navi",
  eventoId: "apertura",
  entorno: "navi",
  dialogoId: "ceremonia_apertura",        // diálogo MD que se lanza
  mensajeArchivo: "ceremonia_apertura",    // archivo en data/UI_ComponentsV2/eventos
  estado: "abierto" | "lanzado",
  mensaje: { canalId, mensajeId } | null,  // el mensaje colaborativo publicado
  lanzadoEn: 1765000000 | null,            // segundos UNIX
  participantes: [{
    userId, charId, nombre,                // personaje activo al apuntarse
    apuntadoEn,                            // segundos UNIX
    estado: "apuntado" | "enviado" | "fallo" | "terminado",
    motivo: null | "texto corto"           // por qué falló
  }],
  log: [{ t, tipo, userId, nombre, texto }] // tope de 500 ($push con $slice: -500)
}
```

Para apuntar a alguien se usa una actualización atómica que solo entra si el evento sigue
abierto y la persona no está ya: `{ _id, estado: "abierto", "participantes.userId": { $ne: userId } }`
con `$push`. Así, dos clics casi simultáneos no la apuntan dos veces.

### 2. Motor: `functions/eventosManager.js` (reescrito)

| Función | Qué hace |
|---|---|
| `obtener(eventoId)` | Lee el documento del entorno actual (y lo crea abierto si no existe). |
| `configurar(eventoId, { dialogoId })` | Guarda el diálogo. Valida que exista, sea MD y no esté en borrador. |
| `publicarMensaje(eventoId, canalId)` | Arma el mensaje con `eventosMensaje.obtenerComponentesDeEvento` + `enviarEventoMensaje` y guarda `canalId/mensajeId`. |
| `apuntar(ctx, eventoId)` | Hace las validaciones (abajo), apunta a la persona, deja constancia en el log y programa la actualización del contador. |
| `lanzar(eventoId)` | Pasa a `lanzado`, manda el diálogo a cada apuntado, quita el botón y registra el resumen. |
| `marcarTerminado(eventoId, userId)` | Pasa a esa persona a `terminado` y lo registra en el log. |
| `reiniciar(eventoId)` | Solo para pruebas (abajo). |
| `publico(eventoId)` | Lo que muestra el panel: estado, conteos, participantes y log. |
| `log(eventoId, tipo, texto, { userId, nombre })` | `$push` a la bitácora + `console.log("[EventoGrupal:apertura] …")`. |

**Apuntar («Cerrar tus ojos»).** Se responde primero con `deferReply` efímero, porque la
prueba de MD tarda. Luego se revisa, en este orden:

1. Que el evento esté `abierto`. Si no: «La ceremonia ya comenzó».
2. Que haya personaje activo (`ctx.character`).
3. Que la persona no esté ya apuntada. Si lo está: «Ya tienes los ojos cerrados».
4. Que su MD esté abierto: se manda un MD de prueba que se borra a los 3 s, como hacía el
   sistema viejo.

Cada rechazo responde algo dentro del rol, con el motivo en `-#`, y queda en el log como
`rechazado`.

**Contador.** El archivo del mensaje trae el texto `-# Han cerrado los ojos: {apuntados}`.
El motor vuelve a armar el mensaje desde el archivo, reemplaza el marcador y edita el
mensaje publicado. Junta las ediciones para hacer como mucho una cada 10 s.

**Lanzar.**
- Antes de nada, se valida de nuevo el diálogo (existe, es MD, publicado). Si falla, se
  avisa al panel y no se lanza.
- Para cada persona en `apuntado`:
  - se vuelve a leer su `personajeActivo`;
  - si ya está en otro diálogo (`dialogoManager.activeDialogues.has(userId)`), cuenta como
    `fallo`, con el motivo «estaba en otro diálogo»;
  - si no, se llama a
    `startDialogue("events", dialogoId, null, user, { charId, context: { characterId, user_id, character_Nombre, eventoGrupal: eventoId } })`.
    Si devuelve `false` o `success: false`, cuenta como `fallo` con el error; si no, como
    `enviado`.
- Los envíos salen todos casi a la vez: `enTandas` con `porSegundo: 10`.
- Al terminar:
  - se edita el mensaje colaborativo: «Cerrar tus ojos» desaparece, «Observar» se queda y
    el contador pasa a «La ceremonia ha comenzado · N asistentes»;
  - el log registra `lanzado: X enviados, Y fallos`.

**Detectar que alguien terminó.** En el cierre normal de `dialogoManager.js`, junto a
`recordDialogueCompletion(..., true, ...)`, si `userData.context?.eventoGrupal` existe se
llama a `eventosManager.marcarTerminado(eventoGrupal, user.id)`. Esa llamada no se espera
y sus errores se capturan, para que nunca rompa el diálogo.

**Reiniciar (pruebas).**
- Vacía a los participantes y vuelve el estado a `abierto`.
- Deja una entrada `reinicio` en el log (el log no se borra).
- Si el mensaje sigue publicado, lo vuelve a poner con el botón.
- Borra la marca de ese diálogo (`estado.eventosDialogos`) **solo en los personajes que
  participaron**, para que el `limite` del diálogo no impida repetir la prueba.
- En Navi, además apaga la Campana de prueba (punto 5).
- En Shuciika solo se puede reiniciar **antes de lanzar**. Así, en el evento real nadie
  puede repetir la ceremonia ni perder su registro por un clic.

### 3. Mensaje colaborativo

- **Archivo nuevo** `data/UI_ComponentsV2/eventos/ceremonia_apertura.js`: una copia de
  `campana_resonancia.js` (mismo texto e imagen) con:
  - el texto `-# Han cerrado los ojos: {apuntados}`;
  - el botón «Cerrar tus ojos» (`crearCustomId({ action: "evento", extras: ["ceremonia_apertura", "cerrar_ojos"] })`);
  - el botón «Observar» (`extras: ["ceremonia_apertura", "observar"]`).
- **Archivo nuevo** `interaction/eventos/ceremonia_apertura.js`, con dos acciones:
  - `observar`: las mismas frases al azar que la Campana de Resonancia. La lista
    `OBSERVACIONES` se mueve a un módulo compartido (`interaction/eventos/_observacionesCampana.js`)
    y la usan los dos archivos.
  - `cerrar_ojos`: llama a `eventosManager.apuntar(ctx, "apertura")`. Si sale bien,
    responde algo como: *«Cierras los ojos. El murmullo del auditorio se apaga poco a
    poco…»* `-# Estás dentro. Cuando empiece la ceremonia te llegará por MD.`
- El mensaje permanente `campana_resonancia` no se toca.

### 4. Botón viejo `events_registers`

`interaction/buttons/Rol/eventos_registros.js` dependía de la API vieja. Sus ramas de
registro y de `staff_accept` pasan a responder «Este evento ya no está disponible». La rama
`startDialogue` (cristales permanentes) se deja igual. La colección vieja `Server_db.Eventos`
no se toca.

### 5. La Campana abre los comandos

- `config/accesoComandos.puedeUsar` devuelve `true` siempre que los comandos estén
  abiertos por la Campana: `require("../functions/Apertura/apertura").comandosAbiertos()`,
  cargado dentro de la función para no crear un ciclo al arrancar.
- `esT0` no cambia.
- Como la apertura se deduce del estado de la Campana, reiniciarla vuelve a bloquear los
  comandos sin más pasos.
- Límite asumido: después de la Campana no se puede volver a bloquear un comando con esas
  listas. Si hiciera falta, sería otra función.

**Campana de prueba en Navi.**
- En Navi (`entorno.esProduccion === false`), «Sonar la Campana» se convierte en una
  Campana de prueba: abre los comandos **solo en la memoria de Navi**. No escribe
  `campanaSonada` en la base compartida, no corre el trabajo de cartas y no manda avisos.
- `comandosAbiertos()` devuelve `campanaSonada || campanaPrueba`.
- El panel la muestra como «Campana de prueba (Navi)», y Reiniciar la apaga.
- La Campana real solo existe en Shuciika.
- Esto también cierra el riesgo que hoy existe si alguien pulsa la Campana desde un Navi
  local.

El hook `sonar_campana` sigue existiendo, pero el diálogo de la ceremonia no debe usarlo:
la Campana se suena solo desde el panel.

### 6. Panel «Apertura del instituto» (webDiscord `js/aperturaConfig.js` + su HTML)

Un bloque nuevo, «Ceremonia», encima del botón de la Campana:

```
Ceremonia de apertura                         [Navi · pruebas]
Diálogo: [ceremonia_apertura ]  [Guardar]
Canal:   [1234567890…       ]  [Publicar mensaje]
Estado: Abierto · Apuntados 3 · Recibieron 0 · Fallaron 0 · Terminaron 0
┌ Participantes ─────────────────────────────────┐
│ Ana (cuenta1)      apuntado                   │
│ Leo (cuenta2)      fallo · MD cerrado         │
└───────────────────────────────────────────────┘
┌ Bitácora (lo más nuevo arriba) ───────────────┐
│ 20:14  rechazado · Leo · MD cerrado           │
│ 20:12  apuntado · Ana                         │
└───────────────────────────────────────────────┘
[Lanzar ceremonia]   [🔔 Sonar la Campana · terminaron 0/3]   [Reiniciar prueba]
```

- «Lanzar» pide confirmación con el número de apuntados.
- La confirmación de la Campana muestra cuántos terminaron (por ejemplo `2/3`). En Navi
  dice «de prueba».
- Mientras el panel está abierto, se refresca cada 5 s.

**Endpoints** (Server.js, con `guardiaPanel`):

| Método | Ruta |
|---|---|
| GET  | `/api/admin/system-config/apertura/ceremonia` |
| POST | `/api/admin/system-config/apertura/ceremonia/config` `{ dialogoId }` |
| POST | `/api/admin/system-config/apertura/ceremonia/publicar` `{ canalId }` |
| POST | `/api/admin/system-config/apertura/ceremonia/lanzar` |
| POST | `/api/admin/system-config/apertura/ceremonia/reiniciar` |

El `GET /apertura` existente añade `entorno` y `campanaPrueba`, para que el panel sepa qué
mostrar.

### 7. Cómo probar con 3 cuentas (Navi local + dashboard con Vite)

1. Elegir un diálogo MD publicado cualquiera y publicar el mensaje en un canal de pruebas.
2. Con las 3 cuentas: una pulsa «Observar», otra «Cerrar tus ojos» dos veces, y la tercera
   lo pulsa con el MD cerrado. Revisar en la bitácora que aparezca apuntado, ya dentro y
   rechazado.
3. Reiniciar el bot y comprobar que los apuntados siguen ahí.
4. Lanzar: los diálogos llegan a la vez y el botón desaparece del mensaje.
5. Terminar el diálogo con dos de las cuentas: el panel muestra `2/…`.
6. Sonar la Campana de prueba: los comandos bloqueados (`/navi-…`) ya responden. Comprobar
   que la base no tiene `campanaSonada: true` y que no salió ninguna carta.
7. Reiniciar prueba: los comandos se bloquean otra vez y se puede repetir.

## Lo que queda a criterio de quien lo construya

- Los textos exactos de las respuestas, que siguen el tono de la Campana de Resonancia.
- Los estilos del panel, con las clases `apx__` que ya existen.
- Cómo juntar las ediciones del contador y el tamaño de las tandas, dentro de los límites
  dichos arriba.
