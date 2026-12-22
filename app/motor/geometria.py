"""Geometría de la corrección: de un píxel del cuadro corregido a un punto de la fuente, en un solo paso.

Espacio corregido (C, Wc x Hc) ──estirado 4:3→16:9──> espacio de la cámara virtual (R, W x H)
  ──zoom de estabilización──> rayo de la cámara virtual (lente corregido con intensidad s)
  ──rotación de estabilización (por fila: rolling shutter)──> rayo de la cámara real ──lente real──> píxel de la fuente

Las mismas fórmulas corren con numpy (planear zoom, validar recuadros) y con torch (render, análisis).

Perspectiva al reencuadrar: en un gran angular rectilíneo, lo que está cerca del borde sale estirado a lo ancho
(a 42° del centro, 1,35 veces más ancho de lo que es alto). Al seguir a un sujeto por el borde, un recorte plano lo
muestra deformado. Con la perspectiva activada, el recuadro se toma de una versión del cuadro "des-estirada" a lo
ancho: cada columna se comprime lo justo para que, en la franja del medio, el ancho y el alto queden en la misma
escala (una proyección conforme en horizontal, x' = f·asinh(x/f) para un rectilíneo). Las verticales y el horizonte
nivelado siguen rectos, el sujeto conserva sus proporciones, y como el cuadro des-estirado es más angosto que el
original, el recuadro nunca se sale de la imagen: no hace falta zoom ni aparecen bordes negros.
"""
import copy
import math

import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d, minimum_filter1d

from . import giro, lente as L
from .lente import es_torch, interp_uniforme

DEF_CORR = {
    "lente": {"fuente": "ninguna", "base_id": None, "fov": 150.0, "generico": "equidistante", "intensidad": 0.0,
              "zoom": 1.0, "ajustar": True},
    "estirar": {"activo": False, "intensidad": 0.6},
    "ca": {"r": 0.0, "b": 0.0},
    "vineta": 0.0,
    "estab": dict(giro.DEF_ESTAB, activo=False),
}
NF = 9  # filas de muestra para el rolling shutter


def completar(corr):
    out = copy.deepcopy(DEF_CORR)
    for k, v in (corr or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k].update(v)
        else:
            out[k] = v
    return out


def _xp(a):
    if es_torch(a):
        import torch
        return torch
    return np


def _par(x):
    return int(round(x / 2.0)) * 2


