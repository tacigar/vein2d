// Serves build/web and the page of ../electron on http://localhost:3920.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const folder = path.join(import.meta.dirname, '../../build/web')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' }
const page = async script => (await readFile(path.join(import.meta.dirname, '../electron/index.html'), 'utf8'))
  .replace('vein2d in Electron', 'vein2d in a browser')
  // WebAssembly needs this much of a strict page.
  .replace("default-src 'self'", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src data:")
  // Or else a browser asks for an icon.
  .replace('<title>', '<link rel="icon" href="data:,"><title>')
  .replace('<script src="out.js">', `<script type="module" src="${script}">`)

export const serve = port => new Promise(done => {
  const server = createServer(async (request, answer) => {
    const name = path.basename(new URL(request.url, 'http://localhost').pathname) || 'index.html'
    try {
      const body = name === 'index.html' ? await page('app.js') : name === 'gallery.html' ? await page('gallery.js') : await readFile(path.join(folder, name))
      answer.writeHead(200, { 'Content-Type': types[path.extname(name)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
      answer.end(body)
    } catch {
      answer.writeHead(404).end()
    }
  })
  server.listen(port, '127.0.0.1', () => done(server))
})

if (process.argv[1] === import.meta.filename) {
  await serve(3920)
  console.log('http://localhost:3920')
}
