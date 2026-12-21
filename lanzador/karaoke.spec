# PyInstaller: arma la carpeta dist/KaraokeAJ con el .exe del lanzador.
# Antes de compilar debe existir bin/caddy.exe (el flujo de GitHub lo descarga solo).
a = Analysis(
    ["main.py"],
    pathex=["."],
    datas=[
        ("karaoke_lanzador/ui", "ui"),
        ("bin/caddy.exe", "bin"),
    ],
    hiddenimports=["webview.platforms.winforms", "webview.platforms.edgechromium"],
    excludes=["tkinter", "unittest", "pydoc"],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="KaraokeAJ",
    icon="Karaoke.ico",
    console=False,
    upx=False,
)
coll = COLLECT(exe, a.binaries, a.datas, name="KaraokeAJ", upx=False)
