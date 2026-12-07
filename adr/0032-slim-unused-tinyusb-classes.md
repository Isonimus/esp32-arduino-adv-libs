---
id: '0032'
title: "Disable six unused TinyUSB classes (MSC, NCM, DFU_RT, MIDI, VIDEO, VENDOR) in defconfig.common to reclaim ~15 KB of consumer boot .bss"
type: architecture
status: accepted
date: 2026-12-07
supersedes: []
superseded_by: []
---

## Context

The Arduino TinyUSB component this build vendors enables six USB device-class
drivers by default: MSC, NCM, DFU_RT, MIDI, VIDEO, and VENDOR. Measured in the
`adversary` consumer's `.pio/build/cardputer/firmware.elf` (2026-12-07, against
our v0.1.1 artifact), these six classes together hold **~15.9 KB** of `.bss` for
endpoint and interface buffers inside `libarduino_tinyusb.a`:

| `.bss` symbol | archive member | size |
|---|---|---|
| `ncm_epbuf` + `ncm_interface` | `ncm_device.c.obj` | 6,416 B + 56 B |
| `_mscd_epbuf` + `_mscd_itf` | `msc_device.c.obj` | 4,096 B + 64 B |
| `_dfu_epbuf` + `_dfu_ctx` | `dfu_device.c.obj` | 4,096 B + 20 B |
| `_vendord_itf` + `_vendord_epbuf` | `vendor_device.c.obj` | 372 B + 128 B |
| `_midid_itf` + `_midid_epbuf` | `midi_device.c.obj` | 368 B + 128 B |
| `_videod_streaming_itf` + `_videod_streaming_epbuf` | `video_device.c.obj` | 78 B + 64 B |
| **Total** | | **~15,870 B** |

Both consumer firmwares (`adversary`, `esp32-wifi-sapper`) use only two
TinyUSB classes: **CDC** (Serial) and **HID** (keyboard + mouse for BadUSB). A
repo-wide grep across `adversary/src/` (2026-12-07) finds no references to
`USBMIDI`, `USB_UVC`, `USBVendor`, `tud_midi`, `tud_video`, `tud_vendor`, or any
Mass Storage API: the only USB consumers are `USBHIDKeyboard`,
`USBHIDMouse`, and `Serial`.

