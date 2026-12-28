/**
 * Where one caption-row pass puts the five pieces it can lift: the title, the
 * session's more-actions trigger beside it, the cluster the host keeps beside
 * the title and the two control clusters.
 *
 * Controls this pass does not place arrive as occupied intervals; every piece
 * takes a free run, so a control arriving, growing or leaving changes the
 * numbers here and nothing else.
 *
 * The pass measures and writes; this decides, from numbers alone, so the
 * thresholds can be walked in a unit test instead of by dragging a window. The
 * judge never reads a box it wrote itself: the cluster's width arrives as the
 * need the pass measured while nothing capped it (D9), the title's as the
 * width its words take, not the width the last pass handed it, and the
 * trigger's as its own fixed square, which no placement caps.
 *
 * The title and the visible cluster beside it take one place together: lifting
 * the title alone would strand the preset badge on the header row below it.
 */

/** The default air between items in the caption. */
const GAP = 8
/** What the row keeps clear at its left end when the shell mounts no menu seat: the sidebar's control. */
const FURNITURE = 48
/** Below this a lifted title would be a stub: it stays in the row instead. */
const MIN_TITLE = 120
/**
 * How far a piece's room may fall back below its threshold before the place it
 * took is given up.
 *
 * A pass reads the layout it last wrote: lifting a piece out of the row changes
 * the room the row has, the boxes standing in it and the header's own height, so
 * the numbers the next pass reads are a few pixels from the ones it decided on.
 * On a threshold those few pixels answer the other way, the piece goes back into
 * the row, the row moves back, and the pass that follows lifts it again — a
 * caption row that never comes to rest. Keeping a place across a margin wider
 * than that shift ends the walk at the state the window is nearest, instead of
 * alternating between two.
 */
const KEEP = 4

/** Everything one pass places against, in the page's pixels (shared/page-zoom.ts). */
export interface CaptionInputs {
  width: number
  /** The caption row's height. */
  bandHeight: number
  /** The caption buttons' reserve at the right edge. */
  controls: number
  rowLeft: number
  /** The shell menu seat's right edge, or null while none is mounted; the seat keeps the row's left end. */
  menuRight: number | null
  /** The more-actions trigger: whether the row carries one, and the width of its square. */
  menu: { present: boolean, width: number }
  /** The title's box, the width its words need, and whether the row carries one. */
  title: { present: boolean, width: number, natural: number }
  /** The cluster beside the title: its box, its need, and whether the row carries one. */
  trail: { present: boolean, width: number, need: number }
  /** The two control clusters: whether each is on the page, and its width. */
  utilities: { present: boolean, width: number }
  corner: { present: boolean, width: number }
  /** Horizontal space already taken in the caption row by controls this pass does not place. */
  obstacles?: readonly CaptionInterval[]
  /** Width of the visible tabs and overflow trigger, when tabs are enabled. */
  tabsWidth?: number
  /**
   * The header's own top edge and the title box's height. The row's rise is
   * decided from these alone: the pass stands the header's inset over the row's
   * line and lifts the row by what the inset cannot cover, so no number it wrote
   * before enters the next decision.
   */
  headerTop: number
  titleHeight: number
  /**
   * The places the last pass gave the pieces, or absent on a page's first pass.
   * A piece keeps the place it holds until its room falls back past the margin
   * (KEEP), so the pixels a placement moves cannot answer a threshold the other
   * way on the pass that follows it.
   */
  previous?: { title: boolean, trail: boolean, actions: boolean }
}

/** One horizontal stretch of the caption row. */
export interface CaptionInterval {
  left: number
  right: number
}

/** What the pass writes for the title and control clusters. */
export interface CaptionPlacement {
  lift: { title: boolean, trail: boolean, actions: boolean }
  /** The row's own rise, written as a negative top margin. */
  rowLift: number
  /** Where the row's top belongs: the lower edge of the title's centred box. */
  rowTop: number
  /** The header's top inset that stands the row on that line, as far as the inset can. */
  headerInset: number
  /** The title's place and the room it is handed, or null while it stays in the row. */
  title: { left: number, max: number, top: number } | null
  /** The more-actions trigger's position in the caption, or null when the regular title anchor places it. */
  menuLeft: number | null
  /** The cluster's place, or null while it stays beside the title in the row. */
  trail: { left: number, top: number } | null
  /** The two control clusters' right offsets, or null while they stay in the row. */
  utilitiesRight: number | null
  cornerRight: number | null
  /** The tabs' right offset in the caption, or null while they remain in the header. */
  tabsRight: number | null
}

