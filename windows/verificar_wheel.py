"""Comprueba un wheel de PyTorch bajado con curl contra la huella SHA-256 que publica el índice de
download.pytorch.org (el mismo dato que usan pip y uv para verificar).

Uso: python verificar_wheel.py ARCHIVO.whl URL_DEL_WHEEL
Sale con 0 si la huella coincide, o si no se pudo leer el índice (eso no frena la instalación: el archivo ya pasó la
prueba de zip completo). Sale con 1 si la huella no coincide."""
import hashlib
import re
import sys
import urllib.parse
import urllib.request


def main():
    archivo, url = sys.argv[1], sys.argv[2]
    base, nombre = url.rsplit("/", 1)
    paquete = urllib.parse.unquote(nombre).split("-")[0]
    indice = "%s/%s/" % (base, paquete)
    try:
        req = urllib.request.Request(indice, headers={"User-Agent": "Retimorph"})
        html = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
    except Exception as e:
        print("  (no se pudo leer el indice de PyTorch para comprobar la huella: %s)" % e)
        return 0
    m = None
    for n in (nombre, urllib.parse.unquote(nombre), urllib.parse.quote(urllib.parse.unquote(nombre))):
        m = re.search(re.escape(n) + r"#sha256=([0-9a-fA-F]{64})", html)
        if m:
            break
    if not m:
        print("  (el indice de PyTorch no publica la huella de %s)" % urllib.parse.unquote(nombre))
        return 0
    h = hashlib.sha256()
    with open(archivo, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""):
            h.update(b)
    if h.hexdigest().lower() == m.group(1).lower():
        print("  Huella SHA-256 verificada: %s" % urllib.parse.unquote(nombre))
        return 0
    print("  La huella SHA-256 de %s no coincide con la publicada" % urllib.parse.unquote(nombre))
    return 1


if __name__ == "__main__":
    sys.exit(main())
