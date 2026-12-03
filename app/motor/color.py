"""Color: espacio de entrada (log de cámara o LUT .cube), corrección por toma y LUT 3D horneado.

Camino de cada color (se hornea en un LUT 3D: 33³ para la vista previa, 65³ para el render):
  entrada  ─ Rec.709: se linealiza (BT.1886)        ─ log de cámara: decodificación oficial (colour-science)
           ─ LUT .cube de entrada (p. ej. el de DJI para D-Log M): se aplica y se sigue como Rec.709
  trabajo  AP1 lineal: balance de blancos y exposición → ACEScct: contraste, sombras/luces,
           lift/gamma/gain por canal, saturación
  salida   Rec.709. Las fuentes log pasan por un tone mapping fílmico (ajuste de ACES de S. Hill);
           las Rec.709 vuelven igual (con la corrección neutra el LUT es la identidad).
  LUT creativo opcional al final, con mezcla.
Todo en coma flotante de 32 bits.
"""
import math
import os
import re

import numpy as np

ESPACIOS = {
    "rec709": ("Rec.709 (normal, sin log)", None, None),
    "lut": ("LUT de entrada (.cube)", None, None),
    "dlog": ("DJI D-Log / D-Gamut", "D-Log", "DJI D-Gamut"),
    "slog3": ("Sony S-Log3 / S-Gamut3.Cine", "S-Log3", "S-Gamut3.Cine"),
    "slog3sg3": ("Sony S-Log3 / S-Gamut3", "S-Log3", "S-Gamut3"),
    "vlog": ("Panasonic V-Log / V-Gamut", "V-Log", "V-Gamut"),
    "applelog": ("Apple Log", "Apple Log Profile", "ITU-R BT.2020"),
    "logc3": ("ARRI LogC3 / AWG3", "ARRI LogC3", "ARRI Wide Gamut 3"),
    "logc4": ("ARRI LogC4 / AWG4", "ARRI LogC4", "ARRI Wide Gamut 4"),
    "clog3": ("Canon Log 3 / Cinema Gamut", "Canon Log 3", "Cinema Gamut"),
    "flog2": ("Fujifilm F-Log2 / F-Gamut", "F-Log2", "F-Gamut"),
    "nlog": ("Nikon N-Log / BT.2020", "N-Log", "ITU-R BT.2020"),
    "protune": ("GoPro Protune (log)", "Protune", "Protune Native"),
    "hlg": ("HLG (BT.2100)", "HLG", "ITU-R BT.2020"),
}

NEUTRO = {"exposicion": 0.0, "temperatura": 0.0, "tinte": 0.0, "contraste": 1.0, "sombras": 0.0, "luces": 0.0,
          "saturacion": 1.0, "lift": [0, 0, 0], "gamma": [0, 0, 0], "gain": [0, 0, 0],
          "lift_m": 0.0, "gamma_m": 0.0, "gain_m": 0.0, "lut": "", "mezcla": 1.0}
DEF_COLOR = {"entrada": "rec709", "lut_entrada": "", "global": dict(NEUTRO), "tomas": {}}

AP1_Y = np.array([0.2722287, 0.6740818, 0.0536895])
PIVOTE = 0.4135884  # ACEScct del gris 18 %


# ---------------------------------------------------------------- matrices y curvas
_MAT = {}


def _matriz(de, a):
    k = (de, a)
    if k not in _MAT:
        import colour
        _MAT[k] = colour.matrix_RGB_to_RGB(colour.RGB_COLOURSPACES[de], colour.RGB_COLOURSPACES[a],
                                           chromatic_adaptation_transform="CAT02")
    return _MAT[k]


_IN = np.array([[0.59719, 0.35458, 0.04823], [0.07600, 0.90834, 0.01566], [0.02840, 0.13383, 0.83777]])
_OUT = np.array([[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]])
# _IN/_OUT + la curva racional: ajuste del RRT+ODT de ACES de Stephen Hill (BakingLab, MIT)


