#!/bin/bash
# Retimorph para Mac — instala o repara los componentes: uv, Python 3.11, PyTorch (con la GPU del chip Apple),
# las dependencias y los modelos. Lo abre la app sola la primera vez o cuando cambian las dependencias.
RAIZ="$HOME/Library/Application Support/Reencuadre IA"
cd "$RAIZ" || exit 1
mkdir -p bin logs cache
export UV_CACHE_DIR="$RAIZ/cache/uv"
export UV_PYTHON_INSTALL_DIR="$RAIZ/python"
export UV_HTTP_TIMEOUT=1800
export UV_CONCURRENT_DOWNLOADS=4
export PYTHONUTF8=1
UV="$RAIZ/bin/uv"
PY="$RAIZ/env/bin/python"
LOG="$RAIZ/logs/instalacion.txt"
echo "==== $(date)" >> "$LOG"
clear
printf '\n  Retimorph: instalando los componentes (Python, PyTorch y los modelos).\n'
printf '  La primera vez baja unos 1,5 GB y puede tardar entre 5 y 15 minutos.\n'
printf '  No cierres esta ventana: cuando termina, la app se abre sola.\n\n'

falla() {
  echo "error: $1" >> "$LOG"
  printf '\n  Hubo un error (%s). Revisá la conexión a internet y volvé a abrir la app:\n' "$1"
  printf '  sigue desde donde quedó.\n\n  Apretá Enter para cerrar.'
  read -r
  exit 1
}

reintentar() {
  for i in 1 2 3; do
    "$@" && return 0
    [ "$i" -lt 3 ] && { printf '  Falló, reintento en 10 segundos...\n'; sleep 10; }
  done
  return 1
}

# uv con versión fija y su huella SHA-256 oficial (la que publica astral-sh junto al archivo)
UV_VER="0.13.14"
UV_SHA="698daab0890891db80485b6f400c1952b322c651f0a2a0213ce933da91e6a368"

echo "[1/5] uv"
if [ ! -x "$UV" ]; then
  T="$(mktemp -d)"
  reintentar /usr/bin/curl -fL --retry 5 -o "$T/uv.tar.gz" \
    "https://github.com/astral-sh/uv/releases/download/$UV_VER/uv-aarch64-apple-darwin.tar.gz" || falla "no se pudo bajar uv"
  [ "$(/usr/bin/shasum -a 256 "$T/uv.tar.gz" | cut -d' ' -f1)" = "$UV_SHA" ] || { rm -rf "$T"; falla "uv bajado no coincide con el publicado (huella distinta)"; }
  tar -xzf "$T/uv.tar.gz" -C "$T" || falla "uv dañado"
  cp "$T"/uv-aarch64-apple-darwin/uv "$UV" && chmod +x "$UV" || falla "no se pudo copiar uv"
  rm -rf "$T"
fi

echo "[2/5] Python 3.11"
reintentar "$UV" python install 3.11 || falla "Python"
if [ ! -x "$PY" ]; then "$UV" venv "$RAIZ/env" --python 3.11 || falla "entorno de Python"; fi

echo "[3/5] PyTorch (GPU del chip Apple con Metal)"
reintentar "$UV" pip install --python "$PY" torch==2.7.0 torchvision==0.22.0 || falla "PyTorch"

echo "[4/5] Dependencias"
reintentar "$UV" pip install --python "$PY" -r "$RAIZ/requirements.txt" || falla "dependencias"

echo "[5/5] Modelos (YOLO, RIFE, Real-ESRGAN)"
"$PY" "$RAIZ/app/descargar_modelos.py" || falla "modelos"

"$PY" -c "import torch; print('torch', torch.__version__, 'mps', torch.backends.mps.is_available())" >> "$LOG" 2>&1
/usr/bin/shasum "$RAIZ/requirements.txt" | cut -d' ' -f1 > "$RAIZ/env/.instalado"
printf '\n  Listo. Abriendo Retimorph...\n'
B="$(cat "$RAIZ/bundle.txt" 2>/dev/null)"
[ -n "$B" ] && [ -z "$REENCUADRE_SIN_ABRIR" ] && /usr/bin/open "$B"
sleep 3
# cerrar esta ventana de la Terminal (solo si la abrió la app)
[ -z "$REENCUADRE_SIN_ABRIR" ] && /usr/bin/osascript -e 'tell application "Terminal" to close (every window whose name contains "instalar.command")' >/dev/null 2>&1 &
exit 0
