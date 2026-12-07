---
id: '0034'
title: "Disable the full TinyUSB DFU class driver (CONFIG_TINYUSB_DFU_ENABLED=n) missed in slice-0033"
type: slice
status: accepted
date: 2026-12-07
supersedes: []
superseded_by: []
---

## Goal

Ship the TinyUSB slim overlay with **seven** class flags disabled, not six.
Slice-0033 (v0.1.3) disabled six TinyUSB class flags including
`CONFIG_TINYUSB_DFU_RT_ENABLED` ("DFU Runtime"), but the Arduino TinyUSB
component exposes two independent DFU flags and the body of ADR-0032
conflated them (ADR-0032 Amendment, 2026-12-07). Measured against the v0.1.3
artifact in the `adversary` consumer (2026-12-07, `nm --size-sort -S` on
`.pio/build/cardputer/firmware.elf`): `_dfu_epbuf` is still 4,096 B in `.bss`
from `libarduino_tinyusb.a(dfu_device.c.obj)` because
`CONFIG_TINYUSB_DFU_ENABLED=y` survives in the v0.1.3 sdkconfig
(`CONFIG_TINYUSB_DFU_BUFSIZE=4096` confirms the buffer width). Neither
consumer flashes over DFU; the whole DFU class is dead weight.

This slice appends one line to `UPSTREAM.lock.addedDefconfigLines.defconfig.common`
(`CONFIG_TINYUSB_DFU_ENABLED=n`) and grows `scripts/0033-verify.mjs`'s
`SYMBOLS` list by one. Expected additional reclaim: **~4 KB of `.bss`**,
taking the cumulative v0.1.4 reclaim vs v0.1.1 to ~15.9 KB (matching
ADR-0032's original estimate; the magnitude was right, only the flag
enumeration was short by one).

## Definition of Done

- **Given** `UPSTREAM.lock.addedDefconfigLines.defconfig.common` with the new
  `CONFIG_TINYUSB_DFU_ENABLED=n` entry
- **When** the overlay applies and the libs rebuild for every enabled chip
- **Then** each chip's base `<chip>/sdkconfig` in the built zip has
  `CONFIG_TINYUSB_DFU_ENABLED` as either absent or `# ... is not set`;
  `scripts/0033-verify.mjs` (with its `SYMBOLS` list extended) passes on
  all seven flags.

- **Given** the v0.1.4 artifact pinned into the `adversary` consumer and a
  Cardputer flashed from the fresh build
- **When** `nm --size-sort -S .pio/build/cardputer/firmware.elf` is read
- **Then** `_dfu_epbuf` is **gone** from `.bss`. Expected additional
  boot-RAM reclaim ≥ 3.5 KB vs the v0.1.3-linked firmware (4 KB buffer minus
  rounding). Recorded in the consumer-side adoption slice's `## As built`.

- **Given** the v0.1.4 artifact
- **When** the four hardware smoke tests from ADR-0032 run (USB-CDC serial,
  BadUSB HID payload, Mouse Jiggler, deauth frame TX)
- **Then** all four behave exactly as on v0.1.1/v0.1.3; the CDC+HID
  composite descriptor still enumerates and deauth TX still works.

## Design

Trivial by shape, important by cost. The overlay mechanism (ADR-0013,
slice-0014) + the slice-0033 verify already handle everything except the
one missing symbol. The change is three files:

1. **`UPSTREAM.lock`**: add `"CONFIG_TINYUSB_DFU_ENABLED=n"` to the
   `addedDefconfigLines.defconfig.common` array, preserving alphabetical
   order within the TinyUSB block. Grow
   `addedDefconfigLinesComment` with one sentence noting the ADR-0032
   Amendment and the DFU-RT-vs-DFU distinction.
2. **`scripts/0033-verify.mjs`**: extend the `SYMBOLS` constant from six
   entries to seven. The verify's logic is already chip-agnostic and symbol-
   list-driven; no code change beyond the list.
3. **`CHANGELOG.md`**: a new `## Unreleased` bullet logging the delta from
   v0.1.3 to v0.1.4 (one TinyUSB flag added, ~4 KB more `.bss` reclaimed),
   citing the ADR-0032 Amendment and slice-0034.

The consumer `adversary`'s pin jump is tracked in its own adoption slice
(adversary's slice-0228); from the adversary side it is a single pin bump
`v0.1.1 → v0.1.4`, because the adversary never pinned v0.1.2 or v0.1.3
(both released during this heap-recovery push, neither reached a consumer
smoke test). The v0.1.3 commit history stays intact (the verify in v0.1.3
was correct for the symbols it listed; slice-0034 extends the list).

## Verification

- `npm run lint && npm run index:check && npm test` green locally.
- CI (dispatched on `main`) re-runs every verify including the extended
  `0033-verify.mjs`; both chips build.
- Tag `v0.1.4` publishes the release; the adversary consumer's slice-0228
  pins to it and records the on-device heap/largest-contiguous delta.

## As built

To be filled on merge.
