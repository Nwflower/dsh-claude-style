import { observeMatches } from '@dsh-claude-style/engine/bus'
import { buildElement, closestFrom } from '@dsh-claude-style/engine/dom'
import { CODE_BLOCK_CONTENT_SELECTOR, CODE_BLOCK_SELECTOR, MARKDOWN_TABLE_CELL_SELECTOR, MARKDOWN_TABLE_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { LIVELY_FOLDED_ATTR } from '../../constants'
import { copy } from './copy'
import { slideRows } from './slide-rows'

/** Blocks longer than this arrive folded. */
const FOLD_LINES = 30

function csvCell(text: string) {
  // A leading formula character would run when a spreadsheet opens the paste.
  const safe = /^[=+\-@]/.test(text) && Number.isNaN(Number(text)) ? `'${text}` : text
  return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

/** Long code folds behind "Show N more lines"; tables sort on a header press and copy as CSV. */
export function installBlocks() {
  const added: HTMLElement[] = []
  const blocks = observeMatches<HTMLElement>(CODE_BLOCK_SELECTOR, () => foldAll())
  function foldAll() {
    for (const block of blocks.all()) {
      if (block.querySelector(':scope > .dsh-claude-lively-more') !== null || block.closest('[data-streaming]') !== null) continue
      const content = block.querySelector<HTMLElement>(CODE_BLOCK_CONTENT_SELECTOR)
      const lines = (content?.textContent ?? '').replace(/\n$/, '').split('\n').length
      if (lines <= FOLD_LINES) continue
      const button = buildElement('button', 'dsh-claude-lively-more', copy('showMore', { count: String(lines - FOLD_LINES) }))
      button.type = 'button'
      button.addEventListener('click', () => {
        const folded = block.toggleAttribute(LIVELY_FOLDED_ATTR)
        button.textContent = folded ? copy('showMore', { count: String(lines - FOLD_LINES) }) : copy('showLess')
        if (folded) block.scrollIntoView({ block: 'nearest' })
      })
      block.toggleAttribute(LIVELY_FOLDED_ATTR, true)
      block.appendChild(button)
      added.push(button)
    }
  }
  foldAll()

  const tables = observeMatches<HTMLTableElement>(MARKDOWN_TABLE_SELECTOR, () => dressAll())
  function dressAll() {
    for (const table of tables.all()) {
      const head = table.tHead?.rows[0]
      if (head === undefined || head.querySelector('.dsh-claude-lively-csv') !== null || table.closest('[data-streaming]') !== null) continue
      const button = buildElement('button', 'dsh-claude-lively-csv', copy('copyCsv'))
      button.type = 'button'
      button.addEventListener('click', (event) => {
        event.stopPropagation()
        const text = [...table.rows].map((row) => [...row.cells].map((cell) => csvCell(cellText(cell))).join(',')).join('\n')
        void navigator.clipboard.writeText(text).then(() => { button.textContent = copy('copied') })
      })
      head.cells[head.cells.length - 1]?.appendChild(button)
      added.push(button)
    }
  }
  function cellText(cell: HTMLTableCellElement) {
    return [...cell.childNodes].filter((node) => !(node instanceof HTMLButtonElement)).map((node) => node.textContent ?? '').join('').trim()
  }
  dressAll()

  function onSort(event: Event) {
    const cell = closestFrom<HTMLTableCellElement>(event.target, MARKDOWN_TABLE_CELL_SELECTOR)
    const table = cell?.closest('table')
    const body = table?.tBodies[0]
    if (!cell || !body) return
    const ascending = cell.getAttribute('aria-sort') !== 'ascending'
    for (const other of cell.parentElement?.children ?? []) other.removeAttribute('aria-sort')
    cell.setAttribute('aria-sort', ascending ? 'ascending' : 'descending')
    const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    const rows = [...body.rows]
    const before = new Map(rows.map((row) => [row, row.getBoundingClientRect().top]))
    rows.sort((a, b) => order.compare(cellText(a.cells[cell.cellIndex]), cellText(b.cells[cell.cellIndex])) * (ascending ? 1 : -1))
    body.append(...rows)
    slideRows(rows, before)
  }
  document.addEventListener('click', onSort)

  return () => {
    blocks.release()
    tables.release()
    document.removeEventListener('click', onSort)
    for (const button of added) {
      button.parentElement?.removeAttribute(LIVELY_FOLDED_ATTR)
      button.remove()
    }
  }
}
