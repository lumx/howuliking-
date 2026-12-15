# Native visual checks

Use the local component gallery as the screenshot subject. It is enabled only
in a local development client:

```sh
EXPO_PUBLIC_COMPONENT_GALLERY=true ./scripts/dev mobile local
```

## Capture the screen examples

Open the gallery in the foreground on each selected simulator or emulator. Dismiss any launcher prompts. **Screen examples** uses bundled photos and synthetic data. Each example combines app components with local interactions. It can exercise the ballot, for example, without sending a vote. Check signed-in routing, permissions and persistence separately against the isolated workstation.

Use a fresh output directory for each run. With both local clients open, capture every [registered screen](../../apps/mobile/dev/scenes.json) and the controls gallery in both appearances.

```sh
./scripts/mobile-visual capture --platform both --gallery-app com.howuliking.app.local --out .dev/mobile-visual/screens-before
# Reload the clients after making changes.
./scripts/mobile-visual capture --platform both --gallery-app com.howuliking.app.local --out .dev/mobile-visual/screens-after
./scripts/mobile-visual compare --baseline .dev/mobile-visual/screens-before --actual .dev/mobile-visual/screens-after
```

Choose `--platform ios` or `--platform android` for one device. The helper uses Simulator app containers or Android debug `run-as` to write a temporary request in the local app cache. It waits for the gallery to confirm each screen and removes the request. A missing confirmation stops capture. Review the images before keeping a baseline. Each PNG covers the visible viewport.

For a single manual capture, scroll to the desired controls and use `--scene` to name the files. An optional `--url` opens an existing development client. Omit both options when using `--gallery-app`. The helper requires an installed client and running Metro.

## Capture a baseline or actual run

Capture both appearances on a booted iOS Simulator:

```sh
./scripts/mobile-visual capture \
  --platform ios \
  --device booted \
  --out .dev/mobile-visual/baseline-ios \
  --scene component-gallery
```

Capture an Android emulator. With one local emulator connected, its serial is
selected automatically; pass `--device emulator-5554` when more than one is
connected:

```sh
./scripts/mobile-visual capture \
  --platform android \
  --out .dev/mobile-visual/baseline-android \
  --scene component-gallery
```

Use `--appearance light` or `--appearance dark` to capture one appearance.
The default is `both`. The helper waits for the settle delay,
checks a second frame for stability, and restores the device's original
appearance even when the command fails or is interrupted. If a gallery scene
keeps animating, it retains the last frame and exits non-zero so that an
unstable baseline is not silently accepted. Increase `--settle-ms` or
`--stability-retries` only when the scene has a known, finite transition.

The output contains the PNGs and a small `manifest.json`. The manifest omits
URLs, account data, timestamps, and screenshot contents. Keep captures local;
use only the gallery's synthetic data and do not point this tool at production
screens or private media.

For a run that has both targets available, `--platform both` writes separate
`ios/` and `android/` subdirectories under `--out`; this prevents one device's
baseline from replacing the other device's image.

When `--url` is an Expo development-client URL, the helper adds Expo's
`__expo_disable_auto_launch=1` and `__expo_disable_fab=1` flags for that process. Finish any first-launch prompts before recording a baseline. If the gallery is already open and
no URL is supplied, dismiss any launcher chrome before capturing.

To compare all four views in one run, leave the same gallery section visible on both devices. Capture a baseline before changing the app. After reloading both clients, capture the new version into a different directory.

```sh
./scripts/mobile-visual capture --platform both --out .dev/mobile-visual/baseline
# Reload both clients with the change and return to the same section.
./scripts/mobile-visual capture --platform both --out .dev/mobile-visual/actual
./scripts/mobile-visual compare --baseline .dev/mobile-visual/baseline \
  --actual .dev/mobile-visual/actual --diff-out .dev/mobile-visual/diffs
```

## Compare a change

Keep the baseline, actual captures and diff output in separate directories.
The comparator rejects overlapping directories and checks each capture manifest
for unstable or missing frames before comparing matching PNG names.

```sh
./scripts/mobile-visual compare \
  --baseline .dev/mobile-visual/baseline-ios \
  --actual .dev/mobile-visual/actual-ios \
  --diff-out .dev/mobile-visual/diff-ios
```

The default mask skips the top 156 pixels to cover the status bar and Dynamic Island on the review simulator. Set `--mask-top` to the height of the system area on your device. Use the same mask for capture and comparison. The rest of the image
uses a 0.1% changed-pixel allowance. Adjust deliberately with `--mask-top`,
`--threshold`, or `--tolerance`; a diff image is written only for failed
images. Baselines and actual captures must come from the same platform,
simulator/emulator profile, orientation, and gallery scene.

## Self-test

The self-test is device-free and uses synthetic PNGs:

```sh
./scripts/mobile-visual check
node --test scripts/mobile-visual.test.mjs
```

It verifies identical images, a masked status-bar change, and a real content
change. It requires the existing workspace `pngjs` dependency and adds no
packages.
