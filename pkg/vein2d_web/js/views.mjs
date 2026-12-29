/** How far a wheel turned: 1 for each notch of a mouse's, and like a trackpad on a Mac otherwise. */
const turned = (event, delta, notches) => {
  const smooth = event.deltaMode === 1 ? -delta : -delta / 10
  // `wheelDelta` is 120 for a notch, whatever the system scrolls for one.
  return notches && notches % 120 === 0 && Math.abs(notches / 120) < Math.abs(smooth) ? notches / 120 : smooth
}

/**
 * What the preload script of `vein2d-electron` offers as `window.vein`, in any browser: each view draws
 * into a canvas behind the page, in a worker of its own. So `<VeinView>` and `openView` of
 * `vein2d-electron` work with it:
 *
 *   window.vein = webViews({
 *     wasm: name => `/views/${name}.wasm`,
 *     startWorker: () => new Worker(new URL('vein2d-web/worker', import.meta.url), { type: 'module' })
 *   })
 *
 * `wasm` tells where `tools/make-web-view` has put a view. `onError` gets what stops one.
 */
export const webViews = ({ wasm, startWorker, onError = console.error }) => {
  const views = new Map()
  const listeners = new Set()
  const modules = new Map()
  let next = 1
  // The pointer, whose events of all kinds go to the view that it is over or was pressed in.
  const holds = ([x, y, width, height], event) =>
    event.clientX >= x && event.clientX < x + width && event.clientY >= y && event.clientY < y + height
  const isOver = (view, event) => holds(view.at, event) && !view.covered.some(box => holds(box, event))
  const tell = (view, input) => view.worker.postMessage({ input })
  const place = (view, event) => ({ x: event.clientX - view.at[0], y: event.clientY - view.at[1] })
  const on = {
    mousemove: event => {
      for (const view of views.values()) if (view.held || isOver(view, event)) tell(view, { kind: 1, ...place(view, event) })
    },
    mousedown: event => {
      for (const view of views.values()) {
        if (!isOver(view, event)) continue
        view.held |= 1 << event.button
        tell(view, { kind: 2, button: event.button + 1, ...place(view, event) })
      }
    },
    mouseup: event => {
      for (const view of views.values()) {
        if (!(view.held & (1 << event.button))) continue
        view.held &= ~(1 << event.button)
        tell(view, { kind: 3, button: event.button + 1, ...place(view, event) })
      }
    },
    wheel: event => {
      for (const view of views.values()) {
        if (!isOver(view, event)) continue
        // The page would scroll or zoom too.
        event.preventDefault()
        // Two fingers on a trackpad come as a wheel with Ctrl.
        if (event.ctrlKey) tell(view, { kind: 5, x: Math.exp(-event.deltaY / 100) })
        else tell(view, { kind: 4, x: -turned(event, event.deltaX, event.wheelDeltaX), y: turned(event, event.deltaY, event.wheelDeltaY) })
      }
    },
    // Safari's way to tell of two fingers.
    gesturestart: event => {
      for (const view of views.values()) if (isOver(view, event)) { event.preventDefault(); view.pinched = 1 }
    },
    gesturechange: event => {
      for (const view of views.values()) {
        if (!view.pinched) continue
        event.preventDefault()
        tell(view, { kind: 5, x: event.scale / view.pinched })
        view.pinched = event.scale
      }
    },
    gestureend: () => { for (const view of views.values()) view.pinched = 0 },
  }
  // Firefox finds fonts in a worker only after a page has used them, those for other scripts too.
  let probe
  const useFont = font => {
    probe ??= document.createElement('canvas').getContext('2d')
    probe.font = font
    probe.measureText('aあ가ع')
  }
  const sizeOf = ([, , width, height]) => ({ width, height, density: devicePixelRatio })
  const resize = () => { for (const view of views.values()) view.worker.postMessage({ size: sizeOf(view.at) }) }
  // Fires when the window comes to a display of another density.
  let density
  const watchDensity = () => {
    density?.removeEventListener('change', watchDensity)
    density = views.size ? matchMedia(`(resolution: ${devicePixelRatio}dppx)`) : undefined
    density?.addEventListener('change', watchDensity)
    resize()
  }
  const listen = isOn => {
    for (const [name, handle] of Object.entries(on)) {
      if (isOn) addEventListener(name, handle, { capture: true, passive: false })
      else removeEventListener(name, handle, { capture: true })
    }
    watchDensity()
  }
  const move = (view, at) => {
    const isResized = !view.at || at[2] !== view.at[2] || at[3] !== view.at[3]
    view.at = at
    const [left, top, width, height] = at
    Object.assign(view.canvas.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
    if (isResized) view.worker.postMessage({ size: sizeOf(at) })
  }
  const load = name => {
    if (!modules.has(name)) {
      const loading = fetch(wasm(name)).then(async answer => {
        if (!answer.ok) throw new Error(`${name}: the server answered ${answer.status}`)
        return WebAssembly.compile(await answer.arrayBuffer())
      })
      // So that the next one can try again.
      loading.catch(() => modules.delete(name))
      modules.set(name, loading)
    }
    return modules.get(name)
  }
  return {
    open: async (name, at) => {
      const module = await load(name)
      const id = next++
      const canvas = document.createElement('canvas')
      canvas.style.cssText = 'position: fixed; z-index: -2; pointer-events: none; opacity: 0'
      const view = { canvas, worker: startWorker(), covered: [], held: 0, pinched: 0 }
      view.worker.onmessage = ({ data }) => {
        if ('text' in data) listeners.forEach(listener => listener(id, data.text))
        if ('drawn' in data && views.has(id)) {
          // Until now it was black.
          canvas.style.opacity = ''
          // WebKit shows what a worker draws only after the canvas was put in place once more.
          document.body.append(canvas)
        }
        if ('font' in data) {
          useFont(data.font)
          view.worker.postMessage({ font: data.font })
        }
        if ('error' in data) onError(new Error(`${name}: ${data.error}`))
      }
      view.worker.onerror = event => onError(new Error(`${name}: ${event.message ?? 'its worker did not start'}`))
      views.set(id, view)
      move(view, at)
      document.body.append(canvas)
      const surface = canvas.transferControlToOffscreen()
      view.worker.postMessage({ module, canvas: surface }, [surface])
      if (views.size === 1) listen(true)
      return id
    },
    place: (id, at, covered) => {
      const view = views.get(id)
      if (!view) return
      view.covered = []
      for (let i = 0; i < covered.length; i += 4) view.covered.push(covered.slice(i, i + 4))
      move(view, at)
    },
    send: (id, text) => { const view = views.get(id); if (view) tell(view, { kind: 6, text }) },
    close: id => {
      const view = views.get(id)
      if (!view) return
      views.delete(id)
      view.worker.terminate()
      view.canvas.remove()
      if (views.size === 0) listen(false)
    },
    /** Calls `listener(id, text)` for each message, and returns a function that stops it. */
    listen: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
