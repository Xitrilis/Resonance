#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/outputs/Resonance/Resonance.app"
mkdir -p "$ROOT/outputs/Resonance"
STAGE="$(mktemp -d "$ROOT/outputs/.resonance-build.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
APP="$STAGE/Resonance/Resonance.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/web"

echo "Compiling Resonance native arm64 binary..."
swiftc -O \
  -target arm64-apple-macosx12.0 \
  -framework Cocoa \
  -framework WebKit \
  -framework AVFoundation \
  -framework CoreAudio \
  -framework Accelerate \
  -framework MediaPlayer \
  -framework Network \
  "$ROOT/src/swift/AppState.swift" \
  "$ROOT/src/swift/AudioAnalyzer.swift" \
  "$ROOT/src/swift/LyricsLoader.swift" \
  "$ROOT/src/swift/LocalServer.swift" \
  "$ROOT/src/swift/MediaKeys.swift" \
  "$ROOT/src/swift/ServiceEngine.swift" \
  "$ROOT/src/swift/main.swift" \
  -o "$APP/Contents/MacOS/Resonance"

cp "$ROOT/src/Info.plist" "$APP/Contents/Info.plist"
cp "$ROOT/src/web/studio.html" \
   "$ROOT/src/web/studio.css" \
   "$ROOT/src/web/studio.js" \
   "$ROOT/src/web/provider.js" \
   "$APP/Contents/Resources/web/"

echo "Building Resonance app icons..."
for style in dark light; do
  icon="$ROOT/src/web/resonance-icon-$style.png"
  iconset="$STAGE/Resonance-$style.iconset"
  mkdir -p "$iconset"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$icon" --out "$iconset/icon_${size}x${size}.png" >/dev/null
    retina_size=$((size * 2))
    sips -z "$retina_size" "$retina_size" "$icon" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
  done
  python3 - "$iconset" "$APP/Contents/Resources/Resonance-$style.icns" <<'PY'
from pathlib import Path
from struct import pack
from sys import argv

iconset = Path(argv[1])
chunks = []
for size, standard, retina in [
    (16, b'icp4', b'ic11'), (32, b'icp5', b'ic12'), (128, b'ic07', b'ic13'),
    (256, b'ic08', b'ic14'), (512, b'ic09', b'ic10'),
]:
    for suffix, kind in [('', standard), ('@2x', retina)]:
        png = (iconset / f'icon_{size}x{size}{suffix}.png').read_bytes()
        chunks.append(kind + pack('>I', len(png) + 8) + png)
payload = b''.join(chunks)
Path(argv[2]).write_bytes(b'icns' + pack('>I', len(payload) + 8) + payload)
PY
  cp "$iconset/icon_128x128.png" "$APP/Contents/Resources/web/resonance-icon-$style.png"
done

echo "Signing Resonance.app..."
codesign --force --deep --sign - "$APP"
codesign --verify --strict "$APP"

echo "Packaging Resonance-Mac.zip..."
cp "$ROOT/docs/Quickstart.txt" "$STAGE/Resonance/Прочитай.txt"
(cd "$STAGE" && python3 -m zipfile -c Resonance-Mac.zip Resonance)
unzip -tq "$STAGE/Resonance-Mac.zip"

# Keep the old bundle and archive available throughout compilation and signing.
if [[ -d "$DEST" ]]; then mv "$DEST" "$STAGE/previous.app"; fi
if ! mv "$APP" "$DEST"; then
  if [[ -d "$STAGE/previous.app" ]]; then mv "$STAGE/previous.app" "$DEST"; fi
  exit 1
fi
if ! mv -f "$STAGE/Resonance-Mac.zip" "$ROOT/outputs/Resonance-Mac.zip"; then
  mv "$DEST" "$STAGE/unpublished.app"
  if [[ -d "$STAGE/previous.app" ]]; then mv "$STAGE/previous.app" "$DEST"; fi
  exit 1
fi
cp "$ROOT/docs/Quickstart.txt" "$ROOT/outputs/Resonance/Прочитай.txt"
echo "Done! Built: $DEST"
ls -lh "$DEST/Contents/MacOS/Resonance" "$ROOT/outputs/Resonance-Mac.zip"
