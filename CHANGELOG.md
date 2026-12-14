# Changelog

Notable changes, newest first. This is a **hand-maintained** record. When the
project settles into tag-based releases, it can be replaced by a git-tag-generated
changelog.

---

## Unreleased

- **Update the stele method kit to 0.7.0 and raise Node from 20 to 22.** The updated linter
  needs Node 22.20 or later, so both workflows move to Node 22 and the docs ask for 22.20+.
  The kit's index builder now carries our backslash-escaping fix itself, so the local copy of
  it is gone and its regression tests run through `renderIndex`. No change to the built libs.

- **Extend the TinyUSB slim to the full DFU class as well (one missed flag).** Measured
  against the just-shipped v0.1.3 artifact pinned into the `adversary` consumer
  (2026-12-07, `nm --size-sort -S`): `_dfu_epbuf` is still 4,096 B in `.bss` from
  `libarduino_tinyusb.a(dfu_device.c.obj)` because the Arduino TinyUSB component exposes
  **two independent** DFU flags and slice-0033 disabled only one: `CONFIG_TINYUSB_DFU_RT_ENABLED`
  (DFU Runtime, `dfu_rt_device.c`) was turned off, but the full DFU class
  (`CONFIG_TINYUSB_DFU_ENABLED`, `dfu_device.c`, with `CONFIG_TINYUSB_DFU_BUFSIZE=4096`)
  survives as `=y` in the shipped sdkconfig. The ADR-0032 body miscounted the enumeration;
  neither consumer uses either DFU variant (we flash exclusively over USB-CDC). Append one
  more `CONFIG_TINYUSB_DFU_ENABLED=n` line to the overlay, extend `scripts/0033-verify.mjs`'s
  `SYMBOLS` list from six to seven, update the `addedDefconfigLinesComment` prose to spell
  out the DFU-RT / DFU distinction, and amend ADR-0032 with a `## Amendment — 2026-12-07`
  section recording the correction in place (repo CLAUDE.md allows appending Amendments).
  Expected additional reclaim ~4 KB of `.bss`, taking the cumulative v0.1.4 reclaim vs v0.1.1
  to ~15.9 KB (matching ADR-0032's original ~15 KB estimate; the magnitude was right, the
  flag enumeration was short by one). No consumer action beyond pinning to v0.1.4 instead of
  v0.1.3. (ADR-0032 Amendment, slice-0034)

- **Disable six unused TinyUSB class drivers (MSC, NCM, DFU_RT, MIDI, VIDEO, VENDOR)
  so consumers recover ~15 KB of boot `.bss`.** Measured in the `adversary` consumer's
  v0.1.1-linked `firmware.elf` (2026-12-07): the six driver objects inside
  `libarduino_tinyusb.a` carry ~15,870 B of static endpoint and interface buffers
  (`ncm_epbuf` 6,416 B, `_mscd_epbuf` 4,096 B, `_dfu_epbuf` 4,096 B, plus the three
  smaller classes). Both consumer firmwares (`adversary`, `esp32-wifi-sapper`) link
  only CDC (Serial) and HID (BadUSB keyboard + mouse); a repo-wide grep across
  `adversary/src/` confirmed no references to the other six classes. The buffers are
  reachable from TinyUSB's static class dispatch table so consumer-side linker
  `--gc-sections` (already active) cannot remove them; the removal must happen at
  archive build. The overlay now appends six `CONFIG_TINYUSB_*_ENABLED=n` lines to
  `configs/defconfig.common` through the existing `addedDefconfigLines` mechanism
  (no new build code, no new patch in `patches/`). A `package`-time check
  (`scripts/0033-verify.mjs`, `npm run verify:tinyusb-slim`, CLAUDE.md section 4
  invariant 14) asserts each enabled chip's base `sdkconfig` does not set any of the
  six symbols to `=y`, exiting non-zero otherwise. **MSC is the one deliberate
  tradeoff:** the `adversary` ledger carries a Tier 1 paid-pentester "dropped USB
  drive" feature that will need MSC someday; disabling now trades 4,160 B of per-boot
  RAM against a future repo bump when that feature is picked up. Reversible by
  removing the line and cutting a new release. CDC and HID stay at their Kconfig
  defaults (`=y`); this overlay does not touch them. (ADR-0032, slice-0033)

