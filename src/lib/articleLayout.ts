export function isDesignedPanel(element: HTMLElement) {
  const style = element.style
  const multiColumn = /^(?:inline-)?(?:grid|table)$/.test(style.display) ||
    /^(?:inline-)?flex$/.test(style.display) && style.flexDirection !== 'column'
  return multiColumn ||
    !!(element.matches('section,div,figure,aside,header,footer,p,blockquote') && style.backgroundColor &&
      (style.boxShadow && style.boxShadow !== 'none' || style.width && style.height ||
      style.borderRadius && (style.padding || style.borderStyle)))
}

// Headings, code and list items can also occur as labels inside an artwork.
export function isInsideArtwork(element: HTMLElement, stopAt?: Element) {
  for (let el: HTMLElement | null = element; el && el !== stopAt; el = el.parentElement) {
    if (el.matches('figure,table,pre') || isDesignedPanel(el)) return true
  }
  return false
}

// Some editors insert a standalone <br> or an empty paragraph between
// blocks. Keep breaks within a run of text, and leave artwork untouched.
export function removeArticleSpacers(root: DocumentFragment) {
  const containers = 'article,main,section,div,aside,header,footer,blockquote'
  const blocks = containers + ',p,h1,h2,h3,h4,h5,h6,ol,ul,figure,table,pre,hr'
  for (const block of root.querySelectorAll<HTMLElement>('p,h1,h2,h3,h4,h5,h6')) {
    if (/[^\s\u200b]/u.test(block.textContent) || block.querySelector('img,hr') || isInsideArtwork(block)) continue
    if (block.style.whiteSpace.startsWith('pre') || block.style.height || block.style.minHeight) continue
    block.remove()
  }
  // Resolve wrapped breaks before checking neighbours, since a run may
  // contain a mixture of bare and wrapped breaks.
  const breaks = new Set<HTMLElement>()
  for (const br of root.querySelectorAll('br')) {
    let spacer: HTMLElement = br
    while (spacer.parentElement?.matches('span,strong,b,em,i') &&
      spacer.parentElement.childElementCount === 1 && !spacer.parentElement.textContent.trim()) {
      spacer = spacer.parentElement
    }
    breaks.add(spacer)
  }
  const boundary = (node: ChildNode | null) => !node || (node instanceof HTMLElement
    ? breaks.has(node) || node.matches(blocks)
    : !node.textContent?.trim())
  for (const spacer of breaks) {
    const parent = spacer.parentElement
    if (parent && !parent.matches(containers)) continue
    if (!boundary(spacer.previousSibling) || !boundary(spacer.nextSibling) || isInsideArtwork(spacer)) continue
    spacer.remove()
    if (parent?.matches('div,section') && !parent.children.length && !parent.textContent.trim()) parent.remove()
  }
}
