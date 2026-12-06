"""Lentes: cómo un rayo de luz (ángulo θ desde el eje óptico) cae en la imagen.

Modelos:
  fisheye       OpenCV ojo de pez: r = θ·(1 + k1θ² + k2θ⁴ + k3θ⁶ + k4θ⁸)   (DJI, la base de perfiles)
  gopro         polinomio de GoPro (POLY): θ = Σ ri·pⁱ                        (GoPro con perfil en el video)
  equidistante  ojo de pez genérico r = θ (se ajusta con el campo de visión)
  rectilineo    lente normal r = tan θ

r está normalizado por la distancia focal (píxeles = c + f·r). Todo se resuelve con tablas monótonas, así que
la ida (θ → r) y la vuelta (r → θ) sirven para cualquier modelo y funcionan igual con numpy y con torch.
"""
import gzip
import json
import math
import os

import numpy as np

DB_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "datos", "lentes.json.gz")
N_TABLA = 4096


# ---------------------------------------------------------------- interpolación (numpy o torch)
def es_torch(a):
    return type(a).__module__.startswith("torch")


def interp_uniforme(x, x0, dx, tabla):
    """Interpolación lineal en una tabla de pasos iguales. x: array numpy o tensor; tabla del mismo tipo."""
    n = tabla.shape[0]
    p = (x - x0) / dx
    if es_torch(x):
        p = p.clamp(0, n - 1.000001)
        i = p.floor()
        w = p - i
        i = i.long()
    else:
        p = np.clip(p, 0, n - 1.000001)
        i = np.floor(p)
        w = p - i
        i = i.astype(np.int64)
    return tabla[i] * (1 - w) + tabla[i + 1] * w


class Lente:
    def __init__(self, modelo, fx, fy, cx, cy, coef=(), ancho=1920, alto=1080, nombre="", lectura_ms=None,
                 theta_lim=None, factor=1.0, oficial=False, origen=""):
        self.modelo = modelo
        self.fx, self.fy, self.cx, self.cy = float(fx), float(fy), float(cx), float(cy)
        self.coef = [float(c) for c in coef]
        self.ancho, self.alto = int(ancho), int(alto)
        self.nombre = nombre
        self.lectura_ms = lectura_ms
        self.factor = float(factor or 1.0)
        self.oficial = oficial
        self.origen = origen
        self._armar_tablas(theta_lim)

    # ------------------------------------------------------------ tablas
    def _armar_tablas(self, theta_lim):
        self._lim = theta_lim
        lim = math.radians(100.0) if theta_lim is None else float(theta_lim)
        if self.modelo == "gopro":
            k = self.coef
            r1 = k[1] if len(k) > 1 and abs(k[1]) > 1e-9 else 1.0
            p = np.linspace(0, 4.0 / max(abs(r1), 1e-3), 20000)
            th = np.zeros_like(p)
            for i, c in enumerate(k):
                th += c * p ** i
            d = np.diff(th)
            fin = np.argmax(d <= 0) if np.any(d <= 0) else len(d)
            p, th = p[:fin + 1], th[:fin + 1]
            th = th - th[0]
            r = p * r1 * self.factor
            ok = th <= lim
            p, th, r = p[ok], th[ok], r[ok]
            self.theta_max = float(th[-1])
            tg = np.linspace(0, self.theta_max, N_TABLA)
            rt = np.interp(tg, th, r)
        else:
            tg = np.linspace(0, lim, N_TABLA)
            if self.modelo == "fisheye":
                k = (self.coef + [0, 0, 0, 0])[:4]
                t2 = tg * tg
                rt = tg * (1 + k[0] * t2 + k[1] * t2 ** 2 + k[2] * t2 ** 3 + k[3] * t2 ** 4)
            elif self.modelo == "rectilineo":
                tg = np.linspace(0, min(lim, math.radians(85.0)), N_TABLA)
                rt = np.tan(tg)
            else:  # equidistante
                rt = tg.copy()
            d = np.diff(rt)
            if np.any(d <= 0):
                fin = int(np.argmax(d <= 0))
                tg = np.linspace(0, tg[max(fin, 10)], N_TABLA)
                return self._armar_tablas(tg[-1] * 0.999)
            self.theta_max = float(tg[-1])
        self.t_theta = tg.astype(np.float64)
        self.t_r = rt.astype(np.float64)
        self.r_max = float(rt[-1])
        # tabla inversa en pasos iguales de r
        rg = np.linspace(0, self.r_max, N_TABLA)
        self.t_inv = np.interp(rg, rt, tg)
        self._torch = {}

    def tablas(self, xp_ref=None):
        """(r de θ, θ de r) en el mismo tipo que xp_ref (numpy o tensor en su dispositivo)."""
        if xp_ref is None or not es_torch(xp_ref):
            return self.t_r, self.t_inv
        import torch
        key = (str(xp_ref.device), xp_ref.dtype)
        if key not in self._torch:
            self._torch[key] = (torch.tensor(self.t_r, device=xp_ref.device, dtype=xp_ref.dtype),
                                torch.tensor(self.t_inv, device=xp_ref.device, dtype=xp_ref.dtype))
        return self._torch[key]

    def r_de_theta(self, th):
        tr, _ = self.tablas(th)
        return interp_uniforme(th, 0.0, self.theta_max / (N_TABLA - 1), tr)

    def theta_de_r(self, r):
        _, ti = self.tablas(r)
        return interp_uniforme(r, 0.0, self.r_max / (N_TABLA - 1), ti)

    # ------------------------------------------------------------ píxeles <-> rayos (numpy)
    def a_rayos(self, x, y):
        """Píxeles de la fuente -> vectores unitarios (cámara: x derecha, y abajo, z adelante)."""
        xn = (np.asarray(x, float) - self.cx) / self.fx
        yn = (np.asarray(y, float) - self.cy) / self.fy
        r = np.hypot(xn, yn)
        th = self.theta_de_r(np.minimum(r, self.r_max))
        s = np.where(r > 1e-12, np.sin(th) / np.maximum(r, 1e-12), 1.0)
        return np.stack([xn * s, yn * s, np.cos(th)], -1)

    def a_pixeles(self, d):
        """Rayos -> píxeles de la fuente (y si caen dentro del campo del lente)."""
        d = np.asarray(d, float)
        th = np.arccos(np.clip(d[..., 2] / np.maximum(np.linalg.norm(d, axis=-1), 1e-12), -1, 1))
        rr = np.hypot(d[..., 0], d[..., 1])
        r = self.r_de_theta(np.minimum(th, self.theta_max))
        s = np.where(rr > 1e-12, r / np.maximum(rr, 1e-12), 0.0)
        return self.cx + self.fx * d[..., 0] * s, self.cy + self.fy * d[..., 1] * s, th <= self.theta_max

    def campo_horizontal(self):
        """Campo de visión horizontal (grados) a lo ancho del cuadro."""
        r = self.theta_de_r(np.array([min(self.cx / self.fx, self.r_max), min((self.ancho - self.cx) / self.fx, self.r_max)]))
        return float(np.degrees(r.sum()))

    def a_dict(self):
        return {"modelo": self.modelo, "fx": self.fx, "fy": self.fy, "cx": self.cx, "cy": self.cy, "coef": self.coef,
                "ancho": self.ancho, "alto": self.alto, "nombre": self.nombre, "lectura_ms": self.lectura_ms,
                "theta_lim": self._lim, "factor": self.factor, "oficial": bool(self.oficial), "origen": self.origen}

    def resumen(self):
        return {"modelo": self.modelo, "nombre": self.nombre, "origen": self.origen, "oficial": bool(self.oficial),
                "fx": round(self.fx, 2), "fy": round(self.fy, 2), "cx": round(self.cx, 2), "cy": round(self.cy, 2),
                "coef": self.coef, "ancho": self.ancho, "alto": self.alto, "lectura_ms": self.lectura_ms,
                "fov_h": round(self.campo_horizontal(), 1)}