- **Re-bless the dependency-drift snapshots for both chips: `joltwallet/littlefs 1.23.1 → 1.23.4`.**
  Transitive-dep bump surfaced by `scripts/0027-verify.mjs` (invariant 13) on the first build after the
  L2TAP change above. The bump is unrelated to that change (the L2TAP flag touches no managed component;
  this is upstream joltwallet shipping three patch releases on the littlefs port between the `v0.1.1`
  snapshot and 2026-12-02). Re-blessed from the just-built green zip exactly as the gate's own hint
  prescribes (`unzip -p out/adv-*.zip <chip>/dependencies.lock > reference/dependencies.lock.<chip>`),
  with no other diff. Patch-only bump, no API surface change, no consumer action required. Recorded here
  rather than in a dedicated slice because this is the gate working as designed (ADR-0026): re-bless on
  intended drift, with the drift itself logged in the release notes so the next reader can trace which
  release absorbed which transitive bump.

- **Enable `CONFIG_ESP_NETIF_L2_TAP=y` for both chips so consumers can link `esp_vfs_l2tap_intf_register`
  and open `/dev/net/tap`.** The `adversary` LAN recon engine (its `adversary:ADR-0176` decision item 3) needs raw
  802.3 TX/RX on the STA netif for Phase 2 (fake-service beacons, poisoned ARP replies) and Phase 3
  (MITM frame rewrite between associated clients); Phase 1 pivoted to lwIP `etharp` only because the
  symbol was linker-undefined on `v0.1.1` (measured 2026-12-02 from the handoff at
  `adversary/scratchpad/arduino-libs-l2tap-rebuild-handoff.md`). The IDF 5.5 Kconfig gates the symbol
  and the `/dev/net/tap` VFS path on `CONFIG_ESP_NETIF_L2_TAP` (default n), unset in our shipped
  `defconfig.common`. The overlay now appends the line to `configs/defconfig.common` through the
  existing `addedDefconfigLines` mechanism (no new build code, no new patch in `patches/`); this is the
  first `defconfig.common` entry, which reaches every target in every build phase in one line because
  the symbol is chip-agnostic (`esp_vfs_l2tap.c` is compiled into `libesp_netif.a` for every target).
  A `package`-time check (`scripts/0031-verify.mjs`, `npm run verify:l2tap`, CLAUDE.md section 4
  invariant 14) asserts the flag resolves in each enabled chip's base `sdkconfig`, exiting non-zero
  otherwise. The companion `CONFIG_LWIP_RAW_API` is **not** enabled: Phase 2 runs on raw Ethernet via
  L2TAP and does not touch lwIP raw PCBs, the handoff hedges on it ("Confirm against the Phase 3 design
  when it's drafted"), and the handoff's short form `CONFIG_LWIP_RAW` is not the IDF Kconfig name, so
  appending it unchanged would silently no-op. A Phase 3 design slice in `adversary` can trigger a
  one-line follow-up here when it names the driver. (ADR-0030, slice-0031)

---

## v0.1.1 (2026-11-15)

Corrective release: withdraws patch #2 and re-ships patch #1 alone, built and published for `esp32` and
`esp32s3` (tag `v0.1.1`, release run `43727341068`). Boot-verified on device before the tag: the
M5StickC Plus2 (esp32 + 2 MB PSRAM, the board `v0.1.0` bricked) and the T-embed (esp32s3, 8 MB octal PSRAM)
both boot clean. `v0.1.0` is withdrawn (marked on its GitHub Release); it must not be used on esp32.

- **Withdraw patch #2 (`CONFIG_SPIRAM_ALLOW_BSS_SEG_EXTERNAL_MEMORY`); re-release with patch #1 alone.**
  Patch #2 shipped in `v0.1.0` and crash-loops **every esp32 board**: the flag activates `EXT_RAM_BSS_ATTR`
  for the Arduino core's own globals, which these libs place in `.ext_ram.bss` but never zero (PSRAM
  boot-init is off, ADR-0015), so the core dereferences the uninitialised `0xaa` fill and
  `LoadProhibited`-panics at boot (measured on-device, `esp32-wifi-sapper:ADR-0123`, reproduced on the
  M5StickC Plus2 and the CYD; esp32s3 unaffected, patch #2 is esp32-only). `ALLOW_BSS=y` with a late
  `psramInit()` is an invalid sdkconfig combination; its one driver (`esp32-wifi-sapper:ADR-0080`'s static
  manifest) was independently infeasible (polymorphic constructor runs before `psramInit()`) and no
  consumer uses the attribute, so it is removed, not fixed. The overlay drops the `configs/defconfig.esp32`
  append, `scripts/0022-verify.mjs` + `npm run verify:spiram-bss` are deleted, and CLAUDE.md section 4
  invariant 12 is withdrawn. Patch #1 (weak deauth symbol) is unaffected and still ships. `v0.1.0` is
  withdrawn as a consumer target; use the patch-#1-only re-release. On-device boot of an esp32 and an
  esp32s3 board is now a required pre-tag gate (ADR-0028 decision 4). (ADR-0028, slice-0029)

---

## v0.1.0 (2026-11-15)

Patches release: on top of `v0.0.2`'s component slim and sdkconfig link/boot fixes, added patch #1 (weak
deauth symbol), patch #2 (esp32 `SPIRAM_ALLOW_BSS`), and the `esp-sr` removal, built and published for
`esp32` and `esp32s3` (tag `v0.1.0`). Adopted by both consumer firmwares, then found on-device to
crash-loop every esp32 board through patch #2; patch #2 is **withdrawn** (see Unreleased, ADR-0028) and
`v0.1.0` must not be used on esp32.

