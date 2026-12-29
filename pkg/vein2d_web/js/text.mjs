// The functions of coretext.blood, with the browser's own text. A "glyph" is a cluster of characters that
// belong together, such as a letter and its accents, and is placed where the browser would draw it.

/** Scripts that join their letters, reorder them or run to the left: only a whole line looks right. */
const JOINED = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u
/** They have colors of their own, so an outline behind them would show nothing sensible. */
const EMOJI = /\p{Emoji_Presentation}|\u{fe0f}/u
/** What may not start a line. */
const CLOSING = /^[\s、。，．・：；？！゛゜ー々ゝゞヽヾぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ）］｝」』】〉》〕’”,.:;?!)\]}%]/u

/** What may not end a line. */
const OPENING = /[（［｛「『【〈《〔‘“(\[{]$/u

export const createText = (bytes, numbers, useInPage) => {
  const context = new OffscreenCanvas(64, 64).getContext('2d', { willReadFrequently: true })
  const decoder = new TextDecoder()
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const words = new Intl.Segmenter(undefined, { granularity: 'word' })
  // Font handles count from 1, because 0 means that there is none.
  const fonts = [null]
  const clusters = []
  const numberOf = new Map()
  let loaded = 0

  const use = (font, scale = 1) => {
    const { family, size } = fonts[font]
    context.font = `${size * scale}px ${family}`
    context.fontKerning = 'normal'
    context.textBaseline = 'alphabetic'
  }
  const open = (family, size) => fonts.push({ family, size }) - 1
  const used = new Set()
  const openInstalled = async (family, size) => {
    // Once is enough for all sizes, and the page may be too busy to answer soon.
    if (!used.has(family)) await useInPage(`${size}px ${family}`)
    used.add(family)
    return open(family, size)
  }
  const widthOf = text => context.measureText(text).width
  const number = cluster => {
    if (!numberOf.has(cluster)) numberOf.set(cluster, clusters.push(cluster) - 1)
    return numberOf.get(cluster)
  }
  /** Splits a line into clusters and where they start. */
  const shape = text => {
    if (text === '') return []
    if (JOINED.test(text)) return [{ id: number(text), x: 0 }]
    return [...graphemes.segment(text)].map(({ segment, index }) => ({
      id: number(segment),
      // Kerning with the one before is in the width up to here, but not in its own.
      x: index === 0 ? 0 : widthOf(text.slice(0, index + segment.length)) - widthOf(segment),
    }))
  }

  return {
    bct_open_system: size => openInstalled('system-ui, sans-serif', size),
    bct_open_named: (at, length, size) => openInstalled(`${JSON.stringify(decoder.decode(bytes(at, length)))}, sans-serif`, size),
    bct_open_data: async (at, length, size) => {
      const family = `vein2d-${++loaded}`
      try {
        const face = new FontFace(family, bytes(at, length).slice().buffer)
        await face.load()
        self.fonts.add(face)
      } catch {
        return 0
      }
      return open(`${family}, sans-serif`, size)
    },
    bct_close: font => { fonts[Number(font)] = null },
    bct_metrics_of: (font, at) => {
      use(font)
      const { fontBoundingBoxAscent, fontBoundingBoxDescent } = context.measureText('x')
      const out = numbers(at)
      out.setFloat32(0, fontBoundingBoxAscent, true)
      out.setFloat32(4, fontBoundingBoxDescent, true)
      out.setFloat32(8, 0, true)
    },
    bct_shape: (font, at, length, glyphsAt, room, widthAt) => {
      use(font)
      const text = decoder.decode(bytes(at, length))
      const glyphs = shape(text)
      const out = numbers(glyphsAt)
      glyphs.slice(0, room).forEach(({ id, x }, i) => {
        // vein2d.text keeps 16 bits of a glyph's number and 32 of its font's.
        out.setUint32(i * 16, id >>> 16, true)
        out.setUint32(i * 16 + 4, id & 0xffff, true)
        out.setFloat32(i * 16 + 8, x, true)
        out.setFloat32(i * 16 + 12, 0, true)
      })
      numbers(widthAt).setFloat32(0, widthOf(text), true)
      return BigInt(glyphs.length)
    },
    bct_break: (font, at, length, width, piecesAt, room) => {
      use(font)
      const text = decoder.decode(bytes(at, length))
      // Each piece ends before a word that would be too wide. One that is too wide alone is split.
      const pieces = []
      let from = 0
      let to = 0
      const fits = end => widthOf(text.slice(from, end).trimEnd()) <= width
      const finish = () => {
        pieces.push([from, from + text.slice(from, to).trimEnd().length])
        from = to
        while (text[from] === ' ') from++
        to = Math.max(to, from)
      }
      // What can't start a line stays with the word before, and what can't end one with the word after.
      const parts = []
      for (const { segment } of words.segment(text)) {
        if (parts.length && (CLOSING.test(segment) || OPENING.test(parts.at(-1)))) parts[parts.length - 1] += segment
        else parts.push(segment)
      }
      let end = 0
      for (const part of parts) {
        end += part.length
        if (fits(end)) { to = end; continue }
        if (to > from) finish()
        if (!fits(end)) {
          for (const { segment, index } of graphemes.segment(part)) {
            const next = end - part.length + index + segment.length
            if (next <= from) continue
            if (!fits(next) && to > from) finish()
            to = next
          }
        }
        to = Math.max(to, end)
      }
      if (to > from) finish()
      if (pieces.length > room) return -1n
      const encoder = new TextEncoder()
      const byte = index => BigInt(encoder.encode(text.slice(0, index)).length)
      const out = numbers(piecesAt)
      pieces.forEach(([start, end], i) => {
        out.setBigUint64(i * 16, byte(start), true)
        out.setBigUint64(i * 16 + 8, byte(end), true)
      })
      return BigInt(pieces.length)
    },
    bct_box_of: (font, high, low, outline, scale, at) => {
      const cluster = clusters[high * 65536 + low]
      const out = numbers(at)
      const write = (left, top, width, height) => [left, top, width, height].forEach((value, i) => out.setInt32(i * 4, value, true))
      if (cluster === undefined || (outline > 0 && EMOJI.test(cluster))) return write(0, 0, 0, 0)
      use(font, scale)
      const { actualBoundingBoxLeft, actualBoundingBoxRight, actualBoundingBoxAscent, actualBoundingBoxDescent } = context.measureText(cluster)
      if (actualBoundingBoxLeft + actualBoundingBoxRight <= 0) return write(0, 0, 0, 0)
      // One pixel of slack for antialiasing.
      const around = outline * scale + 1
      const left = Math.floor(-actualBoundingBoxLeft - around)
      const top = Math.ceil(actualBoundingBoxAscent + around)
      write(left, top, Math.ceil(actualBoundingBoxRight + around) - left, Math.ceil(actualBoundingBoxDescent + around) + top)
    },
    bct_draw: (font, high, low, outline, scale, areaAt, at, length) => {
      const area = numbers(areaAt)
      const [left, top, width, height] = [0, 4, 8, 12].map(offset => area.getInt32(offset, true))
      const { canvas } = context
      if (canvas.width < width) canvas.width = width
      if (canvas.height < height) canvas.height = height
      use(font, scale)
      context.clearRect(0, 0, width, height)
      context.fillStyle = context.strokeStyle = '#fff'
      const cluster = clusters[high * 65536 + low]
      if (outline > 0) {
        context.lineJoin = 'round'
        context.lineWidth = outline * scale * 2
        context.strokeText(cluster, -left, top)
      }
      context.fillText(cluster, -left, top)
      const { data } = context.getImageData(0, 0, width, height)
      const out = bytes(at, length)
      for (let i = 0; i < data.length; i += 4) {
        const alpha = data[i + 3]
        for (let part = 0; part < 3; part++) out[i + part] = Math.round((data[i + part] * alpha) / 255)
        out[i + 3] = alpha
      }
      return 1
    },
  }
}
