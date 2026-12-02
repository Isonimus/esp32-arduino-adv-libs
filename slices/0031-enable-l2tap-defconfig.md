---
id: '0031'
title: "Append CONFIG_ESP_NETIF_L2_TAP=y to defconfig.common and verify the shipped sdkconfig carries it"
type: slice
status: accepted
date: 2026-12-02
supersedes: []
superseded_by: []
---

## Goal

Ship the L2 TAP VFS in the released libs for both enabled chips so the `adversary` LAN recon engine can
link `esp_vfs_l2tap_intf_register` and open `/dev/net/tap` for raw 802.3 TX, unblocking its Phase 2
responders and Phase 3 MITM work (handoff at `adversary/scratchpad/arduino-libs-l2tap-rebuild-handoff.md`,
ADR-0030). Measured against `v0.1.1` (2026-12-02): the symbol is linker-undefined on both chips because
`CONFIG_ESP_NETIF_L2_TAP` is unset in the shipped `defconfig.common`. This slice applies the ADR-0030
decision: the overlay appends `CONFIG_ESP_NETIF_L2_TAP=y` to `configs/defconfig.common`, reaching every
target in every build phase, and a new wired verify asserts the flag resolves in each enabled chip's base
`sdkconfig`. It reuses the `addedDefconfigLines` overlay that slice-0014 introduced.

## Definition of Done

- **Given** `UPSTREAM.lock` keying `defconfig.common` with `CONFIG_ESP_NETIF_L2_TAP=y`
- **When** the overlay applies and the libs rebuild for every enabled chip
- **Then** each enabled chip's base `<chip>/sdkconfig` in the built zip carries `CONFIG_ESP_NETIF_L2_TAP=y`,
  asserted by `scripts/0031-verify.mjs` against the artifact, exiting non-zero otherwise

- **Given** the rebuilt libs pinned into a scratch PlatformIO project (handoff's minimal sketch)
- **When** the sketch calls `esp_vfs_l2tap_intf_register(&cfg)` with `base_path = "/dev/net/tap"` and
  `open("/dev/net/tap", O_NONBLOCK)` after WiFi.begin()
- **Then** the link succeeds (no undefined `esp_vfs_l2tap_intf_register`) and the `open()` returns
  `fd >= 0`, recorded in `## As built` on the consumer side's adoption slice (it is a hardware
  smoke-test, not a CI check in this repo)

- **Given** the same rebuild
- **When** both chips build in CI and the per-chip scenarios (REV_MIN=3 on esp32, SPIRAM_BOOT_HW_INIT off
  on esp32s3 quad/qspi variants, weak `ieee80211_raw_frame_sanity_check`, no `esp-sr`, pinned dependency
  tree) are re-checked by their existing verifies
- **Then** every prior invariant still passes (rows 4..11, 13) and no new esp32 IRAM or esp32s3 flash
  overflow appears in the CI build logs: the L2TAP compile-in is a few-KB addition to `libesp_netif.a`,
  not a per-netif runtime hook, and must not regress either chip's drop-in budget

## Design

Measured basis and the decision (including the `CONFIG_LWIP_RAW_API` deferral) are in ADR-0030. What this
slice builds:

- **One lock line.** `addedDefconfigLines` gains `"defconfig.common": ["CONFIG_ESP_NETIF_L2_TAP=y"]`.
  `build.sh` composes `configs/defconfig.common` into every build phase for every target
  (`configs/builds.json` composition anchors `defconfig.common` before per-chip and per-feature
  fragments), so one appended line covers both chips without per-chip duplication. No new overlay code:
  `appendDefconfigLines` / `applyAddedDefconfigLines` (slice-0014) already append to any keyed builder
  defconfig fragment and fail loud on a clash (symbol already present) or an absent file (upstream layout
  change). The `addedDefconfigLinesComment` prose in `UPSTREAM.lock` grows one paragraph documenting the
  new entry and the `LWIP_RAW_API` deferral; the lock is the single source of truth, per ADR-0001.