# ---------------------------------------------------------------- LUT .cube
def leer_cube(ruta):
    tam, dmin, dmax, datos = None, np.zeros(3), np.ones(3), []
    with open(ruta, encoding="utf-8", errors="ignore") as fh:
        for ln in fh:
            ln = ln.strip()
            if not ln or ln.startswith("#"):
                continue
            up = ln.upper()
            if up.startswith("LUT_3D_SIZE"):
                tam = int(ln.split()[1])
            elif up.startswith("LUT_1D_SIZE"):
                raise ValueError("Solo se aceptan LUTs 3D (.cube con LUT_3D_SIZE)")
            elif up.startswith("DOMAIN_MIN"):
                dmin = np.array([float(x) for x in ln.split()[1:4]])
            elif up.startswith("DOMAIN_MAX"):
                dmax = np.array([float(x) for x in ln.split()[1:4]])
            elif up.startswith("TITLE") or up.startswith("LUT_"):
                continue
            elif re.match(r"^[-+0-9.eE]", ln):
                p = ln.split()
                if len(p) >= 3:
                    datos.append([float(p[0]), float(p[1]), float(p[2])])
    if not tam or len(datos) < tam ** 3:
        raise ValueError("LUT .cube inválido o incompleto")
    lut = np.asarray(datos[:tam ** 3], np.float64).reshape(tam, tam, tam, 3)  # [b][g][r]
    return {"lut": lut, "min": dmin, "max": dmax}


def aplicar_lut(cube, rgb):
    """Interpolación trilineal de un LUT [b][g][r][3] en colores (..., 3)."""
    lut = cube["lut"]
    n = lut.shape[0]
    x = (np.asarray(rgb, np.float64) - cube["min"]) / np.maximum(cube["max"] - cube["min"], 1e-9)
    p = np.clip(x, 0, 1) * (n - 1)
    i0 = np.clip(np.floor(p).astype(np.int64), 0, n - 2)
    f = p - i0
    r0, g0, b0 = i0[..., 0], i0[..., 1], i0[..., 2]
    fr, fg, fb = f[..., 0:1], f[..., 1:2], f[..., 2:3]
    c = lambda db, dg, dr: lut[b0 + db, g0 + dg, r0 + dr]
    c00 = c(0, 0, 0) * (1 - fr) + c(0, 0, 1) * fr
    c01 = c(0, 1, 0) * (1 - fr) + c(0, 1, 1) * fr
    c10 = c(1, 0, 0) * (1 - fr) + c(1, 0, 1) * fr
    c11 = c(1, 1, 0) * (1 - fr) + c(1, 1, 1) * fr
    c0 = c00 * (1 - fg) + c01 * fg
    c1 = c10 * (1 - fg) + c11 * fg
    return c0 * (1 - fb) + c1 * fb


_CUBES = {}


def cube(carpeta, nombre):
    if not nombre:
        return None
    ruta = os.path.join(carpeta, os.path.basename(nombre))
    if not os.path.exists(ruta):
        raise ValueError("No encuentro el LUT %s" % nombre)
    mt = os.path.getmtime(ruta)
    k = ruta
    if k not in _CUBES or _CUBES[k][0] != mt:
        _CUBES[k] = (mt, leer_cube(ruta))
    return _CUBES[k][1]


def listar_luts(carpeta):
    if not os.path.isdir(carpeta):
        return []
    return sorted(f for f in os.listdir(carpeta) if f.lower().endswith(".cube"))


# ---------------------------------------------------------------- corrección
def params_toma(color, si):
    """Parámetros de una toma: los de la toma si los tiene, si no los globales."""
    p = dict(NEUTRO)
    p.update((color or {}).get("global") or {})
    t = ((color or {}).get("tomas") or {}).get(str(si))
    if t:
        p = dict(NEUTRO)
        p.update(t)
    return p


