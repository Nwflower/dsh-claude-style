import { SESSION_ROW_KEY_ATTRIBUTE, SESSION_ROW_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { observeMatches } from '@dsh-claude-style/engine/bus'
import { buildElement } from '@dsh-claude-style/engine/dom'
import { DATE_VIEW_TOGGLE_EVENT, QUIET_ATTR } from '../../constants'
import { moveElementsIntoOrder, sessionSeatSegments } from '../../shared/element-order'
import { watchSidebar } from '../../shared/sidebar-watch'
import { hostSessions, hostWorkspaces, hostWorkspaceView } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { FeatureUi } from '../../core/feature'
import type { HostSessionsService, HostWorkspacesService } from '@dsh-claude-style/contracts/services'
import { createDateGrouping } from '../../shared/view-store'
import { copy } from './copy'
import type { CopyKey } from './copy'
import type manifest from './date-groups.manifest'
import { createSessionRerank } from './rerank'
import { motionReduced } from '../../core/prefs'

/**
 * 侧栏的会话列表按日期排列：今天、昨天、星期几，一周以前收进「更早」，
 * 每一段里最近的排在最上面，行右手标出它属于哪个工作区。
 *
 * 宿主自己没有「按日期」这一档 — 它的视图 store 只认按工作区、工作区树和扁平
 * 三种分组 — 而工作区分组里每一段各是一张列表，日期没法跨过去。所以这里做两件事：
 * 一是把宿主的视图 store 切到扁平，让所有会话落在同一张列表上；二是在这张列表里
 * 按更新时间重排座位、并在每段开头插一条自己的标题。
 *
 * 行本身不动，动的是宿主给每行包的那个盒子（与「正在运行的会话排在开头」同一个
 * 手法）：盒子里只有一个行，挪盒子不影响 React 的账。所有写入都先比对现状，
 * 站对了就一个字不写 — 我们自己的写入也会让观测回调再跑一遍，不比对会自激。
 */

/** 行右手那排行内按钮：工作区标签插在它前面。 */
const ROW_ACTIONS_SELECTOR = '[data-dsh-claude-part~="row-actions"]'
/** 我们自己插的日期标题。 */
const HEADER_ATTRIBUTE = 'data-dsh-claude-date-header'
/** 我们自己插在行里的工作区标签。 */
const CHIP_CLASS = 'dsh-claude-date-chip'
/** 我们自己的写入打上静音标记：宽观测听见它们时不再算一次页面变化，免得自激。 */
function quiet(node: HTMLElement) {
  node.setAttribute(QUIET_ATTR, '')
}
/** 模式标记落在 body 上，样式表靠它决定哪几条规则算数。 */
const MODE_ATTRIBUTE = 'data-dsh-claude-date-groups'
/** 切换两趟排版与动画期间：列表滚动端口裁掉中间树和位移产生的溢出。 */
const RERANK_ATTRIBUTE = 'data-dsh-claude-date-reranking'
/** 读者正在翻已归档：那一档不按日期分，样式表靠这个标记把日期视图的样式让开。 */
const ARCHIVED_ATTRIBUTE = 'data-dsh-claude-date-archived'
/** 一周以内的日子用星期几当标题，再早的收进一段。 */
const WEEKDAY_LIMIT = 7
/**
 * 切换视图的事件名：铃铛按下时派发，本特性接住它，在「宿主的按工作区」与
 * 「我们的按日期」之间来回切。日期视图默认关着，而且这次选择不跨刷新保留。
 */
/** 一天所属段落的标题键（顺序与 Date#getDay 一致）。 */
const WEEKDAY_KEYS: CopyKey[] = ['weekday0', 'weekday1', 'weekday2', 'weekday3', 'weekday4', 'weekday5', 'weekday6']

/** 一条列表里的一个座位：宿主给每行包的那个盒子，加上我们读到的会话。 */
interface Seat {
  /** 宿主的盒子：列表里挪动的是它，不是行。 */
  box: HTMLElement
  /** 盒子里那一行，读 key、插标签都落在它上面。 */
  row: HTMLElement
  /** 最后更新时间，段落与先后都按它排。 */
  updatedAt: number
  /** 离今天几天：0 是今天，1 是昨天，越大越早。 */
  day: number
}

/** 当地那一天的零点。 */
function startOfDay(time: number) {
  const date = new Date(time)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/**
 * 两个零点之间隔了几天。
 *
 * 按年月日折算成天序号再相减，而不是拿毫秒差除以一天：夏令时那天只有 23 小时，
 * 毫秒差会把同一天的凌晨和深夜算成隔了一天（或反过来）。
 */
function daysBetween(earlier: number, later: number) {
  const index = (stamp: number) => {
    const date = new Date(stamp)
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
  }
  return index(later) - index(earlier)
}

/** 一个座位所属段落的标题：今天、昨天、星期几；一周以前一律「更早」。 */
function labelOf(seat: Seat) {
  if (seat.day <= 0) return copy('today')
  if (seat.day === 1) return copy('yesterday')
  if (seat.day < WEEKDAY_LIMIT) {
    const key = WEEKDAY_KEYS[new Date(seat.updatedAt).getDay()]
    if (key !== undefined) return copy(key)
  }
  return copy('earlier')
}

/** Put dated seats in their target order, keeping the host's order for equal times. */
export function orderDateSeats<T extends Pick<Seat, 'day' | 'updatedAt'>>(seats: readonly T[]): T[] {
  return seats.slice().sort((left, right) => left.day - right.day || right.updatedAt - left.updatedAt)
}

export function install(ctx: HostContext, ui: FeatureUi<typeof manifest>) {
  /**
   * 宿主的服务按每一遍现取，不在安装时取一次：本特性随插件一起装上，而宿主是在那之后
   * 才注册 `sessions`、`workspaces` 和视图 store 的。安装时抓下来的值会整个世代都是
   * null —— 日期视图于是把每一段都画成「更早」、行上也没有工作区标签（#222）。
   */
  const sessionsNow = () => hostSessions(ctx)
  const workspacesNow = () => hostWorkspaces(ctx)
  const grouping = createDateGrouping(() => hostWorkspaceView(ctx))

  /** 我们自己插进页面的节点，卸载时按这份清单收走（不去 document 里回查）。 */
  const mine = new Set<HTMLElement>()
  let dateMode = false
  let disposed = false
  let rerankTarget: 'date' | 'workspace' | null = null
  let rerankMeasured = false
  let rerankArranged = false
  let rerankRevision = 0
  const rerank = createSessionRerank()

  function cancelRerank() {
    rerankRevision += 1
    rerankTarget = null
    rerankMeasured = false
    rerankArranged = false
    rerank.cancel()
    document.body.removeAttribute(RERANK_ATTRIBUTE)
  }

  function requestRerank(target: 'date' | 'workspace') {
    cancelRerank()
    rerankTarget = target
    document.body.setAttribute(RERANK_ATTRIBUTE, '')
    schedule()
  }

  function playRerank() {
    const revision = rerankRevision
    const animations = rerank.play(animationRows(), dateHeaders())
    if (animations.length === 0) {
      document.body.removeAttribute(RERANK_ATTRIBUTE)
      return
    }
    // Cancellation rejects finished; allSettled handles both endings without
    // letting an older transition clear a newer transition's overflow mark.
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (revision === rerankRevision) document.body.removeAttribute(RERANK_ATTRIBUTE)
    })
  }

  /** 会话所在列表里的工作区标题也参与配对；列表只收集一次，避免随行重复扫描。 */
  function animationRows() {
    const lists: Element[] = []
    for (const row of rows.all()) {
      const list = row.parentElement?.parentElement
      if (list != null && !lists.includes(list)) lists.push(list)
    }
    const animated: HTMLElement[] = []
    for (const list of lists) {
      for (const box of list.children) {
        const row = box.firstElementChild
        if (row instanceof HTMLElement && row.hasAttribute(SESSION_ROW_KEY_ATTRIBUTE)) animated.push(row)
      }
    }
    return animated
  }

  /** 日期标题没有宿主 id：旧标题作为额外项淡出，新标题作为额外项淡入。 */
  function dateHeaders() {
    return [...mine].filter(node => node.isConnected && node.hasAttribute(HEADER_ATTRIBUTE))
  }

  function syncMotion() {
    if (motionReduced()) cancelRerank()
  }

  /**
   * 会话 id → 它所在的工作区，以及这份归属是否已经答全。
   *
   * `ready` 只在宿主的工作区列表答出来之后才是真：在那之前谁属于哪个工作区还没有
   * 答案，页面不能据此判定「这条会话不属于任何工作区」而把它藏起来。
   */
  function workspacesById() {
    const titles = new Map<string, string>()
    const list = workspacesNow()?.list
    const snapshot = typeof list?.getSnapshot === 'function' ? list.getSnapshot() : undefined
    if (snapshot === undefined || snapshot === null || snapshot.phase === 'pending') return { titles, ready: false }
    // 页面没有工作区列表时 `items` 可能整个不在：那一档同样算还没有答案。
    if (!Array.isArray(snapshot.items)) return { titles, ready: false }
    for (const row of snapshot.items) {
      for (const id of row.sessionIds) if (!titles.has(id)) titles.set(id, row.title)
    }
    return { titles, ready: true }
  }

  /** 会话 id → 最后更新时间。 */
  function timesById() {
    const times = new Map<string, number>()
    const list = sessionsNow()?.list
    const snapshot = typeof list?.getSnapshot === 'function' ? list.getSnapshot() : undefined
    if (snapshot === undefined || snapshot === null || snapshot.phase === 'pending') return times
    for (const id of snapshot.ids) {
      const summary = snapshot.byId?.[id]
      if (summary !== undefined && summary !== null) times.set(id, summary.updatedAt ?? 0)
    }
    return times
  }

  /** 工作区标签：插在行内按钮前面，太长由样式表省略。 */
  function dress(seat: Seat, title: string) {
    const row = seat.row
    let chip = row.querySelector<HTMLElement>(`:scope > .${CHIP_CLASS}`)
    if (title === '') {
      if (chip !== null) {
        chip.remove()
        mine.delete(chip)
      }
      return
    }
    if (chip === null) {
      chip = buildElement('span', CHIP_CLASS)
      quiet(chip)
      const actions = row.querySelector(ROW_ACTIONS_SELECTOR)
      if (actions !== null && actions.parentElement === row) row.insertBefore(chip, actions)
      else row.appendChild(chip)
      mine.add(chip)
    }
    if (chip.textContent !== title) chip.textContent = title
  }

  /**
   * 排一条列表：座位按日期倒序站好，每段开头一条自己的标题。
   * @param list - 座位们共同的父节点。
   * @param seats - 这条列表的座位，按宿主当前画出来的顺序。
   */
  function place(list: Element, seats: Seat[]) {
    // 站好的顺序：离今天越近越前，同一天里更新时间新的在前。排序稳定，
    // 时间一样的两个座位保持宿主给的先后。
    const ordered = orderDateSeats(seats)
    const byBox = new Map<Element, Seat>(seats.map(seat => [seat.box, seat]))
    // 新会话占位、工作区标题与分隔线分开座位组。我们自己的日期标题由下面重建，
    // 可以留在组内，让座位跨过旧边界后再一起重画。
    for (const segment of sessionSeatSegments(list, byBox, child => child.getAttribute(HEADER_ATTRIBUTE) !== null)) {
      const members = new Set(segment)
      moveElementsIntoOrder(ordered.filter(seat => members.has(seat)).map(seat => seat.box))
    }
    // 段落边界：相邻两个座位的标题不一样的第一行。
    const boundaries: { before: Element, label: string }[] = []
    let lastLabel: string | null = null
    for (const seat of ordered) {
      const label = labelOf(seat)
      if (label !== lastLabel) {
        boundaries.push({ before: seat.box, label })
        lastLabel = label
      }
    }
    // 这条列表里现有的标题，按文档顺序。
    const headers: HTMLElement[] = []
    for (const child of Array.from(list.children)) {
      if (child instanceof HTMLElement && child.getAttribute(HEADER_ATTRIBUTE) !== null) headers.push(child)
    }
    const settled = headers.length === boundaries.length && boundaries.every((item, at) => {
      const header = headers[at]
      return header !== undefined && header.nextElementSibling === item.before && header.textContent === item.label
    })
    if (settled) return
    for (const header of headers) {
      header.remove()
      mine.delete(header)
    }
    for (const item of boundaries) {
      const header = buildElement('div', 'dsh-claude-date-header')
      quiet(header)
      header.setAttribute(HEADER_ATTRIBUTE, '')
      header.textContent = item.label
      list.insertBefore(header, item.before)
      mine.add(header)
    }
  }

  /** 一遍写入：先把宿主的列表压平，再按日期重排每条列表、给行加标签。 */
  function arrange() {
    if (disposed) return
    // A label or heading whose row the host repainted left the page with it:
    // the set holds what this feature inserted, and dropping the detached ones
    // keeps a long sidebar session from accumulating them.
    for (const node of mine) if (!node.isConnected) mine.delete(node)
    // 还原必须排在压平之前：应用上次在日期视图里被关掉时，宿主记下的是扁平，
    // 读者自己的分组只剩这份备份。反过来做会把刚压平的列表又展开。
    grouping.heal()
    if (rerankTarget === 'workspace') {
      if (!rerankArranged) {
        rerankArranged = true
        disable(true)
        schedule()
      } else {
        rerankTarget = null
        playRerank()
      }
      return
    }
    if (!dateMode) return
    // D88：让开时同一遍就停止排版，防止标题和标签重新插回页面。
    const state = grouping.borrowFlat()
    if (state === 'unavailable') {
      disable()
      return
    }
    if (state === 'archived') {
      calm()
      return
    }
    document.body.removeAttribute(ARCHIVED_ATTRIBUTE)
    const { titles, ready } = workspacesById()
    const times = timesById()
    const today = startOfDay(Date.now())
    // 座位按它们所在的列表归堆：一条列表一次排完，段落不会跨列表。
    const lists = new Map<Element, Seat[]>()
    for (const row of rows.all()) {
      const key = row.getAttribute(SESSION_ROW_KEY_ATTRIBUTE) ?? ''
      if (!key.startsWith('session:')) continue
      const box = row.parentElement
      const list = box === null ? null : box.parentElement
      if (box === null || list === null) continue
      const id = key.slice('session:'.length)
      // 归属答全之后仍不属于任何工作区的会话让开：日期段落说的是哪天聊过哪件事，
      // 一条没有归属的会话落进来只是噪音。归属还没答出来的时候一行都不藏 ——
      // 拿不到答案不等于没有归属。
      const workspace = titles.get(id)
      if (ready && workspace === undefined) {
        if (box.style.display !== 'none') box.style.display = 'none'
        continue
      }
      // 其余跑着的会话照常排进「今天」那一块。
      if (box.style.display === 'none') box.style.display = ''
      const updatedAt = times.get(id) ?? 0
      const seat: Seat = { box, row, updatedAt, day: daysBetween(startOfDay(updatedAt), today) }
      const seats = lists.get(list)
      if (seats === undefined) lists.set(list, [seat])
      else if (!seats.some(other => other.box === box)) seats.push(seat)
      dress(seat, workspace === undefined ? '' : workspace)
    }
    for (const [list, seats] of lists) place(list, seats)
    if (rerankTarget === 'date') {
      if (!rerankArranged) {
        // setGroupBy('flat') replaces the lists after this pass. Play on the
        // next, settled tree so the host does not detach the animated seats.
        rerankArranged = true
        schedule()
      } else {
        rerankTarget = null
        playRerank()
      }
    }
  }

  /** Capture the old seats in the shared read phase; arrange() plays their displacement after writing (D40). */
  function measure() {
    if (rerankTarget !== null && !rerankMeasured) {
      rerank.measure(animationRows(), dateHeaders())
      rerankMeasured = true
    }
  }

  /**
   * 把日期视图写过的东西收走，列表交回宿主原来的排法。
   * 用在读者切到已归档的时候：那一档不分日期，也不该留着日期视图的痕迹。
   */
  function calm() {
    cancelRerank()
    document.body.setAttribute(ARCHIVED_ATTRIBUTE, '')
    for (const node of mine) node.remove()
    mine.clear()
    restoreSeats()
  }

  /**
   * 把行上写过的东西还回去：让开的行恢复显示，标签摘掉，行内按钮区那笔
   * 行内 display 也还掉。两处收尾（切到已归档、关掉日期视图）共用这一份。
   */
  function restoreSeats() {
    for (const row of rows.all()) {
      const box = row.parentElement
      if (box !== null && box.style.display === 'none') box.style.display = ''
      const chip = row.querySelector('.dsh-claude-date-chip')
      if (chip !== null) chip.remove()
    }
  }

  /**
   * 打开日期视图：切扁平、重排、加标签，标记落到 body 上供样式表和铃铛读。
   * 排版的活留给下一帧：按下铃铛的那一刻宿主可能正在重画列表，等这一帧画完再读。
   */
  function enable() {
    if (dateMode || disposed) return
    dateMode = true
    document.body.setAttribute(MODE_ATTRIBUTE, '')
    followLists()
    requestRerank('date')
  }

  function disable(preserveRerank = false) {
    if (!dateMode) return
    if (!preserveRerank) cancelRerank()
    document.body.removeAttribute(ARCHIVED_ATTRIBUTE)
    dateMode = false
    document.body.removeAttribute(MODE_ATTRIBUTE)
    // 我们插的标题与标签全部收走，行上改过的显示状态还回去。
    for (const node of mine) node.remove()
    mine.clear()
    restoreSeats()
    grouping.release()
  }

  /** 页面要走了：还在日期视图里就把分组还回去，宿主的存储里不留我们的痕迹。 */
  function onPageHide() {
    cancelRerank()
    if (dateMode) disable()
  }

  /** 铃铛按下：在两种视图之间切一次。 */
  function onToggle() {
    if (dateMode) requestRerank('workspace')
    else enable()
  }

  /**
   * 请调度器在下一帧跑一遍。排版读宿主的会话与工作区列表，那份服务出问题时应当
   * 算作本特性的一次失败：调度器把它的 sync 单独包住，重试到上限后把本特性摘掉、
   * 交回收尾，页面上的标记不会留在一个已经停下来的特性后面。
   */
  function schedule() {
    ui.schedule?.()
  }

  /**
   * 会话与工作区两张列表的出现晚于本特性的安装：第一遍读到它们时接上订阅。
   * 更新时间变了，段落边界可能跟着变（跨零点的那一帧）；会话换了归属、工作区改名，
   * 行右手的标签也要跟着换。
   */
  let sessionList: HostSessionsService['list'] | null = null
  let workspaceList: HostWorkspacesService['list'] | null = null
  let unsubscribe: (() => void) | null = null
  let unsubscribeWorkspaces: (() => void) | null = null
  function followLists() {
    const listing = sessionsNow()?.list
    if (listing !== undefined && listing !== sessionList) {
      unsubscribe?.()
      sessionList = listing
      unsubscribe = typeof listing.subscribe === 'function' ? listing.subscribe(() => schedule()) : null
    }
    const shelf = workspacesNow()?.list
    if (shelf !== undefined && shelf !== workspaceList) {
      unsubscribeWorkspaces?.()
      workspaceList = shelf
      unsubscribeWorkspaces = typeof shelf.subscribe === 'function' ? shelf.subscribe(() => schedule()) : null
    }
  }

  /** 侧栏里的每一行会话，宿主随时可能整批重画。 */
  const rows = observeMatches<HTMLElement>(SESSION_ROW_SELECTOR, schedule)
  /** 行被换掉、列表被重画、段落被宿主挤掉：都只算侧栏里的变化，跟着重排一遍。 */
  const stopWatch = watchSidebar(schedule)

  followLists()
  grouping.heal()

  /** 关掉视图再拆：分组还回去，我们插的节点收走。两处调用（调度器摘掉本特性、页面卸载）共用这一份。 */
  function teardown() {
    if (disposed) return
    disable()
    cancelRerank()
    document.removeEventListener(DATE_VIEW_TOGGLE_EVENT, onToggle)
    globalThis.removeEventListener('pagehide', onPageHide)
    disposed = true
    stopWatch()
    rows.release()
    if (unsubscribe !== null) unsubscribe()
    if (unsubscribeWorkspaces !== null) unsubscribeWorkspaces()
    document.body.removeAttribute(MODE_ATTRIBUTE)
    for (const node of mine) if (node.isConnected) node.remove()
    mine.clear()
  }

  ui.dateGroups = { measure, sync: arrange, skipOnContentOnly: true, onCopyChange: syncMotion, teardown }

  // 日期视图默认关着：装上只把上一次留下的扁平还回读者原来的分组，按下铃铛才排成日期段落。
  schedule()
  document.addEventListener(DATE_VIEW_TOGGLE_EVENT, onToggle)
  // 页面关掉时还在日期视图里：先把分组还回去，别把扁平留在宿主的存储里。
  globalThis.addEventListener('pagehide', onPageHide)

  return teardown
}
