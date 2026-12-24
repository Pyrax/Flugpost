#!/bin/sh
# Builds the iPhone app, which only a Mac can. The arguments say for what:
#   --target aarch64               an iPhone
#   --debug --target aarch64-sim   the simulator of Xcode
set -e
cd "$(dirname "$0")"
project=src-tauri/gen/apple
rm -rf "$project"
pnpm tauri ios init --ci

# Tauri puts its own logo there, and an empty page as the start picture.
icons=$(mktemp -d)
pnpm tauri icon ../web/public/icon.svg --ios-color '#1a5b99' --output "$icons"
cp "$icons"/ios/*.png "$project/Assets.xcassets/AppIcon.appiconset/"
cp -R src-tauri/ios/Start/Mark.imageset "$project/Assets.xcassets/"
cp src-tauri/ios/Start/LaunchScreen.storyboard "$project/"

pnpm tauri ios build --ci --no-sign "$@"
