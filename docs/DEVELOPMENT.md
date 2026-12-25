# Development rules and workflow

This guide covers changes to implementation, code comments and contributor documentation. The package map and cross-module invariants are in [ARCHITECTURE.md](ARCHITECTURE.md); read the decisions a change touches in [docs/adr/](adr/README.md). Visual changes also follow [STYLE.md](STYLE.md), spec changes follow [TESTING.md](TESTING.md), and publishing follows [RELEASING.md](RELEASING.md).

## Code and dependencies

- Import needed libraries directly; never guard imports with try/catch. The one exception is the host half's guarded schemastery import in `packages/host/src/settings.ts`, its reason beside it; any new exception carries its reason beside the import the same way (D12).
- Do not reinvent a wheel to avoid a dependency. The package has zero *runtime* dependencies: React and the host packages come from the host at runtime, while browser helper libraries such as Marked, DOMPurify and KaTeX stay in `devDependencies` and bundle into their deferred chunk (D36).
- Fail fast: throw where the error is, never swallow it, never fall back silently. A catch is allowed only where it isolates one failure from the rest or where the comment beside it states why the error may stop there (D12).
- Do not nest conditional expressions; use `if`/`else`, early returns or an extracted function for nested branches. Existing occurrences are recorded in `packages/testing/data/nested-ternaries.json`, and each recorded count only shrinks.
- A `catch` block with no executable statement is allowed only when a comment inside it says why ignoring the error is safe (D12); handle or rethrow the error otherwise.
- No mocks, no fake implementations, no workarounds that exist only to make tests pass.
- Never hand-write a parser for a mature file format; use a library, or avoid parsing.
- Authored changes — new logic, copy, rules — go through the edit tools. Mechanical transformations across files (moving, renaming, rewriting paths, migrating syntax) may be scripted: the script lives in `.debug/`, its whole diff is read afterwards and the gates are passed; the script never writes new logic.
- Read the ADRs a structural change touches before making it; never contradict one. A direction is overturned by writing the replacing ADR first, naming the numbers it replaces (D48).
- A change earns an ADR only by D48's threshold. One-time moves go to `docs/changes/` and the commit message; tool-enforceable rules go to lint or the build checks; an ADR constrains future changes with reasoning the code and tests cannot carry.

## Comments

- A comment earns its place when it preserves information the code cannot carry by itself: the reason for a shape, a host or external contract, an ordering or timing constraint, a failure mode, or an invariant a future change must preserve.
- Delete comments that restate names or control flow, repeat a nearby comment or document, narrate a change, record temporary debugging or one-off measurements, or preserve commented-out code.
- Keep each comment beside the code it constrains. Combine adjacent comments that state one fact, and use the language and comment syntax already used by the file.
- Update an attached comment in the same change as its code. Verify a questionable claim against the current implementation, its callers, its tests and the cited ADR; remove a claim that cannot be established.
- Comments describe the current code. They never address an agent, quote a conversation, preserve a work log, or direct a future cleanup.
- A `TODO` or `FIXME` stays only while it names a concrete follow-up and the condition that makes it necessary. Remove it once that condition is gone.
- Preserve machine-readable and legal text exactly: shebangs, license notices, generated markers, tool and suppression directives, schema `$comment` fields, and generated-region markers in documentation. Preserve an ADR citation when that decision constrains the code. A generated comment is changed in its generator or source data.
- Do not add a comment merely to satisfy a style rule. Prefer a clearer name or a smaller function when the code itself can carry the fact.

## Change workflow

