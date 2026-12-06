"""FFmpeg: ubicación del binario, lectura de info del video, lectura de cuadros y prueba de encoders."""
import os
import re
import shutil
import subprocess
import sys
from fractions import Fraction

_NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
_EXE = None
_ENCODERS = None


def exe():
    """Ruta a ffmpeg: variable REENCUADRE_FFMPEG, el binario de imageio-ffmpeg o el del sistema."""
    global _EXE
    if _EXE:
        return _EXE
    env = os.environ.get("REENCUADRE_FFMPEG")
    if env and os.path.exists(env):
        _EXE = env
        return _EXE
    try:
        import imageio_ffmpeg
        _EXE = imageio_ffmpeg.get_ffmpeg_exe()
        return _EXE
    except Exception:
        pass
    p = shutil.which("ffmpeg")
    if p:
        _EXE = p
        return _EXE
    raise RuntimeError("No encontré FFmpeg. Reinstalá la app (requirements incluye imageio-ffmpeg).")


def sin_ahorro(handle=None):
    """Windows: saca al proceso del "modo eficiencia" (EcoQoS). Windows 11 pone ahí a los procesos sin ventana
    (el servidor de la app instalada y sus FFmpeg) y los corre en los núcleos de eficiencia a baja frecuencia:
    el análisis va dos o tres veces más lento que en Pinokio. handle=None: el proceso actual."""
    if os.name != "nt":
        return False
    try:
        import ctypes
        from ctypes import wintypes

        class _Estado(ctypes.Structure):
            _fields_ = [("Version", wintypes.ULONG), ("ControlMask", wintypes.ULONG), ("StateMask", wintypes.ULONG)]

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.GetCurrentProcess.restype = wintypes.HANDLE
        k32.SetProcessInformation.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
        k32.SetProcessInformation.restype = wintypes.BOOL
        h = k32.GetCurrentProcess() if handle is None else wintypes.HANDLE(int(handle))
        # versión 1; EXECUTION_SPEED (0x1) e IGNORE_TIMER_RESOLUTION (0x4, solo Windows 11) con estado 0 = no limitar nunca
        for mascara in (0x1 | 0x4, 0x1):
            est = _Estado(1, mascara, 0)
            if k32.SetProcessInformation(h, 4, ctypes.byref(est), ctypes.sizeof(est)):  # 4 = ProcessPowerThrottling
                return True
        return False
    except Exception:
        return False


_CAFE = None


def despierta(si=True):
    """Que la PC no se suspenda por inactividad mientras corre un trabajo. La pantalla se puede apagar igual.
    Windows: SetThreadExecutionState (vale para el hilo que lo llama). Mac: caffeinate -i mientras viva el servidor."""
    global _CAFE
    if sys.platform == "darwin":
        try:
            if si and (_CAFE is None or _CAFE.poll() is not None):
                _CAFE = subprocess.Popen(["caffeinate", "-i", "-w", str(os.getpid())])
            elif not si and _CAFE is not None:
                _CAFE.terminate()
                _CAFE = None
            return True
        except Exception:
            return False
    if os.name != "nt":
        return False
    try:
        import ctypes
        ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001
        f = ctypes.windll.kernel32.SetThreadExecutionState
        f.restype = ctypes.c_uint
        return bool(f(ctypes.c_uint(ES_CONTINUOUS | (ES_SYSTEM_REQUIRED if si else 0))))
    except Exception:
        return False


def popen(args, **kw):
    p = subprocess.Popen([exe()] + args, creationflags=_NO_WINDOW, **kw)
    if getattr(p, "_handle", None):
        sin_ahorro(p._handle)
    return p


def run(args, **kw):
    return subprocess.run([exe()] + args, creationflags=_NO_WINDOW, **kw)


def version():
    out = run(["-version"], capture_output=True, text=True).stdout
    m = re.search(r"ffmpeg version (\S+)", out)
    return m.group(1) if m else "?"