def es_neutro(color, p):
    if (color or {}).get("entrada", "rec709") != "rec709":
        return False
    for k, v in NEUTRO.items():
        x = p.get(k, v)
        if isinstance(v, list):
            if any(abs(float(a)) > 1e-6 for a in x):
                return False
        elif isinstance(v, str):
            if x:
                return False
        elif abs(float(x) - v) > 1e-6:
            return False
    return True


def _ganancias_bb(temp, tinte):
    k = float(temp) / 100.0 * 0.35 * 2
    g = np.array([2 ** (k / 2), 2 ** (-float(tinte) / 100.0 * 0.5), 2 ** (-k / 2)])
    return g / float(g @ AP1_Y)


def _xp(a):
    if type(a).__module__.startswith("torch"):
        import torch
        return torch
    return np


class Proceso:
    """Transformación de color preparada; se aplica a arrays numpy o tensores torch (..., 3), en float."""

    def __init__(self, color, p, carpeta_luts):
        color = color or {}
        self.p = p
        ent = color.get("entrada", "rec709")
        self.cube_in = cube(carpeta_luts, color.get("lut_entrada")) if ent == "lut" else None
        if ent == "lut":
            ent = "rec709"
        nombre, curva, gamut = ESPACIOS.get(ent, ESPACIOS["rec709"])
        self.pantalla = curva is None
        if curva is None:
            self.dec = None
            self.m_in = _matriz("ITU-R BT.709", "ACEScg")
        else:
            import colour
            x = np.linspace(0, 1, 4096)
            if curva == "HLG":
                y = colour.models.oetf_inverse_BT2100_HLG(x) * 3.4
            else:
                y = colour.log_decoding(x, function=curva)
            self.dec = np.asarray(y, np.float64)
            self.m_in = _matriz(gamut, "ACEScg")
        self.m_out = _matriz("ACEScg", "ITU-R BT.709")
        self.bb = _ganancias_bb(p.get("temperatura", 0), p.get("tinte", 0)) * 2.0 ** float(p.get("exposicion", 0.0))
        self.lift = float(p.get("lift_m", 0)) + np.asarray(p.get("lift", [0, 0, 0]), float)
        self.gam = float(p.get("gamma_m", 0)) + np.asarray(p.get("gamma", [0, 0, 0]), float)
        self.gain = float(p.get("gain_m", 0)) + np.asarray(p.get("gain", [0, 0, 0]), float)
        self.cube_cre = cube(carpeta_luts, p.get("lut")) if p.get("lut") else None
        self.mezcla = float(np.clip(p.get("mezcla", 1.0), 0, 1))
        self._t = {}

    def _c(self, nombre, ref):
        """Constante como array del mismo tipo/dispositivo que ref."""
        v = getattr(self, nombre)
        if _xp(ref) is np:
            return v
        import torch
        k = (nombre, str(ref.device), ref.dtype)
        if k not in self._t:
            self._t[k] = torch.tensor(np.asarray(v), device=ref.device, dtype=ref.dtype)
        return self._t[k]

    def _cube(self, cb, v, nombre):
        if _xp(v) is np:
            return aplicar_lut(cb, v)
        import torch
        import torch.nn.functional as F
        k = (nombre, str(v.device))
        if k not in self._t:
            lut = cb["lut"].astype(np.float32)
            self._t[k] = (torch.tensor(np.ascontiguousarray(lut.transpose(3, 0, 1, 2)), device=v.device)[None],
                          torch.tensor(cb["min"], device=v.device, dtype=torch.float32),
                          torch.tensor(cb["max"], device=v.device, dtype=torch.float32))
        t, mn, mx = self._t[k]
        sh = v.shape
        g = (((v.float() - mn) / (mx - mn).clamp(min=1e-9)).clamp(0, 1) * 2 - 1).reshape(1, 1, 1, -1, 3)
        out = F.grid_sample(t, g, mode="bilinear", padding_mode="border", align_corners=True)
        return out.reshape(3, -1).T.reshape(sh).to(v.dtype)

    def __call__(self, v, lineal=False):
        """v codificado (..., 3) -> Rec.709 codificado (o lineal de pantalla si lineal=True, sin LUT creativo)."""
        xp = _xp(v)
        if self.cube_in is not None:
            v = self._cube(self.cube_in, v, "in")
        if self.dec is None:
            lin = xp.clip(v, 0, None) ** 2.4
        else:
            from .lente import interp_uniforme
            lin = interp_uniforme(xp.clip(v, 0, 1), 0.0, 1.0 / 4095, self._c("dec", v))
        lin = lin @ self._c("m_in", v).T
        lin = lin * self._c("bb", v)
        y = xp.where(lin <= 0.0078125, 10.5402377416545 * lin + 0.0729055341958355,
                     (xp.log2(xp.clip(lin, 1e-10, None)) + 9.72) / 17.52)
        p = self.p
        c = float(p.get("contraste", 1.0))
        if abs(c - 1) > 1e-6:
            y = (y - PIVOTE) * c + PIVOTE
        sh, hl = float(p.get("sombras", 0)) / 100.0, float(p.get("luces", 0)) / 100.0
        if sh:
            y = y + sh * 0.12 * xp.clip(1 - (y - 0.15) / 0.3, 0, 1) ** 2
        if hl:
            y = y + hl * 0.12 * xp.clip((y - 0.4) / 0.25, 0, 1) ** 2
        yb, yw = 0.0729055341958355, 0.5547950
        if np.any(np.abs(self.lift) > 1e-9) or np.any(np.abs(self.gain) > 1e-9) or np.any(np.abs(self.gam) > 1e-9):
            t = (y - yb) / (yw - yb)
            t = (2.0 ** self._c("gain", v)) * (t + 0.3 * self._c("lift", v) * xp.clip(1 - t, 0, None))
            if np.any(np.abs(self.gam) > 1e-9):
                gg = 2.0 ** self._c("gam", v)
                tp = xp.clip(t, 0, 1) ** (1.0 / gg)
                t = xp.where(t < 0, t, xp.where(t > 1, 1 + (t - 1) / gg, tp))
            y = yb + t * (yw - yb)
        s = float(p.get("saturacion", 1.0))
        if abs(s - 1) > 1e-6:
            luma = (y * self._c("ap1y", v)).sum(-1, keepdims=True) if xp is np else (y * self._c("ap1y", v)).sum(-1, keepdim=True)
            y = luma + s * (y - luma)
        y = xp.clip(y, -0.35, 1.6)
        lin = xp.where(y <= 0.155251141552511, (y - 0.0729055341958355) / 10.5402377416545, 2.0 ** (y * 17.52 - 9.72))
        lin709 = lin @ self._c("m_out", v).T
        if not self.pantalla:
            lin709 = _comprimir_gamut(lin709)
        if self.pantalla:
            out = xp.clip(lin709, 0, 1)
        else:
            q = xp.clip(lin709, 0, None) @ self._c("aces_in", v).T
            q = (q * (q + 0.0245786) - 0.000090537) / (q * (0.983729 * q + 0.4329510) + 0.238081)
            out = xp.clip(q @ self._c("aces_out", v).T, 0, 1)
        if lineal:
            return out
        out = out ** (1 / 2.4)
        if self.cube_cre is not None:
            out = out * (1 - self.mezcla) + xp.clip(self._cube(self.cube_cre, out, "cre"), 0, 1) * self.mezcla
        return xp.clip(out, 0, 1)

    ap1y = AP1_Y
    aces_in = _IN
    aces_out = _OUT


