// For Electron's main process.
const path = require('node:path')

/**
 * Lets the page of `window` show the views in `folder`, which tools/make-electron-view fills. The page
 * can open only what `views` names, such as ['cards_view'] for folder/cards_view.dylib.
 *
 * Call it before loading the page. The page has to be see-through where a view is, so give the window
 * `backgroundColor: '#00000000'`, and the parts of the page that aren't above a view their own color.
 */
exports.attachViews = (window, { folder, views }) => {
  const native = require(path.resolve(folder, 'vein2d.node'))
  const page = window.webContents
  const open = new Set()
  // The page measures in CSS pixels, which grow with its zoom.
  const points = numbers => numbers.map(n => n * page.getZoomFactor())
  const close = id => {
    if (!open.delete(id)) return
    if (!native.close(id)) console.error('vein2d: a view did not close in time')
  }
  const closeAll = () => [...open].forEach(close)

  page.ipc.handle('vein:open', (_, name, at) => {
    if (!views.includes(name)) throw new Error(`vein2d: no view named ${name}`)
    const id = native.open(path.resolve(folder, `${name}.dylib`), window.getNativeWindowHandle(), points(at), (ended, text) => {
      if (ended && text) console.error(`vein2d: ${name} stopped: ${text}`)
      if (!ended && !page.isDestroyed()) page.send('vein:message', id, text)
    })
    open.add(id)
    return id
  })
  page.ipc.on('vein:place', (_, id, at, covered) => { if (open.has(id)) native.place(id, points(at), points(covered)) })
  page.ipc.on('vein:send', (_, id, text) => { if (open.has(id)) native.send(id, String(text)) })
  page.ipc.on('vein:close', (_, id) => close(id))
  // A page that is reloaded or crashes doesn't close its views itself.
  page.on('did-start-navigation', e => { if (e.isMainFrame && !e.isSameDocument) closeAll() })
  page.on('render-process-gone', closeAll)
  window.on('close', e => { if (!e.defaultPrevented) closeAll() })
  window.on('closed', closeAll)
}