def desde_dict(d):
    return Lente(d["modelo"], d["fx"], d["fy"], d["cx"], d["cy"], d.get("coef", ()), d["ancho"], d["alto"],
                 d.get("nombre", ""), d.get("lectura_ms"), d.get("theta_lim"), d.get("factor", 1.0), d.get("oficial"),
                 d.get("origen", ""))


# ---------------------------------------------------------------- construir desde perfiles
def _escalar(fx, fy, cx, cy, cw, ch, W, H):
    """Lleva la calibración (hecha a cw x ch) al tamaño del video."""
    s = W / float(cw)
    dy = (H - ch * s) / 2.0  # si la relación de aspecto no coincide, se asume recorte centrado
    return fx * s, fy * s, cx * s, cy * s + dy


def desde_perfil(perfil, W, H, origen=""):
    """Perfil estilo Gyroflow (dict: calib_dimension, fisheye_params, distortion_model...) -> Lente."""
    cd = perfil.get("calib_dimension") or {}
    fp = perfil.get("fisheye_params") or {}
    cm = fp.get("camera_matrix")
    if not cm or not cd.get("w"):
        return None
    fx, fy, cx, cy = _escalar(float(cm[0][0]), float(cm[1][1]), float(cm[0][2]), float(cm[1][2]),
                              cd["w"], cd["h"], W, H)
    dm = (perfil.get("distortion_model") or "").lower()
    coef = [float(c) for c in (fp.get("distortion_coeffs") or [])]
    nombre = " ".join(str(perfil.get(k) or "") for k in ("camera_brand", "camera_model", "lens_model")).strip()
    if perfil.get("camera_setting"):
        nombre += " · " + str(perfil["camera_setting"])
    lect = perfil.get("frame_readout_time")
    lect = float(lect) if isinstance(lect, (int, float)) and abs(lect) < 1000 else None
    if dm == "gopro":
        lim = fp.get("radial_distortion_limit")
        th_lim = math.atan(float(lim)) if lim else None
        dl = perfil.get("digital_lens_params") or []
        factor = float(dl[14]) if len(dl) > 14 and dl[14] else 1.0
        return Lente("gopro", fx, fy, cx, cy, coef, W, H, nombre or "GoPro", lect, th_lim, factor,
                     perfil.get("official"), origen)
    if len(coef) < 4:
        coef = (coef + [0, 0, 0, 0])[:4]
    return Lente("fisheye", fx, fy, cx, cy, coef, W, H, nombre or "Perfil", lect, None, 1.0, perfil.get("official"), origen)


