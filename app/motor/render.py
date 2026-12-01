"""Render final: plan de tiempo (optical flow) + recuadro (reencuadre) + upscale + encoder, todo en la GPU si hay.

Por cada cuadro de salida:
  1. toma de la fuente la zona del recuadro (con margen)
  2. si hace falta un cuadro intermedio, lo genera con RIFE en esa zona
  3. recorta el recuadro con precisión sub-píxel
  4. lo lleva al tamaño final (bicúbico o Real-ESRGAN para 4K)
  5. lo pasa a YUV 4:2:0 BT.709 y lo manda al encoder (NVENC o x264) con el audio original recortado igual
"""
import math
import os
from fractions import Fraction
import subprocess
import time
from collections import OrderedDict

import numpy as np
import torch
import torch.nn.functional as F

from . import encuadre, ffm, modelos, tiempo


class Cancelado(Exception):
    pass


CALIDAD = {"maxima": (14, 16), "alta": (17, 19), "liviana": (21, 24)}  # (crf x264, cq nvenc)


def tam_salida(asp, res):
    corto = 2160 if res == "4k" else 1080
    if asp < 1:
        w, h = corto, corto / asp
    elif asp > 1:
        w, h = corto * asp, corto
    else:
        w = h = corto
    return int(round(w / 2)) * 2, int(round(h / 2)) * 2


