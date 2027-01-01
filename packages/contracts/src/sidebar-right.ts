import type { HostSnapshotSource } from './services'

export interface HostSidebarRightTabRecord {
  readonly id: string
  readonly kind: string
  readonly contentId: string
  readonly title: string
}

export interface HostSidebarRightTabDefinition {
  readonly id: string
  readonly kind: string
  readonly title: (address: string) => string
  readonly multiple?: boolean
  readonly keepMounted?: boolean
}

export interface HostSidebarRightTabOccurrence {
  readonly id: string
  readonly sessionId: string
  readonly tabId: string
  readonly signal: AbortSignal
  readonly keepMounted?: HostSnapshotSource<boolean>
  retain?(): () => void
  readonly dirty?: HostSnapshotSource<boolean>
  markDirty?(): () => void
}

export interface HostSidebarRightTabInfo {
  readonly sidebar: { readonly expanded: boolean; readonly fullscreen: boolean }
  readonly panel: { readonly id: string; readonly isFloating: boolean }
  readonly tab: HostSidebarRightTabRecord & {
    readonly visible: boolean
    readonly signal: AbortSignal
    readonly actions: { close(): void }
  }
}

export type HostUseSidebarRightTabInfo = () => HostSidebarRightTabInfo

export type HostSidebarRightCloseHandler = (sessionId: string, tab: HostSidebarRightTabRecord) => void | false

export interface HostSidebarRightService {
  readonly mounted?: HostSnapshotSource<string | undefined>
  openTab(kind: string, options?: Record<string, unknown>): void
  openResource?(address: string, options?: Record<string, unknown>): void
  closeIn?(sessionId: string, tabId: string): void
  focus?(tabId: string, options?: { readonly reveal?: boolean }): void
  registerCloseHandler?(kind: string, handler: HostSidebarRightCloseHandler): () => void
  readonly tabDomain?: {
    occurrence(sessionId: string, tab: { readonly id: string }): HostSidebarRightTabOccurrence
  }
}

export interface HostSidebarRightTabsService {
  register(definition: HostSidebarRightTabDefinition): () => void
}

/** 受控的右侧栏页面生命周期桥接，经 `registerRightPage` 注入给页面组件。 */
export interface HostRightPageControl {
  /** 保持当前标签页正文与所属 Session 视图挂载；旧宿主返回幂等空函数。 */
  retain(tabId: string): () => void
  /** 点亮标签页未保存圆点；旧宿主返回幂等空函数。 */
  markDirty(tabId: string): () => void
  /** 仅当宿主具备 0.4.1-alpha.2 的 occurrence 契约时返回 true，避免在忽略 false 的旧宿主上弹确认框。 */
  canInterceptClose(tabId: string): boolean
  /** 为该 tabId 注册同步关闭拦截器；返回 false 时暂缓关闭。 */
  onCloseRequest(tabId: string, handler: (tab: HostSidebarRightTabRecord) => void | false): () => void
  /** 当前会话正在前台显示时展开并聚焦该标签页。 */
  reveal(tabId: string): void
  /** 用户确认关闭后显式关闭该标签页。 */
  close(tabId: string): void
}

export interface HostRightPageProps {
  readonly sessionId?: string
  readonly useTabInfo?: HostUseSidebarRightTabInfo
  readonly rightPage?: HostRightPageControl
}

export interface HostRightPageOptions {
  readonly keepMounted?: boolean
}