- **The verify.** `scripts/0031-verify.mjs` reads each `enabledChips` base `<chip>/sdkconfig` from the
  built zip (Kconfig-format: `CONFIG_X=y` line) and asserts `CONFIG_ESP_NETIF_L2_TAP=y` is present. It is
  chip-agnostic by design (reads `enabledChips` from `UPSTREAM.lock`, so an added chip is covered without
  editing the script), mirroring `scripts/0014-verify.mjs`'s shape. It fails loud if the entry cannot be
  extracted from the zip (chip not packaged), is empty, or does not carry the line. Writes a findings
  JSON to `.verify-out/0031-l2tap.json` for human review; pass/fail is fully automatic.
- **Scoping the existing REV_MIN verify.** `scripts/0014-verify.mjs` filters `addedDefconfigLines` keys
  to those whose basename resolves to an enabled chip (`chipOf("defconfig.common") === "common"` is not
  in `enabledChips`), so the new `defconfig.common` key is left to `0031-verify` and `0014` is not
  rescoped: no change there.
- **Standing invariant 14** (CLAUDE.md section 4): each enabled chip's released base `sdkconfig` carries
  `CONFIG_ESP_NETIF_L2_TAP=y`, `verified_by: scripts/0031-verify.mjs`. Row 12 is retired (ADR-0028) and
  not reused, so this is row 14, not 12.
- **CI wiring.** `package.json` adds `verify:l2tap`, and `.github/workflows/release.yml`'s `package` job
  runs it alongside the other per-slice verifies, so R11 holds (every `scripts/*-verify.mjs` is wired to
  an npm script and reached by CI).

**Existing code considered.** The `addedDefconfigLines` overlay and its `appendDefconfigLines` /
`applyAddedDefconfigLines` helpers (ADR-0013, slice-0014) are reused verbatim: this slice adds data, not
mechanism, which is the point of having keyed the field by defconfig basename. The verify follows
`scripts/0014-verify.mjs` and `scripts/0016-verify.mjs`. No change to `build.mjs` overlay logic.

## Verification

- **Overlay helper** (`test/rev-min-overlay.test.mjs`, slice-0014, run by `npm test`): the
  `appendDefconfigLines` / `applyAddedDefconfigLines` append-and-fail-loud behaviour this slice relies
  on is already covered; this slice adds a lock entry, not new helper code, so it adds no helper test.
- **Post-build integration** (`scripts/0031-verify.mjs`, wired as `verify:l2tap` in `package.json`,
  R11): given the built zip, asserts each enabled chip's base `<chip>/sdkconfig` carries
  `CONFIG_ESP_NETIF_L2_TAP=y`, exiting non-zero otherwise. Its error-gate half runs in CI in the
  `package` job. Covers DoD scenario 1.
- **CI build** (`release.yml`): both chips building green is the build half of DoD scenario 3.
- **Consumer-side hardware smoke-test** (recorded on the `adversary` adoption slice's `## As built`):
  the handoff's minimal sketch links and opens `/dev/net/tap` on the `m5stack-stamps3` target. This
  needs the physical board and the consumer-side pin update, so it is a measured result on the
  consumer's adoption slice (handoff step 2), not a wired CI check in this repo. Covers DoD scenario 2,
  the one that first exposed the bug.
- **Prior invariants unaffected** (the existing wired verifies: `verify:shape`, `verify:pins`,
  `verify:slim`, `verify:revmin`, `verify:psram`, `verify:esp-sr`, `verify:weak-deauth`,
  `verify:deps-lock`): all run on the same zip and must still pass, which is the no-regression half of
  DoD scenario 3. The dependency-drift gate (row 13) will register the `esp_vfs_l2tap.c.obj` addition
  through any transitive dep change; if the resolved tree drifts, `scripts/0027-verify.mjs` fails loud
  and the snapshot is re-blessed in a follow-up.

## As built

Filled at merge, in past tense, confirming each Definition-of-Done scenario was met or recording the
deviation. The rebuild and the consumer smoke-test are recorded in an amendment below at merge.
