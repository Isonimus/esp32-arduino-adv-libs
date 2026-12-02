#!/usr/bin/env node
// Verify (slice-0031, ADR-0030 / repo rule 3). The unattended error-gate half of the L2 TAP enable:
// given the built release zip, asserts that each enabledChips base <chip>/sdkconfig carries
// CONFIG_ESP_NETIF_L2_TAP=y, so esp_vfs_l2tap_intf_register and the /dev/net/tap VFS path are linkable
// for the adversary LAN recon consumer (ADR-0030). "It opens /dev/net/tap on the real board" is the
// other half, proven by the consumer-side hardware smoke-test (handoff step 2); this proves the config
// that unblocks the link is set and guards against a rebuild dropping it or an upstream rename
// (CLAUDE.md section 4 invariant 14).
//
//   node scripts/0031-verify.mjs <built-release.zip>
//
// It reads enabledChips from UPSTREAM.lock (single source of truth) so an added chip is covered without
// editing this script, and writes the per-chip findings to .verify-out/ for human review; the pass/fail
// decision is fully automatic.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCK_PATH = join(REPO_ROOT, 'UPSTREAM.lock');
const OUT_PATH = join(REPO_ROOT, '.verify-out', '0031-l2tap.json');

// The sdkconfig symbol that gates esp_vfs_l2tap_intf_register and the /dev/net/tap VFS path
// (components/esp_netif/Kconfig in IDF 5.5, default n). Our overlay appends it to defconfig.common via
// addedDefconfigLines (ADR-0030, slice-0031), so it must land in each enabled chip's resolved base
// sdkconfig; checking the base (not the per-variant sdkconfig.h) is sufficient because defconfig.common
// feeds every build phase on every chip, and the base sdkconfig is what the arduino-core link sees.
const SYMBOL = 'CONFIG_ESP_NETIF_L2_TAP';
const ENABLED_LINE = `${SYMBOL}=y`;

function extractSdkconfig(zipPath, chip) {
  const entry = `${chip}/sdkconfig`;
  let text;
  try {
    text = execFileSync('unzip', ['-p', zipPath, entry], { encoding: 'utf8' });
  } catch (cause) {
    throw new Error(`0031-verify: could not read ${entry} from ${zipPath} (is the chip built and packaged?)`, { cause });
  }
  if (!text.trim()) throw new Error(`0031-verify: ${entry} is empty in ${zipPath}`);
  return text;
}

function main(argv) {
  const zipPath = argv[2];
  if (!zipPath) throw new Error('usage: node scripts/0031-verify.mjs <built-release.zip>');
  const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8'));
  const chips = lock.enabledChips ?? [];
  if (!chips.length) throw new Error('0031-verify: UPSTREAM.lock has no enabledChips; nothing to prove');

  const results = [];
  let failed = false;
  for (const chip of chips) {
    const sdkconfig = extractSdkconfig(zipPath, chip);
    const lines = sdkconfig.split('\n');
    const present = lines.includes(ENABLED_LINE);
    results.push({ chip, present });
    if (!present) {
      failed = true;
      console.error(`FAIL  ${chip}/sdkconfig: ${ENABLED_LINE} absent (esp_vfs_l2tap_intf_register will be linker-undefined on the consumer)`);
    } else {
      console.log(`ok    ${chip}: ${ENABLED_LINE} present`);
    }
  }

  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, `${JSON.stringify({ zip: zipPath, symbol: SYMBOL, results }, null, 2)}\n`);
  if (failed) {
    console.error(`l2tap verification failed; see ${OUT_PATH}`);
    process.exit(1);
  }
  console.log(`l2tap verified across ${chips.length} chip(s); findings in ${OUT_PATH}`);
}

main(process.argv);
