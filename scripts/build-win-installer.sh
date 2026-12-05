#!/usr/bin/env bash
# Builds the Windows installer from Linux/macOS without Wine:
#   1. renderer bundle (Vite)  2. packaged app (electron-builder --dir)
#   3. icon + version info on the .exe (resedit)  4. installer (makensis, build/installer.nsi)
# On Windows you can instead run:  npm run dist:win   (electron-builder's own NSIS target)
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./package.json').version")
npx vite build
npx electron-builder --win --x64 --dir
node scripts/win-exe-resources.mjs
# every packaged file must be copied by one of the installer's File lines
node -e "
const fs=require('fs');const files=fs.readdirSync('release/win-unpacked');
const ok=(f)=>/\\.(dll|pak|dat|bin|json|txt|html)$/.test(f)||['Varde.exe','locales','resources'].includes(f);
const missed=files.filter((f)=>!ok(f));
if(missed.length){console.error('Not covered by build/installer.nsi:',missed.join(', '));process.exit(1);}
console.log('Installer file list covers',files.length,'entries');"
NSIS_DIR=$(ls -d ~/.cache/electron-builder/nsis-3.*/nsis-3.* | head -1)
chmod +x "$NSIS_DIR/linux/makensis" 2>/dev/null || true
MAKENSIS="$NSIS_DIR/linux/makensis"; [[ "$(uname)" == "Darwin" ]] && MAKENSIS="$NSIS_DIR/mac/makensis"
(cd build && NSISDIR="$NSIS_DIR" "$MAKENSIS" -V2 -DVERSION="$VERSION" installer.nsi)
ls -lh "release/Varde-Setup-$VERSION.exe"