def _comprimir_gamut(c, thr=0.8, lim=1.3, pw=1.2):
    """Lleva suave hacia adentro los colores fuera de Rec.709 (en vez de recortarlos de golpe), estilo ACES RGC."""
    xp = _xp(c)
    ach = c.max(-1, keepdims=True) if xp is np else c.amax(-1, keepdim=True)
    a = xp.abs(ach)
    d = xp.where(a > 1e-9, (ach - c) / xp.where(a > 1e-9, a, 1.0), 0.0)
    sc = (lim - thr) / (((1 - thr) / (lim - thr)) ** (-pw) - 1) ** (1 / pw)
    x = xp.clip(d - thr, 0, None) / sc
    dc = xp.where(d < thr, d, thr + sc * x / (1 + x ** pw) ** (1 / pw))
    return xp.where(ach > 0, ach - dc * a, c)


def transformar(v, color, p, carpeta_luts):
    return Proceso(color, p, carpeta_luts)(np.asarray(v, np.float64))


def hornear(color, p, carpeta_luts, n=33, lineal=False):
    """LUT 3D [b][g][r][3] (float32). Con lineal=True devuelve luz de pantalla (la vista previa aplica la curva
    y el LUT creativo después, así no hay error de interpolación cerca del negro)."""
    g = np.linspace(0, 1, n)
    b, gg, r = np.meshgrid(g, g, g, indexing="ij")
    v = np.stack([r, gg, b], -1).reshape(-1, 3)
    out = Proceso(color, p, carpeta_luts)(v, lineal=lineal)
    return out.reshape(n, n, n, 3).astype(np.float32)


