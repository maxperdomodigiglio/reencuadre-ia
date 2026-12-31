"""Render final: plan de tiempo (optical flow) + corrección (lente, giroscopio) + recuadro + color + upscale + encoder.

Por cada cuadro de salida, todo en coma flotante (la fuente se lee en 16 bits si tiene más de 8):
  1. calcula, para cada píxel de salida, de qué punto de la fuente viene (recuadro ∘ corrección de lente ∘
     estabilización con rolling shutter): un solo remuestreo, sin pérdidas intermedias
  2. toma de la fuente la zona que hace falta (con margen) y, si el cuadro es intermedio, lo genera con RIFE
  3. muestrea (bicúbico; con aberración cromática corregida por canal y viñeteo)
  4. color por toma (espacio de entrada, corrección, LUT creativo), upscale (Real-ESRGAN o bicúbico)
  5. YUV BT.709 a 8 bits (H.264) o 10 bits (H.265 10 bits, ProRes 422 HQ / 4444) y al encoder, con el audio recortado igual
"""
import hashlib
import json
import math
import os
import shutil
from fractions import Fraction
import subprocess
import time
from collections import OrderedDict

import numpy as np
import torch
import torch.nn.functional as F

from . import color as C
from . import encuadre, ffm, malla, modelos, ojo, tiempo
from .geometria import geo_perspectiva
from .regulador import Regulador, nivel as nivel_regulador
from . import gpu


class Cancelado(Exception):
    pass


CALIDAD = {"maxima": (14, 16), "alta": (17, 19), "liviana": (21, 24)}  # (crf x264, cq nvenc)
MATRIZ = {"bt709": (0.2126, 0.0722), "bt2020": (0.2627, 0.0593), "bt601": (0.299, 0.114)}
FORMATOS = {
    "h264": {"ext": ".mp4", "pix": "yuv420p", "bits": 8, "nombre": "H.264 8 bits"},
    "h265_10": {"ext": ".mp4", "pix": "yuv420p10le", "bits": 10, "nombre": "H.265 10 bits"},
    "prores_hq": {"ext": ".mov", "pix": "yuv422p10le", "bits": 10, "nombre": "ProRes 422 HQ"},
    "prores_4444": {"ext": ".mov", "pix": "yuv444p10le", "bits": 10, "nombre": "ProRes 4444"},
}


def tam_salida(asp, res):
    corto = 2160 if res == "4k" else 1080
    if asp < 1:
        w, h = corto, corto / asp
    elif asp > 1:
        w, h = corto * asp, corto
    else:
        w = h = corto
    return int(round(w / 2)) * 2, int(round(h / 2)) * 2


