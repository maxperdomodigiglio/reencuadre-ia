"""Arma app/datos/lentes.json.gz a partir de la base de perfiles de lentes de Gyroflow (CC0).

Uso:  git clone --depth 1 https://github.com/gyroflow/lens_profiles
      python herramientas/armar_lentes.py lens_profiles

Cada perfil queda como una lista compacta:
  [marca, modelo, lente, ajuste, ancho, alto, fx, fy, cx, cy, k1, k2, k3, k4, lectura_ms, fps, oficial, estirado_h]
"""
import glob
import gzip
import json
import os
import sys


def num(v, d=None):
    try:
        v = float(v)
        return v if v == v else d
    except Exception:
        return d


def main(carpeta):
    out = []
    vistos = set()
    for f in sorted(glob.glob(os.path.join(carpeta, "**", "*.json"), recursive=True)):
        try:
            if os.path.getsize(f) > 1_000_000:  # un perfil ocupa unos KB: algo mucho más grande no es un perfil
                continue
            with open(f, encoding="utf-8") as fh:
                d = json.load(fh)
        except Exception:
            continue
        if not isinstance(d, dict) or d.get("digital_lens") or d.get("interpolations"):
            continue
        fp = d.get("fisheye_params") or {}
        cm = fp.get("camera_matrix")
        k = fp.get("distortion_coeffs") or []
        cd = d.get("calib_dimension") or {}
        if not cm or len(k) != 4 or not cd.get("w") or not cd.get("h"):
            continue
        fx, fy, cx, cy = num(cm[0][0]), num(cm[1][1]), num(cm[0][2]), num(cm[1][2])
        if not fx or not fy:
            continue
        txt = lambda x: str(x or "").strip()[:60]
        e = [txt(d.get("camera_brand")), txt(d.get("camera_model")), txt(d.get("lens_model")),
             txt(d.get("camera_setting") or d.get("note")), int(cd["w"]), int(cd["h"]),
             round(fx, 3), round(fy, 3), round(cx, 3), round(cy, 3)] + [round(num(x, 0.0), 7) for x in k] + [
            round(num(d.get("frame_readout_time"), 0.0) or 0.0, 4), round(num(d.get("fps"), 0.0) or 0.0, 3),
            1 if d.get("official") else 0, round(num(d.get("input_horizontal_stretch"), 1.0) or 1.0, 4)]
        clave = json.dumps(e[:14])
        if clave in vistos:
            continue
        vistos.add(clave)
        out.append(e)
    dst = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "app", "datos", "lentes.json.gz")
    if not out:
        sys.exit("No se encontró ningún perfil en %s: no se toca %s" % (carpeta, dst))
    tmp = dst + ".tmp"  # se escribe aparte y se reemplaza al final: si se corta, el archivo anterior queda entero
    with gzip.open(tmp, "wt", encoding="utf-8") as fh:
        json.dump({"fuente": "https://github.com/gyroflow/lens_profiles (CC0)", "perfiles": out}, fh,
                  ensure_ascii=False, separators=(",", ":"))
    with gzip.open(tmp, "rt", encoding="utf-8") as fh:
        json.load(fh)  # se comprueba que se lea completo
    os.replace(tmp, dst)
    print(len(out), "perfiles ->", dst, os.path.getsize(dst) // 1024, "KB")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "lens_profiles")
