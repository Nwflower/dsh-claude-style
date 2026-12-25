# Testing and gates

Read [D92](adr/D92-testing-evidence-and-selection.md) before choosing test layers or changing how a run is selected. `npm run verify` is the single entry for test runs; [the command reference](COMMANDS.md) lists the supporting commands, and [DEVELOPMENT.md](DEVELOPMENT.md#development-checks) describes when to run a spec during development.

## Spec entry surfaces

The spec entry surfaces (D92) are `packages/client/src/pure.ts` for stateless logic specs and `packages/client/src/mechanisms.ts` for DOM mechanism specs; every export must be imported by at least one spec. Add a browser or host spec at `packages/testing/specs/<layer>/<capability>/<name>.spec.ts` with the required `@capability`, `@features` and `@risk` header; Node host and property checks live in `packages/testing/smoke/`.

## Spec timing and expectations

A spec runs on a cloud runner whose frame takes far longer than a local one, and on a host that moves under it:

- Wait for an observable condition — text reaching a width, a colour settling, three consecutive frames that do not overflow, a fixture leaving — where a fixed pause reads a value mid-transition.
- Compute a tolerance from the measured frame duration and the distance the value covers in one frame, never from a figure estimated on a fast machine.
- Start from the state the walkthrough assumes: close the host panel an earlier scenario opened, and stop at conditions rather than at an index that a collapsed section has since invalidated.
- Take an expected value from the table it comes from — the copy table, the surface table, the token set — so a renamed label or a moved colour leaves no stale expectation behind.

## Gates and ledgers

| Ledger / Gate | Enforced by | Policy |
|---|---|---|
| `importance-unreachable.json`, `document-lookups.json`, `quarantine.json`, `skin-literals.json`, `unkeyed-selectors.json`, `nested-ternaries.json` (under `packages/testing/data/`) | `scripts/ci/ci-scope.mjs` (`--ledgers`) and `npm run lint` | Ratchet only (counts may shrink or stay equal, never grow) |
| `packages/testing/data/element-collections.json` | `npm run lint` (regenerate via `npm run element-collections`) | Exact match with browser element-keyed collections; document lifetime tier (`docs/ARCHITECTURE.md`) |
| `packages/testing/data/appearance.json` & `importance-ledger.json` | `scripts/ci/ci-scope.mjs` (`--appearance`), `appearance` & `importance` scenarios | Compact v2 mode-baseline appearance snapshot and `!important` justification ledger |
| File size stop line (750 lines) & copy-paste (`jscpd`, 0 clones) | `npm run lint` (`scripts/checks/lint.mjs`) | Hard fail across TS/JS/CSS sources |
| Nested conditional expressions & unexplained empty `catch` blocks | `npm run lint` (`scripts/checks/language-rules.mjs`) | Hard fail across TS/JS sources; existing nested conditional counts are a shrink-only ledger; rule tests run with lint |
