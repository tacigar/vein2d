import { createElement, useEffect, useImperativeHandle, useRef } from 'react'

const box = element => {
  const { x, y, width, height } = element.getBoundingClientRect()
  return [x, y, width, height]
}

/**
 * A native view as large as this element. `children` appear in front of it and get the mouse
 * there; mark anything else that covers a view with `data-vein-over`.
 *
 *   <VeinView view="cards_view" ref={cards} onMessage={text => ...}>...</VeinView>
 *   cards.current.send('all')
 */
export function VeinView({ view, onMessage, ref, children, style, ...rest }) {
  const element = useRef(null)
  const connection = useRef(null)
  const listener = useRef(onMessage)
  useEffect(() => { listener.current = onMessage })
  useImperativeHandle(ref, () => ({ send: text => connection.current?.send(text) }), [])

  useEffect(() => {
    const { vein } = window
    let id = null
    let gone = false
    let frame = 0
    let last = ''
    let waiting = []
    const early = []
    const stop = vein.listen((from, text) => {
      if (id === null) early.push([from, text])
      else if (from === id) listener.current?.(text)
    })
    connection.current = { send: text => (id === null ? waiting.push(text) : vein.send(id, text)) }
    // Asks every frame, since nothing tells when an element moves. Only changes are sent on.
    const follow = () => {
      const covering = [...element.current.children, ...document.querySelectorAll('[data-vein-over]')]
      const at = box(element.current)
      const covered = covering.flatMap(box)
      const now = JSON.stringify([at, covered])
      if (now !== last) vein.place(id, at, covered)
      last = now
      frame = requestAnimationFrame(follow)
    }
    vein.open(view, box(element.current)).then(opened => {
      if (gone) return vein.close(opened)
      id = opened
      waiting.forEach(text => vein.send(id, text))
      waiting = []
      early.forEach(([from, text]) => { if (from === id) listener.current?.(text) })
      follow()
    }, error => console.error(error))
    return () => {
      gone = true
      stop()
      cancelAnimationFrame(frame)
      connection.current = null
      if (id !== null) vein.close(id)
    }
  }, [view])

  return createElement('div', { ...rest, ref: element, style: { position: 'relative', ...style } }, children)
}