/** The width the title's own run needs: its words, capped by nothing this pass wrote. */
function titleRun(title: CaptionInputs['title']) {
  return Math.max(title.width, title.natural)
}

/**
 * Whether a piece takes a place with the room it has: the threshold decides a
 * piece that stands in the row, and a piece already in the caption row keeps its
 * place until the room falls the margin below it (KEEP).
 */
function takesPlace(room: number, threshold: number, held: boolean) {
  return held ? room >= threshold - KEEP : room >= threshold
}

/** The runs `[left, right]` keeps once every occupied interval and the normal gap around it are taken out. */
function freeIntervals(left: number, right: number, obstacles: readonly CaptionInterval[]) {
  let free: CaptionInterval[] = right > left ? [{ left, right }] : []
  const ordered = obstacles
    .filter(obstacle => isFinite(obstacle.left) && isFinite(obstacle.right) && obstacle.right > obstacle.left)
    .sort((a, b) => a.left - b.left)
  for (const obstacle of ordered) {
    const occupiedLeft = obstacle.left - GAP
    const occupiedRight = obstacle.right + GAP
    const next: CaptionInterval[] = []
    for (const interval of free) {
      if (occupiedRight <= interval.left || occupiedLeft >= interval.right) {
        next.push(interval)
        continue
      }
      if (occupiedLeft > interval.left) next.push({ left: interval.left, right: Math.min(interval.right, occupiedLeft) })
      if (occupiedRight < interval.right) next.push({ left: Math.max(interval.left, occupiedRight), right: interval.right })
    }
    free = next.filter(interval => interval.right > interval.left)
  }
  return free
}

/**
 * Place one pass. Every number is decided here, in this order; a piece whose
 * room falls below the thresholds keeps the row, which needs no undoing.
 */