def lut_creativo(carpeta_luts, nombre, n=33):
    """LUT creativo remuestreado a n³ (para la vista previa)."""
    cb = cube(carpeta_luts, nombre)
    if cb is None:
        return None
    g = np.linspace(0, 1, n)
    b, gg, r = np.meshgrid(g, g, g, indexing="ij")
    v = np.stack([r, gg, b], -1).reshape(-1, 3)
    return np.clip(aplicar_lut(cb, v), 0, 1).reshape(n, n, n, 3).astype(np.float32)


def a_half(lut):
    return lut.astype(np.float16).tobytes()


def balance_auto(rgb, color, carpeta_luts):
    """Temperatura y tinte que neutralizan el promedio de los tonos medios (rgb: (..., 3) codificado 0..1)."""
    v = np.asarray(rgb, np.float64).reshape(-1, 3)
    pr = Proceso(color, dict(NEUTRO), carpeta_luts)
    if pr.cube_in is not None:
        v = aplicar_lut(pr.cube_in, v)
    if pr.dec is None:
        lin = np.clip(v, 0, None) ** 2.4
    else:
        lin = np.interp(np.clip(v, 0, 1), np.linspace(0, 1, 4096), pr.dec)
    lin = lin @ pr.m_in.T
    Y = lin @ AP1_Y
    lo, hi = np.percentile(Y, [5, 97])
    ok = (Y > lo) & (Y < hi) & (lin.min(1) > 0)
    if ok.sum() < 100:
        ok = Y > 0
    # promedio de la escena y después, con ese balance aplicado, los píxeles que quedan casi neutros
    m = lin[ok].mean(0)
    fuerza = 0.6
    for _ in range(2):
        g = m.mean() / np.maximum(m, 1e-9)
        c = lin * g
        mx, mn = c.max(1), c.min(1)
        neutro = ok & ((mx - mn) / np.maximum(mx, 1e-9) < 0.25)
        if neutro.sum() > max(200, 0.02 * len(Y)):
            m = lin[neutro].mean(0)
            fuerza = 1.0
    R, G, B = max(m[0], 1e-6), max(m[1], 1e-6), max(m[2], 1e-6)
    temp = fuerza * math.log2(B / R) / 0.7 * 100.0
    tinte = -fuerza * math.log2(math.sqrt(R * B) / G) / 0.5 * 100.0
    return {"temperatura": float(np.clip(round(temp, 1), -100, 100)), "tinte": float(np.clip(round(tinte, 1), -100, 100))}
