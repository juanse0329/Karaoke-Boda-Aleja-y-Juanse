# Guía de uso

Qué hace cada pantalla y cada botón. Para montar el karaoke, ve a la [guía del evento](guia-evento.md).

## Tablet: invitados

| Inicio | Búsqueda |
|---|---|
| ![Inicio de la tablet](img/tablet-inicio.webp) | ![Resultados de búsqueda](img/tablet-busqueda.webp) |

1. Toca **Buscar canción** y escribe el artista o el título.
2. Toca **Elegir** en la versión que quieras. La etiqueta indica si viene del PC o de YouTube.
3. Escribe tu nombre o el de tu grupo. Así te llamarán en la TV.
4. Toca **Confirmar y agregarme a la fila**.

Otras cosas útiles:

- **¿No está tu canción?** Toca *Buscar en YouTube*, al final de los resultados.
- **Ver lista** muestra quiénes siguen.
- **Iniciar canción en TV** pone a sonar la canción que esté lista.
- Tras 20 segundos sin uso, la tablet vuelve al inicio y borra lo escrito.

## TV

| Pantalla | Cuándo sale |
|---|---|
| Karaoke | No hay canción. Suena la música de espera. |
| ¡Prepárate! | Hay una canción lista esperando Play. |
| Video | Alguien está cantando. Se oculta todo lo demás. |
| ¡Lo hiciste increíble! | Terminó la canción. Dura unos 5 segundos, con aplausos. |

![Turno del siguiente cantante](img/tv-siguiente.webp)

La columna derecha muestra quién canta y las seis canciones siguientes. Los subtítulos de YouTube arrancan apagados.

## Admin: celular

<img src="img/admin.webp" alt="Panel de administración" width="300"> <img src="img/admin-conexion.webp" alt="Sección de conexión" width="300">

La contraseña se pide cada vez que se abre la app de nuevo.

### Reproducción

| Botón | Qué hace |
|---|---|
| Play / Pausa | Inicia, pausa o continúa |
| Barra de tiempo, -10s, +10s | Mueve el video |
| Detener y turno | Corta la canción, muestra los aplausos y pasa al siguiente |
| Siguiente | Pasa al siguiente sin aplausos |
| Anterior | Trae la última del historial. La actual vuelve al comienzo de la fila. |
| Cancelar canción | Vuelve a la pantalla de espera |
| Iniciar videos automáticamente | Las canciones arrancan sin esperar Play |

Las canciones detenidas, saltadas o canceladas quedan en el historial y se pueden recuperar.

### Control desde el reloj

El botón **Control desde el reloj** hace que el admin aparezca como un reproductor de música en el celular. Así, el reloj (o los controles de música del celular) puede manejar el karaoke sin abrir la app:

| Pantalla de la TV | El reloj muestra | ▶ / ⏸ | Siguiente | Anterior |
|---|---|---|---|---|
| Espera | Cuántos hay en cola | Lanza la primera de la cola | Lanza la primera de la cola | Canción anterior |
| Llamando | 🎤 Llamando: nombre · canción | Lanza su canción | Salta y llama al siguiente | Canción anterior |
| Cantando | Canción · quién canta · quién sigue | Pausa o reanuda | Aplauso y siguiente turno | Canción anterior |
| Aplausos | 👏 Aplausos para nombre | — | — | Canción anterior |

Para que funcione: Chrome en Android, tocar el botón una vez al abrir el admin y no cerrar la app (puede quedar en segundo plano). Si el celular cierra Chrome para ahorrar batería, quita el ahorro de batería para Chrome. Los botones de volumen del reloj cambian el volumen del celular, no el de la TV. Si otra app del celular pone audio (un audio de WhatsApp, un video), el reloj pasa a controlar esa app: el primer toque en el reloj solo recupera el control del karaoke y los siguientes ya funcionan normal.

### Conexión

- **Nube / LAN:** cambia el modo en todos los dispositivos que estén conectados.
- **Modo Solo local:** quita YouTube de la búsqueda. Sin internet se activa solo.
- **Dirección del servidor:** la que muestra el lanzador. *Guardar y probar servidor* la revisa.
- **Actualizar todos los dispositivos:** carga la versión más nueva. La TV espera a que acabe la canción.

| Punto | Significado |
|---|---|
| Verde | Funciona |
| Mostaza | Atención: no impide seguir |
| Café | Falla |
| Gris | Sin datos todavía |

### Lo demás

- **Audios en TV:** música de espera, aplausos y su volumen. Es aparte del volumen del video.
- **Cola de canciones:** cambiar el orden con ↑ ↓ o quitar con ✕.
- **Personas inscritas:** los nombres de la fila.
- **Agregar canción manual:** con un enlace de YouTube.
- **Historial:** volver a poner una canción en la fila, o limpiarlo.

## Teleprompter

Repite la imagen de la TV, sin sonido ni controles. Toca **Activar espejo en pantalla completa** una vez y seguirá solo todas las canciones.

- Para apagarlo, toca el video y luego *Desactivar espejo*.
- Apagado no descarga video: muestra el nombre, la canción y el tiempo. Sirve si el internet está lento.
- Si se desfasa de la TV más de 0,8 segundos, se corrige solo.

## Instalar la app en la tablet o el celular

En Chrome: menú ⋮ → *Agregar a pantalla principal*. Al abrirla desde el ícono, el celular entra a Admin y la tablet a la vista de invitados, en pantalla completa.
