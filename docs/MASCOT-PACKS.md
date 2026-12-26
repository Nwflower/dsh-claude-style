# 本地角色包 · Local mascot packs

在 **Claude Style → 外观 → 吉祥物** 导入一个目录或 ZIP。点击角色卡片固定角色；选择「跟随模型」后，按当前模型标识匹配角色包声明的关键词，匹配不到时使用主题默认角色。内置角色、配色和出现位置设置继续生效。

Import one directory or ZIP under **Claude Style → Appearance → Mascot**. Select a card to pin its character, or choose **Follow model** to match keywords against the current model ID. Unmatched models use the theme character. Built-in characters, palette choices and placement settings remain available.

## 角色工坊 · Mascot Workshop

在「外观 → 吉祥物」选择「打开角色工坊」。右侧栏不可用时，工坊在设置内展开。「我的角色」支持本地目录和 ZIP。「动作配置」里可以按场景勾选动作，取消全部勾选会停用该场景的动作。点击画面后，拖动时间轴两端可截取片段。同一角色的同一动作共用选段。「重置当前场景」保留选段，预览内可单独恢复全段或包内默认选段。

「发现角色」展示随插件提供的 Gemini 预览头像。点击下载后，支持 Web Crypto 和 OffscreenCanvas 的浏览器从 GitHub 获取约 205 MiB 的[固定版本素材](https://github.com/hunmer/aboutme-pets/tree/df864c0c7db75857854740b301f6677e50d0b29c/pets/gemini)，逐个核对 SHA-256，转换后安装到当前连接的 DSH。请使用 HTTPS 或本机回环地址。下载和转换可以取消，浏览器可能保留已校验的缓存供重试。更新和卸载会将旧包移到角色目录下的 `.backup-*/gemini`，保留偏好设置。素材的署名和使用限制见[第三方声明](THIRD_PARTY_NOTICES.md#gemini-workshop-preview)。

Open **Mascot Workshop** under Appearance → Mascot. It opens in the right sidebar or inside Settings if the sidebar is unavailable. Import local packs under Installed. In Actions, select one or several actions per trigger, or clear the trigger. Click a preview to trim the action for every scene using it. Resetting a trigger preserves shared trims.

Discover includes a Gemini preview portrait. Only an explicit download fetches the pinned media from GitHub. Use a browser with Web Crypto and OffscreenCanvas over HTTPS or localhost. It verifies each file, converts the sheets and sends the pack to the connected DSH host. Cancelling may leave verified files in the browser cache for retries. Updates and uninstall archive the old pack under `.backup-*/gemini` and preserve preferences.

## 数据目录 · Storage

- `$DSH_HOME/dsh-claude-style/mascots/<id>/` 保存解包后的静态数据。
- `$DSH_HOME/dsh-claude-style/mascot-preferences.json` 保存固定角色、模型路由、基准身高、音效和场景选择。
- 相同 ID 的导入会被拒绝，已有目录不会被覆盖。手动升级时先备份，再替换同 ID 目录并在设置中刷新。
- 保留角色包中的 `LICENSE` 或 `LICENSE.txt`，遵守素材署名和使用范围。插件不捆绑第三方角色素材。

The plugin stores static files under `$DSH_HOME/dsh-claude-style/mascots/<id>/` and preferences in `mascot-preferences.json`. An import never overwrites an existing ID. Back up before replacing a directory manually, then use Refresh. Keep the pack license and its attribution requirements. Third-party artwork is supplied by the user.

## 包结构 · Pack layout

ZIP 可以带一层顶层目录；目录导入也可以选择包含 `manifest.json` 的角色目录。清单只能有一个。每次导入最多 1100 个文件；每个文件不超过 12 MiB，每次导入不超过 448 MiB，每个角色不超过 512 个动作。

A ZIP may wrap the pack in one top-level directory. Exactly one `manifest.json` is required. Each import holds at most 1100 files; each file is limited to 12 MiB, each import to 448 MiB and each character to 512 actions.

```text
manifest.json
actions.json
mappings.json        # 可选 · optional
avatar.webp
LICENSE              # 或 LICENSE.txt
spritesheet/*.webp
audio/*.{m4a,mp3,aac,ogg,wav}  # 可选 · optional
```

`manifest.json` 声明角色 ID、显示名、模型关键词和基础动作。ID 长度为 1–48 个字符，首字符必须为小写 ASCII 字母或数字，其余字符可为小写 ASCII 字母、数字、连字符或下划线（不能以连字符或下划线开头），并拒绝 `Object.prototype` 的自有属性名（如 `constructor`）。存储目录名与 ID 必须一致。

The manifest declares the character ID, display name, model keywords and neutral action. IDs are 1–48 characters long. The first character must be a lowercase ASCII letter or digit, and subsequent characters may be lowercase ASCII letters, digits, hyphens or underscores; a leading hyphen or underscore is rejected. Names that are own properties of `Object.prototype` (such as `constructor`) are also rejected. The storage directory must have the same ID.

```json
{"schemaVersion":1,"id":"sample","name":"Sample","models":["my-model"],"idleAnimationId":"rest"}
```

`actions.json` 声明每帧尺寸、列数、帧数和帧率。`mode` 支持 `loop`、`once`、`pingpong`；可选 `still`、`durs` 和 `poses` 分别指定静止帧、逐帧毫秒数和动作连续性数据。

The action document describes frame geometry and timing. Modes are `loop`, `once` and `pingpong`. Optional `still`, `durs` and `poses` control the reduced-motion frame, per-frame milliseconds and pose continuity.

```json
{"schemaVersion":1,"animations":[
  {"id":"rest","name":"Rest","category":"Idle","mode":"pingpong",
   "sources":{"webp":"spritesheet/rest.webp"},
   "spritesheet":{"frameWidth":160,"frameHeight":200,"columns":8,"rows":3,"frameCount":24,"fps":12}}
]}
```

`mappings.json` 以现有场景名为键。缺少映射时回退到 `idle`；显式空列表保持基础静止姿势。多个默认动作每轮随机各播一次，跨轮不重复相邻动作。可选 `clips` 为动作指定起止帧，终点不包含在播放范围内，往返动作包含返回段。

Scene mappings use the built-in scene names. An absent mapping falls back to `idle`; an explicitly empty list holds the neutral still pose. Multiple defaults play once per shuffled round without an adjacent repeat across rounds. Optional clips use zero-based start and exclusive end frame indices and include the reverse leg of ping-pong actions.

```json
{"idle":["rest"],"thinking":["rest"],"error":[],"clips":{"rest":[2,18]}}
```

角色包只包含 JSON、WebP、可选音频和许可文本。远程地址、可执行文件、路径穿越、重复规范化路径和符号链接会被拒绝。页面重新打开后，角色选择和导入的素材仍可读取。

Packs contain JSON, WebP, optional audio and license text. Remote references, executable files, traversal, normalized duplicates and symbolic links are refused. Imported artwork and the selection survive a page reload.
