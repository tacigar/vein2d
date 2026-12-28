import { createElement, useEffect, useImperativeHandle, useRef } from 'react'
import { openView } from './view.mjs'

/**
 * A native view as large as this element. `children` appear in front of it.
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
    const opened = openView(element.current, view, text => listener.current?.(text))
    connection.current = opened
    return () => {
      connection.current = null
      opened.close()
    }
  }, [view])
  return createElement('div', { ...rest, ref: element, style: { position: 'relative', ...style } }, children)
}
