#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

# Create lib directory
mkdir -p "$SCRIPT_DIR/lib"

# Download jsPDF UMD build
echo "Downloading jsPDF..."
curl -fsSL "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js" \
  -o "$SCRIPT_DIR/lib/jspdf.umd.min.js"
echo "jsPDF downloaded to lib/jspdf.umd.min.js"

# Copy beep.wav from auto_click if available
BEEP_SRC="$(dirname "$SCRIPT_DIR")/auto_click/beep.wav"
if [ -f "$BEEP_SRC" ]; then
  cp "$BEEP_SRC" "$SCRIPT_DIR/beep.wav"
  echo "Copied beep.wav from auto_click"
else
  echo "WARNING: beep.wav not found at $BEEP_SRC"
  echo "  Copy a beep.wav file to $SCRIPT_DIR/beep.wav for sound alerts."
fi

# Copy icons from auto_click if available
ICONS_SRC="$(dirname "$SCRIPT_DIR")/auto_click/icons"
if [ -d "$ICONS_SRC" ]; then
  cp -r "$ICONS_SRC" "$SCRIPT_DIR/icons"
  echo "Copied icons from auto_click"
else
  echo "WARNING: icons not found at $ICONS_SRC"
  echo "  Add icon16.png, icon48.png, icon128.png to $SCRIPT_DIR/icons/"
fi

echo ""
echo "Setup complete. Load the extension in Chrome:"
echo "  chrome://extensions → Developer mode → Load unpacked → select: $SCRIPT_DIR"
