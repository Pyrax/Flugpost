#!/bin/sh
# Builds the iPhone app, which only a Mac can. The arguments say for what:
#   --target aarch64               an iPhone
#   --debug --target aarch64-sim   the simulator of Xcode
set -e
cd "$(dirname "$0")"
project=src-tauri/gen/apple
rm -rf "$project"
pnpm tauri ios init --ci

# Tauri puts its own logo there.
icons=$(mktemp -d)
pnpm tauri icon ../web/public/icon.svg --ios-color '#1a5b99' --output "$icons"
cp "$icons"/ios/*.png "$project/Assets.xcassets/AppIcon.appiconset/"

pnpm tauri ios build --ci --no-sign "$@"
