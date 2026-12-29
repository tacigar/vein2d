// The worker of a view: runs its WebAssembly, and is the other end of electron.blood.
import { createDrawing } from './drawing.mjs'
import { createText } from './text.mjs'

const inputs = []
const size = { width: 0, height: 0, density: 1 }

/**
 * `tools/make-web-view` has made the code able to stop in the middle and go on later, which is how its
 * loop waits for a frame. Returns `wait`, which turns a function that returns a promise into one that
 * the view can call, and `run`.
 */
const createPauses = () => {
  const STACK = 65536
  const UNWINDING = 1
  let view, stack, pending, answer
  return {
    wait: start => (...args) => {
      if (view.asyncify_get_state()) {
        // Back where it stopped.
        view.asyncify_stop_rewind()
        return answer
      }
      pending = start(...args)
      new Uint32Array(view.memory.buffer, stack, 2).set([stack + 8, stack + STACK])
      view.asyncify_start_unwind(stack)
      return 0
    },
    run: async exports => {
      view = exports
      stack = view.blood_alloc(STACK, 16) >>> 0
      if (!stack) throw new Error('out of memory')
      view.vein_view_run(1n)
      while (view.asyncify_get_state() === UNWINDING) {
        view.asyncify_stop_unwind()
        answer = await pending
        view.asyncify_start_rewind(stack)
        view.vein_view_run(1n)
      }
    },
  }
}

/** Calls to make once the page has used a font. */
const waiting = []
const useInPage = font => new Promise(done => { waiting.push(done); postMessage({ font }) })

const start = async (module, canvas) => {
  let view
  const bytes = (at, length) => new Uint8Array(view.memory.buffer, at >>> 0, length >>> 0)
  const numbers = at => new DataView(view.memory.buffer, at >>> 0)
  const fit = () => {
    const width = Math.max(1, Math.round(size.width * size.density))
    const height = Math.max(1, Math.round(size.height * size.density))
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
  }
  const pauses = createPauses()
  const text = createText(bytes, numbers, useInPage)
  let message = new Uint8Array()
  let frames = 0
  const functions = {
    ...createDrawing(canvas, size, bytes),
    ...text,
    bct_open_system: pauses.wait(text.bct_open_system),
    bct_open_named: pauses.wait(text.bct_open_named),
    bct_open_data: pauses.wait(text.bct_open_data),
    vw_width: () => size.width,
    vw_height: () => size.height,
    vw_density: () => size.density,
    vw_seconds: () => performance.now() / 1000,
    vw_frame: pauses.wait(() => new Promise(done => requestAnimationFrame(() => {
      // The first frame has been handed to the browser by now.
      if (++frames === 2) postMessage({ drawn: true })
      fit()
      done()
    }))),
    vein_host_view: () => 1n,
    // Mirrors `RawInput` in electron.blood.
    vein_host_next: (_, at) => {
      const input = inputs.shift()
      if (!input) return 0
      if (input.kind === 6) message = new TextEncoder().encode(input.text)
      const out = numbers(at)
      out.setUint32(0, input.kind, true)
      out.setUint32(4, input.button ?? 0, true)
      out.setUint32(8, message.length, true)
      out.setFloat32(12, input.x ?? 0, true)
      out.setFloat32(16, input.y ?? 0, true)
      return 1
    },
    vein_host_message: (_, at, length) => bytes(at, length).set(message),
    vein_host_send: (_, at, length) => postMessage({ text: new TextDecoder().decode(bytes(at, length)) }),
  }
  view = (await WebAssembly.instantiate(module, { env: functions })).exports
  view.__wasm_call_ctors?.()
  fit()
  await pauses.run(view)
}

onmessage = ({ data }) => {
  if (data.size) Object.assign(size, data.size)
  if (data.font) waiting.shift()()
  if (data.input) inputs.push(data.input)
  if (data.module) start(data.module, data.canvas).catch(error => postMessage({ error: String(error?.stack ?? error) }))
}