# ---------------------------------------------------------------- fuente (YUV 8 o 16 bits) -> RGB
class Cuadro:
    """Un cuadro de la fuente en la GPU (planos Y, U, V en unidades de 8 bits)."""

    def __init__(self, buf, W, H, pix, dev):
        if pix == "yuv420p":
            t = torch.frombuffer(bytearray(buf), dtype=torch.uint8).to(dev, non_blocking=True)
            esc = 1.0
        else:
            t = torch.frombuffer(bytearray(buf), dtype=torch.int16).to(dev, non_blocking=True).int() & 0xFFFF
            esc = 1.0 / 256.0
        self.esc = esc
        self.Y = t[:W * H].view(H, W)
        if pix == "yuv444p16le":
            self.U = t[W * H:2 * W * H].view(H, W)
            self.V = t[2 * W * H:].view(H, W)
            self.sub = 1
        else:
            self.U = t[W * H:W * H * 5 // 4].view(H // 2, W // 2)
            self.V = t[W * H * 5 // 4:].view(H // 2, W // 2)
            self.sub = 2

    def rgb(self, x0, y0, x1, y1, kr, kb):
        """RGB 0..1 float32 [1,3,h,w] de la zona (coordenadas pares)."""
        e = self.esc
        y = (self.Y[y0:y1, x0:x1].float() * e - 16.0) / 219.0
        if self.sub == 2:
            u = self.U[y0 // 2:y1 // 2, x0 // 2:x1 // 2].float()[None, None] * e
            v = self.V[y0 // 2:y1 // 2, x0 // 2:x1 // 2].float()[None, None] * e
            u = F.interpolate(u, scale_factor=2, mode="bilinear", align_corners=False)[0, 0]
            v = F.interpolate(v, scale_factor=2, mode="bilinear", align_corners=False)[0, 0]
        else:
            u = self.U[y0:y1, x0:x1].float() * e
            v = self.V[y0:y1, x0:x1].float() * e
        u = (u - 128.0) / 224.0
        v = (v - 128.0) / 224.0
        kg = 1 - kr - kb
        r = y + 2 * (1 - kr) * v
        b = y + 2 * (1 - kb) * u
        g = (y - kr * r - kb * b) / kg
        return torch.stack([r, g, b])[None]


def a_yuv(rgb, fmt):
    """[1,3,h,w] 0..1 -> bytes YUV BT.709 de rango limitado (8 bits 4:2:0 o 10 bits 4:2:0 / 4:2:2 / 4:4:4)."""
    return a_yuv_tensor(rgb, fmt).cpu().numpy().tobytes()


def a_yuv_tensor(rgb, fmt):
    """Como a_yuv pero deja el resultado empaquetado en el mismo dispositivo (uint8 o int16, planos Y U V seguidos)."""
    rgb = rgb.float().clamp(0, 1)
    r, g, b = rgb[0, 0], rgb[0, 1], rgb[0, 2]
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    cb = (b - y) / 1.8556
    cr = (r - y) / 1.5748
    pix = FORMATOS[fmt]["pix"]
    if pix == "yuv420p":
        Y, U, V = 16 + 219 * y, 128 + 224 * cb, 128 + 224 * cr
        U = F.avg_pool2d(U[None, None], 2)[0, 0]
        V = F.avg_pool2d(V[None, None], 2)[0, 0]
        return torch.cat([p.round().clamp(0, 255).to(torch.uint8).flatten() for p in (Y, U, V)])
    Y, U, V = 64 + 876 * y, 512 + 896 * cb, 512 + 896 * cr
    if pix == "yuv420p10le":
        U = F.avg_pool2d(U[None, None], 2)[0, 0]
        V = F.avg_pool2d(V[None, None], 2)[0, 0]
    elif pix == "yuv422p10le":
        U = F.avg_pool2d(U[None, None], (1, 2))[0, 0]
        V = F.avg_pool2d(V[None, None], (1, 2))[0, 0]
    return torch.cat([p.round().clamp(0, 1023).to(torch.int16).flatten() for p in (Y, U, V)])


class _Escritor:
    """Manda los cuadros al encoder desde otro hilo: mientras FFmpeg recibe (y codifica) uno, la placa ya calcula
    el siguiente. Con CUDA también la copia de la placa a la memoria se hace en este hilo. Cuenta cuánto tuvo que
    esperar el render porque el encoder no daba abasto (si es mucho, el cuello de botella es el encoder)."""

    def __init__(self, copia_en_hilo, cupo=3):
        import queue
        import threading
        self.copia_en_hilo = copia_en_hilo
        self.q = queue.Queue(cupo)
        self.err = None
        self.proc = None
        self.espera = 0.0
        self.h = threading.Thread(target=self._correr, daemon=True, name="escritor")
        self.h.start()

    @staticmethod
    def _bytes(t):
        a = t.cpu().numpy() if torch.is_tensor(t) else t
        if a.dtype.byteorder == ">":
            a = a.astype("<i2")
        return a.data if hasattr(a, "data") else a

    def _correr(self):
        while True:
            item = self.q.get()
            if item is None:
                return
            tipo, x = item
            if tipo == "proc":
                self.proc = x
                continue
            if tipo == "cerrar":  # x: (threading.Event, lista para el código de salida)
                ev, res = x
                try:
                    if self.proc is not None:
                        self.proc.stdin.close()
                        self.proc.wait()
                        res.append(self.proc.returncode)
                except Exception as e:
                    self.err = self.err or e
                    res.append(-1)
                self.proc = None
                ev.set()
                continue
            if self.err is not None or self.proc is None:
                continue  # el encoder ya falló: se descarta hasta que el render lo note
            try:
                self.proc.stdin.write(self._bytes(x))
            except Exception as e:
                self.err = e

    def empezar(self, proc):
        self.q.put(("proc", proc))

    def poner(self, t):
        if self.err is not None:
            raise RuntimeError("El encoder dejó de recibir cuadros: %s" % self.err)
        dato = t if self.copia_en_hilo else t.cpu().numpy()
        t0 = time.perf_counter()
        self.q.put(("cuadro", dato))
        self.espera += time.perf_counter() - t0

    def terminar(self):
        """Espera que se escriba todo lo pendiente, cierra el encoder y devuelve su código de salida."""
        import threading
        ev, res = threading.Event(), []
        self.q.put(("cerrar", (ev, res)))
        ev.wait()
        if self.err is not None and not res:
            return -1
        return res[0] if res else -1

    def cerrar(self):
        import queue
        while True:
            try:
                self.q.get_nowait()
            except queue.Empty:
                break
        try:
            self.q.put(None, timeout=2)
        except Exception:
            pass
        self.h.join(timeout=5)


IA_DESDE = 1.9  # el upscale con IA solo cuando hay que agrandar ~2x o más: menos que eso (por ejemplo un 9:16 de una
# fuente 4K llevado a 4K, 1,78x) la fuente ya tiene el detalle y con bicúbico queda igual, sin pasar la red x4
VT_CALIDAD = {"maxima": 78, "alta": 68, "liviana": 55}           # -q:v de VideoToolbox (más = mejor)
VT_BPP = {"maxima": 0.30, "alta": 0.18, "liviana": 0.10}           # Mac con Intel: bits por píxel (H.264)


def _args_vt(codec, calidad, ow, oh, fps, extra):
    if ffm.VT_CQ:
        q = ["-q:v", str(VT_CALIDAD.get(calidad, VT_CALIDAD["alta"]))]
    else:
        bpp = VT_BPP.get(calidad, VT_BPP["alta"]) * (0.7 if codec.startswith("hevc") else 1.0)
        q = ["-b:v", "%dk" % max(2000, int(ow * oh * float(fps or 30) * bpp / 1000))]
    return ["-c:v", codec] + q + extra


def _args_encoder(fmt, enc, calidad, ow, oh, fps=30):
    crf, cq = CALIDAD.get(calidad, CALIDAD["alta"])
    grande = ow * oh > 2_500_000
    rate = ["-maxrate", "160M" if grande else "70M", "-bufsize", "320M" if grande else "140M"]
    if fmt == "prores_hq":
        if enc == "prores_videotoolbox":
            return ["-c:v", "prores_videotoolbox", "-profile:v", "hq", "-pix_fmt", "p210le"]
        return ["-c:v", "prores_ks", "-profile:v", "3", "-vendor", "apl0", "-pix_fmt", "yuv422p10le"]
    if fmt == "prores_4444":
        return ["-c:v", "prores_ks", "-profile:v", "4", "-vendor", "apl0", "-pix_fmt", "yuv444p10le"]
    if fmt == "h265_10":
        if enc == "hevc_videotoolbox":
            return _args_vt("hevc_videotoolbox", calidad, ow, oh, fps, ["-profile:v", "main10", "-pix_fmt", "p010le", "-tag:v", "hvc1"])
        if enc == "hevc_nvenc":
            return ["-c:v", "hevc_nvenc", "-preset", "p7", "-tune", "hq", "-rc", "vbr", "-cq", str(cq), "-b:v", "0"] + rate + [
                "-profile:v", "main10", "-pix_fmt", "p010le", "-tag:v", "hvc1"]
        return ["-c:v", "libx265", "-preset", "slow", "-crf", str(crf + 2), "-pix_fmt", "yuv420p10le", "-profile:v", "main10",
                "-x265-params", "log-level=error", "-tag:v", "hvc1"]
    if enc == "hevc_nvenc":
        return ["-c:v", "hevc_nvenc", "-preset", "p7", "-tune", "hq", "-rc", "vbr", "-cq", str(cq), "-b:v", "0"] + rate + [
            "-profile:v", "main", "-tag:v", "hvc1", "-pix_fmt", "yuv420p"]
    if enc == "h264_nvenc":
        return ["-c:v", "h264_nvenc", "-preset", "p7", "-tune", "hq", "-rc", "vbr", "-cq", str(cq), "-b:v", "0"] + rate + [
            "-profile:v", "high", "-pix_fmt", "yuv420p"]
    if enc == "hevc_videotoolbox":
        return _args_vt("hevc_videotoolbox", calidad, ow, oh, fps, ["-profile:v", "main", "-tag:v", "hvc1", "-pix_fmt", "yuv420p"])
    if enc == "h264_videotoolbox":
        return _args_vt("h264_videotoolbox", calidad, ow, oh, fps, ["-profile:v", "high", "-pix_fmt", "yuv420p"])
    if enc == "libx265":
        return ["-c:v", "libx265", "-preset", "slow", "-crf", str(crf + 2), "-tag:v", "hvc1", "-pix_fmt", "yuv420p",
                "-x265-params", "log-level=error"]
    return ["-c:v", "libx264", "-preset", "slow", "-crf", str(crf), "-profile:v", "high", "-x264-params", "aq-mode=3",
            "-pix_fmt", "yuv420p"]


def _limitar_hilos(args, op):
    """En «Cuidar la temperatura: Seguro», los encoders que trabajan con el procesador (ProRes, x264, x265) usan como
    mucho la mitad de los núcleos. En una notebook el calor del procesador se suma al de la placa y lo que la apaga es
    el calor de todo el equipo; NVENC y VideoToolbox no cambian (usan el motor de video del chip)."""
    try:
        codec = args[args.index("-c:v") + 1]
    except (ValueError, IndexError):
        return args
    if codec not in ("prores_ks", "libx264", "libx265") or nivel_regulador(op.get("regular", True)) != "seguro":
        return args
    n = max(2, (os.cpu_count() or 4) // 2)
    args = list(args)
    if codec == "libx265" and "-x265-params" in args:
        i = args.index("-x265-params") + 1
        args[i] += ":pools=%d:frame-threads=%d" % (n, max(1, min(4, n // 2)))
    else:
        args += ["-threads", str(n)]
    return args


def elegir_encoder(fmt, pedido, ow, oh):
    disp = ffm.encoders()
    if fmt.startswith("prores"):
        if fmt == "prores_hq" and "prores_videotoolbox" in disp:
            return "prores_videotoolbox"  # Mac: el motor de ProRes del chip
        if "prores_ks" not in disp:
            raise RuntimeError("Este FFmpeg no tiene ProRes")
        return "prores_ks"
    if fmt == "h265_10":
        hw = [("hevc_nvenc", "hevc_nvenc_10"), ("hevc_videotoolbox", "hevc_videotoolbox_10")]
        for e, prueba in hw:
            if pedido in (e, "auto", None, "") and prueba in disp:
                return e
        if "libx265_10" in disp:
            return "libx265"
        for e, prueba in hw:
            if prueba in disp:
                return e
        raise RuntimeError("No hay encoder H.265 de 10 bits disponible (ni NVENC, ni VideoToolbox, ni x265)")
    if pedido and pedido != "auto" and pedido in disp:
        return pedido
    orden = ["hevc_nvenc", "h264_nvenc", "hevc_videotoolbox", "h264_videotoolbox", "libx265", "libx264"] if ow * oh > 2_500_000 else \
        ["h264_nvenc", "hevc_nvenc", "h264_videotoolbox", "hevc_videotoolbox", "libx264", "libx265"]
    for e in orden:
        if e in disp:
            return e
    raise RuntimeError("FFmpeg no tiene encoders de video disponibles")


# ---------------------------------------------------------------- muestreo
def _muestrear(zona, zx0, zy0, gx, gy, ca=None, centro=None):
    """Muestrea la zona en las coordenadas de la fuente (gx, gy) [h,w] (bicúbico). ca = (kr, kb) escala radial."""
    _, _, zh, zw = zona.shape

    def grid(x, y):
        return torch.stack([(x - zx0 + 0.5) / zw * 2 - 1, (y - zy0 + 0.5) / zh * 2 - 1], -1)[None].to(zona.dtype)

    if ca is None or (abs(ca[0]) < 1e-7 and abs(ca[1]) < 1e-7):
        return gpu.grid_sample(zona, grid(gx, gy), mode="bicubic", padding_mode="border", align_corners=False)
    cx, cy = centro
    out = []
    for c, k in ((0, ca[0]), (1, 0.0), (2, ca[1])):
        x = cx + (gx - cx) * (1 + k)
        y = cy + (gy - cy) * (1 + k)
        out.append(gpu.grid_sample(zona[:, c:c + 1], grid(x, y), mode="bicubic", padding_mode="border", align_corners=False))
    return torch.cat(out, 1)


def _grilla_afin(cx, cy, cw, ch, ow, oh, dev, deform=None):
    if deform is not None:  # gran angular vertical sin corrección: misma curva directo sobre la fuente
        xn, yn = deform(ow, oh, dev)
        return cx + xn * (cw / 2) - 0.5, cy + yn * (ch / 2) - 0.5, None
    xs = (cx - cw / 2) + (torch.arange(ow, device=dev, dtype=torch.float32) + 0.5) * (cw / ow) - 0.5
    ys = (cy - ch / 2) + (torch.arange(oh, device=dev, dtype=torch.float32) + 0.5) * (ch / oh) - 0.5
    gy, gx = torch.meshgrid(ys, xs, indexing="ij")
    return gx, gy, None


class Colorista:
    """Color por toma: en GPU (NVIDIA o Apple) se calcula píxel a píxel (exacto); en CPU con un LUT 65³ (rápido)."""

    def __init__(self, color, carpeta_luts, dev):
        self.color = color or {}
        self.dir = carpeta_luts
        self.dev = dev
        self.cache = {}
        self.cuda = gpu.es_cuda(dev) or gpu.es_mps(dev)  # en GPU: píxel a píxel

    def activo(self, si):
        return not C.es_neutro(self.color, C.params_toma(self.color, si))

    def __call__(self, img, si):
        p = C.params_toma(self.color, si)
        if C.es_neutro(self.color, p):
            return img
        k = json.dumps(p, sort_keys=True)
        if k not in self.cache:
            if self.cuda:
                self.cache[k] = C.Proceso(self.color, p, self.dir)
            else:
                lut = C.hornear(self.color, p, self.dir, 65)
                self.cache[k] = torch.tensor(np.ascontiguousarray(lut.transpose(3, 0, 1, 2)), device=self.dev, dtype=torch.float32)[None]
        f = self.cache[k]
        _, _, h, w = img.shape
        if self.cuda:
            x = img.float().permute(0, 2, 3, 1).reshape(-1, 3)
            return f(x).reshape(1, h, w, 3).permute(0, 3, 1, 2).contiguous()
        g = (img.float().clamp(0, 1) * 2 - 1).permute(0, 2, 3, 1).reshape(1, 1, h, w, 3)
        return gpu.grid_sample(f, g, mode="bilinear", padding_mode="border", align_corners=True).reshape(1, 3, h, w)


class _Adelanto:
    """Lee cuadros del decodificador en otro hilo y los deja en una cola: mientras la placa procesa un cuadro, el
    siguiente ya se está decodificando y copiando."""

    def __init__(self, gen, i0, cupo=6):
        import queue
        import threading
        self.q = queue.Queue(cupo)
        self.parar = threading.Event()
        self.h = threading.Thread(target=self._correr, args=(gen, i0), daemon=True, name="lector")
        self.h.start()

    def _correr(self, gen, i):
        import queue
        try:
            for b in gen:
                while not self.parar.is_set():
                    try:
                        self.q.put((i, b), timeout=0.2)
                        break
                    except queue.Full:
                        pass
                if self.parar.is_set():
                    break
                i += 1
        except Exception:
            pass
        finally:
            try:
                gen.close()  # mata FFmpeg
            except Exception:
                pass
            while not self.parar.is_set():
                try:
                    self.q.put(None, timeout=0.2)  # fin
                    break
                except queue.Full:
                    pass

    def siguiente(self):
        return self.q.get()

    def cerrar(self):
        import queue
        self.parar.set()
        while True:
            try:
                self.q.get_nowait()
            except queue.Empty:
                break
        self.h.join(timeout=3)


class LectorFuente:
    """Lee cuadros de la fuente por índice. Hacia adelante con saltos chicos lee y descarta (sin guardarlos);
    para saltos grandes o hacia atrás (montaje con tramos borrados, repetidos o reordenados) reabre el decodificador
    justo en ese cuadro. Guarda en memoria solo los últimos cuadros. Decodifica con la placa si se puede (NVDEC o
    VideoToolbox) y siempre un poco por adelantado, en otro hilo."""

    def __init__(self, src, inf, pix, n):
        self.src, self.pix, self.n = src, pix, int(n)
        self.W, self.H = inf["ancho"], inf["alto"]
        self.fps = float(inf["fps"])
        self.rango_tv = inf.get("rango") == "pc"
        self.salto = max(30, int(self.fps * 2))
        self.ad = None
        self.nxt = 0
        self.cache = OrderedDict()
        self.reaperturas = 0
        self.tiempos = None
        self.ult = None
        # tramos en reversa: en vez de reabrir el decodificador en cada cuadro (cada vez desde el cuadro clave
        # anterior), se decodifica un bloque hacia adelante y se guarda entero; el tamaño, según la memoria que ocupa
        # un cuadro (~1 GB por bloque: con 4K de 10 bits, unos 36 cuadros)
        por_cuadro = self.W * self.H * (1.5 if pix == "yuv420p" else 3.0 if pix == "yuv420p16le" else 6.0)
        self.bloque = int(max(8, min(96, 1.1e9 / max(por_cuadro, 1))))
        self.lim = 6

    def _tiempo(self, i):
        """Momento (s, desde el inicio del archivo) entre el cuadro i-1 y el i, con las marcas reales del archivo."""
        if self.tiempos is None:
            self.tiempos = []
            try:
                import av
                with av.open(self.src) as c:
                    st = c.streams.video[0]
                    pts = sorted(pk.pts for pk in c.demux(st) if pk.pts is not None)
                    if len(pts) > self.n:
                        pts = pts[len(pts) - self.n:]
                    t0 = (c.start_time or 0) / 1_000_000.0
                    tb = float(st.time_base)
                    self.tiempos = [p * tb - t0 for p in pts]
            except Exception:
                self.tiempos = []
        if 0 < i < len(self.tiempos):
            return 0.5 * (self.tiempos[i - 1] + self.tiempos[i])
        return (i - 0.5) / self.fps

    def _abrir(self, i):
        self.cerrar()
        inicio = max(0.0, self._tiempo(i)) if i > 0 else None
        gen = ffm.leer(self.src, self.W, self.H, self.pix, inicio=inicio, escalar=False, rango_tv=self.rango_tv)
        self.ad = _Adelanto(gen, i)
        self.nxt = i
        self.reaperturas += 1

    def __call__(self, i):
        i = int(min(max(i, 0), self.n - 1))
        ult, self.ult = self.ult, i
        if i in self.cache:
            self.cache.move_to_end(i)
            return self.cache[i]
        guardar_desde = i - 1
        if self.ad is not None and i < self.nxt and ult is not None and 0 < ult - i <= 8:
            # leyendo hacia atrás (tramo en reversa): un bloque que termina en i, guardado entero
            ini = max(0, i - self.bloque + 1)
            self.lim = self.bloque + 6
            self._abrir(ini)
            guardar_desde = ini
        elif self.ad is None or i < self.nxt or i - self.nxt > self.salto:
            self.lim = 6
            self._abrir(i)
        while self.nxt <= i:
            item = self.ad.siguiente()
            if item is None:
                break
            _, b = item
            if self.nxt >= guardar_desde:
                self.cache[self.nxt] = b
                while len(self.cache) > self.lim:
                    self.cache.popitem(last=False)
            self.nxt += 1
        if i in self.cache:
            return self.cache[i]
        if self.cache:  # fin del archivo: el último cuadro que haya
            return self.cache[next(reversed(self.cache))]
        raise RuntimeError("No pude leer el cuadro %d de la fuente" % i)

    def cerrar(self):
        if self.ad is not None:
            self.ad.cerrar()
        self.ad = None


CANDADO_VIEJO = 45  # segundos sin renovar: el candado quedó de un corte y ya no vale


def _hora_proceso(pid):
    try:
        import psutil
        return psutil.Process(int(pid)).create_time()
    except Exception:
        return None


def _proceso_vivo(d):
    """El proceso que puso el candado sigue corriendo (y no es otro que reusó el número). Sin psutil, se confía en
    la hora del archivo."""
    import importlib.util
    if importlib.util.find_spec("psutil") is None:
        return True
    if not d.get("pid"):
        return True
    h = _hora_proceso(d["pid"])
    return h is not None and (not d.get("creado") or abs(h - float(d["creado"])) < 2.0)


def en_uso(partes):
    """Si alguna copia de Retimorph está haciendo el render de esa carpeta de partes: {pid, progreso, texto}; si no,
    None. Lo lee la lista de renders (también los de otra ventana). Un candado de un proceso que ya no existe (se
    cerró de golpe, apagón) no cuenta."""
    f = os.path.join(partes, "en_uso")
    try:
        if time.time() - os.path.getmtime(f) >= CANDADO_VIEJO:
            return None
        with open(f, encoding="utf-8") as fh:
            txt = fh.read()
    except OSError:
        return None
    try:
        d = json.loads(txt)
        d = d if isinstance(d, dict) else {"pid": int(txt)}
    except Exception:
        d = {"pid": None, "progreso": 0.0, "texto": ""}
    return d if _proceso_vivo(d) else None


def pedir_parar(partes):
    """Le pide al render de esa carpeta (sea de esta copia o de otra) que se detenga; las partes hechas quedan."""
    with open(os.path.join(partes, "parar"), "w") as fh:
        fh.write(str(time.time()))


class _Candado:
    """Marca "en_uso" en la carpeta de partes, renovada cada 5 s desde otro hilo (también durante las pausas para
    enfriar) con el avance del render. Si al empezar hay una renovada hace menos de 45 s, otra copia de Retimorph
    está haciendo este mismo render: se avisa en vez de pisarle las partes. Si quedó de un corte (apagón, se cerró),
    ya está vieja y se ignora."""

    VIEJO = CANDADO_VIEJO

    def __init__(self, partes):
        import threading
        os.makedirs(partes, exist_ok=True)
        self.f = os.path.join(partes, "en_uso")
        self.f_parar = os.path.join(partes, "parar")
        if en_uso(partes):
            raise RuntimeError("Este render ya se está haciendo en otra ventana de Retimorph. Cerrá las copias de "
                               "más (o reiniciá la PC), abrí Retimorph una sola vez y tocá Retomar.")
        try:
            os.remove(self.f_parar)  # un pedido de parar viejo no corta este render
        except OSError:
            pass
        self.info = {"pid": os.getpid(), "creado": _hora_proceso(os.getpid()), "progreso": 0.0, "texto": "Empezando…"}
        self._escribir()
        self.fin = threading.Event()
        self.h = threading.Thread(target=self._latir, daemon=True, name="candado")
        self.h.start()

    def _escribir(self):
        try:
            with open(self.f, "w", encoding="utf-8") as fh:
                json.dump(self.info, fh, ensure_ascii=False)
        except OSError:
            pass

    def _latir(self):
        while not self.fin.wait(5):
            self._escribir()

    def avance(self, f, texto):
        self.info["progreso"] = round(float(f), 4)
        self.info["texto"] = texto

    def parar_pedido(self):
        return os.path.exists(self.f_parar)

    def soltar(self):
        if self.fin.is_set():
            return
        self.fin.set()
        try:
            os.remove(self.f)
        except OSError:
            pass


# ---------------------------------------------------------------- partes (para retomar un render cortado)
SEG_PARTE = 10  # segundos de video de salida por parte: si se corta la luz, se pierde como mucho una parte


def _firma(*cosas):
    return hashlib.sha1(json.dumps(cosas, sort_keys=True, default=str).encode()).hexdigest()[:16]


def _parte(partes, j, ext):
    return os.path.join(partes, "parte_%05d%s" % (j, ext))


def _hechas(partes, est):
    j = 0
    while j < est["partes"] and os.path.exists(_parte(partes, j, est["ext"])):
        j += 1
    return j


def _leer_estado(partes):
    try:
        with open(os.path.join(partes, "estado.json"), encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return None


def avance(partes):
    """Cuánto de un render cortado ya está hecho: {'partes', 'total', 'fraccion'} o None si no hay nada."""
    est = _leer_estado(partes)
    if not est:
        return None
    h = _hechas(partes, est)
    return {"partes": h, "total": est["partes"], "fraccion": round(h / max(1, est["partes"]), 4)}


def _preparar_partes(partes, firma, total, P, ext):
    """Usa las partes ya terminadas si son de este mismo render (misma edición, análisis y opciones);
    si no, empieza de cero. Devuelve (estado, partes hechas)."""
    os.makedirs(partes, exist_ok=True)
    est = _leer_estado(partes)
    nuevo = not est or est.get("firma") != firma
    for x in os.listdir(partes):
        if x in ("en_uso", "parar"):  # el candado de este mismo render
            continue
        if nuevo or ".tmp" in x:
            try:
                os.remove(os.path.join(partes, x))
            except Exception:
                pass
    if nuevo:
        est = {"firma": firma, "total": total, "P": P, "partes": int(math.ceil(total / P)), "ext": ext}
        f = os.path.join(partes, "estado.json")
        with open(f + ".tmp", "w", encoding="utf-8") as fh:
            json.dump(est, fh)
        os.replace(f + ".tmp", f)
    return est, _hechas(partes, est)


# ---------------------------------------------------------------- render
def renderizar(src, inf, ana, muestras, edicion, op, salida, progreso, cancel, cache=None, geo=None, carpeta_luts="",
               partes=None, firma_extra=""):
    """op: aspecto, res ('1080'|'4k'), upscale ('ia'|'rapido'), arreglar, fps_salida, lenta (1|2|4), formato
    ('h264'|'h265_10'|'prores_hq'|'prores_4444'), encoder, calidad, audio, color (bool), regular (bool).

    Se codifica en partes de SEG_PARTE segundos que quedan cerradas en la carpeta `partes`; al final se unen sin
    recodificar y se les pone el audio. Si el render se corta (apagón, cancelar, error), al volver a lanzarlo con
    lo mismo sigue desde la última parte terminada. El regulador frena si la GPU se calienta o se satura."""
    W, H = inf["ancho"], inf["alto"]
    fps = ffm.fps_frac(inf)
    n = ana["cuadros"]
    dev = modelos.dispositivo()
    cuda = gpu.es_cuda(dev)
    dt = torch.float16 if gpu.media_precision(dev, "rife") else torch.float32  # entrada de RIFE
    dt_esr = torch.float16 if gpu.media_precision(dev, "esrgan") else torch.float32
    geo, persp = geo_perspectiva(geo if (geo is not None and geo.activo) else None, inf, edicion)
    corrige = geo is not None and geo.activo
    inf_c = dict(inf, ancho=geo.Wc, alto=geo.Hc) if corrige else inf
    ed = dict(edicion)
    ed["aspecto"] = op.get("aspecto", ed.get("aspecto", "9:16"))
    tray = encuadre.calcular(inf_c, ana, muestras, ed, cache, geo if corrige else None)
    ev = encuadre.Evaluador(tray, ana["cortes"], len(muestras))
    fps_out = None
    if op.get("fps_salida"):
        target = int(op["fps_salida"])
        ntsc = abs(float(fps) - round(float(fps))) > 0.005
        cand = Fraction(target * 1000, 1001) if ntsc else Fraction(target)
        if cand > fps * Fraction(101, 100):
            fps_out = cand
    vel = edicion.get("velocidad") if op.get("velocidad", True) else None
    info = tiempo.montaje_info(edicion, n, fps)
    segs = [(x["a"], x["b"]) for x in info]
    plan, fps_out, n_rep = tiempo.plan(n, fps, ana["cortes"], ana.get("repetidos", []), bool(op.get("arreglar", True)),
                                       fps_out, int(op.get("lenta", 1)), segs, velocidad=vel, transiciones=edicion.get("transiciones"),
                                       info=info)
    if not plan:
        raise ValueError("No queda nada para renderizar (¿recortaste todo?)")
    ow, oh = tam_salida(tray["asp"], op.get("res", "1080"))
    fmt = op.get("formato", "h264")
    if fmt not in FORMATOS:
        fmt = "h264"
    enc = elegir_encoder(fmt, op.get("encoder", "auto"), ow, oh)
    usar_ia = op.get("res") == "4k" and op.get("upscale", "ia") == "ia"
    n_flow = sum(1 for p in plan if p[2] > 0 or (len(p) > 4 and "otro" in p[4] and p[4]["otro"][2] > 0))
    rife = modelos.rife() if n_flow else None
    esr = modelos.esrgan() if usar_ia else None
    colorista = Colorista(edicion.get("color"), carpeta_luts, dev) if op.get("color", True) else None
    cortes_np = np.array(ana["cortes"])
    corr = geo.corr if geo is not None else {}
    ca = (float(corr.get("ca", {}).get("r", 0)) / 100.0, float(corr.get("ca", {}).get("b", 0)) / 100.0)
    vin = float(corr.get("vineta", 0.0) or 0.0)
    le = geo.lente if geo is not None else None
    centro = (le.cx, le.cy) if le is not None else (W / 2.0, H / 2.0)
    rmax2 = max(centro[0], W - centro[0]) ** 2 + max(centro[1], H - centro[1]) ** 2
    kr, kb = MATRIZ.get(inf.get("matriz", "bt709"), MATRIZ["bt709"])

    # ---- partes: cada una es un video sin audio, cerrado, de SEG_PARTE segundos
    ext = FORMATOS[fmt]["ext"]
    if not salida.endswith(ext):
        salida = os.path.splitext(salida)[0] + ext
    tmp = salida + ".tmp" + ext
    total = len(plan)
    P = max(30, int(round(float(fps_out) * SEG_PARTE)))
    if partes is None:
        partes = os.path.splitext(salida)[0] + "_partes"
    firma = _firma(firma_extra, src, inf, ana, len(muestras), edicion, op, enc, fmt, ow, oh, str(fps_out), total, P)
    candado = _Candado(partes)  # antes de tocar las partes: si otra copia está en este mismo render, no se pisa
    progreso_ui = progreso

    def progreso(f, texto):  # noqa: F811 — también queda en el candado (la lista de renders de otra ventana lo ve)
        candado.avance(f, texto)
        progreso_ui(f, texto)

    try:
        est, hechas = _preparar_partes(partes, firma, total, P, ext)
    except BaseException:
        candado.soltar()
        raise
    k0 = min(total, hechas * P)
    log_path = os.path.join(partes, "encoder.log")
    args_parte = ["-hide_banner", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", FORMATOS[fmt]["pix"],
                  "-s", "%dx%d" % (ow, oh), "-framerate", "%d/%d" % (fps_out.numerator, fps_out.denominator), "-i", "-"]
    args_parte += _limitar_hilos(_args_encoder(fmt, enc, op.get("calidad", "alta"), ow, oh, float(fps_out)), op)
    args_parte += ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]

    # ---- al final: unir las partes sin recodificar y ponerles el audio original recortado igual que el video
    con_audio = bool(op.get("audio", True)) and inf.get("audio") and int(op.get("lenta", 1)) == 1 and \
        not tiempo.curva_activa(vel)

    def unir():
        tam = sum(os.path.getsize(_parte(partes, j, ext)) for j in range(est["partes"]))
        libre = shutil.disk_usage(os.path.dirname(os.path.abspath(salida))).free
        if libre < tam * 1.03 + 200e6:
            raise RuntimeError("Faltan %.1f GB libres en el disco para armar el video final. Liberá espacio y tocá "
                               "Retomar: lo ya renderizado no se vuelve a hacer." % ((tam * 1.03 + 200e6 - libre) / 1e9))
        lista = os.path.join(partes, "lista.txt")
        with open(lista, "w", encoding="utf-8") as fh:
            for j in range(est["partes"]):
                fh.write("file '%s'\n" % os.path.basename(_parte(partes, j, ext)))
        args = ["-hide_banner", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lista]
        if con_audio:
            args += ["-i", src]
            tramos = [(a / float(fps), b / float(fps)) for a, b in segs]
            if segs != [(0, n)] or any(x["rev"] for x in info):
                # con transiciones, el audio baja y sube en cada unión (sin solaparse: no cambia la duración);
                # los tramos al revés llevan el sonido al revés
                vent = tiempo.ventanas_transicion(segs, fps, edicion.get("transiciones"), info)
                fades = [",areverse" if x["rev"] else "" for x in info]
                for j, (_, h, _t) in enumerate(vent):
                    d = h / float(fps)
                    if d > 0.01:
                        la = tramos[j][1] - tramos[j][0]
                        fades[j] += ",afade=t=out:st=%.4f:d=%.4f" % (max(0.0, la - d), d)
                        fades[j + 1] += ",afade=t=in:st=0:d=%.4f" % d
                parts = ["[1:a:0]atrim=%.4f:%.4f,asetpts=PTS-STARTPTS%s[a%d]" % (a, b, fades[i], i)
                         for i, (a, b) in enumerate(tramos)]
                fc = ";".join(parts) + ";" + "".join("[a%d]" % i for i in range(len(tramos))) + \
                    "concat=n=%d:v=0:a=1[aout]" % len(tramos)
                args += ["-filter_complex", fc, "-map", "0:v:0", "-map", "[aout]"]
            else:
                args += ["-map", "0:v:0", "-map", "1:a:0"]
            args += ["-c:a", "pcm_s24le"] if ext == ".mov" else ["-c:a", "aac", "-b:a", "320k"]
        else:
            args += ["-map", "0:v:0"]
        args += ["-c:v", "copy"]
        if "hvc1" in args_parte:
            args += ["-tag:v", "hvc1"]  # H.265 que abra QuickTime / DaVinci en Mac
        if ext == ".mp4":
            args += ["-movflags", "+faststart"]
        args += [tmp]
        u = ffm.popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        err = u.communicate()[1]
        if u.returncode != 0:
            raise RuntimeError("No pude unir las partes: %s" % (err or b"").decode("utf-8", "ignore")[-500:])

    # ---- fuente: lectura secuencial con un búfer chico
    pix = ffm.pix_fuente(inf)
    lector = LectorFuente(src, inf, pix, n)
    gpu_cache = OrderedDict()

    def fuente(i):
        i = int(min(max(i, 0), n - 1))
        if i in gpu_cache:
            gpu_cache.move_to_end(i)
            return gpu_cache[i]
        c = Cuadro(lector(i), W, H, pix, dev)
        gpu_cache[i] = c
        while len(gpu_cache) > 4:
            gpu_cache.popitem(last=False)
        return c

    def grilla(cx, cy, cw, ch, gw, gh, tau, deform=None):
        if corrige:
            return geo.grilla(cx - cw / 2, cy - ch / 2, cw / gw, ch / gh, gw, gh, tau, dev, persp, deform)
        return _grilla_afin(cx, cy, cw, ch, gw, gh, dev, deform)

    t0 = time.time()
    ult = {"f": 0.0}
    reg = Regulador(op.get("regular", True), cancel, lambda txt: progreso(ult["f"], txt))
    t_parte = time.time()
    k_parte = k0
    esc_parte = 0.0
    escritor = _Escritor(cuda)
    encp = None
    tmp_parte = None
    logf = open(log_path, "a", encoding="utf-8", errors="replace")
    puntos = malla.leer(edicion)

    def cuadro_salida(a, b, t, s):
        """Un cuadro de salida (tensor 1x3xohxow, 0..1) para la posición s de la fuente (a, b, t: optical flow)."""
        cx, cy, cw, ch = ev(s)
        kx = ev.kx(s)
        deform = ojo.Deformacion(kx, puntos) if kx > 1.0005 or puntos is not None else None
        si = int(np.clip(np.searchsorted(cortes_np, math.floor(s + 1e-6), side="right") - 1, 0, len(cortes_np) - 2))
        tau = s / float(fps)
        nw, nh = max(2, int(round(cw))), max(2, int(round(ch)))
        achicar_a = None
        if deform is not None:
            # gran angular vertical: la escena se aleja, así que cada píxel de la salida junta varios de la fuente. Se
            # muestrea denso (más a lo ancho, por los costados comprimidos) y se achica con antialias
            aleja, borde = ojo.alejamiento(kx), ojo.compresion_borde(kx)
            if usar_ia and oh >= nh * aleja * IA_DESDE:
                bw, bh = nw, nh  # todavía falta resolución en el centro: después de achicar va la IA
                achicar_a = (nh, nw)
                modo = "ia"
            else:
                bw, bh, modo = ow, oh, "achicar"
            px, py = malla.tabla(puntos)[1:] if puntos is not None else (1.0, 1.0)
            sx = min(2.5, max(1.0, max(0.6 * borde, 1.1 * aleja) * px * cw / bw))
            sy = min(2.5, max(1.0, 1.1 * aleja * py * ch / bh))
            gw, gh = int(round(bw * sx)), int(round(bh * sy))
        elif usar_ia and oh >= nh * IA_DESDE:
            gw, gh, modo = nw, nh, "ia"
        elif oh >= nh * 0.98:
            gw, gh, modo = ow, oh, "directo"
        else:
            gw, gh, modo = nw, nh, "achicar"
        gx, gy, ok = grilla(cx, cy, cw, ch, gw, gh, tau, deform)
        # zona de la fuente que hace falta (con margen para el optical flow)
        m = 0.25 * cw + 32
        vx = gx if ok is None else gx[ok]
        vy = gy if ok is None else gy[ok]
        if vx.numel() == 0:
            vx, vy = gx, gy
        zx0 = max(0, int(math.floor((float(vx.min()) - m) / 2)) * 2)
        zy0 = max(0, int(math.floor((float(vy.min()) - m) / 2)) * 2)
        zx1 = min(W, int(math.ceil((float(vx.max()) + m) / 2)) * 2)
        zy1 = min(H, int(math.ceil((float(vy.max()) + m) / 2)) * 2)
        if zx1 - zx0 < 8 or zy1 - zy0 < 8:
            zx0, zy0, zx1, zy1 = 0, 0, W, H
        za = fuente(a).rgb(zx0, zy0, zx1, zy1, kr, kb)
        if t > 0 and rife is not None:
            zb = fuente(b).rgb(zx0, zy0, zx1, zy1, kr, kb)
            # si el recorte es bastante más grande que la salida (4K -> 1080), el optical flow se calcula a ~1,25x
            # la resolución de salida: el resultado final es igual y RIFE procesa k² veces menos píxeles
            k = (cw / ow) / 1.25 if modo == "achicar" else 1.0
            if k > 1.15:
                zh0, zw0 = za.shape[2], za.shape[3]
                chico = (max(32, int(round(zh0 / k))), max(32, int(round(zw0 / k))))
                za_c = F.interpolate(za, size=chico, mode="area")
                zb_c = F.interpolate(zb, size=chico, mode="area")
                zona = rife(za_c.to(dt).clamp(0, 1), zb_c.to(dt).clamp(0, 1), float(t), (8, 4, 2, 1)).float()
                zona = F.interpolate(zona, size=(zh0, zw0), mode="bilinear", align_corners=False)
            else:
                zona = rife(za.to(dt).clamp(0, 1), zb.to(dt).clamp(0, 1), float(t), (8, 4, 2, 1)).float()
        else:
            zona = za
        img = _muestrear(zona, zx0, zy0, gx, gy, ca if (ca[0] or ca[1]) else None, centro)
        if vin > 0:
            r2 = ((gx - centro[0]) ** 2 + (gy - centro[1]) ** 2) / rmax2
            img = img * (1 + vin * r2)[None, None]
        if ok is not None:
            img = img * ok[None, None]
        if achicar_a is not None and tuple(img.shape[2:]) != achicar_a:
            img = gpu.interpolate(img, size=achicar_a, mode="bicubic", antialias=True, align_corners=False)
        if modo == "ia":
            if colorista is not None:
                img = colorista(img, si)
            img = esr_escalar(esr, img.clamp(0, 1).to(dt_esr))
            while img.shape[2] >= 2 * oh and img.shape[3] >= 2 * ow:
                img = F.avg_pool2d(img, 2)  # x4 -> x2 en media precisión: barato y sin perder nitidez
            img = gpu.interpolate(img.float(), size=(oh, ow), mode="bicubic", antialias=True, align_corners=False)
        elif modo == "achicar":
            img = gpu.interpolate(img, size=(oh, ow), mode="bicubic", antialias=True, align_corners=False)
            if colorista is not None:
                img = colorista(img, si)
        elif colorista is not None:
            img = colorista(img, si)
        return img

    def transicion(img, x):
        """Mezcla del cuadro principal con el del otro tramo (o con negro / blanco) en una transición."""
        al = float(x["alfa"])
        tipo = x["tipo"]
        if tipo in ("negro", "blanco"):
            f = abs(1.0 - 2.0 * al)  # 1 lejos del corte, 0 justo en el corte
            return img * f if tipo == "negro" else img * f + (1.0 - f)
        if "otro" not in x:
            return img
        o = cuadro_salida(*x["otro"])
        ia, ib = (img, o) if x["lado"] == "A" else (o, img)
        if tipo == "barrido":
            borde = max(2.0, 0.04 * ow)
            xs = torch.arange(ow, device=img.device, dtype=img.dtype)
            m = ((al * (ow + borde) - xs) / borde).clamp(0, 1)[None, None, None, :]
            return ia * (1 - m) + ib * m
        return ia * (1 - al) + ib * al

    if k0:
        progreso(k0 / total, "Retomando: ya estaba hecho el %d %% (%d de %d partes)…" % (round(100 * k0 / total), hechas,
                                                                                         est["partes"]))
    try:
        for k in range(k0, total):
            item = plan[k]
            a, b, t, s = item[:4]
            if encp is None:
                j_parte = k // P
                tmp_parte = _parte(partes, j_parte, ".tmp" + ext)
                encp = ffm.popen(args_parte + [tmp_parte], stdin=subprocess.PIPE, stderr=logf)
                escritor.empezar(encp)
            img = cuadro_salida(a, b, t, s)
            if len(item) > 4:
                img = transicion(img, item[4])
            escritor.poner(a_yuv_tensor(img, fmt))
            if (k + 1) % P == 0 or k + 1 == total:
                # parte terminada: se cierra y queda guardada para siempre (si se corta después, se sigue desde acá)
                rc = escritor.terminar()
                encp = None
                if rc != 0:
                    logf.flush()
                    raise RuntimeError("El encoder falló: " + open(log_path, encoding="utf-8", errors="ignore").read()[-600:])
                os.replace(tmp_parte, _parte(partes, j_parte, ext))
                tmp_parte = None
                # registro por parte: si un render se frena, acá queda por qué (velocidad, temperatura, batería)
                dtp = time.time() - t_parte
                esp = escritor.espera - esc_parte
                print("Render %s: parte %d de %d en %d s (%.2f cuadros/s)%s%s" % (
                    os.path.basename(salida), j_parte + 1, est["partes"], dtp, (k + 1 - k_parte) / max(dtp, 1e-6),
                    (" · esperando al encoder %d %%" % round(100 * esp / max(dtp, 1e-6))) if esp > 0.05 * dtp else "",
                    (" · " + reg.texto()) if reg.texto() else ""), flush=True)
                t_parte, k_parte, esc_parte = time.time(), k + 1, escritor.espera
            reg.paso()
            if k % 10 == 0:
                if cancel.is_set():
                    raise Cancelado()
                if candado.parar_pedido():  # lo pidieron desde otra ventana o desde la lista de renders
                    raise Cancelado()
                el = time.time() - t0
                rap = (k - k0 + 1) / max(el, 1e-6)
                txt = "Cuadro %d/%d · %.1f cuadros/s · faltan ~%d min" % (k, total, rap, (total - k) / max(rap, 1e-6) / 60)
                if k0:
                    txt += " · retomado desde el %d %%" % round(100 * k0 / total)
                if reg.texto():
                    txt += " · " + reg.texto()
                ult["f"] = 0.985 * k / total
                progreso(ult["f"], txt)
        logf.close()
        progreso(0.99, "Uniendo las partes y el audio…")
        unir()
        os.replace(tmp, salida)
        shutil.rmtree(partes, ignore_errors=True)
    except BaseException:
        # las partes terminadas quedan: el próximo render igual sigue desde ahí
        escritor.cerrar()
        if encp is not None:
            try:
                encp.kill()
                encp.wait(timeout=10)
            except Exception:
                pass
        try:
            logf.close()
        except Exception:
            pass
        for f in (tmp_parte, tmp):
            for _ in range(5):
                try:
                    if f and os.path.exists(f):
                        os.remove(f)
                    break
                except Exception:
                    time.sleep(0.5)
        raise
    finally:
        lector.cerrar()
        escritor.cerrar()
        candado.soltar()
    return {"archivo": salida, "nombre": os.path.basename(salida), "cuadros": total, "intermedios": n_flow,
            "repetidos": n_rep, "encoder": enc, "formato": FORMATOS[fmt]["nombre"], "tam": [ow, oh], "fps": float(fps_out),
            "segundos": round(time.time() - t0, 1), "corregido": bool(corrige), "retomado_desde": round(k0 / total, 3),
            "regulador": reg.resumen(), "espera_encoder_s": round(escritor.espera, 1)}


def esr_escalar(esr, img):
    from .upscale import escalar
    return escalar(esr, img)
