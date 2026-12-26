# 主题插件接入 · Plugin API v1

在 DSH 客户端读取 `window.__DSH_CLAUDE_STYLE_CONTROLS__`。通过 `apiVersion === 1` 判断是否支持下列扩展。通过 `document.body.hasAttribute('data-dsh-claude-style')` 判断当前页面是否由本主题接管，属性值是构建编号。主题让出页面期间，接口仍可用。宿主卸载插件时调用每个接口返回的清理函数，重复调用安全。主题重新加载后从窗口重新获取接口。

## 模型菜单与装饰

`register(point, render)` 为每个挂载位置提供独立的 `span` 和只读上下文。渲染函数同步执行，可以返回清理函数。菜单关闭、行被替换、组件离开或注销时，主题调用清理函数并移除容器。只操作自己的容器。异步请求由消费方在清理时取消。共享一份额度缓存可以让多个模型行复用同一供应商的数据。

| 扩展点 | 上下文 | 挂载范围 |
| --- | --- | --- |
| `model-option.trailing` | `{ providerId, modelId, selected }` | 主菜单和更多模型列表中已挂载的选项，选中状态为布尔值，两个标识均为字符串 |
| `model-group.trailing` | `{ providerId }` | 已有标题的供应商分组 |
| `home.heatmap` | `{}` | 工作室首页概览的实际热力图，覆盖层随网格缩放，默认穿透指针事件，不提供用量数据 |
| `wait.loader` | `{}` | Claude 风格等待行的装饰区域，保留原文案与计时，不提供会话数据 |

已有界面会在注册时立即接入。多个标签或热力图装饰可以共存。等待动画只允许一个所有者，第二次注册会抛出异常。成功接管后主题停止原动画，注销后按当前活动和动效偏好恢复。替代动画请遵守 `body[data-dsh-claude-motion="reduced"]`。未知扩展点、未知订阅主题和非函数回调会抛出异常。渲染或清理抛出的错误由浏览器上报，其他插件继续运行。

```js
function attachBalances(balances) {
  const api = window.__DSH_CLAUDE_STYLE_CONTROLS__
  if (api?.apiVersion !== 1) return () => {}
  return api.register('model-option.trailing', (slot, { providerId, modelId }) => {
    const update = () => {
      slot.textContent = balances.get(providerId, modelId) ?? ''
    }
    update()
    return balances.subscribe(providerId, modelId, update)
  })
}
```

示例中的 `balances` 由消费方提供，`subscribe` 返回取消订阅函数。模型身份应同时使用供应商和模型标识。用 `textContent` 写入外部文本。主题容器内的标签更新不需要消费方触发整页刷新。

## 外观与输入样式

纯样式扩展可直接继承以下 CSS 变量。输入提示应放在已接管的对话输入卡片内，保持编辑器内容由宿主管理。

| 作用域 | 变量 | 用途 |
| --- | --- | --- |
| 对话输入卡片 | `--dsh-claude-input-font-family`、`--dsh-claude-input-font-size`、`--dsh-claude-input-line-height` | 与正文编辑器一致的字体、字号和行高 |
| 对话输入卡片 | `--dsh-claude-input-overlay-z` | 输入提示的局部层级 |
| 页面 | `--dsh-claude-page-zoom-factor`、`--dsh-claude-interface-font-scale` | 页面和界面文字缩放倍率，默认值均使用 `var(--变量名, 1)` |
| 侧栏会话行 | `--dsh-claude-status-running` | 运行圆点的背景色，可在单个会话行覆盖，卸载时恢复原值 |

需要脚本重新排版时使用 `api.subscribe('appearance', listener)`。首次同步收到 `{ active, dark, reducedMotion, pageZoom, interfaceFontScale }`。前三项是布尔值，后两项是倍率，125% 对应 `1.25`。主题交接、明暗切换、动效偏好、缩放、字体或配色选择变化会更新通知。字体与配色选择仅通知重新读取样式，快照不包含自定义字体列表或偏好记录。相同倍率下的字体变化也会触发通知。最后一个订阅者退出后，主题释放该接口的观察和偏好订阅。

## 既有控件

`api.has(id)` 检查可挂载的控件。旧版主题支持此方法时也可使用。扩展点按接口版本识别。

- `api.mount('model-picker', { slot, directory, disabled? })` 将选择器放进消费方的容器，使用 DSH 模型目录。
- `api.mount('effort-card', { card, read, onPick, disabled?, onReady? })` 将推理强度控件插入已挂载的卡片。`read()` 返回 `null` 或 `{ reasoning: { defaultEffort?, efforts: [{ id, name }] }, effective, label }`。`onPick(levelId)` 接收选中的强度，`undefined` 表示默认值。`onReady` 提供 `update()`、`measure()` 和 `wake()`。

## Integration notes

Read the global API at plugin activation and check `apiVersion === 1` before registering extensions. The presence of the body attribute `data-dsh-claude-style` indicates page ownership. Keep and call each returned disposer on unload. The existing `has` and `mount` methods still cover the model picker and effort card.

Each renderer receives its own span and the context listed above. Return a synchronous cleanup function for subscriptions or pending work. Model options use both IDs. The home overlay follows the grid without polling. A single plugin may own the waiting decoration. Respect reduced motion and release ownership when the plugin stops.

Use the inherited composer properties for inline suggestions. Subscribe to `appearance` only for work that CSS cannot express. The first callback is synchronous. A font or palette selection can change without changing either scale factor. When `active` is false, the theme has yielded the page.