- **Enable `CONFIG_SPIRAM_ALLOW_BSS_SEG_EXTERNAL_MEMORY` on the `esp32` libs (patch #2).** The consumer
  `esp32-wifi-sapper` overflowed classic-ESP32 static DRAM (`.dram0.bss` by 28816 bytes on the M5StickC
  Plus2) with two ~28 KB buffers, and the clean fix (tag them `EXT_RAM_BSS_ATTR` so they land in
  PSRAM-backed `.ext_ram.bss`) was unavailable because the precompiled libs shipped this flag unset,
  forcing a runtime `heap_caps_malloc` + placement-new workaround (`esp32-wifi-sapper:ADR-0080`). The
  overlay now appends `CONFIG_SPIRAM_ALLOW_BSS_SEG_EXTERNAL_MEMORY=y` to `configs/defconfig.esp32`
  through the existing `addedDefconfigLines` mechanism (no new build code), so the flag reaches the base
  `esp32/sdkconfig` and every esp32 variant `sdkconfig.h`. Both preconditions were already in place:
  `CONFIG_SPIRAM=y` and the PSRAM cache workaround off (`REV_MIN_3`, ADR-0013). It is a pure opt-in (only
  `EXT_RAM_BSS_ATTR`-tagged symbols move), so a no-PSRAM esp32 board is unaffected; scope is esp32 only
  (esp32s3 ships PSRAM boot-init off for a PSRAM-less reference board, ADR-0015). A `package`-time check
  (`scripts/0022-verify.mjs`, `npm run verify:spiram-bss`, CLAUDE.md section 4 invariant 12) asserts the
  flag is set on the base config and each variant header. The consumer can retire its runtime workaround
  and supersede `esp32-wifi-sapper:ADR-0080` with the attribute form on the release carrying this.
  (ADR-0021, slice-0022)

- **Ship `libnet80211.a` with the deauth sanity-check symbol weak (patch #1).** The two consumer
  firmwares (`adversary`, `esp32-wifi-sapper`) override `ieee80211_raw_frame_sanity_check` in
  `deauth.cpp` to permit raw management-frame TX, and run a fragile per-build `objcopy --weaken-symbol`
  hook so that override links; a `framework-arduinoespressif32-libs` reinstall silently reverts it.
  net80211 is a closed-source vendored blob (no source to patch), so the overlay now weakens the symbol
  in-build with `objcopy` on the archive, right after `build.sh`'s per-chip `idf-libs` step (new
  `weakenArchiveSymbols` lock field and the `injectWeakenArchiveSymbols` overlay helper, fail-loud if the
  symbol is renamed upstream). The shipped archive is weak-by-construction, so consumers retire their
  hook (their `ADR-0027`/`ADR-0029`). A `package`-time check (`scripts/0020-verify.mjs`, `npm run
  verify:weak-deauth`, CLAUDE.md section 4 invariant 11) asserts `nm` reports the symbol weak (`W`) on
  every chip. This is a verified vendored-binary weakening, which ADR-0019 distinguishes from the
  fragile consumer post-fetch rewrite that invariant 3 bans. (ADR-0019, slice-0020)

- **Removed `esp-sr`, the last unused component.** The two consumer firmwares link no speech-recognition
  API, so the overlay now drops `espressif/esp-sr` from both manifests that declare it (the builder's
  `main/idf_component.yml` host-side and arduino-esp32's own manifest in-container; its `ESP_SR` library
  self-disables via the esp-sr Kconfig symbols its guard reads), the
  `esp_sr` feature from the esp32s3 target in `configs/builds.json` (new `removedBuildFeatures` lock
  field and the `removeBuildFeatures` overlay helper), and esp-sr's dedicated `idf.py srmodels_bin` step
  from `build.sh` (`stripEspSrModelStep`): that step's target is registered by esp-sr's CMake, so keeping
  it after the component is gone would fail the esp32s3 build. The esp32s3 libs lose the `esp_sr/` model
  directory (`srmodels.bin`) and fall back to the common `FLASHSIZE_4MB` default (the `esp_sr` feature
  had forced 16MB), matching esp32. Scenario A shape parity now subtracts deliberately-removed per-chip
  subtrees (`removedChipSubtrees`), so dropping `esp32s3/esp_sr/` is explicit and reviewable while a kept
  root going missing still fails. A `package`-time check (`scripts/0018-verify.mjs`, `npm run
  verify:esp-sr`, CLAUDE.md section 4 invariant 10) asserts the model dir is gone and the flash size
  reverted; `scripts/0012-verify.mjs` already asserts esp-sr is absent from each chip's
  `dependencies.lock`. (ADR-0017, slice-0018)

---

## v0.0.2 (2026-11-14)

Drop-in parity release: the overlay now matches the Bruce precompiled blob closely enough for the two
consumer firmwares (`adversary`, `esp32-wifi-sapper`) to retire it with a one-line `platformio.ini` URL
swap on both chips. Two measured sdkconfig fixes (esp32 IRAM overflow, esp32s3 PSRAM-less boot loop),
the unused-component slim, and the source-pin reachability preflight, built and published for `esp32`
and `esp32s3` (release run `43635635877`, tag `v0.0.2`, asset
`adv-esp32-arduino-libs-v5.5-20261114-e68e301.zip`). Hardware-proven: the adversary `m5stick` links
clean (esp32), a PSRAM-less StampS3 Cardputer boots to the UI (esp32s3), and the USB-HID mouse jiggler
works.

- **Fixed the esp32s3 boot loop on PSRAM-less boards.** A `v0.0.1` hardware test boot-looped a StampS3
  Cardputer (no PSRAM): our esp32s3 quad/qspi libs enable `CONFIG_SPIRAM_BOOT_HW_INIT`, so the
  boot-time PSRAM hardware init aborts when no chip is present. IDF 5.5 split that symbol out of
  `SPIRAM_BOOT_INIT`, so the stock `defconfig.qio_ram`'s `# CONFIG_SPIRAM_BOOT_INIT is not set` no
  longer disabled the init. The overlay now appends `CONFIG_SPIRAM_BOOT_HW_INIT=n` to
  `defconfig.qio_ram`, matching the blob; the board boots on internal SRAM. `scripts/0016-verify.mjs`
  and standing invariant 9 guard it. (ADR-0015, slice-0016)
- **Fixed the esp32 drop-in: build for `ESP32_REV_MIN=3`.** A `v0.0.1` trial build measured that the
  unmodified esp32 libs overflow esp32 IRAM by 7272 bytes when a consumer firmware links against them
  (adversary `m5stick`), while both `esp32s3` targets and the reference blob link clean. The stock
  esp32 defconfig takes `REV_MIN=0`, which force-enables the PSRAM cache workaround and relocates libc
  into IRAM. The overlay now appends `CONFIG_ESP32_REV_MIN_3=y` to `configs/defconfig.esp32` (a new
  `addedDefconfigLines` lock field and the `appendDefconfigLines` overlay helper), matching the blob
  and dropping the workaround. Raises the minimum supported ESP32 silicon to rev 3.0, which the
  consumers already run on. Standing invariant 8 and `scripts/0014-verify.mjs` guard it. (ADR-0013,
  slice-0014)
- **Slimmed the build to what the consumers use.** Removed the unused Zigbee, RainMaker, TFLite-Micro
  and camera stack so the released libs no longer download or build it: `esp32-camera` and
  `esp-tflite-micro` from the builder's `main/idf_component.yml`, and the Zigbee pair plus the whole
  RainMaker cluster from arduino-esp32's own manifest. Arduino's manifest only exists inside the build
  container, so it is edited in-container by a dependency-free python remover the overlay injects into
  `build.sh` after the arduino checkout (ADR-0011); the builder image has no node. Every removed
  component's arduino library self-disables through a Kconfig symbol the component owns (measured, zero
  unconditional uses on esp32/esp32s3), so nothing needs patching. Also cleaned the now-orphaned
  `defconfig.common` symbols (Matter, RainMaker, Insights, Diagnostics) and the `-DCHIP_HAVE_CONFIG_H`
  Matter define, behaviour-neutral since the symbols are already undeclared. A `package`-time check
  (`scripts/0012-verify.mjs`, `npm run verify:slim`, CLAUDE.md section 4 invariant 7) asserts no removed
  component appears in either chip's resolved `dependencies.lock`. `esp-sr` is slated for its own slice
  (it is entangled with the builder's `esp_sr` feature). `managedComponentPins` is now empty
  (`esp-tflite-micro` was its only entry and is removed).

- **Source-pin reachability preflight.** A CI `pins` job proves every `UPSTREAM.lock`
  `sourcePins` commit is ancestor-reachable from the branch the builder clones, gating the
  `chips` matrix so an unreachable pin fails in seconds instead of at `git checkout` after a
  ~2h build (it cost run `43494803612`). Reachability is tested by ref-ancestry, not
  fetch-by-SHA, which GitHub answers even for unreachable objects (ADR-0009). Adds
  `sourcePinUpstreams` to the lock, `scripts/0010-verify.mjs` (`npm run verify:pins`), and
  CLAUDE.md section 4 invariant 6. Closes the ADR-0005 reachability-gate LEDGER item.
- **Every floating source must be pinned, enforced loud.** A shared `REQUIRED_SOURCE_PINS`
  contract makes both the preflight and `scripts/build.mjs` fail loud when `UPSTREAM.lock`
  drops `arduinoCommit` or `tinyusbCommit`, instead of silently cloning floating `master`
  heads (the ADR-0005 drift). Found by slice-0010's adversarial review.

---

## v0.0.1 (2026-11-13)

First tagged release: the unmodified baseline. Repo bootstrap plus the build fixes that got
both chips green. Patched ESP-IDF 5.5 + Arduino-core precompiled libs, shaped like
`framework-arduinoespressif32-libs`, built and published for `esp32` and `esp32s3` with no
patches applied (release run `43526028879`, tag `v0.0.1`). The release carries the zip, its
SHA-256, and the five-pin provenance manifest.

- **Thin-overlay builder fork established.** The repo owns a patched ESP-IDF 5.5 +
  Arduino-core precompiled-libs build as a thin overlay over
  `espressif/esp32-arduino-lib-builder`, pinned at commit `e68e301` (ADR-0001). It
  holds only our delta; the heavy build is upstream's, run in a digest-pinned
  Docker image in CI.
- **slice-0002 overlay landed, unproven.** `UPSTREAM.lock` (five-pin inputs),
  `scripts/build.mjs` (image/chip/package), `.github/workflows/release.yml` (the
  matrix gate), and `scripts/0002-verify.mjs` (drop-in shape parity against the
  measured Bruce-blob layout). No patches are applied: `v0.0.1` is the unmodified
  baseline the patch stack later builds on.
- **Doc method and quality bar vendored.** The stele method (immutable ADRs and
  slices, one mutable `LEDGER.md`, a zero-dependency linter, index builder, and
  pre-commit hook) and a `node:test` suite guarding the build helpers.
- **Repo infrastructure added.** License, code of conduct, contributing and
  security policies, issue and PR templates, Dependabot, a lint/test CI workflow,
  and CodeQL scanning.
- **ADR-index cell escaping hardened.** `scripts/build-index.mjs` now escapes the
  backslash before the pipe, so a title carrying either character cannot corrupt
  the generated table (CWE-116, first CodeQL finding); covered by a regression test.
- **IDF version now selected explicitly (ADR-0003).** The first heavy CI build
  revealed the upstream builder defaults to ESP-IDF `release/v5.3`, so the overlay
  was silently building 5.3, not the 5.5 the consumers need. `UPSTREAM.lock` gains
  `upstream.idfBranch` (`release/v5.5`), passed to `build.sh -I`; the build fails
  loud if it is absent. Also fixed the container `safe.directory` so in-container
  git works on the runner-owned mount.
- **All floating build inputs pinned to one snapshot (ADR-0005).** The builder
  also clones ESP-IDF, arduino-esp32, and tinyusb at floating branch heads, which
  drift apart and broke both chips (tinyusb master dropped a file the pinned CMake
  lists; arduino master needed an esp_matter header its floating range lacked).
  `UPSTREAM.lock` now carries `sourcePins` fixing all three to the exact commits
  of that snapshot (IDF via `build.sh -i`, arduino and tinyusb via force-checkouts
  the overlay injects into `build.sh`), and `esp_matter` is pinned to `1.4.1`. Each
  pin must be reachable from a clonable ref on its upstream; arduino is pinned to the
  espressif-upstream base commit the blob compiled from (`9b3364c6`), not the blob's
  own downstream-fork wrapper SHA, which is byte-identical in source but unreachable
  from any espressif ref (ADR-0005, incl. its 2026-11-13 amendment). This supersedes
  ADR-0003's float-the-branch choice.
- **Unused managed components removed, starting with esp_matter (ADR-0006).** With the source
  pins fixed, the build reached a deep compile failure on both chips: `esp_matter`'s OpenThread
  console (`esp_matter_console_otcli.cpp`) needs a Thread config that is off on esp32/esp32s3. The
  reference blob built it only because it used bruce's lib-builder fork config, not espressif's
  stock one. The consumer firmwares use no Matter/Thread/Zigbee/ML APIs, so rather than adopt
  Bruce's config, the overlay now removes components the consumers never use from the builder's
  `main/idf_component.yml` (`removedComponents` in `UPSTREAM.lock`, applied by
  `removeManagedComponents`). Removing `esp_matter` also self-disables arduino-esp32's Matter
  library, which is guarded by `CONFIG_ESP_MATTER_ENABLE_DATA_MODEL`. `esp_matter` is no longer in
  `managedComponentPins`. The rest of the unused stack still builds and is tracked for a follow-up
  slimming in the ledger.
- **Builder C++ standard bumped to C++20 (ADR-0007).** With the components right, the build reached
  the real compile and failed on both chips with the same error class: `emplace_back(a, b)` on a
  braceless-aggregate struct (`HTTPClient::RequestArgument` on esp32, `esp-dl`'s `img_s` on esp32s3),
  which is legal only from C++20 (P0960). The builder's `idf-release_v5.5` branch forces the whole
  project to `-std=gnu++17` (appended after IDF 5.5's own `-std=gnu++2b`, so it wins) via its root
  `CMakeLists.txt`, while the arduino master base we pin (ADR-0005) needs C++20. Espressif's own
  builder master already carries `-std=gnu++2a` on that line; the overlay now rewrites the cloned
  builder's `CMakeLists.txt` to match (`builderCxxStandard` in `UPSTREAM.lock`, applied by
  `setBuilderCxxStandard`, fail-loud if the expected flag is absent).
- **tinyusb re-pinned to the stock builder's era (ADR-0008).** With C++20 in place, esp32
  built fully green and esp32s3 reached `arduino_tinyusb/src/dcd_dwc2.c`, failing with
  `'dwc2_regs_t' has no member named 'ghwcfg2_bm'` and `conflicting types for
  'dcd_edpt_xfer'`. That driver is vendored by the lib-builder and compiled against the
  tinyusb it clones; ADR-0005 had pinned tinyusb to the blob's 2025-12-05 commit
  (`93b53158`), whose upstream had since dropped the DWC2 `_bm` register API the builder's
  Jan-2025 vendored driver uses. The blob's snapshot is coherent with the blob's own builder
  fork, not with the stock espressif builder we build on. `tinyusbCommit` is now
  `91214b46` (tinyusb master at the builder's own commit date), what the stock builder would
  itself have cloned. This refines ADR-0005's tinyusb value (a source pin's anchor is the
  stock builder's era, not the blob's); the IDF and arduino pins already matched the builder.
- **Manifest parser fixed to the builder's real `versions.txt` format.** With both chips
  green for the first time (run `43517943974`), the `package` step failed resolving the
  provenance commits: `could not resolve idf/arduino commits from esp32 versions.txt`. The
  stock builder writes one short commit per line (`esp-idf: 8410210c9a0`), but
  `parseVersionsText` assumed a two-token `<name>: <branch> <sha>` line and captured the
  second token, so it matched nothing. The regex (and its test fixtures, previously green
  against an invented format) now match a hex SHA immediately after the label, failing loud
  on any other shape so a branch name can never be recorded as a provenance commit. The whole
  `package` + Scenario A/C/D verify was replayed locally against the real chip artifacts.
- **Managed-component versions pinned (ADR-0004).** Upstream declares
  `esp-tflite-micro` (and camera/sr/matter) as floating minimums, so the component
  manager resolved a newer `esp-tflite-micro` that broke the build by forcing
  `-std=c++11` on its own C++17 code. `UPSTREAM.lock` now carries
  `managedComponentPins`, applied to the cloned builder's `main/idf_component.yml`
  before build; `esp-tflite-micro` is pinned to `==1.3.5`, the version inside the
  reference blob the consumers run today. The other floating components remain
  tracked in the ledger.

The pipeline is now proven: the `v0.0.1` tag built green across both chips and
published the Release, so standing invariants 4 and 5 moved from `pending (LEDGER)`
to `verified_by` and the ledger's deferral closed.
