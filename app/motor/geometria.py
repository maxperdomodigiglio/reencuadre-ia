"""Geometría de la corrección: de un píxel del cuadro corregido a un punto de la fuente, en un solo paso.

Espacio corregido (C, Wc x Hc) ──estirado 4:3→16:9──> espacio de la cámara virtual (R, W x H)
  ──zoom de estabilización──> rayo de la cámara virtual (lente corregido con intensidad s)
  ──rotación de estabilización (por fila: rolling shutter)──> rayo de la cámara real ──lente real──> píxel de la fuente

Las mismas fórmulas corren con numpy (planear zoom, validar recuadros) y con torch (render, análisis).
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
            rg = np.linspace(0, self.v_rmax, L.N_TABLA)
            self.v_inv = np.interp(rg, rho, tg)
            self._vt = {}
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
        xp = _xp(u)
        X, Y, ex = self._rayo_virtual(u, v, z)
        if ex is None:  # solo estirado
            x = X + self.W / 2.0
            y = Y + self.H / 2.0
            return x, y, (x >= 0) & (x <= self.W - 1) & (y >= 0) & (y <= self.H - 1)
        Z, dentro = ex
        if tabla is not None:
            nf = tabla.shape[-2]
            mid = xp.full_like(u, 0.5) if es_torch(u) else np.full(np.shape(u), 0.5)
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

    def zoom_recuadros(self, taus, cx, cy, cw, ch, zmax=3.0):
        """Zoom extra (>=1) para que cada recuadro (espacio corregido) no muestre bordes negros."""
        if self.estab is None and not self.activo:
            return np.ones(len(taus))
        taus = np.asarray(taus, float)
        F = len(taus)
        T = self.tablas(taus) if self.estab is not None else None
        zs = self.zoom_en(taus) if self.estab is not None else np.ones(F)
        t = np.linspace(-0.5, 0.5, 7)
        bu = np.r_[t, t, np.full(7, -0.5), np.full(7, 0.5)]
        bv = np.r_[np.full(7, -0.5), np.full(7, 0.5), t, t]
        fidx = np.repeat(np.arange(F)[:, None], len(bu), 1)

        def ok_con(zx):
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

    def grilla(self, u0, v0, du, dv, ow, oh, tau, dev):
        """Coordenadas de la fuente (x, y) y máscara para una grilla ow x oh del espacio corregido."""
        import torch
        dt = torch.float32
        u = (u0 + (torch.arange(ow, device=dev, dtype=dt) + 0.5) * du)[None].expand(oh, ow)
        v = (v0 + (torch.arange(oh, device=dev, dtype=dt) + 0.5) * dv)[:, None].expand(oh, ow)
        z, T = self.estado(tau)
        Tt = torch.tensor(T, device=dev, dtype=dt) if T is not None else None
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
