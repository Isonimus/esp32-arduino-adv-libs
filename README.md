# esp32-arduino-adv-libs

<p>
  <a href="https://github.com/Isonimus/esp32-arduino-adv-libs/actions/workflows/ci.yml"><img src="https://github.com/Isonimus/esp32-arduino-adv-libs/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/Isonimus/esp32-arduino-adv-libs/actions/workflows/codeql.yml"><img src="https://github.com/Isonimus/esp32-arduino-adv-libs/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://github.com/Isonimus/esp32-arduino-adv-libs/actions/workflows/release.yml"><img src="https://github.com/Isonimus/esp32-arduino-adv-libs/actions/workflows/release.yml/badge.svg" alt="Release build"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/ESP--IDF-v5.5-informational" alt="ESP-IDF v5.5">
  <img src="https://img.shields.io/badge/chips-esp32%20%7C%20esp32s3-6aa84f" alt="Chips: esp32, esp32s3">
  <img src="https://img.shields.io/badge/status-alpha-orange" alt="Status: alpha">
</p>

A patched ESP-IDF + Arduino-core precompiled libraries build. It publishes release artifacts
shaped exactly like `framework-arduinoespressif32-libs`, so the two sibling pentest firmwares
([`adversary`](https://github.com/Isonimus/adversary) and [`esp32-wifi-sapper`](https://github.com/Isonimus/wifi-sapper)) can retire the third-party precompiled blob they pull today
and pull ours instead, with a one-line `platformio.ini` change.

The *why* (owning the build, fork model, tracking policy, patch conventions, release shape) lives in
[`adr/0001-fork-model-tracking-patch-conventions-release-shape.md`](adr/0001-fork-model-tracking-patch-conventions-release-shape.md).
This file is the *how*: consume a release, and build one.

## Consume a release

Each consumer pins the libs package in `platformio.ini`. Swap the blob URL for a release of this
repo; nothing else changes:

```ini
platform_packages =
    ; before: the third-party Bruce blob
    ; framework-arduinoespressif32-libs @ https://github.com/bmorcelli/esp32-arduino-lib-builder/releases/download/idf-release_v5.5/bruce_esp32-arduino-libs-20251205-131242.zip
    ; after: a release of this repo (current: v0.1.1, patch #1 only). NOTE: v0.1.0 is WITHDRAWN,
    ; it crash-loops every esp32 board (patch #2, ADR-0028).
    framework-arduinoespressif32-libs @ https://github.com/Isonimus/esp32-arduino-adv-libs/releases/download/v0.1.1/adv-esp32-arduino-libs-v5.5-20261115-e68e301.zip
```

The zip's internal layout is a drop-in: the per-chip directories (`esp32/`, `esp32s3/`) sit at the
zip root alongside `package.json`, `tools.json`, and `versions.txt`, which is the shape PlatformIO
expects of the `framework-arduinoespressif32-libs` package. The current drop-in is **`v0.1.1`**, which
carries **patch #1 alone**. Patch #1 ships `libnet80211.a` with `ieee80211_raw_frame_sanity_check` **weak**, so a consumer's
`deauth.cpp` override links without a post-fetch `objcopy` hook (`adversary:ADR-0027`,
`adversary:ADR-0029`); it ships as a lock-driven `objcopy --weaken-symbol` in the build, not a numbered
source patch, so `patchStackHash` stays the empty-stack sentinel.

`v0.1.0` also carried **patch #2** (`CONFIG_SPIRAM_ALLOW_BSS_SEG_EXTERNAL_MEMORY=y`, to route a static
`EXT_RAM_BSS_ATTR` buffer into PSRAM-backed `.ext_ram.bss`), but patch #2 is **withdrawn** (ADR-0028,
supersedes ADR-0021): on esp32 the flag relocates the Arduino core's own globals into a `.ext_ram.bss`
segment these libs never zero (PSRAM boot-init is off), so `v0.1.0` `LoadProhibited`-crash-loops every
esp32 board (measured on-device, `esp32-wifi-sapper:ADR-0123`). **`v0.1.0` must not be used on esp32**;
`v0.1.1` drops patch #2 and carries patch #1 alone, boot-verified on an esp32 and an esp32s3 board before
tagging (ADR-0028). `v0.0.2` is the prior drop-in (the slim and
link/boot fixes, no patches); the earliest `v0.0.1` is the **unmodified** baseline and is not a working
drop-in (it overflows esp32 IRAM and boot-loops a PSRAM-less esp32s3). The roadmap's remaining patches
(#3, #4, #5) were each probed and withdrawn before shipping, and patch #2 is withdrawn after shipping, so
no overlay patch beyond #1 is in the libs; see the `adr/` corpus.

## Provenance

Every release carries a `manifest.json` recording the five pins that reconstruct it:

| Pin | Source |
|---|---|
| `upstreamBuilderCommit` | `espressif/esp32-arduino-lib-builder` commit, from `UPSTREAM.lock` |
| `resolvedIdfCommit` | ESP-IDF commit the build actually used, read from `versions.txt` |
| `resolvedArduinoCommit` | Arduino-core commit the build actually used, read from `versions.txt` |
| `patchStackHash` | SHA-256 over the ordered `patches/*.patch`; the empty-stack sentinel while the patch stack is empty (the shipped fixes are lock-driven overlay operations, not numbered source patches) |
| `builderImageDigest` | ID of the builder image a release was built in, from the pinned Dockerfile (base pinned by digest). Attests the image used; full bit-reproducibility of the image (pinning its apt/pip layers) is deferred, see `LEDGER.md` |

The release also carries the zip's SHA-256 (`.zip.sha256`). A release that cannot be rebuilt from
those inputs has no provenance guarantee, so the build fails rather than ship one.

Beyond the five pins, every release's **resolved dependency tree** is pinned. The component manager
resolves the transitive components (esp-dsp, esp-modbus, the kept arduino deps, and the rest) at build
time; each chip's resolved `dependencies.lock` is captured as a committed
[`reference/dependencies.lock.<chip>`](reference/) snapshot, and the build fails on any drift of a
resolved version or content hash, so a silent transitive bump becomes a reviewed, re-blessed change.
ADR-0001 section 6's original byte-for-byte rebuild gate was re-scoped to this achievable form (the zip
name and manifest carry the build date, and the builder image and compiler are not bit-pinned); full
toolchain bit-determinism is deferred, see
[`adr/0026-rescope-reproducibility-gate-to-dependency-drift.md`](adr/0026-rescope-reproducibility-gate-to-dependency-drift.md)
and `LEDGER.md`.

