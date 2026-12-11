#!/bin/bash
# Retimorph para Mac — lo que corre al abrir la app.
# La primera vez (o después de actualizar) abre la Terminal con la instalación. Después arranca el servidor local
# en segundo plano y abre el editor en una ventana (Chrome si está, si no el navegador de siempre).
# El servidor se apaga solo cuando nadie usa el editor y no hay trabajos.

BUNDLE="$(cd "$(dirname "$0")/../.." && pwd)"
RES="$BUNDLE/Contents/Resources"
RAIZ="$HOME/Library/Application Support/Reencuadre IA"
# los videos: en Películas (las instalaciones de antes del cambio de nombre siguen con su carpeta)
DATOS="$HOME/Movies/Reencuadre IA"
[ -d "$DATOS" ] || DATOS="$HOME/Movies/Retimorph"
LOGS="$RAIZ/logs"
PY="$RAIZ/env/bin/python"
mkdir -p "$LOGS" "$DATOS/entrada" "$DATOS/salidas" "$DATOS/luts"

aviso() {
  /usr/bin/osascript -e "display dialog \"$1\" with title \"Retimorph\" buttons {\"OK\"} default button 1 with icon caution" >/dev/null 2>&1
}

if [ "$(uname -m)" != "arm64" ] && [ "$(/usr/sbin/sysctl -n sysctl.proc_translated 2>/dev/null)" != "1" ]; then
  aviso "Esta versión es para Mac con chip Apple (M1, M2, M3, M4 o posteriores)."
  exit 1
fi

# --- copiar la app (código) a su carpeta de trabajo si es nueva o cambió la versión
VER="$(cat "$RES/reencuadre/VERSION" 2>/dev/null)"
if [ "$(cat "$RAIZ/VERSION" 2>/dev/null)" != "$VER" ] || [ ! -f "$RAIZ/app/server.py" ]; then
  # si quedó un servidor viejo corriendo, se apaga para que arranque el nuevo
  if [ -f "$LOGS/servidor.pid" ]; then kill "$(cat "$LOGS/servidor.pid")" 2>/dev/null; rm -f "$LOGS/servidor.pid"; sleep 1; fi
  /usr/bin/rsync -a --delete --exclude "__pycache__" "$RES/reencuadre/app/" "$RAIZ/app/"
  cp "$RES/reencuadre/requirements.txt" "$RES/reencuadre/README.md" "$RES/reencuadre/LICENSE" "$RAIZ/" 2>/dev/null
  cp "$RES/instalar.command" "$RAIZ/instalar.command"
  chmod +x "$RAIZ/instalar.command"
  echo "$VER" > "$RAIZ/VERSION"
fi
echo "$BUNDLE" > "$RAIZ/bundle.txt"

# --- instalar (o reinstalar si cambiaron las dependencias)
REQ="$(/usr/bin/shasum "$RAIZ/requirements.txt" 2>/dev/null | cut -d' ' -f1)"
if [ ! -x "$PY" ] || [ "$(cat "$RAIZ/env/.instalado" 2>/dev/null)" != "$REQ" ]; then
  /usr/bin/open -a Terminal "$RAIZ/instalar.command"
  exit 0
fi

# --- ¿ya está corriendo?
PUERTO="$(cat "$LOGS/puerto.txt" 2>/dev/null)"
# cualquier respuesta cuenta (mientras renderiza puede tardar: se le dan unos segundos)
vivo() { [ -n "$PUERTO" ] && /usr/bin/curl -s -m 6 -o /dev/null "http://127.0.0.1:$PUERTO/api/vivo"; }

if ! vivo; then
  PUERTO="$("$PY" -c "
import socket
for p in range(7870, 7920):
    s = socket.socket()
    try:
        s.bind(('127.0.0.1', p)); print(p); break
    except OSError:
        pass
    finally:
        s.close()
")"
  echo "$PUERTO" > "$LOGS/puerto.txt"
  [ -f "$LOGS/servidor.log" ] && [ "$(stat -f%z "$LOGS/servidor.log")" -gt 5000000 ] && mv "$LOGS/servidor.log" "$LOGS/servidor.anterior.log"
  cd "$RAIZ"
  PORT="$PUERTO" REENCUADRE_DATOS="$DATOS" REENCUADRE_AUTOAPAGAR=900 PYTHONUTF8=1 PYTHONUNBUFFERED=1 \
    nohup "$PY" "$RAIZ/app/server.py" >> "$LOGS/servidor.log" 2>&1 &
  echo $! > "$LOGS/servidor.pid"
  for i in $(seq 1 120); do
    vivo && break
    if ! kill -0 "$(cat "$LOGS/servidor.pid")" 2>/dev/null; then
      # ya había otra copia abierta (el servidor sale avisando su puerto): se usa esa
      OTRO="$(tail -n 5 "$LOGS/servidor.log" | grep -o 'YA_ABIERTO [0-9]*' | tail -1 | cut -d' ' -f2)"
      if [ -n "$OTRO" ]; then PUERTO="$OTRO"; echo "$PUERTO" > "$LOGS/puerto.txt"; break; fi
      aviso "El servidor no arrancó. Mirá el archivo de registro en: $LOGS/servidor.log. Si el problema sigue, borrá la carpeta env dentro de $RAIZ y abrí la app de nuevo para reinstalar."
      /usr/bin/open -R "$LOGS/servidor.log"
      exit 1
    fi
    sleep 0.5
  done
fi

URL="http://127.0.0.1:$PUERTO/"
# después de actualizar desde la app: la ventana que estaba abierta se recarga sola, no hace falta otra
if [ -f "$RAIZ/no_abrir_ventana" ]; then
  rm -f "$RAIZ/no_abrir_ventana"
  exit 0
fi
CHROME="/Applications/Google Chrome.app"
if [ -d "$CHROME" ]; then
  /usr/bin/open -na "$CHROME" --args --app="$URL" --user-data-dir="$RAIZ/perfil-ventana" --no-first-run --no-default-browser-check
else
  /usr/bin/open "$URL"
fi
exit 0
