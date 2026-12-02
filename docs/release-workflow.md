# Release workflow

The operator-side playbook for cutting a release: the sequence of human actions, the two
not-obvious-from-the-code gotchas, and what each step costs. The *mechanism* (how
`release.yml` builds, what the invariants are, how pins resolve) lives in
[`../adr/0001-fork-model-tracking-patch-conventions-release-shape.md`](../adr/0001-fork-model-tracking-patch-conventions-release-shape.md),
the `adr/` corpus, and `../CLAUDE.md` section 4. This file is the *how to drive it*.

## Happy path

Every change ships the same way, whether it's a one-line sdkconfig append or a whole new
patch.

1. **Branch + PR.** Feature branch, open the PR against `main`. The lint-only `ci.yml`
   runs on PRs; the full build (`release.yml`) does **not** — see gotcha 1 below. Review
   happens on the PR; the ADR + implementing slice + invariants row + verify ship as one
   atomic commit (stele:ADR-0001: ADR and the code it governs land together).
2. **Squash-merge to `main`.** Triggers `release.yml` in **Scenario-B gate** mode: image +
   both chips + all verifies run, nothing is published. Historical runs: ~16–20 min.
3. **If the build goes red on `verify:deps-lock`**, see gotcha 2: re-bless and retrigger.
4. **If green, tag `vX.Y.Z` and push the tag.** Same workflow, publish-arm active:
   image + both chips + all verifies + `gh release create` with the zip, its SHA-256, and
   `manifest.json` attached. Another ~16–20 min.
5. **Update [`../README.md`](../README.md) "Consume a release"** with the new pin URL in
   the same change that cut the release (slice's *As built*), so the live doc never lags
   the artifact it points at.
6. **Fill the slice's `## As built` section** in a short amendment: in past tense, confirming
   each DoD scenario was met (or recording deviations). Hardware spot-checks happen on the
   consumer side where the hardware lives; cite them, don't rerun them here.

Commit messages carry no attribution trailers (global CLAUDE.md §5), including for the
merge commit (`gh pr merge --squash --subject ... --body ...`).

## Gotcha 1: `release.yml` does not run on feature branches

`.github/workflows/release.yml`'s `on:` block is `push` to `main`/`master` and `v*` tags,
plus `workflow_dispatch`. **It does not trigger on pull requests.** A feature branch gets
the lint-only `ci.yml` only. That is deliberate (a Docker build per PR push would be
wasteful), but it means the full build only ever runs after a merge.

Implication: a PR can be green on lint and still fail on merge. The first commit after a
long-lived branch is the most exposed. If you need to pre-flight an uncertain change,
`gh workflow run release.yml --ref <branch>` dispatches it on-demand without merging.

## Gotcha 2: `verify:deps-lock` catches unrelated upstream drift

Invariant 13 (`scripts/0027-verify.mjs`, ADR-0026) fails the build the moment any resolved
transitive component in `<chip>/dependencies.lock` drifts from the committed
`reference/dependencies.lock.<chip>` snapshot. That snapshot is pinned on the last green
build, not on an upstream release train, so an unrelated patch bump of any transitive dep
(e.g. `joltwallet/littlefs 1.23.1 → 1.23.4`, measured 2026-12-02 during the v0.1.2 cut)
fails the first build after some time has passed, with no relation to the change on hand.

This is the gate working as designed. When it fails:

1. **Read the diff the gate prints.** It names exactly which component, which version, which
   content hash, per chip. If the diff is *not* obviously a patch bump of a transitive, stop
   and investigate — your change may have altered the manifest surface area unexpectedly.
2. **Download the just-built green zip** from the failed run's artifact:
   ```sh
   gh run download <run-id> --name release-bundle --dir <tmpdir>
   ```
3. **Re-bless both snapshots** from the zip (the gate prints the exact command):
   ```sh
   unzip -p <tmpdir>/adv-*.zip esp32/dependencies.lock   > reference/dependencies.lock.esp32
   unzip -p <tmpdir>/adv-*.zip esp32s3/dependencies.lock > reference/dependencies.lock.esp32s3
   ```
4. **Log the bump in `CHANGELOG.md`** under `## Unreleased`, so the release notes record
   which transitive bump this release absorbed. A silent re-bless is a defect: the next
   reader cannot trace which release accepted which upstream change. Separate atomic commit
   (`chore(deps-lock): re-bless …`), not entangled with the feature.
5. **Push.** The push alone **does not retrigger `release.yml`** — its `paths:` filter does
   not watch `reference/**` (known bug, [`../LEDGER.md`](../LEDGER.md) line citing
   ADR-0026). Dispatch it manually:
   ```sh
   gh workflow run release.yml --ref main
   ```
6. **Watch the dispatched run go green**, then proceed to tagging.

## Watching a run from the terminal

`gh run watch <id> --exit-status --interval 30` blocks until the run finishes, exits
non-zero on failure, and is the right tool for a long watch. `gh run view <id> --json
conclusion,jobs` gives a machine-readable status. `gh run view --job <job-id> --log` fetches
the full log of one job for post-mortem.

## When something was wrong

A tagged release that reaches consumers but turns out broken is **withdrawn**, not deleted:
mark the GitHub Release withdrawn in-place (so the URL still resolves and the audit trail
stays intact), cut a superseding tag with the fix, and write a **new** ADR superseding the
old (never edit the old — stele:ADR-0001 immutability). The v0.1.0 → v0.1.1 withdrawal and
the ADR-0021 → ADR-0028 supersession pair is the shape to copy.

A pre-tag build that failed and was fixed in the same session needs no supersession: the
failed run is history, the retry is the record.
