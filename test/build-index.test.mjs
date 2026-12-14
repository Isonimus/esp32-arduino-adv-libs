// Regression tests for the markdown-cell escaping in scripts/build-index.mjs. The index is
// generated from ADR frontmatter, so a title carrying a table meta-character (`|`) or a
// backslash must be escaped or it corrupts the generated table (CWE-116, incomplete
// sanitization). These fail if the escaping drops either character or orders them wrongly.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderIndex } from '../scripts/build-index.mjs';

const doc = (data) => ({ ok: true, data });

// scripts/build-index.mjs is vendored from stele and keeps its escaping helper private, so
// these go through renderIndex: an export added there would be lost on the next update.
const rowTitled = (title) => {
  const index = renderIndex([doc({ id: '1', title, type: 'architecture', status: 'accepted' })]);
  return index.split('\n').find((line) => line.startsWith('| 0001 |'));
};

test('a lone pipe is escaped so it cannot split a row', () => {
  assert.equal(rowTitled('a|b'), '| 0001 | a\\|b | accepted |');
});

test('the backslash is escaped first, so it cannot consume the pipe escape', () => {
  // Pipe-only escaping yields 'a\b\|c', and escaping the pipe first doubles its own escape.
  assert.equal(rowTitled('a\\b|c'), '| 0001 | a\\\\b\\|c | accepted |');
});

test('an ordinary title is left untouched', () => {
  assert.equal(
    rowTitled('fork model and release shape'),
    '| 0001 | fork model and release shape | accepted |',
  );
});
