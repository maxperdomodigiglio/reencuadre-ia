"""Descarga y carga (una sola vez) de los modelos: YOLO (sujetos), RIFE (optical flow), Real-ESRGAN (4K)."""
import os
import threading
import urllib.request

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CARPETA = os.path.join(RAIZ, "modelos")

URLS = {
    "rife49.pth": "https://github.com/Fannovel16/ComfyUI-Frame-Interpolation/releases/download/models/rife49.pth",
    "realesr-general-x4v3.pth": "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth",
}
YOLO = os.environ.get("REENCUADRE_YOLO", "yolo11m.pt")  # yolo11s.pt = más rápido, yolo11l.pt = más preciso

_lock = threading.Lock()
_cache = {}


def descargar(nombre, progreso=None):
    os.makedirs(CARPETA, exist_ok=True)
    dst = os.path.join(CARPETA, nombre)
    if os.path.exists(dst) and os.path.getsize(dst) > 100_000:
        return dst
    tmp = dst + ".part"
    req = urllib.request.Request(URLS[nombre], headers={"User-Agent": "reencuadre-ia"})
    with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as fh:
        total = int(r.headers.get("Content-Length") or 0)
        got = 0
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            fh.write(b)
            got += len(b)
            if progreso and total:
                progreso(got / total)
    os.replace(tmp, dst)
    return dst


def dispositivo():
    try:
        import torch
        if torch.cuda.is_available():
            return "cuda:0"
    except Exception:
        pass
    return "cpu"


def info_gpu():
    try:
        import torch
        if torch.cuda.is_available():
            p = torch.cuda.get_device_properties(0)
            return {"cuda": True, "nombre": p.name, "vram_gb": round(p.total_memory / 2 ** 30, 1), "torch": torch.__version__}
        return {"cuda": False, "nombre": None, "torch": torch.__version__}
    except Exception as e:
        return {"cuda": False, "nombre": None, "error": str(e)}


def yolo():
    with _lock:
        if "yolo" not in _cache:
            from ultralytics import YOLO as _Y
            os.makedirs(CARPETA, exist_ok=True)
            _cache["yolo"] = _Y(os.path.join(CARPETA, YOLO))
        return _cache["yolo"]


def nuevo_yolo():
    """Modelo YOLO nuevo (el seguimiento guarda estado, así que cada análisis usa uno propio)."""
    from ultralytics import YOLO as _Y
    os.makedirs(CARPETA, exist_ok=True)
    return _Y(os.path.join(CARPETA, YOLO))


def rife():
    with _lock:
        if "rife" not in _cache:
            from . import rife as R
            dev = dispositivo()
            _cache["rife"] = R.cargar(descargar("rife49.pth"), dev, half=dev.startswith("cuda"))
        return _cache["rife"]


def esrgan():
    with _lock:
        if "esrgan" not in _cache:
            from . import upscale as U
            dev = dispositivo()
            _cache["esrgan"] = U.cargar(descargar("realesr-general-x4v3.pth"), dev, half=dev.startswith("cuda"))
        return _cache["esrgan"]


class Modelos:
    """Lo que necesita el análisis."""

    def yolo(self):
        return nuevo_yolo()


if __name__ == "__main__":
    # usado por install.js para bajar todo de antemano
    for n in URLS:
        print("Descargando", n, "…", flush=True)
        descargar(n)
    print("Descargando", YOLO, "…", flush=True)
    nuevo_yolo()
    print("Modelos listos en", CARPETA, flush=True)
