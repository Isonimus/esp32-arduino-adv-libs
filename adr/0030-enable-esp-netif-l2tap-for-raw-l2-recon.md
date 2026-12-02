---
id: '0030'
title: "Enable CONFIG_ESP_NETIF_L2_TAP in the shipped libs so consumers can link esp_vfs_l2tap_intf_register"
type: architecture
status: accepted
date: 2026-12-02
supersedes: []
superseded_by: []
---

## Context

`adversary` is building a LAN recon engine (its `adversary:ADR-0176`, Phase 1 shipped on
`feature/lan-recon-phase-1`, slices 0176..0184). Decision item 3 of `adversary:ADR-0176` picked `esp_vfs_l2tap` (the ESP-IDF L2 TAP
VFS) as the raw-Ethernet path for the engine so it can read and TX raw 802.3 frames on the STA netif:
required to craft ARP requests on-air for active sweep (Phase 1 target), to emit the fake-service beacons
and poisoned ARP replies Phase 2 needs, and to rewrite frames between associated clients in Phase 3.

Measured against our `v0.1.1` artifact (2026-12-02, reconstructed from the handoff at
`adversary/scratchpad/arduino-libs-l2tap-rebuild-handoff.md`): `esp_vfs_l2tap_intf_register` is a
linker-undefined symbol on the `m5stack-stamps3` target. The IDF 5.5 Kconfig gates both the
`esp_vfs_l2tap_intf_register` definition and the `/dev/net/tap` VFS path on `CONFIG_ESP_NETIF_L2_TAP`
(default **n**), and our shipped defconfigs do not set it: `defconfig.common` has no `L2_TAP` line, and no
per-chip fragment overrides it. So the archive the consumers link against carries neither the symbol nor
the VFS, and the consumer cannot pull in L2TAP from its own sketch (the symbol lives in `libesp_netif.a`,
compiled during our build).

