// The page for ../web/view: what check.js needs is in `window`.
import { openView } from 'vein2d-electron/view'
import { webViews } from 'vein2d-web'

window.vein = webViews({
  wasm: name => `/${name}.wasm`,
  startWorker: () => new Worker('/worker.js', { type: 'module' }),
})
window.news = []
const root = document.getElementById('root')
const view = openView(root, 'gallery_view', text => window.news.push(text))
window.send = view.send