## Build locally

The build is a thin overlay: this repo holds only our delta (patch stack, sdkconfig overlay,
orchestration, CI); the heavy work is upstream's, cloned at the pinned commit and built in a
digest-pinned Docker image. Requires Docker, Node.js 22.20+, git, tar, zip. An IDF build is multi-GB
and roughly an hour per chip.

```sh
# 1. Build our lean builder image (base pinned by digest); records work/image.json.
node scripts/build.mjs image --work work

# 2. Build each enabled chip into dist/ (repeat per chip in UPSTREAM.lock enabledChips). Use a SEPARATE
#    --work dir per chip: the builder container runs as root and leaves root-owned files in the clone,
#    so reusing one dir makes the next chip's cleanup fail (EACCES). CI runs each chip in its own job,
#    so it never hits this; locally, a fresh dir per chip (or sudo-removing the old one) sidesteps it.
node scripts/build.mjs chip --work work-esp32   --image <tag-from-image.json> --chip esp32   --dist dist
node scripts/build.mjs chip --work work-esp32s3 --image <tag-from-image.json> --chip esp32s3 --dist dist

# 3. Combine into the Bruce-shaped zip + five-pin manifest.
node scripts/build.mjs package --dist dist --out out --image-digest <id-from-image.json>

# 4. Verify drop-in shape parity, the manifest, and the empty baseline.
node scripts/0002-verify.mjs out/adv-esp32-arduino-libs-*.zip out/manifest.json
```

In CI, [`.github/workflows/release.yml`](.github/workflows/release.yml) runs the same steps as a
matrix (one job per chip, `fail-fast: false`) and publishes the GitHub Release on a `v*` tag. A push
touching the overlay builds every chip and fails whole on any chip failing, but publishes nothing.

## What is pinned where

- [`UPSTREAM.lock`](UPSTREAM.lock): the upstream builder commit; the ESP-IDF branch to clone
  (`idfBranch`, passed to `build.sh -I`: the builder defaults to 5.3, so 5.5 is opt-in); the exact
  source commits (`sourcePins`: ESP-IDF via `-i`, arduino-esp32 and tinyusb via force-checkouts the
  overlay injects into `build.sh`, so the build is pinned to one reproducible snapshot rather than
  floating branch heads, see
  [`adr/0005-pin-floating-sources-to-reproducibility-snapshot.md`](adr/0005-pin-floating-sources-to-reproducibility-snapshot.md);
  each pin's upstream repo and branch is recorded in `sourcePinUpstreams`, so a CI preflight proves
  the commit is reachable before the ~2h build rather than failing the checkout mid-build, see
  [`adr/0009-test-source-pin-reachability-by-ref-ancestry.md`](adr/0009-test-source-pin-reachability-by-ref-ancestry.md));
  the managed-component version pins (`managedComponentPins`, applied to the builder's
  `main/idf_component.yml` so the component manager cannot resolve a floating "latest", see
  [`adr/0004-managed-component-version-pins.md`](adr/0004-managed-component-version-pins.md)); the
  unused managed components removed so they are neither downloaded nor built (`removedComponents` from
  the builder's `main` manifest, and `removedArduinoComponents` from arduino-esp32's own manifest,
  edited in-container, with the orphaned build config cleaned by `removedDefconfigSymbols` and
  `builderCxxRemoveDefines`, see
  [`adr/0006-remove-unused-managed-components.md`](adr/0006-remove-unused-managed-components.md) and
  [`adr/0011-finish-component-slim-in-container-arduino-manifest.md`](adr/0011-finish-component-slim-in-container-arduino-manifest.md));
  the enabled chip set; the builder image base digest; and the reference blob the drop-in check
  compares against.
- [`reference/bruce-blob-layout.json`](reference/bruce-blob-layout.json): the measured layout of the
  blob the consumers pin today, captured once by `scripts/bruce-blob-shape-probe.mjs` and used as the
  drop-in-parity reference. Regenerate with `npm run probe:bruce-blob`.
- [`patches/`](patches): the ordered numbered patch stack (still empty: the shipped fixes are lock-driven
  overlay operations, not `patches/*.patch` files). A numbered patch would be one concern and cite the
  consumer ADR that demands it.

## License

This repository's own code and documents (the overlay: build orchestration, the doc method, the
scripts) are licensed under the [MIT License](LICENSE).

The **released libraries are a different matter.** They are built from upstream sources and carry those
upstream terms, not this repo's MIT: ESP-IDF is Apache-2.0, and the Arduino ESP32 core is LGPL-2.1.
A release artifact bundles their compiled output, so your use of a release is governed by those upstream
licenses. This repo's MIT covers the thin overlay that drives the build, not the toolchains it builds
from. See the [DISCLAIMER](DISCLAIMER.md) for intended-use terms.
