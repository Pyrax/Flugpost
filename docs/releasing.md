# Releasing

There are no releases yet. The version stays at 0.1.0 and nothing is sent to an app store until the first version is good enough. Until then, the [Android workflow](../.github/workflows/android.yml) builds an app on demand.

The [release workflow](../.github/workflows/release.yml) is ready but switched off. It builds the Linux packages, the Android app and the Docker image, and puts them into a draft on GitHub that a person has to publish.

## Once, before the first release

1. Create a key for the Android app and keep a copy in a safe place. Without this key, nobody can ever update the app.

   ```sh
   keytool -genkeypair -keystore flugpost.jks -alias flugpost -keyalg RSA -keysize 4096 -validity 10000
   ```

2. Add two secrets to the repository: `ANDROID_KEY` with the output of `base64 -w0 flugpost.jks`, and `ANDROID_KEY_PASSWORD`.
3. Register Flugpost with Google, Dropbox and Microsoft and add their values as secrets, see [Sync](sync.md#registration).
4. Add the variable `RELEASES` with the value `on`.
5. Correct the [page about the demo](../apps/web/src/client/demo/About.tsx), which says that there is no app to download yet.

## Every time

1. Set the new version in `README.md`, `package.json`, `apps/desktop/src-tauri/Cargo.toml` and `apps/desktop/src-tauri/tauri.conf.json`. Android gets its number from there. The app shows the one in `packages/app/src/settings.ts`, and MCP the one in `apps/server/src/mcp.ts`.
2. Start the workflow "Release" by hand.
3. Read the draft on GitHub, try the files and publish it.
4. Add a row with the new sizes to [How it grew](quality.md#how-it-grew).

Versions follow [SemVer](https://semver.org). Before 1.0, a new minor version may change the database, but always brings the data along.
