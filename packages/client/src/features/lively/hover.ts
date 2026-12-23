/** Follow the pointer across the page, dropping whatever it raised once anything scrolls. */
export function followHover(onOver: (event: Event) => void, hide: () => void) {
  document.addEventListener('pointerover', onOver, true)
  document.addEventListener('scroll', hide, true)
  return () => {
    hide()
    document.removeEventListener('pointerover', onOver, true)
    document.removeEventListener('scroll', hide, true)
  }
}