class Geometria:
    def __init__(self, inf, corr, lente=None):
        corr = completar(corr)
        self.corr = corr
        self.W, self.H = int(inf["ancho"]), int(inf["alto"])
        self.fps = float(inf["fps"])
        self.lente = lente
        lc = corr["lente"]
        self.s = float(np.clip(lc.get("intensidad", 1.0), 0, 1)) if lente is not None else 0.0
        # estirado 4:3 -> 16:9 (no lineal: el centro conserva las proporciones)
        es = corr["estirar"]
        self.estirar = bool(es.get("activo")) and self.W / self.H < 16 / 9 - 0.02
        self.Wc = _par(self.H * 16 / 9) if self.estirar else self.W
        self.Hc = self.H
        if self.estirar:
            k = float(np.clip(es.get("intensidad", 0.6), 0, 1))
            self.a = 1.0 - k * (1.0 - self.W / self.Wc)
        self.estab = None
        # cámara virtual
        if lente is not None:
            thv = min(lente.theta_max, math.radians(88.0)) if self.s > 0 else lente.theta_max
            tg = np.linspace(0, thv, L.N_TABLA)
            rho = (1 - self.s) * lente.r_de_theta(tg) + self.s * np.tan(tg)
            self.v_thmax = float(tg[-1])
            self.v_rmax = float(rho[-1])
            self.v_rho = rho
            self.v_tpaso = self.v_thmax / (L.N_TABLA - 1)
            rg = np.linspace(0, self.v_rmax, L.N_TABLA)
            self.v_inv = np.interp(rg, rho, tg)
            self._vt = {}
            self._vr = {}
            self.fv = float(lente.fx)
            if lc.get("ajustar", True) and self.s > 0:
                self.fv = self._ajustar_focal()
            zl = float(np.clip(lc.get("zoom", 1.0), 0.3, 4.0))
            self.fv *= zl
            self.puede_bordes = self.s > 0.001 and (not lc.get("ajustar", True) or zl < 0.999)
        else:
            self.puede_bordes = False
        self._activo_lente = self.estirar or (lente is not None and self.s > 0.001)

    @property
    def activo(self):
        return self._activo_lente or self.estab is not None

    # ------------------------------------------------------------ partes del mapeo (numpy o torch)
    def _inv_virtual(self, rho):
        if es_torch(rho):
            import torch
            key = (str(rho.device), rho.dtype)
            if key not in self._vt:
                self._vt[key] = torch.tensor(self.v_inv, device=rho.device, dtype=rho.dtype)
            tab = self._vt[key]
        else:
            tab = self.v_inv
        return interp_uniforme(rho, 0.0, self.v_rmax / (L.N_TABLA - 1), tab)

    def _rho_virtual(self, th):
        """θ (ángulo desde el eje) -> radio normalizado de la cámara virtual (inversa de _inv_virtual)."""
        if es_torch(th):
            import torch
            key = (str(th.device), th.dtype)
            if key not in self._vr:
                self._vr[key] = torch.tensor(self.v_rho, device=th.device, dtype=th.dtype)
            tab = self._vr[key]
        else:
            tab = self.v_rho
        return interp_uniforme(th, 0.0, self.v_tpaso, tab)

    def _c_a_r(self, u, v):
        if not self.estirar:
            return u, v
        y = (u - self.Wc / 2.0) / (self.Wc / 2.0)
        a = self.a
        x = y * 1.0
        for _ in range(6):
            f = x * (a + (1 - a) * x * x) - y
            x = x - f / (a + 3 * (1 - a) * x * x)
        return self.W / 2.0 + x * self.W / 2.0, v

    def _r_a_c(self, xr, v):
        if not self.estirar:
            return xr, v
        x = (xr - self.W / 2.0) / (self.W / 2.0)
        y = x * (self.a + (1 - self.a) * x * x)
        return self.Wc / 2.0 + y * self.Wc / 2.0, v

    def _rayo_virtual(self, u, v, z):
        xp = _xp(u)
        xr, yr = self._c_a_r(u, v)
        dx = (xr - self.W / 2.0) / z
        dy = (yr - self.H / 2.0) / z
        if self.lente is None:
            return dx, dy, None
        rpx = xp.hypot(dx, dy)
        rho = rpx / self.fv
        dentro = rho <= self.v_rmax
        th = self._inv_virtual(rho)
        sn = xp.sin(th)
        k = xp.where(rpx > 1e-9, sn / xp.where(rpx > 1e-9, rpx, 1.0), 0.0)
        return dx * k, dy * k, (xp.cos(th), dentro)

    def _proyectar(self, X, Y, Z):
        xp = _xp(X)
        le = self.lente
        n = (X * X + Y * Y + Z * Z) ** 0.5
        th = xp.arccos(xp.clip(Z / xp.where(n > 0, n, 1.0), -1.0, 1.0))
        rr = xp.hypot(X, Y)
        r = le.r_de_theta(xp.clip(th, 0.0, le.theta_max))
        k = xp.where(rr > 1e-12, r / xp.where(rr > 1e-12, rr, 1.0), 0.0)
        return le.cx + le.fx * X * k, le.cy + le.fy * Y * k, th <= le.theta_max

    @staticmethod
    def _rotar(m, X, Y, Z):
        return (m[0] * X + m[1] * Y + m[2] * Z, m[3] * X + m[4] * Y + m[5] * Z, m[6] * X + m[7] * Y + m[8] * Z)

    @staticmethod
    def _fila(tabla, frac, fidx=None):
        """Matriz (9 componentes) interpolada en la altura relativa frac (0 arriba, 1 abajo)."""
        xp = _xp(frac)
        nf = tabla.shape[-2]
        p = xp.clip(frac, 0.0, 1.0) * (nf - 1)
        i0 = xp.floor(xp.clip(p, 0, nf - 1.0001))
        w = p - i0
        i0 = i0.long() if es_torch(frac) else i0.astype(np.int64)
        if fidx is None:
            a, b = tabla[i0], tabla[i0 + 1]
        else:
            a, b = tabla[fidx, i0], tabla[fidx, i0 + 1]
        m = a * (1 - w)[..., None] + b * w[..., None]
        return [m[..., j] for j in range(9)]

    def mapear(self, u, v, z=1.0, tabla=None, fidx=None):
        """Píxeles del espacio corregido -> píxeles de la fuente (x, y, válido)."""
        X, Y, ex = self._rayo_virtual(u, v, z)
        if ex is None:  # solo estirado
            x = X + self.W / 2.0
            y = Y + self.H / 2.0
            return x, y, (x >= 0) & (x <= self.W - 1) & (y >= 0) & (y <= self.H - 1)
        Z, dentro = ex
        return self._desde_rayo(X, Y, Z, dentro, tabla, fidx)

    # ------------------------------------------------------------ perspectiva al reencuadrar
    def _tabla_persp(self):
        """Centro de la cámara virtual hacia un costado (fila del medio): X = píxeles virtuales, G = la misma
        posición "des-estirada" (escala horizontal = escala vertical). G = fv·∫ ρ(θ)/sen θ dθ."""
        if getattr(self, "_tp", None) is None:
            th = np.linspace(0.0, self.v_thmax, L.N_TABLA)
            rho = self.v_rho
            k = np.where(th > 1e-9, rho / np.maximum(np.sin(th), 1e-12), 1.0)
            G = np.concatenate([[0.0], np.cumsum((k[1:] + k[:-1]) / 2 * np.diff(th))]) * self.fv
            X = rho * self.fv
            self._tp = (X, G)
        return self._tp

    def _kx0(self):
        """Píxeles virtuales por píxel corregido en el centro (el estirado 4:3 -> 16:9 lo cambia)."""
        if not self.estirar:
            return 1.0
        x1, _ = self._c_a_r(self.Wc / 2.0 + 0.5, 0.0)
        x0, _ = self._c_a_r(self.Wc / 2.0 - 0.5, 0.0)
        return float(x1 - x0)

    def persp_a_remap(self, u, z, p):
        """Columna del espacio corregido -> columna des-estirada (unidades: píxeles virtuales sin zoom)."""
        X, G = self._tabla_persp()
        xr, _ = self._c_a_r(u, 0.0 * u)
        x = (xr - self.W / 2.0) / z
        ax = np.abs(x)
        g = np.interp(ax, X, G)
        return np.sign(x) * ((1 - p) * ax + p * g)

    def persp_de_remap(self, xg, z, p, xp=np):
        """Columna des-estirada -> columna del espacio corregido (numpy o torch)."""
        X, G = self._tabla_persp()
        Gp = (1 - p) * X + p * G
        if xp is np:
            ax = np.abs(xg)
            x = np.sign(xg) * np.interp(ax, Gp, X)
        else:
            import torch
            key = ("tp", str(xg.device), xg.dtype, round(float(p), 4))
            if key not in self._vt:
                n = L.N_TABLA
                gu = np.linspace(0.0, Gp[-1], n)
                self._vt[key] = (torch.tensor(np.interp(gu, Gp, X), device=xg.device, dtype=xg.dtype), Gp[-1] / (n - 1))
            tab, paso = self._vt[key]
            x = torch.sign(xg) * interp_uniforme(xg.abs(), 0.0, paso, tab)
        xr = self.W / 2.0 + x * z
        u, _ = self._r_a_c(xr, 0.0 * xr)
        return u

    def recuadro_persp(self, cx, cw, z, p):
        """Centro y ancho del recuadro en columnas des-estiradas, con el centro corrido lo justo para no salirse."""
        cx, z = np.asarray(cx, float), np.asarray(z, float)
        cg = self.persp_a_remap(cx, z, p)
        wg = np.asarray(cw, float) * self._kx0() / z
        g0 = self.persp_a_remap(np.zeros_like(cx) + 0.0, z, p)
        g1 = self.persp_a_remap(np.zeros_like(cx) + float(self.Wc), z, p)
        lo, hi = g0 + wg / 2, g1 - wg / 2
        return np.where(lo <= hi, np.clip(cg, lo, np.maximum(lo, hi)), (g0 + g1) / 2), wg

    def vista_perspectiva(self, p):
        """Lo que necesita el editor para dibujar la vista previa con perspectiva sobre el video corregido."""
        if self.lente is None or p <= 0:
            return None
        X, G = self._tabla_persp()
        idx = np.linspace(0, L.N_TABLA - 1, 257).round().astype(int)
        e = self.estab
        z = None
        if e is not None and "zoom" in e:
            paso = max(1, e["n"] // 3000)
            z = {"paso": paso, "z": np.round(e["zoom"][::paso], 4).tolist()}
        return {"p": float(p), "W": self.W, "Wc": self.Wc, "a": float(self.a) if self.estirar else None,
                "kx0": self._kx0(), "X": np.round(X[idx], 3).tolist(), "G": np.round(G[idx], 3).tolist(), "zoom": z}

    def _desde_rayo(self, X, Y, Z, dentro, tabla=None, fidx=None):
        """Rayo de la cámara virtual -> estabilización (por fila) -> píxel de la fuente."""
        xp = _xp(X)
        if tabla is not None:
            nf = tabla.shape[-2]
            mid = xp.full_like(X, 0.5) if es_torch(X) else np.full(np.shape(X), 0.5)
            m = self._fila(tabla, mid, fidx)
            x, y, ok = self._proyectar(*self._rotar(m, X, Y, Z))
            if nf > 1 and self.estab is not None and abs(self.estab.get("lectura", 0.0)) > 1e-6:
                m = self._fila(tabla, y / self.H, fidx)
                x, y, ok = self._proyectar(*self._rotar(m, X, Y, Z))
        else:
            x, y, ok = self._proyectar(X, Y, Z)
        ok = ok & dentro & (x >= 0) & (x <= self.W - 1) & (y >= 0) & (y <= self.H - 1)
        return x, y, ok

    # ------------------------------------------------------------ focal que llena el cuadro sin bordes
    def _bordes(self, x0, y0, x1, y1, n=9):
        t = np.linspace(0, 1, n)
        u = np.r_[x0 + (x1 - x0) * t, x0 + (x1 - x0) * t, np.full(n, x0), np.full(n, x1)]
        v = np.r_[np.full(n, y0), np.full(n, y1), y0 + (y1 - y0) * t, y0 + (y1 - y0) * t]
        return u, v

    def _ajustar_focal(self):
        u, v = self._bordes(0.5, 0.5, self.Wc - 0.5, self.Hc - 0.5, 15)
        lo, hi = self.lente.fx * 0.15, self.lente.fx * 8.0
        for _ in range(40):
            mid = math.sqrt(lo * hi)
            self.fv = mid
            _, _, ok = self.mapear(u, v)
            if ok.all():
                hi = mid
            else:
                lo = mid
        return hi * 1.002

    # ------------------------------------------------------------ estabilización
    def preparar_estab(self, orient, n, op, aspecto=9 / 16, progreso=None):
        """Orientación suavizada por cuadro, horizonte, límite de zoom y zoom automático."""
        op = dict(giro.DEF_ESTAB, **(op or {}))
        fps = self.fps
        tau = np.arange(n) / fps
        Q = orient.quats(tau)
        Qs = giro.suavizar(Q, fps, float(op["suavizado"]), float(op["amortiguar"]))
        Rt = giro.nivelar(giro._q2m(Qs), float(op["horizonte"]), float(op["rollo"]))
        Qt = giro._m2q(Rt)
        for i in range(1, n):
            if (Qt[i] * Qt[i - 1]).sum() < 0:
                Qt[i] = -Qt[i]
        lect = op.get("lectura_ms")
        if lect is None:
            lect = self.lente.lectura_ms if (self.lente is not None and self.lente.lectura_ms) else 0.0
        self.estab = {"orient": orient, "lectura": float(lect) / 1000.0, "n": n}
        modo = op.get("zoom", "auto")
        zmax = float(max(1.0, op.get("zoom_max", 1.6)))
        if modo in ("recuadro", "ninguno"):
            self.puede_bordes = True
        if modo == "recuadro":
            wq = min(self.Wc, self.Hc * aspecto * 1.35)
            reg = ((self.Wc - wq) / 2, 0.5, (self.Wc + wq) / 2, self.Hc - 0.5)
        else:
            reg = (0.5, 0.5, self.Wc - 0.5, self.Hc - 0.5)
        self._fijar(Q, Qt, np.ones(n))
        if modo == "ninguno":
            self.estab["zoom"] = np.ones(n)
            return self._resumen(Q)
        if progreso:
            progreso("Calculando el zoom para que no se vean bordes…")
        zr = self._zoom_requerido(reg, zmax * 1.6)
        malos = zr > zmax
        beta = np.ones(n)
        if malos.any():
            idx = np.where(malos)[0]
            lo, hi = np.zeros(len(idx)), np.ones(len(idx))
            for _ in range(7):
                mid = (lo + hi) / 2
                b = beta.copy()
                b[idx] = mid
                self._fijar(Q, Qt, b)
                z = self._zoom_requerido(reg, zmax * 1.6, idx)
                ok = z <= zmax
                lo = np.where(ok, mid, lo)
                hi = np.where(ok, hi, mid)
            beta[idx] = lo
            win = max(3, int(0.5 * fps))
            beta = minimum_filter1d(beta, win, mode="nearest")
            beta = np.clip(gaussian_filter1d(beta, 0.2 * fps, mode="nearest"), 0, 1)
            self._fijar(Q, Qt, beta)
            zr = self._zoom_requerido(reg, zmax * 1.6)
        zr = np.minimum(zr, zmax)
        if modo == "fijo":
            z = np.full(n, float(zr.max()))
        else:
            ws = max(1.0, float(op.get("zoom_suave", 1.0)) * fps)
            z = maximum_filter1d(zr, int(ws) | 1, mode="nearest")
            z = gaussian_filter1d(z, ws / 3.0, mode="nearest")
            z = np.maximum(z, zr)
        self.estab["zoom"] = np.clip(z, 1.0, zmax)
        self.estab["beta"] = beta
        return self._resumen(Q)

    def _fijar(self, Q, Qt, beta):
        Qb = giro.mezclar(Q, Qt, beta)
        self.estab["Rs"] = giro._q2m(Qb)
        self.estab["Qs"] = Qb

    def _resumen(self, Q):
        from scipy.spatial.transform import Rotation as Rot
        R = giro._q2m(Q)
        corr = np.degrees(Rot.from_matrix(np.einsum("nji,njk->nik", R, self.estab["Rs"])).as_rotvec())
        paso = max(1, len(Q) // 1500)
        return {"corr": np.round(corr[::paso], 2).tolist(),
                "zoom": np.round(self.estab["zoom"][::paso], 3).tolist(), "paso": paso,
                "zoom_max": round(float(self.estab["zoom"].max()), 3)}

    def tablas(self, taus):
        """Para cada tiempo: matrices cámara<-virtual en NF alturas (rolling shutter) -> (F, NF, 9)."""
        e = self.estab
        taus = np.atleast_1d(np.asarray(taus, float))
        F = len(taus)
        k = taus * self.fps
        i0 = np.clip(np.floor(k).astype(int), 0, e["n"] - 1)
        i1 = np.clip(i0 + 1, 0, e["n"] - 1)
        u = np.clip(k - i0, 0, 1)
        Qs = giro.mezclar(e["Qs"][i0], e["Qs"][i1], u)
        Rs = giro._q2m(Qs)
        off = (np.linspace(0, 1, NF) - 0.5) * e["lectura"]
        tt = (taus[:, None] + off[None]).ravel()
        Rr = e["orient"].matrices(tt).reshape(F, NF, 3, 3)
        M = np.einsum("fjki,fkl->fjil", Rr, Rs)  # Rrᵀ·Rs
        return M.reshape(F, NF, 9)

    def zoom_en(self, taus):
        if self.estab is None:
            return np.ones(np.shape(np.atleast_1d(taus)))
        return np.interp(np.atleast_1d(taus) * self.fps, np.arange(self.estab["n"]), self.estab["zoom"])

    def _zoom_requerido(self, reg, zmax, idx=None, taus=None):
        n = self.estab["n"]
        if taus is None:
            taus = (np.arange(n) if idx is None else idx) / self.fps
        T = self.tablas(taus)
        F = len(taus)
        u, v = self._bordes(*reg, n=8)
        U = np.tile(u, (F, 1))
        V = np.tile(v, (F, 1))
        fidx = np.repeat(np.arange(F)[:, None], len(u), 1)

        def ok_con(z):
            _, _, ok = self.mapear(U, V, z[:, None], T, fidx)
            return ok.all(1)

        lo, hi = np.ones(F), np.full(F, zmax)
        bien1 = ok_con(lo)
        for _ in range(11):
            mid = (lo + hi) / 2
            ok = ok_con(mid)
            hi = np.where(ok, mid, hi)
            lo = np.where(ok, lo, mid)
        return np.where(bien1, 1.0, hi)

    def zoom_recuadros(self, taus, cx, cy, cw, ch, zmax=3.0, persp=0.0):
        """Zoom extra (>=1) para que cada recuadro (espacio corregido) no muestre bordes negros.
        Con perspectiva, las columnas del recuadro son las del cuadro des-estirado."""
        if self.estab is None and not self.activo:
            return np.ones(len(taus))
        persp = float(persp) if self.lente is not None else 0.0
        taus = np.asarray(taus, float)
        F = len(taus)
        T = self.tablas(taus) if self.estab is not None else None
        zs = self.zoom_en(taus) if self.estab is not None else np.ones(F)
        t = np.linspace(-0.5, 0.5, 7)
        bu = np.r_[t, t, np.full(7, -0.5), np.full(7, 0.5)]
        bv = np.r_[np.full(7, -0.5), np.full(7, 0.5), t, t]
        fidx = np.repeat(np.arange(F)[:, None], len(bu), 1)

        def ok_con(zx):
            if persp > 0:
                cg, wg = self.recuadro_persp(cx, cw / zx, zs, persp)
                U = self.persp_de_remap(cg[:, None] + bu[None] * wg[:, None], zs[:, None], persp)
            else:
                U = cx[:, None] + bu[None] * (cw / zx)[:, None]
            V = cy[:, None] + bv[None] * (ch / zx)[:, None]
            _, _, ok = self.mapear(U, V, zs[:, None], T, fidx if T is not None else None)
            return ok.all(1)

        lo, hi = np.ones(F), np.full(F, zmax)
        bien1 = ok_con(lo)
        if bien1.all():
            return lo
        for _ in range(10):
            mid = (lo + hi) / 2
            ok = ok_con(mid)
            hi = np.where(ok, mid, hi)
            lo = np.where(ok, lo, mid)
        return np.where(bien1, 1.0, hi)

    # ------------------------------------------------------------ grillas densas (torch)
    def estado(self, tau):
        if self.estab is None:
            return 1.0, None
        return float(self.zoom_en([tau])[0]), self.tablas([tau])[0]

    def grilla(self, u0, v0, du, dv, ow, oh, tau, dev, persp=0.0, deform=None):
        """Coordenadas de la fuente (x, y) y máscara para una grilla ow x oh del espacio corregido.
        Con persp > 0 las columnas se toman del cuadro des-estirado a lo ancho (ver arriba).
        deform (ojo.Deformacion): la grilla no es pareja sino la del gran angular vertical, más ancha que el recuadro."""
        import torch
        dt = torch.float32
        z, T = self.estado(tau)
        Tt = torch.tensor(T, device=dev, dtype=dt) if T is not None else None
        if deform is not None:
            xn, yn = deform(ow, oh, dev)
            cu, cv = u0 + du * ow / 2.0, v0 + dv * oh / 2.0
            v = cv + yn * (dv * oh / 2.0)
            if persp > 0 and self.lente is not None:
                # el recuadro ancho (K veces) tiene que entrar entero en el cuadro des-estirado
                cg, wgk = self.recuadro_persp(cu, du * ow * deform.k, z, persp)
                xg = float(cg) + xn * (float(wgk) / deform.k / 2.0)
                u = self.persp_de_remap(xg, z, persp, torch)
            else:
                u = cu + xn * (du * ow / 2.0)
            # medio píxel afuera del cuadro no es un borde: se toma la última fila o columna (si no, queda una línea negra)
            u, v = u.clamp(0, self.Wc - 1), v.clamp(0, self.Hc - 1)
            return self.mapear(u.contiguous(), v.contiguous(), z, Tt)
        v = (v0 + (torch.arange(oh, device=dev, dtype=dt) + 0.5) * dv)[:, None].expand(oh, ow)
        if persp > 0 and self.lente is not None:
            cg, wg = self.recuadro_persp(u0 + du * ow / 2.0, du * ow, z, persp)
            xg = float(cg) + ((torch.arange(ow, device=dev, dtype=dt) + 0.5) / ow - 0.5) * float(wg)
            u = self.persp_de_remap(xg, z, persp, torch)[None].expand(oh, ow)
            return self.mapear(u.contiguous(), v.contiguous(), z, Tt)
        u = (u0 + (torch.arange(ow, device=dev, dtype=dt) + 0.5) * du)[None].expand(oh, ow)
        return self.mapear(u.contiguous(), v.contiguous(), z, Tt)

    def cuadros(self, src, inf, aw, ah, inicio_cuadro=0, cantidad=None, dev="cpu", lado_fuente=None):
        """Generador de cuadros corregidos (BGR uint8, aw x ah) para el análisis, el proxy y las vistas previas."""
        import torch
        import torch.nn.functional as F
        from . import ffm
        k = min(1.0, 1.6 * aw / self.Wc) if lado_fuente is None else min(1.0, lado_fuente / max(self.W, self.H))
        sw, sh = max(2, _par(self.W * k)), max(2, _par(self.H * k))
        inicio = inicio_cuadro / self.fps if inicio_cuadro else None
        fija = self.estab is None
        grid = mask = None
        for j, b in enumerate(ffm.leer(src, sw, sh, "rgb24", inicio=inicio, cuadros=cantidad)):
            f = inicio_cuadro + j
            img = torch.frombuffer(bytearray(b), dtype=torch.uint8).to(dev).view(sh, sw, 3).permute(2, 0, 1)[None].float()
            if grid is None or not fija:
                x, y, ok = self.grilla(0.0, 0.0, self.Wc / aw, self.Hc / ah, aw, ah, f / self.fps, dev)
                grid = torch.stack([(x + 0.5) / self.W * 2 - 1, (y + 0.5) / self.H * 2 - 1], -1)[None]
                mask = ok.float()[None, None]
            out = F.grid_sample(img, grid, mode="bilinear", padding_mode="zeros", align_corners=False) * mask
            yield f, out[0].permute(1, 2, 0).flip(-1).round().clamp(0, 255).to(torch.uint8).cpu().numpy()

    def resumen(self):
        return {"ancho": self.Wc, "alto": self.Hc, "activo": self.activo, "estab": self.estab is not None,
                "fv": round(getattr(self, "fv", 0.0), 2), "estirar": self.estirar,
                "lente": self.lente.resumen() if self.lente is not None else None}


def geo_perspectiva(geo, inf, edicion):
    """(geometría, intensidad) para reencuadrar con perspectiva según la edición.
    Si el análisis conoce el lente, se usa esa geometría. Si el video no tiene corrección (p. ej. ya viene
    estabilizado y sin ojo de pez por Gyroflow), se arma un lente rectilíneo con el campo de visión elegido, que
    deja la imagen igual (el espacio corregido es la fuente) pero permite girar la cámara virtual."""
    pe = (edicion or {}).get("perspectiva") or {}
    activo = pe.get("activo")
    if activo is None:  # automático: sí cuando se conoce el lente (corrección, perfil del video o giroscopio)
        activo = geo is not None and geo.lente is not None
    if not activo:
        return geo, 0.0
    k = float(np.clip(pe.get("intensidad", 1.0), 0.0, 1.0))
    if k <= 0:
        return geo, 0.0
    if geo is not None:
        return geo, (k if geo.lente is not None else 0.0)
    fov = float(np.clip(pe.get("fov", 100.0), 40.0, 150.0))
    clave = (int(inf["ancho"]), int(inf["alto"]), round(fov, 2))
    g = _GEO_RECT.get(clave)
    if g is None:
        le = L.generico(inf["ancho"], inf["alto"], fov, "rectilineo")
        g = Geometria(inf, {"lente": {"fuente": "generico", "generico": "rectilineo", "fov": fov, "intensidad": 1.0,
                                      "ajustar": False}}, le)
        _GEO_RECT.clear()
        _GEO_RECT[clave] = g
    return g, k


_GEO_RECT = {}
