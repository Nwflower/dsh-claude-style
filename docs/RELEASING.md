# Releasing

This is the release procedure for maintainers. The workflows under `.github/workflows/`, the Release workflow and `scripts/release/` carry the executable versioning, verdict checking, packing, publishing and GitHub Release details; `scripts/release/changelog.mjs` defines and validates the CHANGELOG format.

- Release requires a green full matrix on the commit you tag, locally `npm run verify -- --full` or through the cloud CI workflow.
- Start the cloud matrix on the commit you are about to tag: `gh workflow run CI --ref master`. Only a `workflow_dispatch` run carries every lane — `smoke-windows` and `e2e` skip pushes, the macOS lane runs nothing else — and the verdict keeps the run whose `head_sha` is the tagged commit (D92).
- Tag a commit that carries code. On `push` and `pull_request`, a documentation-only commit skips the build and spec lanes (`workflow_dispatch` runs every lane), and the verdict reads a skipped lane as no judgement at all.
- Bump `version` in `package.json` by hand. No script writes that field, and the tag is compared against it only after the tag is pushed.
- Write the release section before tagging: `npm run changelog -- --release <version>` moves `docs/changes/` into `docs/CHANGELOG.md` and empties the directory. `changelog:check` refuses an `[Unreleased]` heading and knows nothing about whether the current version has a section.
- Run the five checks the release job reruns after publishing `dev`: `npm run lint`, `npm run docs:check`, `npm run changelog:check`, `npm run agents:check`, and `npm run build` (plus `node scripts/release/changelog.mjs --notes <version>` to verify the version section exists).
- Push `git tag v<version>`. The workflow verifies the manual CI verdict, checks the tag against `package.json` and `docs/CHANGELOG.md`, packs once, publishes `dev`, rechecks the tree and rebuilds, writes `dist` and moves the tag onto the packaged commit, publishes `latest` (or `next` for a version carrying a hyphen), and creates or updates the GitHub Release.
- The tag ends on the dist commit, which has no run of its own: pushing the same tag again finds no matrix. Fix forward with a new version.
