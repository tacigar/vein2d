// Uses the example by itself in the engines of Chrome, Safari and Firefox, or only in those named, and fails
// if something doesn't work. Pictures go to build/web. `npx playwright install` gets the engines.
import path from 'node:path'
import * as playwright from 'playwright'
import { serve } from './serve.js'

const sleep = ms => new Promise(done => setTimeout(done, ms))
const folder = path.join(import.meta.dirname, '../../build/web')
const named = process.argv.slice(2)
const engines = named.length ? named : ['chromium', 'webkit', 'firefox']

const checkIn = async (engine, address) => {
  const lines = []
  let failed = 0
  const check = (what, ok, seen = '') => {
    lines.push(`${ok ? 'ok  ' : 'FAIL'} ${engine}: ${what} ${seen}`)
    if (!ok) failed++
  }
  const browser = await playwright[engine].launch(engine === 'chromium' ? { channel: 'chromium' } : {})
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 772 }, deviceScaleFactor: 2 })
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    const zoom = async () => Number(await page.textContent('#zoom'))
    const size = () => page.textContent('#size')
    const picture = name => page.screenshot({ path: path.join(folder, `${engine}-${name}.png`) })
    /** Waits until the zoom is as wanted and stays so. */
    const settle = async wanted => {
      let last
      for (let i = 0; i < 40; i++) {
        const now = await zoom().catch(() => 0)
        if (now === last && wanted(now)) return now
        last = now
        await sleep(150)
      }
      return last
    }
    await page.goto(address)
    const all = await settle(now => now > 0)
    check('the view opens and tells the page its zoom', all > 0, `${all}%`)
    check('the view is as large as its element', await size() === '980 × 772', await size())
    await picture('1-all')

    await page.click('#card')
    const card = await settle(now => now === 200)
    check('a message from the page moves the camera', card === 200, `${card}%`)
    await picture('2-card')

    await page.mouse.move(700, 300)
    await page.mouse.wheel(0, -100)
    const larger = await settle(now => now > 200)
    check('the wheel zooms', larger > 200, `${larger}%`)
    await page.mouse.down()
    await page.mouse.move(500, 400, { steps: 5 })
    await page.mouse.up()
    await sleep(500)
    await picture('3-dragged')

    // The panel is in front of the view, which mustn't hear of a wheel there.
    await page.hover('#all')
    await page.mouse.wheel(0, -100)
    await sleep(300)
    check('what covers the view keeps the mouse', await zoom() === larger, `${await zoom()}%`)

    await page.click('#all')
    await page.evaluate(() => { for (const start = performance.now(); performance.now() - start < 1000;); })
    check('a message arrives while the page is busy', await settle(now => now === all) === all)

    await page.setViewportSize({ width: 900, height: 572 })
    await sleep(500)
    check('the view follows the window', await size() === '680 × 572', await size())
    await picture('4-smaller')

    for (let i = 0; i < 3; i++) {
      await page.click('#shown')
      await sleep(100)
      if (i === 0) check('closing takes the canvas away', await page.locator('canvas').count() === 0)
      await page.click('#shown')
      await settle(now => now > 0)
    }
    check('the view closes and opens again', await page.locator('canvas').count() === 1 && await zoom() > 0)
    check('nothing complained', errors.length === 0, errors.join('\n'))
  } catch (error) {
    check('the example can be used', false, error.message)
  } finally {
    await browser.close()
  }
  console.log(lines.join('\n'))
  return failed
}

const server = await serve(0)
const failed = await Promise.all(engines.map(engine => checkIn(engine, `http://localhost:${server.address().port}/`)))
server.close()
process.exitCode = failed.some(Boolean) ? 1 : 0