Linker `--gc-sections` is already active (confirmed in the consumer's build),
but TinyUSB registers all class drivers in a static dispatch table at
`tud_init()` time, so the endpoint buffers are reachable from the table and
survive GC. The only effective removal path is at archive-build time:
disable the class drivers in the libs the consumers link against.

The `adversary` consumer is actively trying to recover boot heap after its own
same-day regression (`adversary:slice-0222` added 6 KB of function-local
`static` buffers, pushing free-heap and largest-contiguous slab below
v0.11.0). Local slices 0225 and 0227 recovered ~12.5 KB; the remaining
~15 KB from the unused TinyUSB classes is the largest single available win,
and sits in this repo, not the consumer's.

## Decision

### 1. Disable the six unused class drivers via `defconfig.common`

Append six lines to the builder's `configs/defconfig.common` through the
`addedDefconfigLines` overlay (ADR-0013), same mechanism L2_TAP, REV_MIN=3,
and SPIRAM_BOOT_HW_INIT use today. The appended lines:

```
CONFIG_TINYUSB_MSC_ENABLED=n
CONFIG_TINYUSB_NCM_ENABLED=n
CONFIG_TINYUSB_DFU_RT_ENABLED=n
CONFIG_TINYUSB_MIDI_ENABLED=n
CONFIG_TINYUSB_VIDEO_ENABLED=n
CONFIG_TINYUSB_VENDOR_ENABLED=n
```

The lines go in `defconfig.common`, not per-chip, because the flags are
chip-agnostic: the Arduino TinyUSB component is compiled identically for
esp32 and esp32s3, both consumers use the same CDC+HID-only USB surface, and
keying per-chip would duplicate every entry today and silently miss a future
added chip. `applyAddedDefconfigLines` already supports `defconfig.common` as
a key (the L2_TAP precedent, slice-0031). No overlay code changes.

The default-`y` for these six comes from arduino-esp32's
`components/arduino_tinyusb/Kconfig.projbuild`; the stock `defconfig.common`
does not set them, so `appendDefconfigLines`'s "symbol already present" guard
will pass. If an upstream revision later sets one explicitly in
`defconfig.common`, the guard fires loud and this ADR gets a superseding
amendment, not a silent no-op.

### 2. Keep CDC and HID enabled

`CONFIG_TINYUSB_CDC_ENABLED=y` and `CONFIG_TINYUSB_HID_ENABLED=y` are the
Kconfig defaults; nothing in this overlay touches them. The Serial console
and BadUSB keyboard/mouse paths stay wired exactly as they are in v0.1.1.

### 3. MSC: traded off deliberately

The `adversary` consumer carries a Tier 1 paid-pentester backlog item for
"USB composite mass-storage + HID emulation (dropped USB drive scenario),"
which would need MSC. Disabling MSC now trades 4,160 B of per-boot RAM today
against a future repo bump when that feature is picked up. Recommended trade:
the rebuild infrastructure is ours, re-enabling is one-line + a release cut,
and the ledger feature has no committed timeline. If a consumer ADR picks up
the MSC feature, the move is a new overlay ADR that removes
`CONFIG_TINYUSB_MSC_ENABLED=n` from this one and ships a new release.
Reversible, loud, and auditable.

### 4. Verification shape

A new wired verify `scripts/0033-verify.mjs` reads each enabled chip's base
`<chip>/sdkconfig` from the built release zip and asserts the six symbols are
each either absent or rendered as `# CONFIG_X is not set` (the form Kconfig
emits for a disabled symbol). It fails loud if any symbol surfaces as `=y`.
Mirrors `scripts/0031-verify.mjs`'s shape and reads `enabledChips` from
`UPSTREAM.lock` so a future added chip is covered without editing the script.
Hooked into `.github/workflows/release.yml` right after `0031-verify`, and
exposed as `npm run verify:tinyusb-slim`.

## Consequences

- Each consumer's boot heap recovers ~15 KB on the first flash of the next
  release of this repo. Plus the `.text` of the six driver source files is
  no longer in the archive, so flash shrinks too (secondary, not the goal).
- Any consumer that later wants MSC, NCM, DFU_RT, MIDI, VIDEO, or VENDOR USB
  classes MUST pick up a new release of this repo that re-enables them; a
  consumer cannot re-enable them from the sketch alone because the class
  drivers are compiled into (or out of) the archive at build time, not
  linked conditionally.
- The composite-descriptor path arduino-esp32 generates is driven by which
  classes are enabled; with CDC + HID enabled and the other six disabled the
  composite descriptor is a two-class CDC+HID device, which is exactly what
  both consumers configure today via `USBHIDKeyboard` and `Serial` on
  `ARDUINO_USB_CDC_ON_BOOT=1`.
- Gracefully reversible: removing the six lines from `addedDefconfigLines`
  and cutting a new release restores the default-`y` defaults.

## Alternatives considered and rejected

- **Linker GC (`-Wl,--gc-sections`).** Already active in the consumer build
  (confirmed 2026-12-07 via `pio run -v` flag capture). TinyUSB's static
  dispatch table keeps the driver symbols live, so GC cannot reach the
  buffers. Null result.
- **Per-chip defconfigs.** Would duplicate every entry across two chips today
  (and three or more if the enabled-chips list grows), without any chip-
  specific reason to differ. Fails the single-source-of-truth test.
- **A patch (`patches/NNNN-*.patch`).** The overlay-via-UPSTREAM.lock path
  already handles pure defconfig lines through `addedDefconfigLines`; a
  format-patch would carry no additional precision and would break the "one
  patch, one concern" convention (ADR-0001) by overlapping the same
  mechanism the lock already uses.
- **Shipping MSC while gating it in the Arduino library header.** Would still
  pay the `.bss` cost: the cost is in the TinyUSB class driver object, not
  in arduino-esp32's user-facing wrapper.

## Status

Accepted. Overlay change: `UPSTREAM.lock.addedDefconfigLines.defconfig.common`
grows six lines. Verify: `scripts/0033-verify.mjs` (new, wired into
`release.yml` and `package.json`). Implementation slice: slice-0033.

## Amendment — 2026-12-07: add CONFIG_TINYUSB_DFU_ENABLED to the disabled set

Measured against the v0.1.3 artifact pinned into the `adversary` consumer
(`xtensa-esp32s3-elf-nm --size-sort -S .pio/build/cardputer/firmware.elf`,
2026-12-07): the `_dfu_epbuf` symbol is **still present** at 4,096 B in `.bss`
from `libarduino_tinyusb.a(dfu_device.c.obj)`. The original ADR body listed
`CONFIG_TINYUSB_DFU_RT_ENABLED=n` as "DFU (Device Firmware Update)," but the
Arduino TinyUSB component actually exposes **two independent** DFU flags:

- `CONFIG_TINYUSB_DFU_RT_ENABLED` — DFU **Runtime** class
  (`dfu_rt_device.c.obj`). Disabled in v0.1.3 as intended.
- `CONFIG_TINYUSB_DFU_ENABLED` — full DFU class driver
  (`dfu_device.c.obj`, with `CONFIG_TINYUSB_DFU_BUFSIZE=4096`). **Still `=y`
  in the v0.1.3 sdkconfig**; carries the 4,096 B `_dfu_epbuf`.

Neither consumer uses either variant (we flash exclusively over USB-CDC);
disabling both is the intent of this ADR. The decision text in section 1 is
corrected here: **seven** class flags to disable, not six, with
`CONFIG_TINYUSB_DFU_ENABLED=n` added to the overlay. Implementation ships in
slice-0034; `scripts/0033-verify.mjs`'s `SYMBOLS` list grows by one entry;
the CHANGELOG `## Unreleased` entry under v0.1.4 records the delta.

Expected additional reclaim: ~4 KB of `.bss`, taking the cumulative v0.1.4
reclaim vs v0.1.1 to ~15.9 KB (matching the original ADR's ~15 KB estimate,
which was correct in magnitude but miscounted the flag enumeration).
