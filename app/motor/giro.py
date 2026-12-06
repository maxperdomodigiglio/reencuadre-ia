"""Giroscopio: leer los datos, sincronizarlos con el video, calcular la orientación de la cámara y suavizarla.

1. cargar()            lee el giroscopio (y acelerómetro) con telemetry-parser: dentro del MP4 (GoPro, DJI, Insta360,
                       Sony…) o en un archivo aparte (blackbox de Betaflight .bbl/.bfl, .gcsv, .csv…).
2. movimiento_video()  mide cuánto gira la cámara entre cuadros mirando el video (puntos seguidos + Kabsch).
3. sincronizar()       busca el desfase de tiempo, la deriva del reloj, cómo está montado el sensor respecto de la
                       cámara (rotación cualquiera, así sirve con cámaras inclinadas en drones) y el sesgo del giro.
4. Orientacion         integra el giro en el marco de la cámara; el acelerómetro (promediado en segundos) da el
                       "arriba" para nivelar el horizonte.
5. estabilizar()       suavizado en ambos sentidos (sin retraso) con amortiguación en giros rápidos y bloqueo de
                       horizonte con intensidad y ajuste de rollo.
"""
import json
import math
import os

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation as Rot

EXT_GIRO = (".bbl", ".bfl", ".bin", ".csv", ".gcsv", ".txt", ".log", ".mp4", ".mov", ".insv", ".360", ".json")


class Cancelado(Exception):
    pass


# ---------------------------------------------------------------- lectura
def _perfil_en(obj, prof=0):
    """Busca un perfil de lente (dict con fisheye_params) dentro de lo que devuelve telemetry-parser."""
    if prof > 8:
        return None
    if isinstance(obj, str):
        s = obj.strip()
        if s.startswith("{") and "fisheye_params" in s:
            try:
                return _perfil_en(json.loads(s), prof + 1)
            except Exception:
                return None
        return None
    if isinstance(obj, dict):
        if "fisheye_params" in obj and "calib_dimension" in obj:
            return obj
        for k in sorted(obj, key=lambda k: 0 if "Lens" in str(k) else 1):
            r = _perfil_en(obj[k], prof + 1)
            if r:
                return r
    if isinstance(obj, (list, tuple)):
        for v in obj[:8]:
            r = _perfil_en(v, prof + 1)
            if r:
                return r
    return None


def _cuaterniones(tel):
    """Cuaterniones de orientación (DJI O4 Pro, Avata, Osmo… los guardan así en vez del giroscopio crudo)."""
    T, Q = [], []
    for smp in tel or []:
        if not isinstance(smp, dict):
            continue
        for g, m in smp.items():
            if "Quaternion" not in str(g) or not isinstance(m, dict):
                continue
            d = m.get("Data")
            if not isinstance(d, list):
                continue
            for e in d:
                try:
                    v = e["v"]
                    T.append(float(e["t"]))
                    Q.append((float(v["w"]), float(v["x"]), float(v["y"]), float(v["z"])))
                except Exception:
                    pass
    return T, Q


def _imu_de_cuaterniones(T, Q):
    """Orientaciones -> velocidad angular (marco del sensor) + "acelerómetro" sintético con la vertical del cuaternión."""
    t = np.asarray(T, float) / 1000.0
    q = np.asarray(Q, float)
    o = np.argsort(t, kind="stable")
    t, q = t[o], q[o]
    q = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-12)
    sg = np.sign((q[1:] * q[:-1]).sum(1))
    sg[sg == 0] = 1
    q = q * np.cumprod(np.r_[1.0, sg])[:, None]
    cambia = np.r_[True, np.abs(np.diff(q, axis=0)).max(1) > 1e-9]  # DJI repite valores: solo los cambios
    t, q = t[cambia], q[cambia]
    ok = np.r_[True, np.diff(t) > 1e-6]
    t, q = t[ok], q[ok]
    if len(t) < 50:
        raise ValueError("Muy pocos datos de orientación")
    R = _q2m(q)
    dt = np.diff(t)
    w = Rot.from_matrix(np.einsum("nji,njk->nik", R[:-1], R[1:])).as_rotvec() / dt[:, None]
    tm = 0.5 * (t[1:] + t[:-1])
    a = np.einsum("nji,j->ni", R[1:], np.array([0.0, 0.0, 9.80665]))  # vertical del marco del cuaternión
    return tm, w, a


