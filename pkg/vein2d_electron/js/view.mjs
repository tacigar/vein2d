const rect = element => {
  const { x, y, width, height } = element.getBoundingClientRect()
  return [x, y, width, height]
}

const overlaps = ([x, y, width, height], [x2, y2, width2, height2]) =>
  x < x2 + width2 && x2 < x + width && y < y2 + height2 && y2 < y + height

/**
 * Where the page is in front of `element` and wants the mouse: its children, and whatever comes after
 * it or one of its ancestors in the document, such as dialogs at the end of the body.
 */
const coveringRects = (element, at) => {
  const found = []
  const look = candidate => {
    const style = getComputedStyle(candidate)
    if (style.display === 'none') return
    // Such an element lets the mouse through, but its children may take it back.
    if (style.pointerEvents === 'none' || style.display === 'contents') return [...candidate.children].forEach(look)
    const place = rect(candidate)
    if (style.visibility === 'visible' && place[2] > 0 && place[3] > 0 && overlaps(place, at)) found.push(place)
    // Children can reach outside, or be seen in one that is hidden or empty.
    else [...candidate.children].forEach(look)
  }
  ;[...element.children].forEach(look)
  for (let inner = element; inner && inner !== document.body; inner = inner.parentElement) {
    for (let next = inner.nextElementSibling; next; next = next.nextElementSibling) look(next)
  }
  return found
}

/** The elements painted behind `element`, the nearest first. Some may not be its ancestors, such as the panel below an overlay. */
const behind = (element, [x, y, width, height]) => {
  const found = new Set()
  for (const across of [0.5, 0.02, 0.98]) {
    for (const down of [0.5, 0.02, 0.98]) {
      const stack = document.elementsFromPoint(x + width * across, y + height * down)
      const own = stack.indexOf(element)
      if (own >= 0) stack.slice(own + 1).forEach(other => found.add(other))
    }
  }
  return found
}

/**
 * Takes away the backgrounds of `element` and everything behind it, which would hide the view, and
 * paints the nearest one's color around the element instead. `place` tells where that is.
 */
const openHole = element => {
  const changed = []
  const around = document.createElement('div')
  around.style.cssText = 'position: fixed; z-index: -1; pointer-events: none'
  document.body.append(around)
  let color = null
  const clear = at => {
    const { backgroundColor, backgroundImage } = getComputedStyle(at)
    const isClear = /^rgba\(.*, 0\)$/.test(backgroundColor)
    if (isClear && backgroundImage === 'none') return
    if (!isClear) color ??= backgroundColor
    changed.push([at, at.style.getPropertyValue('background'), at.style.getPropertyPriority('background')])
    at.style.setProperty('background', 'transparent', 'important')
  }
  return {
    place: at => {
      const [x, y, width, height] = at
      clear(element)
      behind(element, at).forEach(clear)
      for (let outer = element.parentElement; outer; outer = outer.parentElement) clear(outer)
      Object.assign(around.style, {
        left: `${x}px`,
        top: `${y}px`,
        width: `${width}px`,
        height: `${height}px`,
        boxShadow: `0 0 0 200vmax ${color ?? 'white'}`,
      })
    },
    close: () => {
      around.remove()
      changed.forEach(([at, value, priority]) => at.style.setProperty('background', value, priority))
    },
  }
}

/**
 * Opens a native view behind `element`, and keeps it there until `close`. Until then, the element and
 * everything behind it have no background. `onMessage` gets the texts that the view sends.
 *
 *   const cards = openView(element, 'cards_view', text => ...)
 *   cards.send('all')
 *   cards.close()
 */
export const openView = (element, name, onMessage) => {
  const { vein } = window
  let id = null
  let closed = false
  let frame = 0
  let last = ''
  const hole = openHole(element)
  hole.place(rect(element))
  const waiting = []
  const early = []
  const stop = vein.listen((from, text) => {
    if (id === null) early.push([from, text])
    else if (from === id) onMessage?.(text)
  })
  // Asks every frame, since nothing tells when an element moves. Only changes are sent on.
  const follow = () => {
    const at = rect(element)
    const covered = coveringRects(element, at).flat()
    const now = JSON.stringify([at, covered])
    if (now !== last) {
      hole.place(at)
      vein.place(id, at, covered)
    }
    last = now
    frame = requestAnimationFrame(follow)
  }
  vein.open(name, rect(element)).then(opened => {
    if (closed) return vein.close(opened)
    id = opened
    waiting.forEach(text => vein.send(id, text))
    early.forEach(([from, text]) => { if (from === id) onMessage?.(text) })
    follow()
  }, error => console.error(error))
  return {
    send: text => {
      if (id === null) waiting.push(text)
      else if (!closed) vein.send(id, text)
    },
    close: () => {
      if (closed) return
      closed = true
      stop()
      cancelAnimationFrame(frame)
      if (id !== null) vein.close(id)
      hole.close()
    },
  }
}
