"""Arma version.json para la página de descargas (lo lee el botón Actualizar de la app).

Uso: python herramientas/version_json.py <versión> <carpeta del repo de descargas> notas.json
notas.json: {"es": ["…", …], "en": ["…", …]}
Calcula la huella SHA-256 de Retimorph-Windows.exe y Retimorph-Mac.zip que ya estén en esa carpeta.
"""
import hashlib
import json
import os
import sys
import time

BASE = "https://maxperdomodigiglio.github.io/reencuadre-ia-descargas/"


def huella(f):
    h = hashlib.sha256()
    with open(f, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def main():
    ver, carpeta, notas = sys.argv[1], sys.argv[2], sys.argv[3]
    with open(notas, encoding="utf-8") as fh:
        n = json.load(fh)
    out = {"version": ver, "fecha": time.strftime("%Y-%m-%d"), "notas": n, "pagina": BASE}
    for clave, archivo in (("windows", "Retimorph-Windows.exe"), ("mac", "Retimorph-Mac.zip")):
        f = os.path.join(carpeta, archivo)
        out[clave] = {"url": BASE + archivo, "sha256": huella(f), "bytes": os.path.getsize(f)}
    with open(os.path.join(carpeta, "version.json"), "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)
    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