# GoPro (GPMF): modo del lente (VFOV) y estabilización de la cámara (EISE/EISA)
_MODOS_GOPRO = {"W": "Wide", "S": "SuperView", "L": "Linear", "H": "HyperView", "X": "Max SuperView", "N": "Narrow",
                "M": "Medium", "Z": "Linear + Horizon Lock", "B": "Linear + Horizon Leveling"}


def _ajustes_camara(tel):
    """Ajustes que la cámara anota en el archivo y que cambian la corrección: modo del lente y si ya estabilizó."""
    out = {}
    for bloque in (tel or [])[:3]:
        for grupo, tags in bloque.items():
            if not isinstance(tags, dict):
                continue
            for k, v in tags.items():
                k = str(k)
                if k in ("0x56464f56", "VFOV") and isinstance(v, str) and v.strip():
                    out["lente_modo"] = _MODOS_GOPRO.get(v.strip(), v.strip())
                elif k in ("0x45495345", "EISE") and isinstance(v, str):
                    out["eis"] = v.strip().upper() == "Y"
                elif k in ("0x45495341", "EISA") and isinstance(v, str):
                    out["eis_modo"] = v.strip()
    if out.get("eis") is False or str(out.get("eis_modo", "")).upper() in ("N/A", "OFF", "NO"):
        out["eis"] = False
    return out


def cargar(ruta, exigir=True):
    """Lee giroscopio/acelerómetro (o cuaterniones de orientación) y el perfil de lente que trae el archivo.
    Devuelve dict con t (s), giro (rad/s), accl (m/s² o None), perfil y datos de la cámara.
    Con exigir=False, si no hay movimiento devuelve igual el perfil de lente (t = None)."""
    import telemetry_parser as tp
    p = tp.Parser(ruta)
    t, g, a = [], [], []
    try:
        imu = p.normalized_imu()
    except Exception:
        imu = []
    for s in imu or []:
        gy = s.get("gyro")
        if gy is None or s.get("timestamp_ms") is None:
            continue
        t.append(float(s["timestamp_ms"]) / 1000.0)
        g.append([float(x) for x in gy])
        ac = s.get("accl")
        a.append([float(x) for x in ac] if ac is not None else [np.nan] * 3)
    tel = None
    try:
        tel = p.telemetry()
    except Exception:
        pass
    perfil = _perfil_en(tel[:5] if tel else None)
    ajustes = _ajustes_camara(tel)
    fuente = "giroscopio"
    if len(t) >= 50:
        t = np.asarray(t)
        g = np.radians(np.asarray(g))
        a = np.asarray(a)
    else:
        T, Q = _cuaterniones(tel)
        if len(T) >= 50:
            t, g, a = _imu_de_cuaterniones(T, Q)
            fuente = "cuaterniones"
        else:
            if exigir:
                raise ValueError("No encontré datos de giroscopio en el archivo")
            return {"t": None, "giro": None, "accl": None, "camara": p.camera or "", "modelo": p.model or "",
                    "perfil": perfil, "tasa": 0, "duracion": 0, "fuente": None, "ajustes": ajustes}
    o = np.argsort(t, kind="stable")
    t, g, a = t[o], g[o], a[o]
    keep = np.r_[True, np.diff(t) > 1e-7]
    t, g, a = t[keep], g[keep], a[keep]
    ok_a = np.all(np.isfinite(a), 1)
    if ok_a.sum() > 20:
        for i in range(3):
            a[:, i] = np.interp(t, t[ok_a], a[ok_a, i])
    else:
        a = None
    dur = float(t[-1] - t[0])
    tasa = (len(t) - 1) / max(dur, 1e-6)
    return {"t": t, "giro": g, "accl": a, "camara": p.camera or "", "modelo": p.model or "", "perfil": perfil,
            "tasa": round(tasa, 1), "duracion": round(dur, 2), "fuente": fuente, "ajustes": ajustes}