_PRUEBAS = {
    "hevc_nvenc": ["-c:v", "hevc_nvenc", "-pix_fmt", "yuv420p"],
    "h264_nvenc": ["-c:v", "h264_nvenc", "-pix_fmt", "yuv420p"],
    "hevc_nvenc_10": ["-c:v", "hevc_nvenc", "-profile:v", "main10", "-pix_fmt", "p010le"],
    "libx265_10": ["-c:v", "libx265", "-pix_fmt", "yuv420p10le", "-x265-params", "log-level=error"],
    "prores_ks": ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le"],
    # Mac: el motor de video del chip (VideoToolbox). Calidad constante (-q:v) solo existe en los chips Apple.
    "h264_videotoolbox": ["-c:v", "h264_videotoolbox", "-q:v", "65", "-pix_fmt", "yuv420p"],
    "hevc_videotoolbox": ["-c:v", "hevc_videotoolbox", "-q:v", "65", "-pix_fmt", "yuv420p"],
    "hevc_videotoolbox_10": ["-c:v", "hevc_videotoolbox", "-q:v", "65", "-profile:v", "main10", "-pix_fmt", "p010le"],
    "prores_videotoolbox": ["-c:v", "prores_videotoolbox", "-profile:v", "hq", "-pix_fmt", "p210le"],
}
_VT_SIN_CQ = {  # Mac con Intel: VideoToolbox sin calidad constante, por bitrate
    "h264_videotoolbox": ["-c:v", "h264_videotoolbox", "-b:v", "8M", "-pix_fmt", "yuv420p"],
    "hevc_videotoolbox": ["-c:v", "hevc_videotoolbox", "-b:v", "8M", "-pix_fmt", "yuv420p"],
    "hevc_videotoolbox_10": ["-c:v", "hevc_videotoolbox", "-b:v", "8M", "-profile:v", "main10", "-pix_fmt", "p010le"],
}
VT_CQ = True  # si VideoToolbox acepta -q:v (lo decide encoders())
ORDEN = ("hevc_nvenc", "h264_nvenc", "h264_videotoolbox", "hevc_videotoolbox", "libx264", "libx265", "hevc_nvenc_10",
         "hevc_videotoolbox_10", "libx265_10", "prores_videotoolbox", "prores_ks")


def encoders():
    """Encoders que funcionan de verdad en esta PC (NVENC, VideoToolbox, 10 bits y ProRes se prueban codificando
    dos cuadros)."""
    global _ENCODERS, VT_CQ
    if _ENCODERS is not None:
        return _ENCODERS
    out = run(["-hide_banner", "-encoders"], capture_output=True, text=True).stdout
    hay = lambda e: re.search(r"\s%s\s" % e, out) is not None
    ok = []

    def prueba(args):
        r = run(["-hide_banner", "-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=256x256:r=30", "-frames:v", "2"]
                + args + ["-f", "null", "-"], capture_output=True, text=True)
        return r.returncode == 0

    for e in ORDEN:
        base = e.replace("_10", "")
        if not hay(base):
            continue
        if e in _PRUEBAS and not prueba(_PRUEBAS[e]):
            if e in _VT_SIN_CQ and prueba(_VT_SIN_CQ[e]):
                VT_CQ = False
            else:
                continue
        ok.append(e)
    _ENCODERS = ok
    return ok


def info(path):
    """Ancho/alto ya rotados (como salen al decodificar), fps, duración, cuadros estimados y si tiene audio."""
    import av
    with av.open(path) as c:
        if not c.streams.video:
            raise ValueError("El archivo no tiene video")
        vs = c.streams.video[0]
        rate = vs.average_rate or vs.guessed_rate or Fraction(30, 1)
        fps = Fraction(rate).limit_denominator(1001)
        if vs.duration and vs.time_base:
            dur = float(vs.duration * vs.time_base)
        elif c.duration:
            dur = c.duration / 1_000_000
        else:
            dur = 0.0
        frames = int(vs.frames or 0)
        if frames <= 0:
            frames = int(round(dur * float(fps)))
        audio = len(c.streams.audio) > 0
        codec = vs.codec_context.name
        pix = vs.codec_context.pix_fmt or ""
    # tamaño real de salida del decodificador (aplica la rotación de los celulares)
    r = run(["-hide_banner", "-i", path, "-map", "0:v:0", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-y",
             os.devnull], capture_output=True, text=True)
    w = h = None
    part = r.stderr.split("Output #0", 1)
    m = re.search(r"Video:.*?(\d{2,5})x(\d{2,5})", part[1] if len(part) > 1 else r.stderr)
    if m:
        w, h = int(m.group(1)), int(m.group(2))
    if not w:
        raise ValueError("No pude leer el tamaño del video")
    entrada = part[0]
    m = re.search(r"Video: .*?, ((?:yuvj?|yuva|gbrp|gbr|rgb|bgr|gray|nv|p0|p2|xv|v2|ayuv)\w*)(?:\(([^)]*)\))?", entrada)
    pix2 = m.group(1) if m else pix
    extra = (m.group(2) or "") if m else ""
    pix = pix or pix2
    bits = 8
    mb = re.search(r"(\d{2})(?:le|be)$", pix) or re.search(r"p(\d{2})", pix)
    if mb and int(mb.group(1)) in (9, 10, 12, 14, 16):
        bits = int(mb.group(1))
    croma = "444" if ("444" in pix or pix.startswith(("gbr", "rgb", "bgr"))) else ("422" if "422" in pix or "p210" in pix
                                                                                    else "420")
    rango = "pc" if ("pc" in extra.split(", ")[:1] or pix.startswith("yuvj")) else "tv"
    matriz = "bt709"
    if "bt2020" in extra:
        matriz = "bt2020"
    elif "bt470bg" in extra or "smpte170m" in extra or (not extra and h <= 576):
        matriz = "bt601"
    hdr = "hlg" if "arib-std-b67" in extra else ("pq" if "smpte2084" in extra else "")
    return {
        "ancho": w, "alto": h, "fps_num": fps.numerator, "fps_den": fps.denominator, "fps": float(fps),
        "duracion": dur, "cuadros": frames, "audio": audio, "codec": codec, "pix_fmt": pix,
        "bits": bits, "croma": croma, "rango": rango, "matriz": matriz, "hdr": hdr,
    }