export function placeCaptionRow(inputs: CaptionInputs): CaptionPlacement {
  const { width, bandHeight, controls, rowLeft, menuRight, title, trail, utilities, corner, menu } = inputs
  const held = inputs.previous ?? null
  const obstacles = inputs.obstacles ?? []
  // The shell's own menu seat takes the row's left end, and the collapsed
  // sidebar's control sits left of it whether the seat is mounted or not.
  const furniture = menuRight === null ? FURNITURE : Math.max(FURNITURE, menuRight)
  // Either control cluster can be missing: the corner seat is empty while the
  // right sidebar is open, whose own chrome carries those controls. The cluster
  // that is there still belongs in the caption row, and a missing one leaves no
  // air behind.
  const utilitiesWidth = utilities.present ? utilities.width : 0
  const cornerWidth = corner.present ? corner.width : 0
  const clusterWidth = utilitiesWidth + cornerWidth + (utilities.present && corner.present ? GAP : 0)
  // The caption buttons' reserve, and the air this skin keeps off it. The width
  // is the one fixed boxes are placed in: the document's client width leaves
  // out a page scrollbar, which `innerWidth` counts.
  const edge = width - controls - GAP
  // The cluster keeps the end of the last free run that holds it: beside the
  // caption buttons while the controls standing there leave room, otherwise the
  // next run with room. A place taken is kept across the margin (KEEP).
  const actionRuns = freeIntervals(furniture + GAP, edge, obstacles)
  let actionPlace: CaptionInterval | null = null
  for (let at = actionRuns.length - 1; clusterWidth > 0 && at >= 0; at -= 1) {
    if (!takesPlace(actionRuns[at].right - actionRuns[at].left - clusterWidth, 0, held?.actions === true)) continue
    actionPlace = { left: actionRuns[at].right - clusterWidth, right: actionRuns[at].right }
    break
  }
  const liftActions = actionPlace !== null
  const cornerRight = actionPlace === null ? controls + GAP : width - actionPlace.right
  const left = Math.max(rowLeft, furniture + GAP)
  // Where the row's right-hand content ends: the controls when they are lifted,
  // the caption buttons when they stayed in the row.
  const rightStop = actionPlace === null ? width - controls : actionPlace.left
  const tabsWidth = inputs.tabsWidth ?? 0
  // The tabs follow the right-hand controls, at the end of the last free run
  // that holds them. When the remaining room is too small for a readable title,
  // the title stays in the conversation header.
  const runs = freeIntervals(left, rightStop - GAP, obstacles)
  let tabsAt = -1
  for (let at = runs.length - 1; tabsWidth > 0 && at >= 0; at -= 1) {
    if (runs[at].right - runs[at].left < tabsWidth) continue
    tabsAt = at
    break
  }
  const tabsRight = tabsAt === -1 ? null : width - runs[tabsAt].right
  // The trigger rides beside the title whenever the title lifts, so the
  // title's room carries the trigger's width on every pass, lifted or not: a
  // threshold that counts the trigger only once it rides would answer both
  // ways a pass apart at the boundary.
  const menuWidth = menu.present ? menu.width : 0
  // The title takes the first free run with room for itself and the trigger; a
  // run the tabs share is cut by their width and the gap before them.
  let titlePlace: { left: number, max: number, menuLeft: number | null, trailLeft: number | null, trail: boolean } | null = null
  for (let at = 0; titlePlace === null && at < runs.length && (tabsAt === -1 || at <= tabsAt); at += 1) {
    const room = (at === tabsAt ? runs[at].right - tabsWidth - GAP : runs[at].right) - runs[at].left
    if (!title.present || !takesPlace(room - menuWidth, MIN_TITLE, held?.title === true)) continue
    // The title and the visible cluster beside it take the caption row's next
    // place together, after the trigger; a title lifted without its cluster
    // would leave the preset badge alone in the header row. A capped cluster
    // would measure at the cap, so its need is the number the pass keeps (D9).
    const titleBase = room - (menu.present ? menuWidth : 0)
    const hasTrail = trail.present && trail.need > 0
    const titleRoom = titleBase - (hasTrail ? trail.need + GAP : 0)
    if (hasTrail && !takesPlace(titleRoom, MIN_TITLE, held?.trail === true)) continue
    const titleMax = hasTrail ? titleRoom : titleBase
    // A limit this element still carries from an earlier placement would be
    // measured as its width and squeeze the chips it holds.
    const titleWidth = Math.min(titleRun(title), titleMax)
    titlePlace = {
      left: runs[at].left,
      max: titleMax,
      menuLeft: menu.present ? runs[at].left + titleWidth : null,
      trailLeft: hasTrail ? runs[at].left + titleWidth + GAP + (menu.present ? menuWidth : 0) : null,
      trail: hasTrail,
    }
  }
  const liftTitle = titlePlace !== null
  const titleCentre = bandHeight / 2
  const titleHeight = inputs.titleHeight
  const rowTop = titleCentre + titleHeight / 2
  // The header's inset is the header's own walk down to the row's line, and the
  // row's rise is what is left of that walk once the inset has taken it: the two
  // numbers are read off one header edge, so the pass writes them together and
  // the row lands on the line in the pass that writes them.
  const headerInset = liftTitle ? Math.max(0, Math.round(rowTop - inputs.headerTop)) : 0
  const rowLift = liftTitle ? Math.max(0, Math.round(inputs.headerTop + headerInset - rowTop)) : 0
  const utilitiesRight = cornerRight + (corner.present ? cornerWidth + GAP : 0)
  return {
    lift: { title: liftTitle, trail: titlePlace?.trail === true, actions: liftActions },
    rowLift,
    rowTop,
    headerInset,
    title: titlePlace === null ? null : { left: Math.round(titlePlace.left), max: Math.round(titlePlace.max), top: Math.round(titleCentre) },
    menuLeft: titlePlace === null || titlePlace.menuLeft === null ? null : Math.round(titlePlace.menuLeft),
    trail: titlePlace === null || titlePlace.trailLeft === null ? null : { left: Math.round(titlePlace.trailLeft), top: Math.round(titleCentre) },
    utilitiesRight: liftActions && utilities.present ? Math.round(utilitiesRight) : null,
    cornerRight: liftActions && corner.present ? Math.round(cornerRight) : null,
    tabsRight: tabsRight === null ? null : Math.round(tabsRight),
  }
}
