"""FFmpeg: ubicación del binario, lectura de info del video, lectura de cuadros y prueba de encoders."""
import os
import re
import shutil
import subprocess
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


def popen(args, **kw):
    return subprocess.Popen([exe()] + args, creationflags=_NO_WINDOW, **kw)


def run(args, **kw):
    return subprocess.run([exe()] + args, creationflags=_NO_WINDOW, **kw)


def version():
    out = run(["-version"], capture_output=True, text=True).stdout
    m = re.search(r"ffmpeg version (\S+)", out)
    return m.group(1) if m else "?"


def encoders():
    """Encoders de video que funcionan de verdad (NVENC se prueba codificando un cuadro)."""
    global _ENCODERS
    if _ENCODERS is not None:
        return _ENCODERS
    out = run(["-hide_banner", "-encoders"], capture_output=True, text=True).stdout
    found = [e for e in ("hevc_nvenc", "h264_nvenc", "libx264", "libx265") if re.search(r"\s%s\s" % e, out)]
    ok = []
    for e in found:
        if "nvenc" in e:
            r = run(["-hide_banner", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=256x256:r=30", "-frames:v", "2",
                     "-c:v", e, "-f", "null", "-"], capture_output=True, text=True)
            if r.returncode != 0:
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
    return {
        "ancho": w, "alto": h, "fps_num": fps.numerator, "fps_den": fps.denominator, "fps": float(fps),
        "duracion": dur, "cuadros": frames, "audio": audio, "codec": codec, "pix_fmt": pix,
    }


def fps_frac(inf):
    return Fraction(inf["fps_num"], inf["fps_den"])


def leer(path, ancho, alto, pix="yuv420p", inicio=None, cuadros=None, escalar=True):
    """Generador de cuadros crudos (bytes) escalados a ancho x alto, en orden, sin descartar ni duplicar."""
    args = ["-v", "error"]
    if inicio:
        args += ["-ss", "%.6f" % inicio]
    args += ["-i", path, "-map", "0:v:0", "-fps_mode", "passthrough"]
    if cuadros:
        args += ["-frames:v", str(int(cuadros))]
    if escalar:
        args += ["-vf", "scale=%d:%d:flags=area" % (ancho, alto)]
    args += ["-f", "rawvideo", "-pix_fmt", pix, "-"]
    bpp = {"yuv420p": 1.5, "gray": 1, "bgr24": 3, "rgb24": 3}[pix]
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