def _yuv_gpu(buf, W, H, dev):
    t = torch.frombuffer(bytearray(buf), dtype=torch.uint8).to(dev, non_blocking=True)
    Y = t[:W * H].view(H, W)
    U = t[W * H:W * H * 5 // 4].view(H // 2, W // 2)
    V = t[W * H * 5 // 4:].view(H // 2, W // 2)
    return Y, U, V


def _rgb_zona(yuv, x0, y0, x1, y1, dtype):
    """RGB 0..1 [1,3,h,w] de una zona (coordenadas pares) a partir de YUV 4:2:0 limitado BT.709."""
    Y, U, V = yuv
    y = (Y[y0:y1, x0:x1].to(dtype) - 16.0) / 219.0
    u = U[y0 // 2:y1 // 2, x0 // 2:x1 // 2].to(dtype)[None, None]
    v = V[y0 // 2:y1 // 2, x0 // 2:x1 // 2].to(dtype)[None, None]
    u = (F.interpolate(u, scale_factor=2, mode="bilinear", align_corners=False)[0, 0] - 128.0) / 224.0
    v = (F.interpolate(v, scale_factor=2, mode="bilinear", align_corners=False)[0, 0] - 128.0) / 224.0
    r = y + 1.5748 * v
    g = y - 0.187324 * u - 0.468124 * v
    b = y + 1.8556 * u
    return torch.stack([r, g, b])[None].clamp_(0, 1)


def _a_yuv420(rgb):
    """[1,3,h,w] 0..1 -> bytes YUV 4:2:0 limitado BT.709."""
    rgb = rgb.float()
    r, g, b = rgb[0, 0], rgb[0, 1], rgb[0, 2]
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    Y = 16.0 + 219.0 * y
    U = 128.0 + 224.0 * (b - y) / 1.8556
    V = 128.0 + 224.0 * (r - y) / 1.5748
    U = F.avg_pool2d(U[None, None], 2)[0, 0]
    V = F.avg_pool2d(V[None, None], 2)[0, 0]
    out = torch.cat([Y.round().clamp(0, 255).to(torch.uint8).flatten(), U.round().clamp(0, 255).to(torch.uint8).flatten(),
                     V.round().clamp(0, 255).to(torch.uint8).flatten()])
    return out.cpu().numpy().tobytes()


def _recortar(zona, zx0, zy0, cx, cy, cw, ch, ow, oh):
    """Muestrea el recuadro (centro cx,cy tamaño cw x ch en px de la fuente) de la zona a ow x oh (bicúbico)."""
    _, _, zh, zw = zona.shape
    dev, dt = zona.device, zona.dtype
    xs = (cx - cw / 2 - zx0) + (torch.arange(ow, device=dev, dtype=torch.float32) + 0.5) * (cw / ow) - 0.5
    ys = (cy - ch / 2 - zy0) + (torch.arange(oh, device=dev, dtype=torch.float32) + 0.5) * (ch / oh) - 0.5
    gx = (xs + 0.5) / zw * 2 - 1
    gy = (ys + 0.5) / zh * 2 - 1
    gy, gx = torch.meshgrid(gy, gx, indexing="ij")
    grid = torch.stack([gx, gy], -1)[None].to(dt)
    return F.grid_sample(zona, grid, mode="bicubic", padding_mode="border", align_corners=False).clamp_(0, 1)


def _args_encoder(enc, calidad, ow, oh, fps_out):
    crf, cq = CALIDAD.get(calidad, CALIDAD["alta"])
    grande = ow * oh > 2_500_000
    if enc == "hevc_nvenc":
        return ["-c:v", "hevc_nvenc", "-preset", "p7", "-tune", "hq", "-rc", "vbr", "-cq", str(cq), "-b:v", "0",
                "-maxrate", "160M" if grande else "70M", "-bufsize", "320M" if grande else "140M", "-profile:v", "main",
                "-tag:v", "hvc1", "-pix_fmt", "yuv420p"]
    if enc == "h264_nvenc":
        return ["-c:v", "h264_nvenc", "-preset", "p7", "-tune", "hq", "-rc", "vbr", "-cq", str(cq), "-b:v", "0",
                "-maxrate", "160M" if grande else "70M", "-bufsize", "320M" if grande else "140M", "-profile:v", "high",
                "-pix_fmt", "yuv420p"]
    if enc == "libx265":
        return ["-c:v", "libx265", "-preset", "slow", "-crf", str(crf + 2), "-tag:v", "hvc1", "-pix_fmt", "yuv420p"]
    return ["-c:v", "libx264", "-preset", "slow", "-crf", str(crf), "-profile:v", "high", "-x264-params", "aq-mode=3",
            "-pix_fmt", "yuv420p"]


def elegir_encoder(pedido, ow, oh):
    disp = ffm.encoders()
    if pedido and pedido != "auto" and pedido in disp:
        return pedido
    if ow * oh > 2_500_000:
        orden = ["hevc_nvenc", "h264_nvenc", "libx265", "libx264"]
    else:
        orden = ["h264_nvenc", "hevc_nvenc", "libx264", "libx265"]
    for e in orden:
        if e in disp:
            return e
    raise RuntimeError("FFmpeg no tiene encoders de video disponibles")


def renderizar(src, inf, ana, muestras, edicion, op, salida, progreso, cancel, cache=None):
    """op: aspecto, res ('1080'|'4k'), upscale ('ia'|'rapido'), arreglar (bool), fps_salida (int|None),
    lenta (1|2|4), encoder ('auto'|...), calidad ('maxima'|'alta'|'liviana'), audio (bool)."""
    W, H = inf["ancho"], inf["alto"]
    fps = ffm.fps_frac(inf)
    n = ana["cuadros"]
    dev = modelos.dispositivo()
    cuda = dev.startswith("cuda")
    dt = torch.float16 if cuda else torch.float32
    ed = dict(edicion)
    ed["aspecto"] = op.get("aspecto", ed.get("aspecto", "9:16"))
    tray = encuadre.calcular(inf, ana, muestras, ed, cache)
    ev = encuadre.Evaluador(tray, ana["cortes"], len(muestras))
    fps_out = None
    if op.get("fps_salida"):
        target = int(op["fps_salida"])
        ntsc = abs(float(fps) - round(float(fps))) > 0.005
        cand = Fraction(target * 1000, 1001) if ntsc else Fraction(target)
        if cand > fps * Fraction(101, 100):
            fps_out = cand
    plan, fps_out, n_rep = tiempo.plan(n, fps, ana["cortes"], ana.get("repetidos", []), bool(op.get("arreglar", True)),
                                       fps_out, int(op.get("lenta", 1)), edicion.get("recortes", []))
    if not plan:
        raise ValueError("No queda nada para renderizar (¿recortaste todo?)")
    ow, oh = tam_salida(tray["asp"], op.get("res", "1080"))
    enc = elegir_encoder(op.get("encoder", "auto"), ow, oh)
    usar_ia = op.get("res") == "4k" and op.get("upscale", "ia") == "ia"
    n_flow = sum(1 for p in plan if p[2] > 0)
    rife = modelos.rife() if n_flow else None
    esr = modelos.esrgan() if usar_ia else None

    # ---- encoder (con el audio original recortado igual que el video)
    tmp = salida + ".tmp.mp4"
    log_path = salida + ".log"
    args = ["-hide_banner", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", "%dx%d" % (ow, oh),
            "-framerate", "%d/%d" % (fps_out.numerator, fps_out.denominator), "-i", "-"]
    con_audio = bool(op.get("audio", True)) and inf.get("audio") and int(op.get("lenta", 1)) == 1
    if con_audio:
        args += ["-i", src]
        tramos = tiempo.tramos_conservados(inf["duracion"] or n / float(fps), edicion.get("recortes", []))
        if edicion.get("recortes"):
            parts = []
            for i, (a, b) in enumerate(tramos):
                parts.append("[1:a:0]atrim=%.4f:%.4f,asetpts=PTS-STARTPTS[a%d]" % (a, b, i))
            fc = ";".join(parts) + ";" + "".join("[a%d]" % i for i in range(len(tramos))) + "concat=n=%d:v=0:a=1[aout]" % len(tramos)
            args += ["-filter_complex", fc, "-map", "0:v:0", "-map", "[aout]"]
        else:
            args += ["-map", "0:v:0", "-map", "1:a:0"]
        args += ["-c:a", "aac", "-b:a", "320k"]
    args += _args_encoder(enc, op.get("calidad", "alta"), ow, oh, fps_out)
    args += ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
             "-movflags", "+faststart", tmp]
    logf = open(log_path, "w")
    encp = ffm.popen(args, stdin=subprocess.PIPE, stderr=logf)

    # ---- fuente: lectura secuencial con un búfer chico
    gen = ffm.leer(src, W, H, "yuv420p", escalar=False)
    buf = {}
    nxt = 0
    gpu_cache = OrderedDict()

    def fuente(i):
        nonlocal nxt
        while nxt <= i:
            try:
                buf[nxt] = next(gen)
            except StopIteration:
                break
            nxt += 1
        if i not in buf:
            i = max(k for k in buf) if buf else 0
        if i in gpu_cache:
            gpu_cache.move_to_end(i)
            return gpu_cache[i]
        y = _yuv_gpu(buf[i], W, H, dev)
        gpu_cache[i] = y
        while len(gpu_cache) > 4:
            gpu_cache.popitem(last=False)
        return y

    t0 = time.time()
    total = len(plan)
    try:
        for k, (a, b, t, s) in enumerate(plan):
            for old in [x for x in buf if x < a - 1]:
                del buf[old]
            cx, cy, cw, ch = ev(s)
            # zona con margen para el optical flow (y para no leer el cuadro entero)
            m = 0.25 * cw + 32
            zx0 = max(0, int(math.floor((cx - cw / 2 - m) / 2)) * 2)
            zy0 = max(0, int(math.floor((cy - ch / 2 - m) / 2)) * 2)
            zx1 = min(W, int(math.ceil((cx + cw / 2 + m) / 2)) * 2)
            zy1 = min(H, int(math.ceil((cy + ch / 2 + m) / 2)) * 2)
            za = _rgb_zona(fuente(a), zx0, zy0, zx1, zy1, dt)
            if t > 0 and rife is not None:
                zb = _rgb_zona(fuente(b), zx0, zy0, zx1, zy1, dt)
                zona = rife(za, zb, float(t), (8, 4, 2, 1))
            else:
                zona = za
            nw, nh = max(2, int(round(cw))), max(2, int(round(ch)))
            if usar_ia and oh > nh * 1.05:
                img = _recortar(zona, zx0, zy0, cx, cy, cw, ch, nw, nh)
                img = esr_escalar(esr, img)
                img = F.interpolate(img, size=(oh, ow), mode="bicubic", antialias=True, align_corners=False).clamp_(0, 1)
            elif oh >= nh * 0.98:
                img = _recortar(zona, zx0, zy0, cx, cy, cw, ch, ow, oh)
            else:
                img = _recortar(zona, zx0, zy0, cx, cy, cw, ch, nw, nh)
                img = F.interpolate(img, size=(oh, ow), mode="bicubic", antialias=True, align_corners=False).clamp_(0, 1)
            encp.stdin.write(_a_yuv420(img))
            if k % 10 == 0:
                if cancel.is_set():
                    raise Cancelado()
                el = time.time() - t0
                vel = (k + 1) / max(el, 1e-6)
                progreso(k / total, "Cuadro %d/%d · %.1f cuadros/s · faltan ~%d min" % (k, total, vel, (total - k) / max(vel, 1e-6) / 60))
        encp.stdin.close()
        encp.wait()
        logf.close()
        if encp.returncode != 0:
            raise RuntimeError("El encoder falló: " + open(log_path, encoding="utf-8", errors="ignore").read()[-600:])
        os.replace(tmp, salida)
        try:
            os.remove(log_path)
        except Exception:
            pass
    except BaseException:
        try:
            encp.kill()
        except Exception:
            pass
        try:
            logf.close()
        except Exception:
            pass
        for p in (tmp,):
            try:
                os.remove(p)
            except Exception:
                pass
        raise
    finally:
        try:
            gen.close()
        except Exception:
            pass
    return {"archivo": salida, "cuadros": total, "intermedios": n_flow, "repetidos": n_rep, "encoder": enc,
            "tam": [ow, oh], "fps": float(fps_out), "segundos": round(time.time() - t0, 1)}


def esr_escalar(esr, img):
    from .upscale import escalar
    return escalar(esr, img)
