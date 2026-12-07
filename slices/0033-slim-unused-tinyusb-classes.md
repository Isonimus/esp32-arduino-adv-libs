---
id: '0033'
title: "Append six CONFIG_TINYUSB_*_ENABLED=n lines to defconfig.common and verify the shipped sdkconfig honours them"
type: slice
status: accepted
date: 2026-12-07
supersedes: []
superseded_by: []
---

## Goal

Ship the libs with the six unused TinyUSB class drivers disabled so both
consumer firmwares (`adversary`, `esp32-wifi-sapper`) recover ~15 KB of boot
`.bss` that today holds endpoint buffers for USB classes neither consumer
uses (ADR-0032). Measured against v0.1.1 (2026-12-07, in the `adversary`
consumer's built elf): the six classes together occupy ~15,870 B of `.bss`
inside `libarduino_tinyusb.a`; the consumers use only CDC (Serial) and HID
(BadUSB). Linker `--gc-sections` is already active and does not reach the
buffers because TinyUSB registers all class drivers in a static dispatch
table. The removal must happen at the archive build. This slice applies the
ADR-0032 decision: the overlay appends six `CONFIG_TINYUSB_*_ENABLED=n` lines
to `configs/defconfig.common`, reaching every target in every build phase, and
a new wired verify asserts the shipped base `sdkconfig` in each enabled chip
honours each flag (the symbol is either absent or rendered as
`# CONFIG_X is not set`, which is what Kconfig emits for an explicitly
disabled symbol). Reuses the `addedDefconfigLines` overlay that slice-0014
introduced and slice-0031 last extended.

## Definition of Done

- **Given** `UPSTREAM.lock` keying `defconfig.common` with the six
  `CONFIG_TINYUSB_*_ENABLED=n` lines
- **When** the overlay applies and the libs rebuild for every enabled chip
- **Then** each enabled chip's base `<chip>/sdkconfig` in the built zip
  carries each of the six symbols as either absent or
  `# CONFIG_TINYUSB_X_ENABLED is not set`; none renders as `=y`. Asserted by
  `scripts/0033-verify.mjs` against the artifact, exiting non-zero on any
  `=y` or any ambiguous state.

- **Given** the rebuilt libs pinned into the `adversary` consumer and a
  Cardputer flashed from the fresh build
- **When** `nm --size-sort -S .pio/build/cardputer/firmware.elf` is read for
  TinyUSB class symbols
- **Then** none of `ncm_epbuf`, `_mscd_epbuf`, `_dfu_epbuf`, `_midid_itf`,
  `_videod_streaming_itf`, `_vendord_itf` appears in `.bss`. Expected free-
  heap + largest-contiguous recovery ≥ 14 KB vs the post-slice-0227
  `adversary` baseline. Recorded in the consumer-side adoption slice's
  `## As built` (hardware smoke, not a CI check in this repo).

- **Given** the rebuilt libs pinned into the consumer
- **When** the four smoke tests of the ADR-0032 handoff run on real hardware
  (USB-CDC serial, BadUSB HID keyboard payload, Mouse Jiggler, deauth frame
  TX)
- **Then** all four behave exactly as on v0.1.1; the CDC+HID composite
  descriptor still enumerates and the orthogonal libnet80211 deauth weaken
  (patch #1) is unaffected.

- **Given** the same rebuild
- **When** both chips build in CI and the per-chip scenarios (REV_MIN=3 on
  esp32, SPIRAM_BOOT_HW_INIT off on esp32s3 quad/qspi variants, weak
  `ieee80211_raw_frame_sanity_check`, no `esp-sr`, L2TAP on, pinned
  dependency tree) are re-checked by their existing verifies
- **Then** every prior invariant still passes and no new esp32 IRAM or
  esp32s3 flash overflow appears in the CI build logs. Dropping six driver
  objects shrinks the archive; it cannot overflow either budget.

## Design

Measured basis and the decision (including the MSC/tradeoff and the
Kconfig-render reasoning for the verify form) are in ADR-0032. What this
slice builds:

- **Six lock lines.** `addedDefconfigLines.defconfig.common` grows six
  entries, keeping alphabetical order within the new TinyUSB block for
  reviewability:

  ```
  CONFIG_TINYUSB_DFU_RT_ENABLED=n
  CONFIG_TINYUSB_MIDI_ENABLED=n
  CONFIG_TINYUSB_MSC_ENABLED=n
  CONFIG_TINYUSB_NCM_ENABLED=n
  CONFIG_TINYUSB_VENDOR_ENABLED=n
  CONFIG_TINYUSB_VIDEO_ENABLED=n
  ```

  `build.sh` composes `configs/defconfig.common` into every build phase for
  every target (`configs/builds.json` composition anchors `defconfig.common`
  before per-chip and per-feature fragments), so six appended lines cover
  both chips without per-chip duplication. No new overlay code:
  `appendDefconfigLines` / `applyAddedDefconfigLines` (slice-0014) already
  append any keyed builder defconfig fragment and fail loud on a clash
  (symbol already present) or absent file (upstream layout change). The
  `addedDefconfigLinesComment` prose in `UPSTREAM.lock` grows one paragraph
  documenting the new block, the MSC tradeoff (future paid-pentester
  feature in the `adversary` ledger), and the ADR citation.

- **The verify.** `scripts/0033-verify.mjs` reads each `enabledChips` base
  `<chip>/sdkconfig` from the built zip (Kconfig format) and asserts, for
  each of the six symbols, that **no** line matches `CONFIG_X=y`. A
  disabled symbol in Kconfig's output is either completely absent or rendered
  as `# CONFIG_X is not set`; either is fine. The strict test is
  "no `=y`," because our failure mode is a dropped overlay that lets the
  Kconfig default survive. Chip-agnostic by design (reads `enabledChips`
  from `UPSTREAM.lock`), mirrors `scripts/0031-verify.mjs`. Fails loud on
  an unreadable `sdkconfig` entry.

- **Wire points.**
  - `.github/workflows/release.yml`: one new step after the 0031 verify,
    running `node scripts/0033-verify.mjs out/adv-esp32-arduino-libs-*.zip`.
  - `package.json`: new `verify:tinyusb-slim` script, so local full-build
    runs include it.
  - `adr/INDEX.md`: regenerated.

## Verification

- **Local lint + index**: `npm run lint && npm run index:check` green.
- **Native unit tests** (the overlay helper tests): `npm test` green (the
  existing `appendDefconfigLines` suite covers the add; no new overlay code).
- **CI release build** (dispatched on this branch): every existing verify
  (0002, 0010, 0012, 0014, 0016, 0018, 0020, 0027, 0031) + the new 0033
  passes; the produced zip has each chip's base `sdkconfig` disabling the
  six symbols.
- **Smoke-test gate on the consumer side** (recorded in the consumer-side
  adoption slice, not here): USB-CDC, BadUSB HID payload, Mouse Jiggler,
  deauth TX; nm shows the six `.bss` symbols are gone; boot-heap probe
  shows ≥ 14 KB recovered.

## As built

To be filled on merge.