1. Change source and data files under `packages/client/src/`, `packages/host/src/`, `packages/contracts/src/`, `packages/engine/`, `packages/assets/`, `packages/client/data/`, `packages/host/data/`, or `locale/`; never edit `lib/` (D47).
2. Run `npm run build`, or keep `npm run dev` running while iterating. The live page answers what only it shows; a build never waits on the test lock. Browser verification goes through the browser tools the session provides when it has them: `browser_navigate`, `browser_snapshot`, `browser_screenshot`, `browser_console` and `browser_network` read the live page. The Playwright entrypoints carry page-context expressions, viewport and theme matrices, feature isolation, scripted scenario runs and the staged lanes `npm run verify` dispatches (D92). [DEBUGGING.md](DEBUGGING.md) describes live-page inspection.
3. For visual changes, follow the checklist in [STYLE.md](STYLE.md#visual-change-checklist).
4. Sync documents: the bilingual READMEs change together, a behavior change adds one file under `docs/changes/`, and a direction change adds its replacing ADR before the code. Regenerate affected indexes. Committed judgment records move with the change that moves them. Public documentation — the bilingual READMEs and CHANGELOG — never shows decision numbers.
5. Test layers, selection and cloud verdicts follow D92 and `.github/workflows/`; those files carry the operational detail.

### Development checks

During development a change is carried by `npm run build` and the live page, and a commit or push waits on no test run. The browser lanes are run together before a release (D92). A spec the change touches may be run on its own (`npx vitest run <path>`, `node packages/testing/stand-in.mjs --spec <id>`) when its answer is what the work needs.

## Common change entrypoints

| Task | Starting files |
|---|---|
| Add a preference or host selector | `packages/contracts/src/prefs.ts`, `packages/contracts/src/dom.ts`, `packages/contracts/src/table.ts`, feature `*.manifest.ts` |
| Add a feature handle or global stylesheet | `Handles` in `packages/client/src/core/scheduler.ts`; `THEME_SHEETS` in `scripts/build/build.mjs` |
| Edit design tokens, motion, palette cards | `packages/client/src/theme/tokens.json` (regenerates tables in `docs/STYLE.md` on build) |
| Edit model copy or vendor ordering | `packages/client/data/model-descriptions.json` (read D5, D79) |
| Edit message actions, fork lineage, or workspace checkpoints | `packages/host/src/session-rewind.ts`, `packages/host/src/session-directory.ts`, `packages/client/src/features/message-actions/` (read [D111](adr/D111-rewind-yields-to-dsh-rewind.md); keep plan–confirm–fork–commit, inherited checkpoints, active-revision visibility and teardown in sync, prefer `workingDirectory` with `header.cwd` fallback, and keep non-local `workingDirectoryHost` turns message-only; run real Git host checks and all three message-action browser scenarios) |
| Edit archived-session deletion or storage reservations | `packages/host/src/session-delete.ts`, `packages/host/src/host-services.ts`, `packages/client/src/features/workspace/archived-actions.ts` (probe `capabilities().delete` and `reserveDeletion` on `sessionPersistence`, reserve before archive changes, `delete()` with `finally` release, return conflict/unsupported codes without falling back to `rmSync`, and keep legacy realpath removal when unoffered; run host smoke) |
| Edit working-directory or execution-host display | `packages/host/src/session-directory.ts`, `packages/host/src/session-panel.ts`, `packages/client/src/shared/execution-host.ts`, `packages/client/src/features/session-panel/environment-rows.ts` (keep `host` in `SessionPanelValue` and read the live `workingDirectoryHost` projection on the row) |
| Edit native slot adoption on the home hero, model seat, or search | `packages/client/src/features/home/hero-headline.ts`, `packages/client/src/features/home/workspace-mark.ts`, `packages/client/src/features/model/team-icon.ts`, `packages/client/src/features/search/plugin-sections.ts`, `packages/engine/src/host-services.ts` (`watchSlotDeclared` and slot accessors; probe through `slots.inject` and preserve the undeclared fallback) |
| Add a browser or host spec | See [spec entry surfaces](TESTING.md#spec-entry-surfaces) |

## Work orders and temporary files

- Small changes with a clear scope, read-only checks and one-off experiments proceed without a work order. Create or reuse one when the user requests it or the task needs cross-session recovery, handoff or sustained acceptance evidence.
- `npm run work -- new <slug> --title "…"` creates an order under `.debug/work/<id>/`; `npm run work -- path <id> [tmp|refs|shots]` locates its material, and `paths <id>` lists the files it owns. Closing an order removes its directory after verification.
- One-off artifacts use `npm run tmp -- new <label>` or `npm run tmp -- run <label> -- <command>`. `npm run tmp -- gc` previews expired sessions (dry run by default); pass `npm run tmp -- gc -- --yes` to delete them. Live owners and filesystem links are protected.
- `.debug/` has only the homes declared in `scripts/shared/debug-paths.mjs`; lint rejects other top-level entries. Build, test, screenshot and cache tools own their output retention. Durable documents never name a work-order or temporary-session instance.
- Local debug scripts, screenshots and intermediate artifacts go into `.debug/` and are never committed. Drafts are deleted when the task ends; a probe worth keeping becomes a spec under `packages/testing/specs/` or a scenario in `packages/testing/scenarios.mjs` (D92).

## Privacy

Captures go through `scripts/shared/privacy.mjs`; a failed leak scan fails the run and is never bypassed. Reader-provided attachments are read in place and never copied into a document or capture.