`adversary` sidestepped this in `slice-0178` by pivoting the engine to lwIP `etharp_request` +
`etharp_find_addr`. etharp is read-only on the ARP cache (query + cache-hit lookup) and does not craft
raw frames, so it carries Phase 1 only; Phase 2 and Phase 3 cannot be built on it. The `LanL2Tap`
abstraction and the pure `lan_arp_frame` codec are kept in-tree in the consumer, already shaped for a
one-slice swap-in once the libs ship the symbol (handoff step 2, slice-0158's pin shape).

The ask reached this repo on 2026-12-02 as a written handoff.

## Decision

### 1. Enable `CONFIG_ESP_NETIF_L2_TAP=y` in `defconfig.common`

Append the line to the builder's `configs/defconfig.common` through the `addedDefconfigLines` overlay
(ADR-0013). That fragment is composed into every target in every build phase (`idf-libs`, `main`,
`bootloader`, mem-variant), so one append reaches both `esp32` and `esp32s3` and every memory variant
without per-chip duplication.

The line goes in `defconfig.common`, not in `defconfig.esp32` + `defconfig.esp32s3`, because the flag is
chip-agnostic: `esp_vfs_l2tap_intf_register` is defined in `libesp_netif.a` for every target, the WiFi
STA netif is the same netif on both chips, and both consumer firmwares build both. Keying it per-chip
would duplicate the entry today and silently miss any future enabled chip. `applyAddedDefconfigLines`
already supports `defconfig.common` as a key (it is keyed by basename and `defconfig.common` exists
upstream, where `stripDefconfigSymbols` already edits it); no overlay code changes.

Mechanism: pure `UPSTREAM.lock` data, rebuilt by the existing `appendDefconfigLines` helper (ADR-0013),
fails loud if the symbol is already present or the target file is absent, same as the REV_MIN and
SPIRAM_BOOT_HW_INIT appends. `scripts/0014-verify.mjs`'s existing per-chip filter ignores non-chip keys,
so `defconfig.common` is left to this slice's own verify.

### 2. Defer `CONFIG_LWIP_RAW_API` until Phase 3 names it

The handoff also asks for `CONFIG_LWIP_RAW=y`, hedged as *"likely required for Phase 3 MITM...Confirm
against the Phase 3 design when it's drafted; safe to enable now."* This ADR does **not** enable it, on
three grounds:

- **No current driver.** Phase 2 (ARP responders) runs on raw Ethernet through L2TAP and does not touch
  lwIP raw PCBs; nothing currently blocked needs the flag.
- **Symbol is likely wrong.** The IDF 5.5 Kconfig symbol for raw PCB API access is
  `CONFIG_LWIP_RAW_API`, not `CONFIG_LWIP_RAW`. Appending a symbol that names no Kconfig entry would
  silently no-op (IDF treats it as an unknown define and does not fail the build), leaving the consumer
  to discover the miss at Phase 3 build time. Phase 3's design slice is the right place to confirm the
  exact symbol name against its own measured use.
- **Sibling precedent.** ADR-0024 and ADR-0025 withdrew roadmap patches *"for no demand, not
  infeasibility"*. This repo's bar refuses speculative drift of the sdkconfig surface area; the smaller
  the diff vs. upstream-slim-plus-our-patches, the easier the next upstream rebase (CLAUDE.md §1
  invariant intent).

Reversible: a Phase 3 design slice in `adversary` that names the measured driver can trigger a one-line
follow-up slice here that appends the confirmed symbol to the same `defconfig.common` entry.

### 3. Scope guard

No code change to the overlay. No new patch in `patches/`. No builder tree surgery. The deliverable is a
lock entry plus a verify script, matching slice-0016's shape.

## Consequences

- **Standing invariant created** (added to `CLAUDE.md` section 4 as row 14 in this same commit): the
  released `esp32` and `esp32s3` libs' resolved base `sdkconfig` carries `CONFIG_ESP_NETIF_L2_TAP=y`, so
  `esp_vfs_l2tap_intf_register` and the `/dev/net/tap` VFS path are linkable for the consumer. Row 12 is
  retired (ADR-0028) and not reused; row 13 is the dependency-drift gate. `verified_by:
  scripts/0031-verify.mjs`.
- **The `adversary` consumer can unblock Phase 2 and Phase 3.** The handoff's step 2 (reintroduce
  `LanL2Tap` with real `open()` / `sendRaw()` / `recvRaw()` against `/dev/net/tap`) becomes a one-slice
  swap on the release carrying this, and its LEDGER entry (*"Rebuild our Arduino-ESP32 libs fork with
  CONFIG_ESP_NETIF_L2_TAP=y"*) closes on that consumer-side merge, not here.
- **No esp32 or esp32s3 regression risk measured.** Enabling the flag compiles `esp_vfs_l2tap.c` into
  `libesp_netif.a` and registers the `/dev/net/tap` VFS code path under `esp_vfs_l2tap_intf_register`,
  but the VFS is inert until a consumer opens it: no netif hook, no per-frame tap on unopened netifs
  (IDF 5.5 wires the eth-input tap only at `open()`-time). A consumer that never calls
  `esp_vfs_l2tap_intf_register` pays the small image-size cost and nothing else. The image cost is a few
  KB per chip (one `esp_vfs_l2tap.c.obj` plus its VFS wiring) and does not threaten either consumer's
  current memory budgets (both chips have ample flash; the IRAM-bloating REV_MIN dodge of ADR-0013 was
  the only historic drop-in squeeze).
- **Phase 3's `CONFIG_LWIP_RAW_API` decision is explicitly open**, held off this repo's scope until a
  Phase 3 design slice in `adversary` names the driver (decision 2 above). When that lands, a follow-up
  slice here is a one-line lock append plus a verify extension; no ADR supersession is required (this
  ADR anticipates the extension and names its gating condition).
- `UPSTREAM.lock` gains its first `defconfig.common` entry in `addedDefconfigLines`. The existing
  `0014-verify.mjs` per-chip filter already leaves non-chip keys alone, so no change there; this slice's
  verify owns the `defconfig.common` key.
- ADR-0013's overlay mechanism gains a second use case (chip-agnostic append) without any code change,
  which was the point of keying `addedDefconfigLines` by basename rather than by chip.
