// Opens the example, uses it by itself and fails if something doesn't work. Pictures go to build/electron.
const { app } = require('electron')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const { open } = require('./main')

const sleep = ms => new Promise(done => setTimeout(done, ms))
let failed = 0
const check = (what, ok, seen = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${seen}`)
  if (!ok) failed++
}

app.whenReady().then(async () => {
  const errors = []
  const { error } = console
  console.error = (...all) => { errors.push(all.join(' ')); error(...all) }
  const window = await open()
  // Someone at the computer can reach the window too, and would spoil the results.
  let touched = false
  window.webContents.on('input-event', (_, event) => { if (['mouseWheel', 'mouseDown', 'gesturePinchBegin'].includes(event.type)) touched = true })
  const js = code => window.webContents.executeJavaScript(code)
  const zoom = async () => Number(await js('document.getElementById("zoom").textContent'))
  const size = () => js('document.getElementById("size").textContent')
  const press = id => js(`document.getElementById("${id}").click()`)
  const picture = name => {
    const id = window.getMediaSourceId().split(':')[1]
    execFileSync('screencapture', ['-x', '-o', `-l${id}`, path.join(__dirname, `../../build/electron/${name}.png`)])
  }
  await sleep(2000)
  const all = await zoom()
  check('the view opens and tells the page its zoom', all > 0, `${all}%`)
  check('the view is as large as its element', await size() === '980 × 772', await size())
  const behind = () => js('getComputedStyle(document.querySelector(".behind")).backgroundColor')
  check('what is behind the view does not hide it', await behind() === 'rgba(0, 0, 0, 0)', await behind())
  picture('1-all')

  await press('card')
  await sleep(1300)
  check('a message from the page moves the camera', await zoom() === 200, `${await zoom()}%`)
  picture('2-card')

  // While the page is stuck, a message sent just before still arrives and the zoom goes on.
  await press('all')
  await js('setTimeout(() => { for (const start = performance.now(); performance.now() - start < 1500;); }, 50); 0')
  await sleep(1200)
  picture('3-stuck-page')
  await sleep(1000)
  check('the view goes on while the page is stuck', await zoom() === all, `${await zoom()}%`)

  window.setSize(900, 600)
  await sleep(500)
  check('the view follows the window', await size() === '680 × 572', await size())
  picture('4-smaller')

  for (let i = 0; i < 3; i++) {
    await press('shown')
    await sleep(300)
    if (i === 0) {
      check('it has its background again without the view', await behind() === 'rgb(28, 31, 42)', await behind())
      picture('5-closed')
    }
    await press('shown')
    await sleep(1200)
  }
  check('the view closes and opens again', await zoom() > 0, `${await zoom()}%`)

  await js('document.querySelector("input").focus()')
  window.webContents.sendInputEvent({ type: 'char', keyCode: 'a' })
  await sleep(100)
  check('typing still reaches the page', await js('document.querySelector("input").value') === 'a')

  window.reload()
  await sleep(2000)
  check('the view comes back after a reload', await zoom() > 0, `${await zoom()}%`)
  picture('6-reloaded')
  check('nothing complained', errors.length === 0)
  if (touched) console.log('The mouse was used over the window meanwhile, so failures may mean nothing: run it again.')
  window.close()
  process.exitCode = failed ? 1 : 0
  app.exit(failed ? 1 : 0)
})
