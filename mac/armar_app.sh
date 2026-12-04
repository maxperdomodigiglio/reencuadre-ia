#!/bin/bash
# Arma "Reencuadre IA.app" (liviana: Python, PyTorch y los modelos se bajan al abrirla la primera vez).
# Uso: mac/armar_app.sh [versión]   → dist/ReencuadreIA-Mac-<versión>.zip  (y .dmg si corre en una Mac)
set -euo pipefail
cd "$(dirname "$0")/.."
VER="${1:-$(grep -oE 'VERSION = "[^"]+"' app/server.py | cut -d'"' -f2)}"
OUT="dist/mac"
APP="$OUT/Reencuadre IA.app"
rm -rf "$OUT"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/reencuadre"

# código de la app
cp -R app "$APP/Contents/Resources/reencuadre/app"
find "$APP/Contents/Resources/reencuadre/app" \( -name "__pycache__" -o -name "*.pyc" \) -prune -exec rm -rf {} +
cp requirements.txt README.md LICENSE "$APP/Contents/Resources/reencuadre/"
echo "$VER" > "$APP/Contents/Resources/reencuadre/VERSION"
cp mac/instalar.command "$APP/Contents/Resources/instalar.command"
cp mac/lanzador.sh "$APP/Contents/MacOS/Reencuadre IA"
chmod +x "$APP/Contents/MacOS/Reencuadre IA" "$APP/Contents/Resources/instalar.command"

# ícono (.icns) a partir del de la web
python3 - "$APP/Contents/Resources/icono.icns" <<'EOF'
import sys
from PIL import Image
im = Image.open("app/web/icon.png").convert("RGBA").resize((1024, 1024), Image.LANCZOS)
im.save(sys.argv[1], format="ICNS", sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])
EOF

cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Reencuadre IA</string>
  <key>CFBundleDisplayName</key><string>Reencuadre IA</string>
  <key>CFBundleIdentifier</key><string>io.github.maxperdomodigiglio.reencuadre-ia</string>
  <key>CFBundleVersion</key><string>$VER</string>
  <key>CFBundleShortVersionString</key><string>$VER</string>
  <key>CFBundleExecutable</key><string>Reencuadre IA</string>
  <key>CFBundleIconFile</key><string>icono</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSArchitecturePriority</key><array><string>arm64</string></array>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.video</string>
  <key>NSHumanReadableCopyright</key><string>MIT - github.com/maxperdomodigiglio/reencuadre-ia</string>
</dict>
</plist>
EOF

mkdir -p dist
ZIP="dist/ReencuadreIA-Mac-$VER.zip"
rm -f "$ZIP"
if command -v ditto >/dev/null; then
  ditto -c -k --keepParent "$APP" "$ZIP"   # en Mac: el zip que hace el Finder
else
  (cd "$OUT" && zip -q -r -y -X "../ReencuadreIA-Mac-$VER.zip" "Reencuadre IA.app")
fi
echo "listo: $ZIP"

if command -v hdiutil >/dev/null; then
  DMG="dist/ReencuadreIA-Mac-$VER.dmg"
  rm -f "$DMG"
  ln -s /Applications "$OUT/Aplicaciones"
  hdiutil create -quiet -volname "Reencuadre IA $VER" -srcfolder "$OUT" -ov -format UDZO "$DMG"
  rm "$OUT/Aplicaciones"
  echo "listo: $DMG"
fi