def fps_frac(inf):
    return Fraction(inf["fps_num"], inf["fps_den"])


BPP = {"yuv420p": 1.5, "gray": 1, "bgr24": 3, "rgb24": 3, "yuv420p16le": 3, "yuv444p16le": 6, "rgb48le": 6}


def pix_fuente(inf):
    """Formato crudo para leer la fuente a resolución completa: 8 bits 4:2:0 o 16 bits (4:2:0 / 4:4:4)."""
    if inf.get("bits", 8) <= 8 and inf.get("croma", "420") == "420":
        return "yuv420p"
    return "yuv444p16le" if inf.get("croma", "420") != "420" else "yuv420p16le"


_HW_MAL = set()  # (decodificador, extensión) que ya fallaron: no se vuelven a probar
_HW_OK = set()   # (decodificador, archivo) cuyo primer cuadro salió igual que con el procesador


def _iguales(a, b, pix):
    """Mismo cuadro salvo redondeos (±2 niveles de 8 bits): la decodificación con la placa tiene que dar lo mismo."""
    import numpy as np
    dt = np.uint16 if "16" in pix else np.uint8
    x, y = np.frombuffer(a, dt).astype(np.int32), np.frombuffer(b, dt).astype(np.int32)
    return x.shape == y.shape and int(np.abs(x - y).max()) <= (2 * 257 if dt is np.uint16 else 2)


def leer(path, ancho, alto, pix="yuv420p", inicio=None, cuadros=None, escalar=True, rango_tv=False, hw="auto"):
    """Generador de cuadros crudos (bytes) escalados a ancho x alto, en orden, sin descartar ni duplicar.
    rango_tv: fuerza niveles de video (16-235) en la salida YUV, sea cual sea el rango de la fuente.
    hw: decodificar con la placa ("auto": NVDEC en NVIDIA, VideoToolbox en Mac). Si con la placa no sale el primer
    cuadro (códec que la placa no conoce), o no sale igual que con el procesador, sigue con el procesador."""
    if hw == "auto":
        try:
            from .gpu import decodificador_hw
            hw = decodificador_hw()
        except Exception:
            hw = None
    clave = (hw, os.path.splitext(path)[1].lower())
    if hw and clave not in _HW_MAL:
        g = _leer(path, ancho, alto, pix, inicio, cuadros, escalar, rango_tv, hw)
        primero = next(g, None)
        ok = primero is not None
        if ok and (hw, path) not in _HW_OK:
            gr = _leer(path, ancho, alto, pix, inicio, 1, escalar, rango_tv, None)
            ref = next(gr, None)
            gr.close()
            ok = ref is not None and _iguales(primero, ref, pix)
            if ok:
                _HW_OK.add((hw, path))
        if ok:
            yield primero
            yield from g
            return
        g.close()
        _HW_MAL.add(clave)
    yield from _leer(path, ancho, alto, pix, inicio, cuadros, escalar, rango_tv, None)


def _leer(path, ancho, alto, pix, inicio, cuadros, escalar, rango_tv, hw):
    args = ["-v", "error"]
    if hw:
        args += ["-hwaccel", hw]
    if inicio:
        args += ["-ss", "%.6f" % inicio]
    args += ["-i", path, "-map", "0:v:0", "-fps_mode", "passthrough"]
    if cuadros:
        args += ["-frames:v", str(int(cuadros))]
    vf = []
    if escalar:
        vf.append("scale=%d:%d:flags=area" % (ancho, alto))
    if rango_tv:
        vf.append("scale=out_range=tv")
    if vf:
        args += ["-vf", ",".join(vf)]
    args += ["-f", "rawvideo", "-pix_fmt", pix, "-"]
    bpp = BPP[pix]
    size = int(ancho * alto * bpp)
    p = popen(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=size * 4)
    try:
        while True:
            b = p.stdout.read(size)
            if len(b) < size:
                break
            yield b
    finally:
        try:
            p.kill()
        except Exception:
            pass
        p.wait()
