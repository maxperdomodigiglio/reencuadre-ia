"""Actualizar desde la propia app: ver si hay una versión nueva y ponerla sin pasar por la página de descargas.

La versión publicada está en version.json de la página de descargas (número, novedades y, para cada instalador, su
dirección y su huella SHA-256). Solo se lee ese archivo: no se manda nada sobre la PC ni sobre quien la usa.

Cómo se instala, según cómo se instaló la app:
  git      (Pinokio o una copia de GitHub) git pull y las dependencias; en Mac/Linux se reinicia sola, en Windows
           se reinicia desde Pinokio.
  windows  (instalador) baja el instalador nuevo y le deja el pedido al lanzador, que cierra el servidor, lo corre en
           silencio y vuelve a abrir el servidor en la misma ventana.
  mac      (Retimorph.app) baja la app nueva, la cambia por la de Aplicaciones y la vuelve a abrir.
  manual   (otra forma) solo avisa y muestra la página de descargas.
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import urllib.error
import urllib.request

URL_VERSION = os.environ.get("REENCUADRE_URL_VERSION") or "https://maxperdomodigiglio.github.io/reencuadre-ia-descargas/version.json"
PAGINA = "https://maxperdomodigiglio.github.io/reencuadre-ia-descargas/"


def tipo_instalacion(raiz):
    if os.path.isdir(os.path.join(raiz, ".git")):
        return "git"
    if sys.platform == "darwin" and os.path.exists(os.path.join(raiz, "bundle.txt")):
        return "mac"
    if os.name == "nt" and os.path.exists(os.path.join(raiz, "lanzador.pyw")):
        return "windows"
    return "manual"


def numero(v):
    out = []
    for p in str(v or "0").strip().lstrip("v").split("."):
        try:
            out.append(int("".join(ch for ch in p if ch.isdigit()) or 0))
        except ValueError:
            out.append(0)
    return tuple(out + [0] * (3 - len(out)))


def _abrir(url, timeout):
    req = urllib.request.Request(url, headers={"User-Agent": "Retimorph", "Cache-Control": "no-cache"})
    try:
        return urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.URLError as e:
        # Python sin certificados del sistema (algunas Mac): con los de certifi
        if "CERTIFICATE" not in str(e).upper():
            raise
        import ssl
        import certifi
        return urllib.request.urlopen(req, timeout=timeout, context=ssl.create_default_context(cafile=certifi.where()))


def consultar(timeout=8):
    with _abrir(URL_VERSION + "?n=" + str(os.getpid()), timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def bajar(url, destino, sha256=None, progreso=None):
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    tmp = destino + ".part"
    h = hashlib.sha256()
    with _abrir(url, 60) as r, open(tmp, "wb") as fh:
        total = int(r.headers.get("Content-Length") or 0)
        got = 0
        while True:
            b = r.read(1 << 18)
            if not b:
                break
            fh.write(b)
            h.update(b)
            got += len(b)
            if progreso and total:
                progreso(got / total)
    if sha256 and h.hexdigest().lower() != sha256.lower():
        os.remove(tmp)
        raise RuntimeError("El archivo bajado no coincide con el publicado (huella distinta). Probá de nuevo más tarde.")
    os.replace(tmp, destino)
    return destino


def _correr(args, cwd, timeout=900):
    r = subprocess.run(args, cwd=cwd, capture_output=True, text=True, timeout=timeout,
                       creationflags=0x08000000 if os.name == "nt" else 0)
    if r.returncode != 0:
        raise RuntimeError(("%s falló: " % args[0]) + (r.stderr or r.stdout or "")[-600:])
    return r.stdout


def actualizar_git(raiz, aviso):
    """git pull y dependencias. Devuelve True si cambió requirements.txt."""
    req = os.path.join(raiz, "requirements.txt")
    antes = open(req, "rb").read() if os.path.exists(req) else b""
    aviso("Bajando la versión nueva (git pull)…")
    _correr(["git", "pull", "--ff-only"], raiz)
    despues = open(req, "rb").read() if os.path.exists(req) else b""
    if despues != antes:
        aviso("Actualizando las dependencias…")
        uv = shutil.which("uv")
        if uv:
            _correr([uv, "pip", "install", "-r", req, "--python", sys.executable], raiz, timeout=3600)
        else:
            _correr([sys.executable, "-m", "pip", "install", "-r", req], raiz, timeout=3600)
    return despues != antes


def preparar_windows(raiz, info, aviso, progreso):
    """Baja el instalador y deja el pedido para el lanzador. Devuelve la ruta del instalador."""
    w = info.get("windows") or {}
    exe = os.path.join(raiz, "actualizacion", "Retimorph-Setup-%s.exe" % info.get("version", "nueva"))
    aviso("Bajando el instalador de la versión %s…" % info.get("version"))
    bajar(w["url"], exe, w.get("sha256"), progreso)
    # la huella verificada va aparte (el lanzador la vuelve a comprobar antes de correr el instalador); pendiente.txt
    # sigue teniendo solo la ruta, así lo entiende también un lanzador de una versión anterior
    h = hashlib.sha256()
    with open(exe, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""):
            h.update(b)
    carpeta = os.path.join(raiz, "actualizacion")
    with open(os.path.join(carpeta, "pendiente.sha256"), "w", encoding="utf-8") as fh:
        fh.write(h.hexdigest())
    with open(os.path.join(carpeta, "pendiente.txt"), "w", encoding="utf-8") as fh:
        fh.write(exe)
    return exe


def instalar_windows_sin_lanzador(exe, raiz):
    """Si el servidor no lo abrió el lanzador nuevo: corre el instalador en silencio un rato después de que se cierre
    el servidor y después abre la app."""
    lanz = os.path.join(raiz, "lanzador.pyw")
    pyw = os.path.join(raiz, "env", "Scripts", "pythonw.exe")
    cmd = 'ping -n 4 127.0.0.1 >nul & "%s" /S & start "" "%s" "%s"' % (exe, pyw, lanz)
    subprocess.Popen(["cmd", "/c", cmd], cwd=raiz, creationflags=0x00000008 | 0x00000200 | 0x08000000,
                     close_fds=True)


def instalar_mac(raiz, info, aviso, progreso):
    """Baja Retimorph.app nueva, la cambia por la actual y deja programado abrirla. Devuelve la ruta de la app."""
    m = info.get("mac") or {}
    carpeta = os.path.join(raiz, "actualizacion")
    zipf = os.path.join(carpeta, "Retimorph-Mac.zip")
    aviso("Bajando la versión %s…" % info.get("version"))
    bajar(m["url"], zipf, m.get("sha256"), progreso)
    aviso("Instalando…")
    nueva_dir = os.path.join(carpeta, "nueva")
    shutil.rmtree(nueva_dir, ignore_errors=True)
    os.makedirs(nueva_dir)
    _correr(["/usr/bin/ditto", "-x", "-k", zipf, nueva_dir], carpeta)
    nueva = os.path.join(nueva_dir, "Retimorph.app")
    if not os.path.isdir(nueva):
        raise RuntimeError("El archivo bajado no trae Retimorph.app")
    bundle = open(os.path.join(raiz, "bundle.txt"), encoding="utf-8").read().strip()
    if not bundle.endswith(".app") or "/AppTranslocation/" in bundle:
        raise RuntimeError("Retimorph se está abriendo desde una ubicación provisoria. Movela a Aplicaciones y "
                           "volvé a abrirla; después vas a poder actualizar desde acá.")
    padre = os.path.dirname(bundle)
    if not os.access(padre, os.W_OK):
        raise RuntimeError("No tengo permiso para cambiar la app en %s. Bajala de la página de descargas." % padre)
    vieja = os.path.join(carpeta, "vieja.app")
    shutil.rmtree(vieja, ignore_errors=True)
    shutil.move(bundle, vieja)
    try:
        shutil.move(nueva, bundle)
    except Exception:
        shutil.move(vieja, bundle)  # se deja como estaba
        raise
    shutil.rmtree(vieja, ignore_errors=True)
    shutil.rmtree(nueva_dir, ignore_errors=True)
    # el lanzador nuevo copia el código, instala si hace falta y arranca el servidor; la ventana ya abierta se recarga
    open(os.path.join(raiz, "no_abrir_ventana"), "w").close()
    subprocess.Popen(["/bin/sh", "-c", 'sleep 2; /usr/bin/open -n "$0"', bundle], start_new_session=True,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return bundle
