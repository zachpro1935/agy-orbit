#!/usr/bin/env sh
set -eu

REPO="zachpro1935/agy-orbit"
VERSION="${1:-latest}"
PLUGIN_DIR="${HOME}/.gemini/config/plugins/agy-orbit"
TMP_DIR="$(mktemp -d)"

cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

if [ "$VERSION" = "latest" ]; then
  TAG="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n 1)"
  if [ -z "$TAG" ]; then
    echo "[agy-orbit] Failed to resolve latest release tag." >&2
    exit 1
  fi
else
  TAG="$VERSION"
fi

ZIP_URL="https://github.com/${REPO}/releases/download/${TAG}/agy-orbit-${TAG}.zip"
ZIP_FILE="${TMP_DIR}/agy-orbit.zip"

echo "[agy-orbit] Downloading ${TAG} from ${ZIP_URL}..."
curl -fsSL "$ZIP_URL" -o "$ZIP_FILE"

mkdir -p "${TMP_DIR}/extracted"
unzip -q -o "$ZIP_FILE" -d "${TMP_DIR}/extracted"

mkdir -p "$PLUGIN_DIR"
cp -R "${TMP_DIR}/extracted/"* "$PLUGIN_DIR/"

echo "[agy-orbit] Installed ${TAG} to ${PLUGIN_DIR}"
echo "[agy-orbit] Existing settings/pricing in \${PLUGIN_DATA} are preserved."
