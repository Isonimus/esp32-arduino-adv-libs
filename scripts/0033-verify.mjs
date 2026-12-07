#!/usr/bin/env node
// Verify (slice-0033, ADR-0032 / repo rule 3). The unattended error-gate half of the
// unused-TinyUSB-classes slim: given the built release zip, asserts that each enabledChips
// base <chip>/sdkconfig DOES NOT set any of the six class-driver flags to =y. A Kconfig-
// disabled symbol renders as either absent or `# CONFIG_X is not set`; either is pass. The
// failure mode we gate against is a dropped overlay that lets the Kconfig default (=y)
// survive into the shipped archive, which would keep the ~15 KB of .bss in libarduino_tinyusb.a
// that both consumers (adversary, esp32-wifi-sapper) are reclaiming.
//
// Measured basis: ADR-0032 Context. Mechanism: UPSTREAM.lock.addedDefconfigLines.defconfig.common
// adds six CONFIG_TINYUSB_*_ENABLED=n lines; build.sh composes defconfig.common into every build
// phase on every target. Checking the base chip sdkconfig (not the per-variant sdkconfig.h) is
// sufficient because defconfig.common feeds every phase on every chip, and the base sdkconfig is
// what the arduino-core link sees.
//
//   node scripts/0033-verify.mjs <built-release.zip>
//
// Reads enabledChips from UPSTREAM.lock (single source of truth) so an added chip is covered
// without editing this script, and writes per-chip findings to .verify-out/.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCK_PATH = join(REPO_ROOT, 'UPSTREAM.lock');
const OUT_PATH = join(REPO_ROOT, '.verify-out', '0033-tinyusb-slim.json');

// The seven TinyUSB class symbols the overlay disables. Must match the UPSTREAM.lock entry
// (slice-0033 set six, slice-0034 added CONFIG_TINYUSB_DFU_ENABLED after measuring that the
// full-DFU class is a separate flag from DFU_RT; ADR-0032 + Amendment 2026-12-07). Order
// matches the alphabetical order in the lock for readability.
const SYMBOLS = [
  'CONFIG_TINYUSB_DFU_ENABLED',
  'CONFIG_TINYUSB_DFU_RT_ENABLED',
  'CONFIG_TINYUSB_MIDI_ENABLED',
  'CONFIG_TINYUSB_MSC_ENABLED',
  'CONFIG_TINYUSB_NCM_ENABLED',
  'CONFIG_TINYUSB_VENDOR_ENABLED',
  'CONFIG_TINYUSB_VIDEO_ENABLED',
];

function extractSdkconfig(zipPath, chip) {
  const entry = `${chip}/sdkconfig`;
  let text;
  try {
    text = execFileSync('unzip', ['-p', zipPath, entry], { encoding: 'utf8' });
  } catch (cause) {
    throw new Error(`0033-verify: could not read ${entry} from ${zipPath} (is the chip built and packaged?)`, { cause });
  }
  if (!text.trim()) throw new Error(`0033-verify: ${entry} is empty in ${zipPath}`);
  return text;
}

// A symbol is "disabled" if no line sets it to =y. In Kconfig's sdkconfig output a disabled
// symbol is either completely absent (if no explicit directive in any fed defconfig) or rendered
// as `# CONFIG_X is not set`. The strict test is "no =y line," because the failure we gate
// against is a dropped overlay that lets the Kconfig default (=y) land in the shipped file. A
// symbol rendered neither =y nor "is not set" nor absent would be an unexpected state (e.g. =m,
// which Kconfig does not use here) and we report it as a fail.
function classifySymbol(sdkconfig, symbol) {
  const lines = sdkconfig.split('\n');
  const enabledLine = `${symbol}=y`;
  const notSetLine = `# ${symbol} is not set`;
  if (lines.includes(enabledLine)) return 'enabled';
  if (lines.includes(notSetLine)) return 'notset';
  // Absent is fine (default would be =y from Arduino's Kconfig, so an absent line with the
  // overlay applied would mean the append went somewhere that did NOT feed this phase; still
  // not =y, still pass, but flag it as 'absent' in the findings for review).
  const anyMatch = lines.some((l) => l === enabledLine || l === notSetLine || new RegExp(`^${symbol}=`).test(l));
  return anyMatch ? 'other' : 'absent';
}

function main(argv) {
  const zipPath = argv[2];
  if (!zipPath) throw new Error('usage: node scripts/0033-verify.mjs <built-release.zip>');
  const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8'));
  const chips = lock.enabledChips ?? [];
  if (!chips.length) throw new Error('0033-verify: UPSTREAM.lock has no enabledChips; nothing to prove');

  const results = [];
  let failed = false;
  for (const chip of chips) {
    const sdkconfig = extractSdkconfig(zipPath, chip);
    const perChip = { chip, symbols: {} };
    for (const sym of SYMBOLS) {
      const state = classifySymbol(sdkconfig, sym);
      perChip.symbols[sym] = state;
      if (state === 'enabled') {
        failed = true;
        console.error(`FAIL  ${chip}/sdkconfig: ${sym}=y (overlay dropped; TinyUSB class driver still linked)`);
      } else if (state === 'other') {
        failed = true;
        console.error(`FAIL  ${chip}/sdkconfig: ${sym} has unexpected state (not =y, not "is not set"); inspect`);
      } else {
        console.log(`ok    ${chip}: ${sym} ${state === 'notset' ? '"is not set"' : 'absent'}`);
      }
    }
    results.push(perChip);
  }

  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, `${JSON.stringify({ zip: zipPath, symbols: SYMBOLS, results }, null, 2)}\n`);
  if (failed) {
    console.error(`tinyusb-slim verification failed; see ${OUT_PATH}`);
    process.exit(1);
  }
  console.log(`tinyusb-slim verified across ${chips.length} chip(s), ${SYMBOLS.length} symbol(s); findings in ${OUT_PATH}`);
}

main(process.argv);
