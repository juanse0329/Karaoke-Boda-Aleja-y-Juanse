# Lanzador del Karaoke para Windows

Programa `.exe` que reemplaza los `.bat` y scripts de `D:\KaraokeBoda`:

- **Primera vez:** asistente para poner el nombre del evento, la carpeta de videos y la red.
- **Panel:** enciende el servidor del karaoke y Caddy, y muestra si cada parte está en línea
  (servidor, conexión segura, IP, internet, canciones y dispositivos conectados).
- **IP automática:** si el PC cambia de red, Caddy se vuelve a armar con la IP nueva.
- **Códigos QR** para abrir la tablet (invitados) y el celular (admin) sin escribir la IP.
- **Iniciar karaoke:** abre la vista de TV en Chrome (o Edge) en modo kiosco.
- **Actualizaciones:** arriba se ve la versión instalada, con un botón para buscar una nueva.
  Además, avisa solo al abrir si hay un instalador nuevo en los Releases del repo.

La configuración y el estado de la cola se guardan en `%LOCALAPPDATA%\KaraokeAJ`,
así que no se pierden al actualizar.

## Cómo sale el instalador

Cada vez que se suben cambios de `lanzador/` a la rama `lanzador-windows`, GitHub Actions
(flujo *Lanzador Windows*) descarga Caddy, compila el `.exe` con PyInstaller, arma el
instalador con Inno Setup y lo publica en **Releases** como `lanzador-vX.Y.Z`.

Para sacar una versión nueva: cambia `VERSION` en `karaoke_lanzador/__init__.py`.

## Probarlo sin compilar (en un PC con Python)

```
cd lanzador
pip install -r requirements.txt
mkdir bin   (y copia ahí caddy.exe)
python main.py
```
