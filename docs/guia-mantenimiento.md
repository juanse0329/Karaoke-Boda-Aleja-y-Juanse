# Guía de mantenimiento

Cómo hacer los cambios más comunes.

## Publicar un cambio

GitHub Pages publica lo que está en la rama `main`. Al subir un cambio a `main`, la página se actualiza en un par de minutos.

1. Haz el cambio en otra rama y pruébalo.
2. Pásalo a `main`.
3. Revisa en la pestaña **Actions** que *pages build and deployment* esté en verde.
4. En Admin → Conexión, toca **Actualizar todos los dispositivos**.

No publiques cambios el día de la boda, salvo para corregir algo que impida usar la app.

### Ramas

| Rama | Contenido |
|---|---|
| `main` | Versión publicada |
| `Archivos-Claud` | Trabajo reciente, ya incluido en `main` |
| `lanzador-windows` | Lanzador y servidor LAN. Aún no está en `main`. |
| `respaldo-main-2026-12-21` | Copia de `main` antes de la nueva línea gráfica |
| `prueba-ultimos-archivos`, `feat/sync-lan-hibrido` | Versiones anteriores |

## Cambiar una imagen, un ícono o la fuente

Los dispositivos guardan estos archivos y no vuelven a pedirlos. Si reemplazas uno con el mismo nombre, sube el número en la primera línea de `sw.js`:

```js
const CACHE_NAME = "karaoke-aj-v21";   // cámbialo a v22
```

Si agregas una ilustración nueva, inclúyela también en la lista `PRECACHE` del mismo archivo.

El HTML, el diseño, el código y el catálogo no lo necesitan: la app siempre busca la última versión.

## Agregar canciones del PC

Copia el video en la carpeta de videos. Aparece en la búsqueda sin reiniciar nada.

- **Formatos:** `.mp4`, `.webm`, `.m4v`, `.mov` y `.mkv`. El más seguro es `.mp4`; Chrome no abre todos los `.mkv` y `.mov`.
- **Nombre:** `Canción - Artista.mp4`, en ese orden y con espacios alrededor del guion.
- **Miniatura, opcional:** un `.jpg` con el mismo nombre, en la carpeta `Thumbs`.

```
D:\KaraokeBoda\
├── Videos\   Noa Noa - Juan Gabriel.mp4
└── Thumbs\   Noa Noa - Juan Gabriel.jpg
```

## Actualizar el catálogo de YouTube

1. En GitHub abre **Actions → Armar catalogo de karaoke**.
2. Toca **Run workflow** y elige la rama `main`.
3. Al terminar, el catálogo nuevo queda guardado en la rama.

Hazlo días antes del evento: usa la misma clave que las búsquedas de los invitados y gasta 10 de las 100 diarias.

Los canales se configuran en `tools/canales-karaoke.json`:

| Campo | Para qué sirve |
|---|---|
| `fuentes` | Canales fijos, con `handle`, `channelId` o `playlistId`, y `max` videos |
| `descubrir.busquedas` | Frases para encontrar canales nuevos. Cada una gasta una búsqueda. |
| `descubrir.minSuscriptores`, `minVideos` | Tamaño mínimo de los canales |
| `descubrir.maxCanales`, `maxPorCanal` | Cuántos canales y videos tomar |

Los canales que encontró quedan en `tools/canales-descubiertos.json`.

## Sacar una versión del lanzador

1. En la rama `lanzador-windows`, sube el número de `VERSION` en `lanzador/karaoke_lanzador/__init__.py`.
2. Sube el cambio. GitHub arma el instalador y lo publica en **Releases**.
3. El lanzador instalado avisa que hay una versión nueva.

La configuración y la fila se guardan en `%LOCALAPPDATA%\KaraokeAJ` y no se pierden al actualizar.

## Claves y contraseña

| Qué | Dónde se cambia |
|---|---|
| Contraseña de Admin | `ADMIN_PASS`, en `index.html` |
| Clave de YouTube de la app | `YOUTUBE_API_KEY`, en `js/config.js` |
| Clave de YouTube del catálogo | Secreto `YT_API_KEY`: Settings → Secrets and variables → Actions |
| Proyecto de Firebase | `firebaseConfig`, en `js/config.js` |

El repositorio y la página son públicos, así que cualquiera puede leer la contraseña de Admin y las claves en el código. Fue una decisión consciente, por ser una app de uso personal. No reutilices esa contraseña en otra parte.

Si limitas la clave de YouTube para que solo funcione en la página, el catálogo dejará de armarse con esa misma clave, porque se arma desde GitHub.

## Desbloquear un canal o un video

Cuando YouTube no permite reproducir un video fuera de su página, la app bloquea el video y todo su canal. Es intencional: casi siempre falla el canal completo.

Para desbloquear, borra la entrada en Firebase, en `karaoke/blockedChannels` o `karaoke/blockedVideos`. Luego borra los datos del sitio en cada dispositivo, porque también guardan su propia copia.
