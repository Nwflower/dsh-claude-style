<!-- Describe the symptom, the cause, and how the change addresses it. CI runs the PR matrix on this pull request (macOS behaviour runs on manual workflow_dispatch); a draft gets the same PR run while the code is still being written. -->

## 类别 / Area

<!-- 勾选一项，审查按类别分配 / Tick one; the reviewer is assigned by area -->
- [ ] 界面设计与决策 / UI design and decisions
- [ ] 现有界面行为、功能、性能、修复、文档或其他 / Existing UI behavior, feature, performance, fix, docs or other

## What changes

## Checks

- [ ] The change is described in a file under `docs/changes/`, or it changes nothing a reader can see.
- [ ] The two READMEs are either both untouched, or both changed in this pull request only to re-shoot a stale screenshot or to correct the install instructions; an explanation of a feature lives in `docs/changes/`.
- [ ] `npm run build` passes, and `lib/` is left out of this pull request.
- [ ] A visible change was checked in light and dark.
