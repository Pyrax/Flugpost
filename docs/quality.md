# Size and complexity

Flugpost should stay small to download and easy to change. Two commands watch over that. Both run on GitHub with every push.

- `pnpm check` refuses code that is too complex, unused or copied, in about three seconds.
- `pnpm measure` builds the web app and compares its size with the limits, in a few seconds.

On GitHub, all numbers are on the page of each [check](https://github.com/Pyrax/Flugpost/actions/workflows/check.yml).

The packages for Android and Linux take minutes to build. GitHub builds and measures them on demand and when their native part changes. Inside, both are the web app.

## Limits

| What                            | Limit                                            | Where it is set                             |
| ------------------------------- | ------------------------------------------------ | ------------------------------------------- |
| Complexity of a function        | 25                                               | [biome.json](../biome.json)                 |
| Length of a function            | 100 lines                                        | [biome.json](../biome.json)                 |
| Length of a file                | 600 lines                                        | [biome.json](../biome.json)                 |
| Files that import each other    | none                                             | [biome.json](../biome.json)                 |
| Unused files, exports, packages | none                                             | [knip.json](../knip.json)                   |
| Duplicated lines                | 0.5 %                                            | [.jscpd.json](../.jscpd.json)               |
| Size of each app                | up to a tenth above its size on 26 December 2026 | [scripts/measure.ts](../scripts/measure.ts) |

Complexity is [cognitive complexity](https://redirect.sonarsource.com/doc/cognitive-complexity.html): every branch and loop counts, and counts more the deeper it is nested. Lines are lines of code: Biome leaves out text between tags, comments and long strings, so a file or a screen can look longer than its number. Tests may be as long and complex as they like. No other file has an exception, and a `biome-ignore` comment for one of these limits fails too. Rust and Kotlin are few lines so far and only checked for copies.

The total of lines and packages has no limit and only shows where the project is going.

## When a check fails

1. **Too complex or too long:** split it where a part has a name of its own. A list of early returns is easier to read than nested conditions.
2. **Unused:** delete it. What has to wait for its first use gets a comment with the reason and `@public`. What only a config file or a person uses goes into [knip.json](../knip.json), as `ignoreDependencies` or `entry`.
3. **Copied:** give it one place, for the logic of the screens in `packages/app`.
4. **Too large:** `pnpm --filter @flugpost/web build` lists every file. Load what few people need only when they need it, and look for a smaller package.
5. **Worth it:** raise the limit in the same commit and say in its message what people get for it. The history of [scripts/measure.ts](../scripts/measure.ts) then tells how the apps grew.

## How it grew

The size of the web app is compressed. What a browser really loads on the first visit is more: also the code of Home, and the theme with its fonts and pictures. With Airship, that was 411 kB in all on 26 December 2026, and 382 kB on a phone.

| State                       | Web, to start | Phone, code |      .apk |      .deb | Lines of code | Functions above 25 | Files above 600 lines | Duplicated |
| --------------------------- | ------------: | ----------: | --------: | --------: | ------------: | -----------------: | --------------------: | ---------: |
| 23 December 2026, `8d63bf2` |        167 kB |      771 kB | not built | not built |        34,028 |                  8 |                     2 |     0.66 % |
| 24 December 2026, `54aaf4d` |        178 kB |      823 kB | not built | not built |        41,443 |                  9 |                     4 |     0.46 % |
| 24 December 2026, `51defc9` |        216 kB |      873 kB |  29.67 MB |   8.61 MB |        48,721 |                 16 |                     7 |     0.40 % |
| 24 December 2026, `0b1aeef` |        220 kB |      972 kB |  29.86 MB |   8.62 MB |        52,064 |                 18 |                    10 |     0.35 % |
| 24 December 2026, `d19ee1c` |        206 kB |    the same | not built | not built |        48,561 |                  0 |                     0 |     0.00 % |

Until `0b1aeef`, the Android app had screens of its own, written with Lynx. Now it is the web app as well. Between `0b1aeef` and `d19ee1c`, parts that the browser never asks for left the web app: all of its files together went from 5.3 to 3.4 MB. On 25 December, pictures as AVIF took them from 3.7 to 2.9 MB. On 26 December, compressing its library took the .apk from 15.1 to 8.7 MB, and a stronger compression the .deb from 9.0 to 7.2 MB. The .AppImage stays at 87 MB, because it is unpacked again at every start: a stronger one would save 14 MB, and unpacking the largest files would take two seconds instead of a fifth.

Add a row with every release.
