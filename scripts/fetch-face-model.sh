#!/usr/bin/env bash
# Unduh model pengenal wajah SFace (OpenCV Model Zoo, Apache 2.0) ke assets modul xsm-face.
# Model tidak disimpan di git; jalankan sebelum build APK yang memakai verifikasi wajah.
# Lisensi bobot dan dataset pelatihannya masih diperiksa legal sebelum rilis produksi.
set -euo pipefail

URL="https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec_int8.onnx"
SHA256="2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a"
DEST="$(cd "$(dirname "$0")/.." && pwd)/modules/xsm-face/android/src/main/assets/sface_2021dec_int8.onnx"

mkdir -p "$(dirname "$DEST")"
if [ -f "$DEST" ] && echo "$SHA256  $DEST" | sha256sum -c --quiet - 2>/dev/null; then
  echo "Model sudah ada: $DEST"
  exit 0
fi
TMP="$(mktemp)"
curl -fsSL -o "$TMP" "$URL"
echo "$SHA256  $TMP" | sha256sum -c --quiet - || { echo "SHA-256 model tidak cocok" >&2; rm -f "$TMP"; exit 1; }
mv "$TMP" "$DEST"
echo "Model tersimpan: $DEST"
