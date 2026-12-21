# Karaoke · Boda de Aleja y Juanse

Aplicación web de karaoke para la boda. Los invitados buscan su canción en una tablet y se anotan en la fila, la TV reproduce el video y todo se controla desde el celular. Funciona por internet o solo con el wifi del lugar.

**App en línea:** https://juanse0329.github.io/Karaoke-Boda-Aleja-y-Juanse/

![Pantalla de espera de la TV](docs/img/tv-espera.webp)

## Las cuatro vistas

Es una sola página. La dirección decide qué se muestra:

| Vista | Dirección | Dispositivo | Para qué sirve |
|---|---|---|---|
| Tablet | `/` | Tablet | Buscar canción y anotarse en la fila |
| TV | `?modo=tv` | PC conectado a la TV | Reproducir los videos con sonido |
| Admin | `?modo=admin` | Celular | Controlar todo (pide contraseña) |
| Teleprompter | `?modo=teleprompter` | Pantalla frente al cantante | Repetir la TV, sin sonido |

También se cambia de vista con el botón del ojo, abajo a la izquierda.

## Documentación

| Si quieres… | Lee |
|---|---|
| Montar y manejar el karaoke el día de la boda | [Guía del evento](docs/guia-evento.md) |
| Saber qué hace cada botón | [Guía de uso](docs/guia-uso.md) |
| Agregar canciones, publicar cambios o actualizar imágenes | [Guía de mantenimiento](docs/guia-mantenimiento.md) |
| Diseñar algo que combine con la app | [Guía gráfica](docs/guia-grafica.md) |
| Entender o modificar el código | [Guía técnica](docs/guia-tecnica.md) |

## De dónde salen las canciones

La búsqueda va de lo gratuito a lo limitado:

1. **Videos del PC**, desde la carpeta del karaoke. No necesitan internet.
2. **Catálogo de YouTube** (`catalogo-youtube.json`), con 5.681 canciones al 21 de diciembre de 2026, más las búsquedas ya hechas.
3. **YouTube en vivo**, solo si no hubo resultados o si alguien toca "Buscar en YouTube". Tiene un límite de unas 100 búsquedas al día.

## Nube y LAN

- **Nube:** los dispositivos se comunican por Firebase. Todos necesitan internet.
- **LAN:** se comunican por un servidor en el PC de la TV. Basta con estar en el mismo wifi.

El modo se cambia en Admin → *Conexión (Nube / LAN)*. Cada modo guarda su propia fila, así que conviene elegirlo antes de empezar.

## Qué hay en cada carpeta

```
index.html               Las cuatro vistas, los íconos y la contraseña de Admin
css/estilos.css          Todo el diseño
js/config.js             Conexión, sincronización Nube/LAN y cambio de vista
js/tv.js                 Reproductor de la TV
js/tablet.js             Búsqueda y fila de invitados
js/admin.js              Control remoto
js/teleprompter.js       Espejo de la TV
sw.js                    Copia guardada en cada dispositivo (caché)
catalogo-youtube.json    Catálogo de canciones (se genera solo, no se edita a mano)
tools/                   Programa que arma el catálogo
Ilustraciones/ Footage/  Personajes y ramas de acuarela
Font/ audio/ icons/      Fuente local, sonidos e íconos de la app
docs/                    Esta documentación
```

El servidor LAN y el lanzador para Windows están en la rama [`lanzador-windows`](https://github.com/juanse0329/Karaoke-Boda-Aleja-y-Juanse/tree/lanzador-windows/lanzador). El instalador se descarga desde [Releases](https://github.com/juanse0329/Karaoke-Boda-Aleja-y-Juanse/releases).

## Probarlo en el computador

No hay que compilar ni instalar dependencias. Desde la carpeta del repositorio, con Python instalado:

```
python -m http.server 8000
```

Luego abre `http://localhost:8000/?modo=tv`.

> **Cuidado:** la copia local usa el mismo Firebase que la app publicada. Lo que hagas en modo Nube aparece en los demás dispositivos.