def guardar(datos, carpeta):
    np.savez_compressed(os.path.join(carpeta, "giro.npz"), t=datos["t"], giro=datos["giro"],
                        accl=datos["accl"] if datos["accl"] is not None else np.zeros((0, 3)))
    meta = {k: datos[k] for k in ("camara", "modelo", "perfil", "tasa", "duracion", "archivo", "interno", "fuente")
            if k in datos}
    with open(os.path.join(carpeta, "giro.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False)


def leer_guardado(carpeta):
    f = os.path.join(carpeta, "giro.npz")
    if not os.path.exists(f):
        return None
    z = np.load(f)
    with open(os.path.join(carpeta, "giro.json"), encoding="utf-8") as fh:
        meta = json.load(fh)
    d = dict(meta)
    d["t"], d["giro"] = z["t"], z["giro"]
    d["accl"] = z["accl"] if len(z["accl"]) else None
    return d


# ---------------------------------------------------------------- rotación entre dos juegos de rayos
def kabsch(A, B, w=None, reflexion=False):
    """R que minimiza Σ w‖R a − b‖² (con reflexion=True se permite det −1)."""
    if w is None:
        w = np.ones(len(A))
    Hm = (A * w[:, None]).T @ B
    U, _, Vt = np.linalg.svd(Hm)
    D = np.eye(3)
    if not reflexion and np.linalg.det(Vt.T @ U.T) < 0:
        D[2, 2] = -1
    return Vt.T @ D @ U.T


def kabsch_robusto(A, B, w, reflexion=False, iters=5):
    """Kabsch con pesos que bajan para los cuadros que no encajan (paralaje al volar cerca del piso, desenfoque)."""
    R = kabsch(A, B, w, reflexion)
    for _ in range(iters):
        r = np.linalg.norm(A @ R.T - B, axis=1)
        c = 2.0 * max(float(np.median(r[w > 0])) if (w > 0).any() else 1.0, 1e-6)
        R = kabsch(A, B, w / (1.0 + (r / c) ** 2), reflexion)
    return R


def permutacion_cercana(M):
    """Matriz de ejes (permutación con signos) más cercana a M y el ángulo entre ambas (grados)."""
    import itertools
    best = None
    for perm in itertools.permutations(range(3)):
        for sg in itertools.product((1.0, -1.0), repeat=3):
            P = np.zeros((3, 3))
            for i, j in enumerate(perm):
                P[i, j] = sg[i]
            if np.sign(np.linalg.det(P)) != np.sign(np.linalg.det(M)):
                continue
            X = P.T @ M
            if np.linalg.det(X) < 0:
                continue
            ang = math.degrees(np.linalg.norm(Rot.from_matrix(X).as_rotvec()))
            if best is None or ang < best[1]:
                best = (P, ang)
    return best


def rotacion_ransac(b0, b1, umbral, iters=64, rng=None):
    """Rotación pura M con b1 ≈ M·b0 robusta a puntos que no siguen la rotación (paralaje, objetos que se mueven)."""
    n = len(b0)
    if n < 8:
        return None, 0.0
    rng = rng or np.random.default_rng(0)
    idx = rng.integers(0, n, size=(iters, 3))
    A, B = b0[idx], b1[idx]
    Hm = np.einsum("kni,knj->kij", A, B)
    U, _, Vt = np.linalg.svd(Hm)
    V = np.transpose(Vt, (0, 2, 1))
    d = np.sign(np.linalg.det(V @ np.transpose(U, (0, 2, 1))))
    d[d == 0] = 1
    D = np.tile(np.eye(3), (iters, 1, 1))
    D[:, 2, 2] = d
    Rs = V @ D @ np.transpose(U, (0, 2, 1))
    err = np.linalg.norm(np.einsum("kij,nj->kni", Rs, b0) - b1[None], axis=2)
    cnt = (err < umbral).sum(1)
    k = int(np.argmax(cnt))
    inl = err[k] < umbral
    if inl.sum() < 6:
        return None, 0.0
    R = kabsch(b0[inl], b1[inl])
    inl = np.linalg.norm(b0 @ R.T - b1, axis=1) < umbral
    if inl.sum() >= 6:
        R = kabsch(b0[inl], b1[inl])
    return R, float(inl.mean())


def movimiento_video(src, inf, lente, progreso, cancel, max_cuadros=15000):
    """Velocidad angular de la cámara vista en el video (rad/s, marco de la cámara) entre cuadros consecutivos."""
    import cv2
    from . import ffm
    W, H = inf["ancho"], inf["alto"]
    s = 640.0 / max(W, H)
    aw, ah = int(round(W * s / 2)) * 2, int(round(H * s / 2)) * 2
    sx, sy = W / aw, H / ah
    fps = inf["fps"]
    n = int(inf["cuadros"])
    paso = 1 if fps <= 65 else 2
    salto = max(1, int(math.ceil(n / paso / max_cuadros)))  # videos muy largos: se mide de a tramos
    umbral = 2.2 * sx / max(lente.fx, 1.0)
    rng = np.random.default_rng(1)
    prev, ip = None, -1
    T0, T1, OM, PE = [], [], [], []
    for i, b in enumerate(ffm.leer(src, aw, ah, "gray")):
        if i % paso:
            continue
        f = np.frombuffer(b, np.uint8).reshape(ah, aw)
        usar = ((i // paso) // 40) % salto == 0
        if prev is not None and usar and ip == i - paso:
            p0 = cv2.goodFeaturesToTrack(prev, 350, 0.008, 8, blockSize=7)
            if p0 is not None and len(p0) >= 12:
                p1, st, _ = cv2.calcOpticalFlowPyrLK(prev, f, p0, None, winSize=(21, 21), maxLevel=4)
                pb, st2, _ = cv2.calcOpticalFlowPyrLK(f, prev, p1, None, winSize=(21, 21), maxLevel=4)
                ok = (st[:, 0] == 1) & (st2[:, 0] == 1) & (np.linalg.norm((p0 - pb)[:, 0], axis=1) < 0.8)
                if ok.sum() >= 12:
                    a0, a1 = p0[ok, 0].astype(float), p1[ok, 0].astype(float)
                    r0 = lente.a_rayos(a0[:, 0] * sx, a0[:, 1] * sy)
                    r1 = lente.a_rayos(a1[:, 0] * sx, a1[:, 1] * sy)
                    M, frac = rotacion_ransac(r0, r1, umbral, rng=rng)
                    if M is not None:
                        dt = paso / fps
                        OM.append(Rot.from_matrix(M.T).as_rotvec() / dt)
                        T0.append((i - paso) / fps)
                        T1.append(i / fps)
                        PE.append(frac * min(1.0, ok.sum() / 60.0))
        prev, ip = (f if usar or prev is None else f), i
        if i % 120 == 0:
            if cancel.is_set():
                raise Cancelado()
            progreso(min(0.85, 0.85 * i / max(1, n)), "Midiendo el movimiento del video… %d/%d" % (i, n))
    if len(OM) < 20:
        raise ValueError("No pude medir el movimiento en el video (muy pocos detalles para seguir)")
    return {"t0": np.array(T0), "t1": np.array(T1), "w": np.array(OM), "peso": np.array(PE)}


# ---------------------------------------------------------------- sincronización
class _Integral:
    def __init__(self, t, g):
        self.t = t
        dt = np.diff(t)
        self.C = np.vstack([np.zeros((1, 3)), np.cumsum((g[1:] + g[:-1]) * 0.5 * dt[:, None], axis=0)])
        self.t0, self.t1 = t[0], t[-1]

    def media(self, a, b):
        ca = np.stack([np.interp(a, self.t, self.C[:, i]) for i in range(3)], -1)
        cb = np.stack([np.interp(b, self.t, self.C[:, i]) for i in range(3)], -1)
        ok = (a >= self.t0) & (b <= self.t1)
        return (cb - ca) / np.maximum(b - a, 1e-9)[:, None], ok


def _pesos(mov):
    m = np.linalg.norm(mov["w"], axis=1)
    return mov["peso"] * np.clip(m / 0.35, 0, 1) * (m < 9.0)


def _ajuste(ig, mov, off, der=0.0, M=None, bias=None, robusto=False):
    a = mov["t0"] + off + der * mov["t0"]
    b = mov["t1"] + off + der * mov["t1"]
    gm, ok = ig.media(a, b)
    if bias is not None:
        gm = gm - bias
    w = _pesos(mov) * ok
    if w.sum() < 1e-6 or ok.sum() < 15:
        return None
    wv = mov["w"]
    if M is None:
        k = kabsch_robusto if robusto else kabsch
        cands = [k(gm, wv, w), k(gm, wv, w, reflexion=True)]
    else:
        cands = [M]
    best = None
    sst = float((w[:, None] * (wv - (w[:, None] * wv).sum(0) / w.sum()) ** 2).sum())
    for Mc in cands:
        sse = float((w[:, None] * (wv - gm @ Mc.T) ** 2).sum())
        r = (sse / max(sst, 1e-12), Mc)
        if best is None or r[0] < best[0]:
            best = r
    return {"res": best[0], "M": best[1], "gm": gm, "w": w}


def _correlar_magnitudes(ig, mov, rango):
    """Desfase aproximado comparando |ω| del video y del giroscopio (no depende de cómo esté montado)."""
    fs = 50.0
    tv0, tv1 = mov["t0"][0], mov["t1"][-1]
    tm = 0.5 * (mov["t0"] + mov["t1"])
    mv = np.linalg.norm(mov["w"], axis=1)
    gv = np.arange(tv0, tv1, 1 / fs)
    sv = np.interp(gv, tm, mv)
    wv = np.interp(gv, tm, mov["peso"])
    lo, hi = rango
    t_g = np.arange(ig.t0 - (tv1 - tv0), ig.t1 + 1 / fs, 1 / fs)
    a = t_g
    b = t_g + 1 / fs
    gm, ok = ig.media(a, b)
    sg = np.linalg.norm(gm, axis=1) * ok
    sv = (sv - sv.mean()) * wv
    from scipy.signal import fftconvolve
    num = fftconvolve(sg, sv[::-1], mode="valid")
    e_g = fftconvolve(sg ** 2, np.ones(len(sv)), mode="valid")
    s_g = fftconvolve(sg, np.ones(len(sv)), mode="valid")
    var_g = np.maximum(e_g - s_g ** 2 / len(sv), 1e-9)
    ncc = num / np.sqrt(var_g * max(float((sv ** 2).sum()), 1e-9))
    offs = t_g[:len(ncc)] - tv0
    sel = (offs >= lo) & (offs <= hi)
    if not sel.any():
        return []
    ncc = np.where(sel, ncc, -np.inf)
    out = []
    for _ in range(5):
        k = int(np.argmax(ncc))
        if not np.isfinite(ncc[k]):
            break
        out.append(float(offs[k]))
        ncc[max(0, k - int(fs)):k + int(fs)] = -np.inf
    return out


def _filtrar_tramos(ig, mov, off, largo=5.0, umbral=0.6):
    """Deja solo los tramos donde el movimiento del video y el del sensor se parecen (afuera: despegues con el
    dron en el piso, paralaje fuerte, desenfoque). Si quedan muy pocos, no filtra."""
    mv = np.linalg.norm(mov["w"], axis=1)
    gm, ok = ig.media(mov["t0"] + off, mov["t1"] + off)
    mg = np.linalg.norm(gm, axis=1)
    keep = np.zeros(len(mv), bool)
    t0 = mov["t0"]
    for a in np.arange(t0[0], t0[-1] + 1e-9, largo):
        sel = (t0 >= a) & (t0 < a + largo) & ok
        if sel.sum() < 20 or np.std(mg[sel]) < math.radians(3):
            continue
        c = np.corrcoef(mv[sel], mg[sel])[0, 1]
        if np.isfinite(c) and c > umbral:
            keep[sel] = True
    if keep.sum() < 0.2 * len(mv) or keep.sum() < 60:
        return mov, 1.0
    out = dict(mov)
    out["peso"] = mov["peso"] * keep
    return out, float(keep.mean())


def sincronizar(imu, mov, interno=True, progreso=None):
    """Desfase (s), deriva, matriz de montaje M (ω_cámara = M·(ω_giro − sesgo)), sesgo y calidad."""
    ig = _Integral(imu["t"], imu["giro"])
    dur_v = mov["t1"][-1] - mov["t0"][0]
    if interno:
        rango = (-1.5, 1.5)
        cands = list(np.arange(-1.5, 1.5001, 0.01))
        mags = []
        mv = np.linalg.norm(mov["w"], axis=1)
        wv = _pesos(mov)
        for o in cands:
            gm, ok = ig.media(mov["t0"] + o, mov["t1"] + o)
            mg = np.linalg.norm(gm, axis=1)
            w = wv * ok
            if w.sum() < 1e-6:
                mags.append(-1)
                continue
            mx, my = (w * mv).sum() / w.sum(), (w * mg).sum() / w.sum()
            c = (w * (mv - mx) * (mg - my)).sum() / math.sqrt(max((w * (mv - mx) ** 2).sum() * (w * (mg - my) ** 2).sum(), 1e-12))
            mags.append(c)
        mags = np.array(mags)
        orden = np.argsort(-mags)
        semillas = []
        for k in orden:
            if all(abs(cands[k] - s) > 0.15 for s in semillas):
                semillas.append(float(cands[k]))
            if len(semillas) >= 4:
                break
    else:
        rango = (imu["t"][0] - mov["t1"][-1] - 5, imu["t"][-1] - mov["t0"][0] + 5)
        semillas = _correlar_magnitudes(ig, mov, rango)
        if not semillas:
            raise ValueError("El archivo de giroscopio no se superpone con el video")
    if progreso:
        progreso(0.9, "Ajustando la sincronización…")
    mejor = None
    for s0 in semillas:
        r = None
        for o in np.arange(s0 - 0.06, s0 + 0.0601, 0.005):
            x = _ajuste(ig, mov, o)
            if x and (r is None or x["res"] < r[1]["res"]):
                r = (o, x)
        if r and (mejor is None or r[1]["res"] < mejor[1]["res"]):
            mejor = r
    if mejor is None:
        raise ValueError("No pude sincronizar el giroscopio con el video")
    off, x = mejor
    mov_todo = mov
    mov, usado = _filtrar_tramos(ig, mov_todo, off)
    if usado < 1.0:
        mejor2 = None
        for o in np.arange(off - 0.06, off + 0.0601, 0.0025):
            z = _ajuste(ig, mov, o)
            if z and (mejor2 is None or z["res"] < mejor2[1]["res"]):
                mejor2 = (o, z)
        if mejor2:
            off, x = mejor2
    xr = _ajuste(ig, mov, off, robusto=True)
    M = xr["M"] if xr else x["M"]
    # el sensor de la propia cámara está alineado con ella: se fijan los ejes exactos si el ajuste anda cerca
    fijo = False
    if interno:
        P, ang = permutacion_cercana(M)
        if ang < 25:
            M, fijo = P, True
    bias = np.zeros(3)
    for _ in range(3):
        best = None
        for o in np.arange(off - 0.01, off + 0.01001, 0.0005):
            y = _ajuste(ig, mov, o, M=M, bias=bias)
            if y and (best is None or y["res"] < best[1]["res"]):
                best = (o, y)
        off, y = best
        w = y["w"]
        resid = y["gm"] - mov["w"] @ M  # (ω_giro − sesgo) − Mᵀω_video
        bias = bias + (w[:, None] * resid).sum(0) / max(w.sum(), 1e-9) * 0.9
        if not fijo:
            z = _ajuste(ig, mov, off, bias=bias, robusto=True)
            if z:
                M = z["M"]
    # deriva del reloj (archivos aparte, videos largos)
    der = 0.0
    if dur_v > 30:
        cen, offs, pes = [], [], []
        t_ini = mov["t0"][0]
        for a in np.arange(t_ini, mov["t1"][-1] - 6, 10.0):
            sel = (mov["t0"] >= a) & (mov["t1"] < a + 10)
            if sel.sum() < 60:
                continue
            sub = {k: v[sel] for k, v in mov.items()}
            if _pesos(sub).sum() < 15:
                continue
            best = None
            for o in np.arange(off - 0.05, off + 0.0501, 0.001):
                y = _ajuste(ig, sub, o, M=M, bias=bias)
                if y and (best is None or y["res"] < best[1]):
                    best = (o, y["res"])
            if best and best[1] < 0.5:
                cen.append(a + 5)
                offs.append(best[0])
                pes.append(1 - best[1])
        if len(cen) >= 3:
            A = np.vstack([np.ones(len(cen)), cen]).T
            sol, *_ = np.linalg.lstsq(A * np.array(pes)[:, None], np.array(offs) * pes, rcond=None)
            if abs(sol[1]) < 0.005:
                der = float(sol[1])
                off = float(sol[0])
    fin = _ajuste(ig, mov, off, der, M=M, bias=bias)
    r2 = 1 - fin["res"] if fin else 0.0
    calidad = "buena" if r2 > 0.8 else ("regular" if r2 > 0.5 else "mala")
    return {"offset": round(float(off), 5), "deriva": der, "M": M.tolist(), "sesgo": bias.tolist(),
            "r2": round(float(r2), 3), "calidad": calidad, "n": int(len(mov["w"])), "ejes_fijos": fijo,
            "tramos_usados": round(usado, 2)}


# ---------------------------------------------------------------- orientación
def _qmul(a, b):
    """Producto de cuaterniones [w, x, y, z] (arrays (..., 4))."""
    aw, ax, ay, az = np.moveaxis(a, -1, 0)
    bw, bx, by, bz = np.moveaxis(b, -1, 0)
    return np.stack([aw * bw - ax * bx - ay * by - az * bz, aw * bx + ax * bw + ay * bz - az * by,
                     aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw], -1)


def _q2m(q):
    """[w,x,y,z] -> matrices de rotación."""
    return Rot.from_quat(np.concatenate([q[..., 1:], q[..., :1]], -1)).as_matrix()


def _m2q(m):
    x = Rot.from_matrix(m).as_quat()
    return np.concatenate([x[..., 3:], x[..., :3]], -1)


def _slerp(a, b, u):
    d = float(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
    if d < 0:
        b = -b
        d = -d
    if d > 0.9995:
        r = a + u * (b - a)
        return r / np.linalg.norm(r)
    th = math.acos(d)
    s = math.sin(th)
    return (math.sin((1 - u) * th) / s) * a + (math.sin(u * th) / s) * b


def _slerp_v(a, b, u):
    """slerp vectorizado (arrays (n,4), u (n,))."""
    d = (a * b).sum(-1)
    b = np.where(d[:, None] < 0, -b, b)
    d = np.abs(d)
    th = np.arccos(np.clip(d, -1, 1))
    s = np.sin(th)
    lin = s < 1e-4
    wa = np.where(lin, 1 - u, np.sin((1 - u) * th) / np.where(lin, 1, s))
    wb = np.where(lin, u, np.sin(u * th) / np.where(lin, 1, s))
    r = wa[:, None] * a + wb[:, None] * b
    return r / np.linalg.norm(r, axis=1, keepdims=True)


class Orientacion:
    """Orientación de la cámara (cámara → mundo, con Z del mundo = arriba) en cualquier tiempo del video."""

    def __init__(self, imu, sinc):
        M = np.array(sinc["M"])
        bias = np.array(sinc.get("sesgo", [0, 0, 0]))
        off, der = float(sinc["offset"]), float(sinc.get("deriva", 0.0))
        t = (imu["t"] - off) / (1.0 + der)  # tiempo del video
        w = (imu["giro"] - bias) @ M.T
        # a lo sumo ~2 kHz para integrar
        dtm = np.median(np.diff(t))
        k = max(1, int(round((1 / 2000.0) / max(dtm, 1e-6))))
        if k > 1:
            nn = (len(t) // k) * k
            t = t[:nn].reshape(-1, k).mean(1)
            w = w[:nn].reshape(-1, k, 3).mean(1)
        n = len(t)
        q = np.empty((n, 4))
        qw, qx, qy, qz = 1.0, 0.0, 0.0, 0.0
        q[0] = (qw, qx, qy, qz)
        wl = w.tolist()
        tl = t.tolist()
        for i in range(n - 1):
            dt = tl[i + 1] - tl[i]
            a, b = wl[i], wl[i + 1]
            ox, oy, oz = (a[0] + b[0]) * 0.5 * dt, (a[1] + b[1]) * 0.5 * dt, (a[2] + b[2]) * 0.5 * dt
            ang = math.sqrt(ox * ox + oy * oy + oz * oz)
            if ang > 1e-12:
                s = math.sin(ang * 0.5) / ang
                dw, dx, dy, dz = math.cos(ang * 0.5), ox * s, oy * s, oz * s
                qw, qx, qy, qz = (qw * dw - qx * dx - qy * dy - qz * dz, qw * dx + qx * dw + qy * dz - qz * dy,
                                  qw * dy - qx * dz + qy * dw + qz * dx, qw * dz + qx * dy - qy * dx + qz * dw)
                nq = math.sqrt(qw * qw + qx * qx + qy * qy + qz * qz)
                qw, qx, qy, qz = qw / nq, qx / nq, qy / nq, qz / nq
            q[i + 1] = (qw, qx, qy, qz)
        R0 = _q2m(q)
        # "arriba": acelerómetro (fuerza específica = −gravedad) promediado; sin acelerómetro, el promedio de la imagen
        arriba_img = R0 @ np.array([0.0, -1.0, 0.0])
        self.con_accl = False
        if imu.get("accl") is not None:
            a = imu["accl"] @ M.T
            ta = (imu["t"] - off) / (1.0 + der)
            a = np.stack([np.interp(t, ta, a[:, i]) for i in range(3)], -1)
            nrm = np.linalg.norm(a, axis=1)
            okm = (nrm > 2) & (nrm < 30)
            if okm.sum() > 50:
                signo = -1.0 if np.mean(a[okm, 1] / nrm[okm]) > 0 else 1.0  # la cámara suele estar derecha
                f = (R0 @ (signo * a)[..., None])[..., 0]
                f = f / np.maximum(np.linalg.norm(f, axis=1, keepdims=True), 1e-9)
                f[~okm] = np.nan
                for i in range(3):
                    v = f[:, i]
                    good = np.isfinite(v)
                    f[:, i] = np.interp(np.arange(n), np.where(good)[0], v[good])
                fs = 1.0 / max(np.median(np.diff(t)), 1e-6)
                up = gaussian_filter1d(f, 2.5 * fs, axis=0, mode="nearest")
                self.con_accl = True
        if not self.con_accl:
            up = np.tile(arriba_img.mean(0), (n, 1))
        up = up / np.maximum(np.linalg.norm(up, axis=1, keepdims=True), 1e-9)
        # rotación mínima que lleva "arriba" a +Z (cambia lento, no afecta la estabilización)
        z = np.array([0.0, 0.0, 1.0])
        ax = np.cross(up, z)
        s = np.linalg.norm(ax, axis=1)
        c = up @ z
        ang = np.arctan2(s, c)
        rv = ax / np.maximum(s, 1e-12)[:, None] * ang[:, None]
        C = Rot.from_rotvec(rv).as_matrix()
        self.t = t
        self.q = _m2q(C @ R0)
        for i in range(1, n):
            if (self.q[i] * self.q[i - 1]).sum() < 0:
                self.q[i] = -self.q[i]

    def quats(self, tau):
        tau = np.atleast_1d(np.asarray(tau, float))
        i = np.clip(np.searchsorted(self.t, tau) - 1, 0, len(self.t) - 2)
        u = np.clip((tau - self.t[i]) / np.maximum(self.t[i + 1] - self.t[i], 1e-9), 0, 1)
        return _slerp_v(self.q[i], self.q[i + 1], u)

    def matrices(self, tau):
        return _q2m(self.quats(tau))


# ---------------------------------------------------------------- suavizado y horizonte
DEF_ESTAB = {"suavizado": 0.8, "amortiguar": 0.6, "horizonte": 0.0, "rollo": 0.0, "zoom": "auto", "zoom_max": 1.6,
             "zoom_suave": 1.0, "lectura_ms": None}


def suavizar(Q, fps, tau, amortiguar):
    """Suavizado ida y vuelta (sin retraso). En giros rápidos se suaviza menos para no perder la escena."""
    n = len(Q)
    Q = Q.copy()
    for i in range(1, n):
        if (Q[i] * Q[i - 1]).sum() < 0:
            Q[i] = -Q[i]
    if n < 3 or tau <= 0.01:
        return Q
    d = np.abs((Q[1:] * Q[:-1]).sum(1))
    vel = np.r_[0.0, 2 * np.arccos(np.clip(d, -1, 1)) * fps]
    vel = gaussian_filter1d(vel, max(1.0, 0.15 * fps), mode="nearest")
    w0 = math.radians(120.0)
    taus = tau / (1.0 + 3.0 * amortiguar * (vel / w0) ** 2)
    alfa = 1.0 - np.exp(-1.0 / (fps * np.maximum(taus, 1e-3)))
    f = np.empty_like(Q)
    f[0] = Q[0]
    for i in range(1, n):
        f[i] = _slerp(f[i - 1], Q[i], float(alfa[i]))
    b = np.empty_like(Q)
    b[-1] = f[-1]
    for i in range(n - 2, -1, -1):
        b[i] = _slerp(b[i + 1], f[i], float(alfa[i]))
    return b


def nivelar(Rs, cantidad, rollo_grados):
    """Gira cada cuadro sobre el eje óptico para dejar el horizonte derecho (cantidad 0..1) + ajuste fijo de rollo."""
    if cantidad <= 0 and abs(rollo_grados) < 1e-6:
        return Rs
    up = np.array([0.0, 0.0, 1.0])
    u = np.einsum("nji,j->ni", Rs, up)  # arriba en el marco de la cámara virtual
    g = np.arctan2(u[:, 0], -u[:, 1])
    fade = np.clip((0.95 - np.abs(u[:, 2])) / 0.15, 0, 1)
    gam = np.unwrap(g) * cantidad * fade + math.radians(rollo_grados)
    c, s = np.cos(gam), np.sin(gam)
    Rz = np.zeros((len(Rs), 3, 3))
    Rz[:, 0, 0], Rz[:, 0, 1], Rz[:, 1, 0], Rz[:, 1, 1], Rz[:, 2, 2] = c, -s, s, c, 1
    return Rs @ Rz


def mezclar(Qa, Qb, u):
    """Por cuadro: slerp(Qa, Qb, u)."""
    return _slerp_v(Qa, Qb, np.clip(u, 0, 1))


def angulos(Rs, Rref=None):
    """Ángulos (grados) aproximados cabeceo / guiñada / rollo de cada cuadro respecto del primero (para el gráfico)."""
    R0 = Rs[0] if Rref is None else Rref
    rel = np.einsum("ij,njk->nik", R0.T, Rs)
    rv = Rot.from_matrix(rel).as_rotvec()
    return np.degrees(rv)
