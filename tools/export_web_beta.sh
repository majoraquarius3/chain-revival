#!/bin/sh
# Export the existing Godot game; this never publishes or deploys anything.
set -eu
cd "$(dirname "$0")/.."
dest="build/web"
mkdir -p "$dest"
# Remove only generated files so a stale bundle cannot look like a fresh export.
rm -f "$dest"/index.*
godot --headless --export-release 'Web Desktop' "$dest/index.html"
for file in index.html index.js index.wasm index.pck; do
  test -s "$dest/$file"
done
# Built once, not on every request. The raw files remain for non-gzip clients.
gzip -k -n -9 "$dest/index.wasm" "$dest/index.pck"