def generico(W, H, fov_h, modelo="equidistante"):
    """Lente genérico con el campo de visión horizontal dado (grados)."""
    half = math.radians(max(10.0, min(float(fov_h), 200.0)) / 2.0)
    if modelo == "rectilineo":
        half = min(half, math.radians(80.0))
        f = (W / 2.0) / math.tan(half)
    else:
        f = (W / 2.0) / half
    return Lente(modelo, f, f, W / 2.0, H / 2.0, (), W, H, "Genérico %s %.0f°" % (
        "ojo de pez" if modelo == "equidistante" else "rectilíneo", fov_h), None, None, 1.0, False, "generico")


# ---------------------------------------------------------------- base de perfiles (CC0, de Gyroflow)
_DB = None


def base():
    global _DB
    if _DB is None:
        try:
            with gzip.open(DB_PATH, "rt", encoding="utf-8") as fh:
                _DB = json.load(fh)["perfiles"]
        except Exception:
            _DB = []
    return _DB


def perfil_db(i):
    e = base()[int(i)]
    marca, modelo, lente, ajuste, w, h, fx, fy, cx, cy, k1, k2, k3, k4, lect, fps, ofi, est = e
    return {"camera_brand": marca, "camera_model": modelo, "lens_model": lente, "camera_setting": ajuste,
            "calib_dimension": {"w": w, "h": h}, "frame_readout_time": lect or None, "official": bool(ofi),
            "fisheye_params": {"camera_matrix": [[fx, 0, cx], [0, fy, cy], [0, 0, 1]], "distortion_coeffs": [k1, k2, k3, k4]}}


def _norm(s):
    import unicodedata
    s = unicodedata.normalize("NFKD", str(s).lower())
    return "".join(c for c in s if not unicodedata.combining(c))


def buscar(texto, W=None, H=None, limite=40):
    """Busca perfiles por texto (marca, modelo, lente, ajuste). Prioriza el mismo tamaño y relación de aspecto."""
    toks = [t for t in _norm(texto).replace(",", " ").split() if t]
    out = []
    asp = (W / H) if W and H else None
    for i, e in enumerate(base()):
        hay = _norm(" ".join(str(x) for x in e[:4])) + " %dx%d" % (e[4], e[5])
        pal = hay.replace("(", " ").replace(")", " ").replace("-", " ").replace("_", " ").split()
        if toks and not all(any(w.startswith(t) for w in pal) or (len(t) > 3 and t in hay) for t in toks):
            continue
        sc = 0.0
        if asp:
            if abs(e[4] / e[5] - asp) < 0.01:
                sc += 2
            if e[4] == W and e[5] == H:
                sc += 3
        if e[16]:
            sc += 1
        out.append((sc, i))
    out.sort(key=lambda x: (-x[0], x[1]))
    return [buscar_id(i) for sc, i in out[:limite]]


def buscar_id(i):
    e = base()[int(i)]
    return {"id": int(i), "marca": e[0], "modelo": e[1], "lente": e[2], "ajuste": e[3], "ancho": e[4], "alto": e[5],
            "oficial": bool(e[16]), "lectura_ms": e[14] or None}


def sugerir(camara, modelo, W, H, modo=None, eis=None):
    """Mejor perfil de la base para una cámara conocida (o None). modo: modo del lente que anotó la cámara (GoPro:
    Wide, SuperView, Linear…); eis: si la cámara ya estabilizó (HyperSmooth), se prefieren perfiles calibrados así."""
    if not camara and not modelo:
        return None
    texto = " ".join(x for x in (camara, modelo) if x)
    for q in (texto, modelo or "", camara or ""):
        if not q:
            continue
        r = buscar(q, W, H, 400)
        r = [x for x in r if abs(x["ancho"] / x["alto"] - W / H) < 0.01]
        if not r:
            continue
        if modo:
            m = _norm(modo).split()[0]
            con = [x for x in r if m in _norm(x["lente"] or "") or m in _norm(x["ajuste"] or "")]
            if m == "wide":  # "Wide" a secas, no Max Wide / UltraWide (otro lente o accesorio)
                con = [x for x in con if not any(w in _norm(x["lente"] or "") for w in ("max", "ultra"))] or con
            if not con:
                continue
            r = con
        if eis is not None:
            def eis_de(x):
                a = _norm(x["ajuste"] or "")
                if "no-eis" in a or "no eis" in a:
                    return False
                return True if ("hs" in a.split() or "eis" in a or "hypersmooth" in a) else None
            r.sort(key=lambda x: (0 if eis_de(x) == eis else 1 if eis_de(x) is None else 2, -x["oficial"]))
        return r[0]
    return None
