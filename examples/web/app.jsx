// The page of ../electron, with its views in the browser.
import { webViews } from 'vein2d-web'

window.vein = webViews({
  wasm: name => `/${name}.wasm`,
  startWorker: () => new Worker('/worker.js', { type: 'module' }),
})
await import('../electron/app.jsx')
