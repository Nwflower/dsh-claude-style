# Command reference

Run these commands from the repository root. The table is generated from `package.json` and each script's own header by `npm run agents`; `npm run agents:check` verifies that it is current. The prose around the table may be edited, but the region between the markers belongs to the generator.

<!-- commands:start — written by npm run agents, not by hand -->

| Command | What it does |
|---|---|
| `npm install` | the dev dependencies: TypeScript, esbuild, PostCSS, culori, Ajv, Vitest, fast-check, Playwright, jscpd, Marked, DOMPurify, KaTeX, and React/Node types |
| `npm run build` | type-check and bundle the client, generated modules, assets and host half |
| `npm run dev` | rebuild inputs in a fresh process to avoid stale evaluated constants |
| `npm run changelog` | validate change fragments and render pending, released or GitHub Release sections |
| `npm run changelog:check` | fail when a `docs/changes/` fragment does not validate or `docs/CHANGELOG.md` holds an `[Unreleased]` section; the cloud job runs this |
| `npm run docs:index` | generate and check the ADR index from decision and retirement files |
| `npm run docs:check` | fail when the committed ADR index differs from the ADR files; the cloud job runs this |
| `npm run agents` | write this table into `docs/COMMANDS.md` from `package.json` and each script's own header |
| `npm run agents:check` | fail when `docs/COMMANDS.md` differs from `package.json`; the cloud job runs this |
| `npm run lint` | check source limits, source-language rules, repository references, dependency direction and spec contracts (D76, D92) |
| `npm run element-collections` | the element-keyed collections the browser half keeps, by file |
| `npm run stand-in` | the built plugin's one stand-in-page lane (D92): host-half and installation checks, then the behaviour specs a reader can observe |
| `npm run behaviour` | live-page debugging and focused spec listing for the stand-in page (D92), driven from outside through Playwright on the BUILT plugin (`lib/`); no running DSH instance is needed |
| `npm run faults` | whether the specs catch known defects |
| `npm run coverage` | which layer guards which feature (D92), as an observation |
| `npm test` | the logic and mechanism specs on their own, as the cloud job runs them: Vitest in browser mode on the local Chrome or Edge |
| `npm run verify` | the one entry a test run goes through (D92): serialized lanes, staged gates, and verdicts cached by tree and selection |
| `npm run work` | keep task context under .debug/work for continuation, handoff and review; close deletes the order |
| `npm run tmp` | manage owned scratch directories, preserving failure evidence and collecting expired sessions |

<!-- commands:end -->
