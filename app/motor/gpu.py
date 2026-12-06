"""Placa de video: NVIDIA (CUDA), Apple (MPS, Mac con chip M) o procesador.

En Mac con chip Apple, PyTorch usa la GPU integrada a través de Metal (MPS). Algunas operaciones que la app usa
mucho no existen en MPS o no aceptan todas las opciones (grid_sample con borde replicado o bicúbico), así que acá
hay versiones equivalentes armadas con operaciones que sí están. Para lo demás que falte, PYTORCH_ENABLE_MPS_FALLBACK
hace que esa operación sola corra en el procesador.

REENCUADRE_GPU=cpu fuerza el procesador; REENCUADRE_EMULAR_MPS=1 usa las versiones de MPS también en CUDA o CPU
(para probarlas).
"""
import os
import platform
import subprocess
import sys

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

_DEV = None


def dispositivo():
    """'cuda:0', 'mps' o 'cpu'."""
    global _DEV
    if _DEV is not None:
        return _DEV
    _DEV = "cpu"
    if os.environ.get("REENCUADRE_GPU", "").lower() == "cpu":
        return _DEV
    try:
        import torch
        if torch.cuda.is_available():
            _DEV = "cuda:0"
            # convoluciones con el mismo tamaño muchas veces (los bloques de la IA se rellenan a múltiplos de 64):
            # cuDNN elige el algoritmo más rápido para cada tamaño la primera vez
            torch.backends.cudnn.benchmark = True
        elif getattr(torch.backends, "mps", None) is not None and torch.backends.mps.is_available():
            _DEV = "mps"
    except Exception:
        pass
    return _DEV


def es_cuda(dev):
    return str(dev).startswith("cuda")


def es_mps(dev):
    return str(dev).startswith("mps")


def media_precision(dev, red="esrgan"):
    """float16 para las redes en CUDA siempre. En Mac (MPS), según la prueba en una Mac contra float32: Real-ESRGAN
    en float16 da lo mismo (dif. máx. 0,005); RIFE en float16 se aparta mucho en algunos píxeles (dif. máx. 0,9), así
    que va en float32. REENCUADRE_MPS_FP16=0 / 1 fuerza float32 / float16 en las dos."""
    if es_cuda(dev):
        return True
    if es_mps(dev):
        forzado = os.environ.get("REENCUADRE_MPS_FP16")
        if forzado in ("0", "1"):
            return forzado == "1"
        return red != "rife"
    return False


def a_red(x, dev=None):
    """Entrada de una red en el formato de memoria más rápido: canales al final (NHWC) en NVIDIA (Tensor Cores)."""
    if es_cuda(dev if dev is not None else x.device):
        import torch
        return x.contiguous(memory_format=torch.channels_last)
    return x


def preparar_red(net, dev):
    if es_cuda(dev):
        import torch
        net.to(memory_format=torch.channels_last)
    return net


def bloque_ia(dev):
    """Lado del bloque (px de entrada) con el que Real-ESRGAN procesa de una vez: más grande = menos bordes repetidos."""
    if es_cuda(dev):
        try:
            import torch
            gb = torch.cuda.get_device_properties(0).total_memory / 2 ** 30
            return 2048 if gb >= 10 else 1536 if gb >= 6 else 1024
        except Exception:
            return 1024
    if es_mps(dev):
        return 1536
    return 1024


def decodificador_hw():
    """Decodificación de video con la placa: NVDEC en NVIDIA (REENCUADRE_HWDEC=0 la apaga). En Mac, VideoToolbox
    solo con REENCUADRE_HWDEC=1: en la prueba en una Mac no fue más rápido que el procesador (que ya decodifica por
    adelantado en otro hilo) y los cuadros no salieron idénticos."""
    hw = os.environ.get("REENCUADRE_HWDEC", "")
    if hw == "0":
        return None
    d = dispositivo()
    if es_cuda(d):
        return "cuda"
    return "videotoolbox" if es_mps(d) and hw == "1" else None


def vaciar():
    try:
        import torch
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        elif es_mps(dispositivo()):
            torch.mps.empty_cache()
    except Exception:
        pass


def sincronizar(dev):
    try:
        import torch
        if es_cuda(dev):
            torch.cuda.synchronize()
        elif es_mps(dev):
            torch.mps.synchronize()
    except Exception:
        pass


# ---------------------------------------------------------------- información
def chip_apple():
    """Nombre del chip de la Mac ('Apple M3 Pro'), o None."""
    if sys.platform != "darwin":
        return None
    try:
        r = subprocess.run(["sysctl", "-n", "machdep.cpu.brand_string"], capture_output=True, text=True, timeout=5)
        return (r.stdout or "").strip() or None
    except Exception:
        return None


