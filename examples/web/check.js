// Uses the example by itself in the engines of Chrome, Safari and Firefox, or only in those named, and fails
// if something doesn't work. Pictures go to build/web. `npx playwright install` gets the engines.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import * as playwright from 'playwright'
import { serve } from './serve.js'

const sleep = ms => new Promise(done => setTimeout(done, ms))
const folder = path.join(import.meta.dirname, '../../build/web')
const named = process.argv.slice(2)
const engines = named.length ? named : ['chromium', 'webkit', 'firefox']

/** Colors of a picture at points of the page, which are twice as many pixels from its corner. */
const colorsAt = async (browser, picture, points) => {
  const page = await browser.newPage()
  const colors = await page.evaluate(async ([data, points]) => {
    const image = new Image()
    image.src = data
    await image.decode()
    const context = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d')
    context.drawImage(image, 0, 0)
    return points.map(([x, y]) => [...context.getImageData(x * 2, y * 2, 1, 1).data].slice(0, 3))
  }, [`data:image/png;base64,${picture.toString('base64')}`, points])
  await page.close()
  return colors
}
const isNear = (color, wanted) => color.every((part, i) => Math.abs(part - wanted[i]) < 6)

const checkGallery = async (browser, page, picture, check) => {
  const news = () => page.evaluate(() => window.news)
  const send = async text => {
    const before = (await news()).length
    await page.evaluate(text => window.send(text), text)
    await page.waitForFunction(before => window.news.length > before, before)
    return (await news()).at(-1)
  }
  await page.waitForFunction(() => window.news?.includes('ready'), null, { timeout: 5000 })
  await sleep(300)
  const shown = await picture('gallery')
  const row = Array.from({ length: 16 }, (_, i) => i)
  const textures = await colorsAt(browser, shown, [...row.map(i => [30 + i * 20, 32]), ...row.map(i => [30 + i * 20, 48])])
  const wrong = textures.flatMap((color, i) => {
    // The clip ends in the middle of the last column.
    const wanted = i < 16 ? i : i % 2 ? 15 : 0
    return isNear(color, [wanted * 16 + 8, 128, 0]) || i % 16 === 15 ? [] : [`${i}: ${color}`]
  })
  check('16 textures and a clip fit in one batch', wrong.length === 0, wrong.join(' '))
  const [last, corner] = await colorsAt(browser, shown, [[322, 40], [21, 21]])
  check('the clip hides what is outside', isNear(last, [248, 128, 0]) && isNear(corner, [26, 26, 38]), `${last} ${corner}`)
  const [one, both, single, double] = await colorsAt(browser, shown, [[25, 100], [60, 100], [125, 100], [160, 100]])
  check('a group fades as one', isNear(one, both) && !isNear(single, double) && isNear(one, single), `${one} ${both} ${single} ${double}`)
  check('bytes that are no font are refused', await send('00010203') === 'bad font')
  const file = '/System/Library/Fonts/Supplemental/Courier New.ttf'
  if (existsSync(file)) {
    const answer = await send(readFileSync(file).toString('hex'))
    // Every letter of it is 0.6 times as wide as it is high.
    check('a font can come from a file', Math.abs(Number(answer.replace('width ', '')) - 96) < 1.5, answer)
  }
}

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
    await page.setViewportSize({ width: 1200, height: 772 })
    await page.goto(`${address}gallery.html`)
    await checkGallery(browser, page, picture, check)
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
