# Releasing

Every change to the apps on main becomes a pre-release by itself: 0.1.0-alpha.1, then 0.1.0-alpha.2 and so on. All of them are on the [page of releases](https://github.com/Pyrax/Flugpost/releases). Nothing is sent to an app store.

The [release workflow](../.github/workflows/release.yml) starts when the [check](../.github/workflows/check.yml) of a change on main has passed. It builds the apps for Linux, Windows, Macs and Android and the Docker image, which takes about fifteen minutes. Several changes in a short time become one release together, and a change that is only in texts or tests makes none.

To get one anyway, for example after adding the key for Android, start the [workflow "Release"](https://github.com/Pyrax/Flugpost/actions/workflows/release.yml) by hand. On another branch than main, it builds everything and publishes nothing.

## The version

It is only in [`package.json`](../package.json) and has no number at its end. The workflow counts the releases and adds it, and the apps show all of it.

| Version       | What happens                                                                   |
| ------------- | ------------------------------------------------------------------------------ |
| `0.1.0-alpha` | Every change becomes the next one, such as 0.1.0-alpha.12                      |
| `0.1.0-beta`  | The same, and it begins again with 0.1.0-beta.1. Another word works like this. |
| `0.1.0`       | Nothing, until someone starts the workflow by hand                             |

Versions follow [SemVer](https://semver.org). Before 1.0, a new minor version may change the database, but always brings the data along.

The tag `next` of the Docker image is always the newest release, and `latest` the newest final version.

## A final version

1. Take the word out of the version in `package.json`, so that `0.1.0-beta` becomes `0.1.0`.
2. When that is on main, start the workflow "Release" by hand. The Docker image is online right after that, and everything else waits as a draft.
3. Read the draft on GitHub, try the files and publish it.
4. Add a row with the new sizes to [How it grew](quality.md#how-it-grew).
5. Set the next version, such as `0.2.0-alpha`.

## Once

1. Create a key for the Android app and keep a copy in a safe place. Without this key, nobody can ever update the app.

   ```sh
   openssl req -x509 -newkey rsa:4096 -days 10000 -nodes -subj "/CN=Flugpost" -keyout key.pem -out cert.pem
   openssl pkcs12 -export -inkey key.pem -in cert.pem -name flugpost -out flugpost.jks     # asks for a new password
   rm key.pem cert.pem
   ```

2. Add two [secrets](https://github.com/Pyrax/Flugpost/settings/secrets/actions) to the repository: `ANDROID_KEY` with the output of `openssl base64 -A -in flugpost.jks`, and `ANDROID_KEY_PASSWORD`. As long as they are missing, the releases come without the Android app.
3. The apps for Windows and Macs are not signed, so both systems warn before the first start of each version, see the [README](../README.md#get-it). To change that, you need a certificate for Windows and the [Apple Developer Program](https://developer.apple.com/programs/) for 99 US dollars a year.
4. Register Flugpost with Google, Dropbox and Microsoft and add their values as secrets, see [Sync](sync.md#registration). As long as one is missing, the apps say that this storage is not in this build.
