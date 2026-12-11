"""Descarga y carga (una sola vez) de los modelos: YOLO (sujetos), RIFE (optical flow), Real-ESRGAN (4K)."""
import os
import sys
import threading
import urllib.request

from . import gpu

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CARPETA = os.path.join(RAIZ, "modelos")

URLS = {
    "rife49.pth": "https://github.com/Fannovel16/ComfyUI-Frame-Interpolation/releases/download/models/rife49.pth",
    "realesr-general-x4v3.pth": "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth",
}
# se bajan solo si se piden (no los baja la instalación)
OPCIONALES = {
    "rife426.pth": "https://github.com/Fannovel16/ComfyUI-Frame-Interpolation/releases/download/models/rife426.pth",
}
# REENCUADRE_RIFE=rife426.pth usa RIFE 4.26 (más nuevo, ~1,5x más lento; en nuestras pruebas no mejora parejo)
RIFE = os.environ.get("REENCUADRE_RIFE") or "rife49.pth"
def _yolo_por_defecto():
    """YOLO26 (ultralytics 8.4+: sin NMS, sigue mejor a personas y vehículos); YOLO11 si la librería es vieja."""
    try:
        from importlib.metadata import version
        v = tuple(int(x) for x in version("ultralytics").split(".")[:2])
        return "yolo26m.pt" if v >= (8, 4) else "yolo11m.pt"
    except Exception:
        return "yolo11m.pt"


# REENCUADRE_YOLO=yolo26s.pt = más rápido, yolo26l.pt = más preciso
YOLO = os.environ.get("REENCUADRE_YOLO") or _yolo_por_defecto()

_lock = threading.Lock()
_cache = {}


def descargar(nombre, progreso=None):
    os.makedirs(CARPETA, exist_ok=True)
    dst = os.path.join(CARPETA, nombre)
    if os.path.exists(dst) and os.path.getsize(dst) > 100_000:
        return dst
    tmp = dst + ".part"
    req = urllib.request.Request(URLS.get(nombre) or OPCIONALES[nombre], headers={"User-Agent": "reencuadre-ia"})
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
    """'cuda:0' (NVIDIA), 'mps' (Mac con chip Apple) o 'cpu'."""
    return gpu.dispositivo()


def _placa_nvidia():
    """Nombre y driver de la placa NVIDIA según nvidia-smi (None si no hay o no responde)."""
    import shutil
    import subprocess
    cands = [shutil.which("nvidia-smi")]
    if os.name == "nt":
        sr = os.environ.get("SystemRoot", r"C:\Windows")
        cands += [os.path.join(sr, "System32", "nvidia-smi.exe"), os.path.join(sr, "Sysnative", "nvidia-smi.exe"),
                  os.path.join(os.environ.get("ProgramW6432", r"C:\Program Files"), "NVIDIA Corporation", "NVSMI", "nvidia-smi.exe")]
    for c in cands:
        if not c or not os.path.exists(c):
            continue
        try:
            r = subprocess.run([c, "--query-gpu=name,driver_version", "--format=csv,noheader"], capture_output=True, text=True,
                               timeout=8, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            linea = (r.stdout or "").strip().splitlines()
            if r.returncode == 0 and linea:
                partes = [x.strip() for x in linea[0].split(",")]
                return {"nombre": partes[0], "driver": partes[1] if len(partes) > 1 else ""}
        except Exception:
            pass
    return None


def info_gpu():
    try:
        import torch
        if gpu.dispositivo() == "cpu" and os.environ.get("REENCUADRE_GPU", "").lower() == "cpu":
            return {"cuda": False, "gpu": False, "nombre": None, "torch": torch.__version__, "forzado_cpu": True}
        if torch.cuda.is_available():
            p = torch.cuda.get_device_properties(0)
            return {"cuda": True, "gpu": True, "tipo": "nvidia", "nombre": p.name, "vram_gb": round(p.total_memory / 2 ** 30, 1),
                    "torch": torch.__version__}
        if sys.platform == "darwin":
            chip = gpu.chip_apple() or "Mac"
            if gpu.es_mps(gpu.dispositivo()):
                return {"cuda": False, "gpu": True, "tipo": "apple", "nombre": chip + " (Metal)", "torch": torch.__version__}
            info = {"cuda": False, "gpu": False, "nombre": None, "torch": torch.__version__, "placa": chip}
            if gpu.bajo_rosetta():
                info["motivo"] = "rosetta"
            elif chip.startswith("Apple"):
                info["motivo"] = "mps_no_disponible"
            return info
        info = {"cuda": False, "gpu": False, "nombre": None, "torch": torch.__version__, "torch_cuda": torch.version.cuda}
        placa = _placa_nvidia()
        if placa:
            info["placa"] = placa["nombre"]
            info["driver"] = placa["driver"]
            # hay placa pero PyTorch no la usa: o se instaló la versión sin CUDA o el driver no alcanza
            info["motivo"] = "torch_sin_cuda" if not torch.version.cuda else "driver"
        return info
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
            _cache["rife"] = gpu.preparar_red(R.cargar(descargar(RIFE), dev, half=gpu.media_precision(dev, "rife")), dev)
        return _cache["rife"]


def esrgan():
    with _lock:
        if "esrgan" not in _cache:
            from . import upscale as U
            dev = dispositivo()
            _cache["esrgan"] = gpu.preparar_red(U.cargar(descargar("realesr-general-x4v3.pth"), dev,
                                                         half=gpu.media_precision(dev, "esrgan")), dev)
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