def bajo_rosetta():
    """Python de Intel corriendo con Rosetta en una Mac con chip Apple: así PyTorch no puede usar la GPU."""
    if sys.platform != "darwin" or platform.machine() != "x86_64":
        return False
    try:
        r = subprocess.run(["sysctl", "-n", "sysctl.proc_translated"], capture_output=True, text=True, timeout=5)
        return r.stdout.strip() == "1"
    except Exception:
        return False


# ---------------------------------------------------------------- muestreo
def _emular(x):
    return es_mps(x.device) or os.environ.get("REENCUADRE_EMULAR_MPS") == "1"


def _cubicos(t, A=-0.75):
    """Pesos de la interpolación cúbica (los mismos que PyTorch) para los 4 vecinos."""
    t1 = t + 1
    w0 = ((A * t1 - 5 * A) * t1 + 8 * A) * t1 - 4 * A
    w1 = ((A + 2) * t - (A + 3)) * t * t + 1
    u = 1 - t
    w2 = ((A + 2) * u - (A + 3)) * u * u + 1
    w3 = 1 - w0 - w1 - w2
    return (w0, w1, w2, w3)


def _bicubico_borde(x, g, align_corners):
    """grid_sample bicúbico con borde replicado, solo con gather (sirve en MPS)."""
    import torch
    N, C, H, W = x.shape
    gx, gy = g[..., 0].float(), g[..., 1].float()
    if align_corners:
        ix, iy = (gx + 1) / 2 * (W - 1), (gy + 1) / 2 * (H - 1)
    else:
        ix, iy = ((gx + 1) * W - 1) / 2, ((gy + 1) * H - 1) / 2
    x0, y0 = ix.floor(), iy.floor()
    wx, wy = _cubicos(ix - x0), _cubicos(iy - y0)
    x0, y0 = x0.long(), y0.long()
    plano = x.reshape(N, C, H * W)
    hw = gx.shape[1] * gx.shape[2]
    out = None
    for j in range(4):
        fila = (y0 + (j - 1)).clamp(0, H - 1) * W
        acc = None
        for i in range(4):
            idx = (fila + (x0 + (i - 1)).clamp(0, W - 1)).reshape(N, 1, hw).expand(N, C, hw)
            v = plano.gather(2, idx) * wx[i].reshape(N, 1, hw).to(x.dtype)
            acc = v if acc is None else acc + v
        acc = acc * wy[j].reshape(N, 1, hw).to(x.dtype)
        out = acc if out is None else out + acc
    return out.reshape(N, C, gx.shape[1], gx.shape[2])


def _limitar(g, H, W, align_corners):
    """Lleva las coordenadas al borde de la imagen: así 'border' equivale a 'zeros' (bilineal o vecino)."""
    import torch
    if align_corners:
        return g.clamp(-1, 1)
    mx = torch.tensor([1 - 1.0 / W, 1 - 1.0 / H], device=g.device, dtype=g.dtype)
    return torch.maximum(torch.minimum(g, mx), -mx)


def grid_sample(x, g, mode="bilinear", padding_mode="zeros", align_corners=False):
    """F.grid_sample que también anda en MPS (bicúbico y borde replicado)."""
    import torch.nn.functional as F
    if x.dim() != 4 or not _emular(x):
        return F.grid_sample(x, g, mode=mode, padding_mode=padding_mode, align_corners=align_corners)
    if mode == "bicubic":
        if padding_mode == "border":
            return _bicubico_borde(x, g, align_corners)
        mode = "bilinear"  # bicúbico con ceros no se usa en la app
    if padding_mode == "border":
        g = _limitar(g, x.shape[2], x.shape[3], align_corners)
        padding_mode = "zeros"
    return F.grid_sample(x, g, mode=mode, padding_mode=padding_mode, align_corners=align_corners)


def interpolate(x, **kw):
    """F.interpolate; en MPS el bicúbico con antialias (que MPS no tiene) se arma con un promedio por bloques
    enteros (filtra lo que se perdería al achicar) y después el bicúbico común hasta el tamaño exacto."""
    import torch.nn.functional as F
    if kw.get("antialias") and kw.get("mode") == "bicubic" and _emular(x):
        kw = dict(kw, antialias=False)
        size = kw.get("size")
        if size is not None:
            ky, kx = max(1, int(x.shape[2] / size[0])), max(1, int(x.shape[3] / size[1]))
            if ky > 1 or kx > 1:
                x = F.avg_pool2d(x, (ky, kx), stride=(ky, kx), ceil_mode=True, count_include_pad=False)
    return F.interpolate(x, **kw)
