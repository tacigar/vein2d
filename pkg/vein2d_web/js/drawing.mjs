// The functions of sdl3.blood, with WebGL 2. The shaders do what the ones of the other `vein2d.sdl` do.
const VERTEX = `#version 300 es
layout(location = 0) in vec4 axes;
layout(location = 1) in vec2 corner;
layout(location = 2) in uvec4 data_in;
layout(location = 3) in vec4 color_in;
layout(location = 4) in uint kind_in;
uniform vec3 view; // width, height, and -1 for upside down or else 1
out vec2 at;
out vec4 color;
out vec4 border;
out vec2 place;
flat out vec4 shape;
flat out uint kind;
flat out uint clip;

vec4 premultiplied(vec4 c) { return vec4(c.rgb * c.a, c.a); }
// GLSL ES 3.00 has no unpackUnorm4x8.
vec4 bytes(uint v) { return vec4(v & 255u, (v >> 8) & 255u, (v >> 16) & 255u, v >> 24) / 255.0; }

void main() {
    uint id = uint(gl_VertexID);
    vec2 c = vec2(float(id & 1u), float(id >> 1));
    kind = kind_in & 255u;
    clip = kind_in >> 8;
    color = premultiplied(color_in);
    border = vec4(0);
    shape = vec4(0);
    vec4 data = uintBitsToFloat(data_in);
    vec2 p;
    if (kind == 252u) { // a line
        float half_width = data.z;
        float reach = half_width + 1.5;
        float side = c.y * 2.0 - 1.0;
        float run = length(axes.xy);
        bool at_end = (id & 1u) == 1u;
        bool rounded = (data_in.w & (at_end ? 2u : 1u)) != 0u;
        float outward = at_end ? 1.0 : -1.0;
        at = vec2(rounded ? outward * (run + reach) : 0.0, side * reach);
        shape = vec4(run + half_width, half_width, half_width, 0.0);
        border = color;
        p = at_end ? corner + axes.xy : corner;
        p += (at_end ? data.xy : axes.zw) * side * reach;
        if (rounded) p += axes.xy * (outward * reach / max(run, 1e-4));
    } else if (kind < 252u) { // a texture
        at = data.xy + data.zw * c;
        p = axes.xy * c.x + axes.zw * c.y + corner;
    } else { // 253: a gradient, 254: a shadow, 255: a rectangle
        vec2 size = data.xy;
        vec2 shares = unpackUnorm2x16(data_in.z) * min(size.x, size.y) * 0.5;
        bool blurred = kind == 254u;
        shape = vec4(size * 0.5, shares.x, blurred ? data.w : shares.y);
        border = blurred ? vec4(0) : premultiplied(bytes(data_in.w));
        vec2 on_screen = max(vec2(length(axes.xy), length(axes.zw)), vec2(1e-4));
        vec2 room = 1.5 / on_screen + (blurred ? data.w / size : vec2(0));
        c += (c * 2.0 - 1.0) * room;
        at = (c - 0.5) * size;
        if (kind == 253u) {
            float angle = float(data_in.z >> 16) * (6.283185307 / 65535.0);
            vec2 way = vec2(cos(angle), sin(angle));
            color = mix(color, border, dot(at, way) / dot(abs(way), size) + 0.5);
            border = color;
            shape.w = 0.0;
        }
        p = axes.xy * c.x + axes.zw * c.y + corner;
    }
    place = p;
    gl_Position = vec4(p.x / view.x * 2.0 - 1.0, (1.0 - p.y / view.y * 2.0) * view.z, 0, 1);
}`

/** Textures that a batch can have, and that a fragment shader can always use. */
const IMAGES = 16
/** Clips next to each other in their texture, each three texels wide. */
const CLIPS_IN_ROW = 256

// Clips need one of the 16 places, so that texture 15 takes the place of texture 0. See `split`.
const fragment = clipped => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 at;
in vec4 color;
in vec4 border;
in vec2 place;
flat in vec4 shape;
flat in uint kind;
flat in uint clip;
uniform sampler2D images[${clipped ? IMAGES - 1 : IMAGES}];
${clipped ? 'uniform sampler2D clips;' : ''}
out vec4 result;

float edge_distance(vec2 p, vec2 half_size, float radius) {
    vec2 q = abs(p) - half_size + radius;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}
float per_unit(float edge) { return 1.0 / max(length(vec2(dFdx(edge), dFdy(edge))), 1e-6); }

void main() {
    vec2 dx = dFdx(at);
    vec2 dy = dFdy(at);
    float edge = edge_distance(at, shape.xy, shape.z);
    float scale = per_unit(edge);
    if (kind < 252u) {
        switch (kind) {
${Array.from({ length: IMAGES }, (_, i) => `            case ${i}u: result = textureGrad(images[${clipped && i === IMAGES - 1 ? 0 : i}], at, dx, dy); break;`).join('\n')}
            default: result = vec4(0);
        }
        result *= color;
    } else if (kind == 254u) {
        result = color * (1.0 - smoothstep(-shape.w, shape.w, edge));
    } else {
        vec2 coverage = clamp(0.5 - vec2(edge, edge + shape.w) * scale, 0.0, 1.0);
        result = mix(border, color, coverage.y) * coverage.x;
    }
${clipped ? `    for (uint i = clip; i != 0u;) {
        ivec2 first = ivec2(int(i - 1u) % ${CLIPS_IN_ROW} * 3, int(i - 1u) / ${CLIPS_IN_ROW});
        vec4 a = texelFetch(clips, first, 0);
        vec4 b = texelFetch(clips, first + ivec2(1, 0), 0);
        vec4 rest = texelFetch(clips, first + ivec2(2, 0), 0);
        float around = edge_distance(vec2(dot(a.xy, place) + a.z, dot(vec2(a.w, b.x), place) + b.y), b.zw, rest.x);
        result *= clamp(0.5 - around * per_unit(around), 0.0, 1.0);
        i = uint(rest.y);
    }` : ''}
}`

/** Bytes of an instance: see `DrawList.instances`. */
const INSTANCE = 48
/** Set in the number of a texture that is the picture of a page. */
const PAGE = 0x80000000

/**
 * The parts of a clipped batch with 16 textures, as [first, count, use15]: each needs texture 0 or
 * texture 15, but not both. Exported for the tests.
 */
export const split = (kinds, first, count) => {
  const parts = []
  let start = first
  let slot
  for (let i = first; i < first + count; i++) {
    const kind = kinds(i)
    if (kind !== 0 && kind !== IMAGES - 1) continue
    if (slot !== undefined && slot !== kind) {
      parts.push([start, i - start, slot !== 0])
      start = i
    }
    slot = kind
  }
  parts.push([start, first + count - start, slot === IMAGES - 1])
  return parts
}

export const createDrawing = (canvas, size, bytes) => {
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance',
  })
  if (!gl) throw new Error('this browser has no WebGL 2')
  canvas.addEventListener('webglcontextlost', () => postMessage({ error: 'the browser took its graphics away' }))
  const floats = (at, length) => { const raw = bytes(at, length * 4); return new Float32Array(raw.buffer, raw.byteOffset, length) }
  const words = (at, length) => { const raw = bytes(at, length * 4); return new Uint32Array(raw.buffer, raw.byteOffset, length) }

  const link = clipped => {
    const program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment(clipped)]]) {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    const images = clipped ? IMAGES - 1 : IMAGES
    gl.uniform1iv(gl.getUniformLocation(program, 'images'), Array.from({ length: images }, (_, i) => i))
    if (clipped) gl.uniform1i(gl.getUniformLocation(program, 'clips'), IMAGES - 1)
    return { program, view: gl.getUniformLocation(program, 'view') }
  }
  const plain = link(false)
  const clipping = link(true)

  const bind = (unit, texture) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, texture)
  }
  const filter = (small, large) => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, small)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, large)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }
  /** `levels` is 0 for hard pixels. */
  const make = (width, height, levels) => {
    const texture = gl.createTexture()
    const all = Math.max(1, Math.min(levels, 1 + Math.floor(Math.log2(Math.max(width, height)))))
    bind(0, texture)
    gl.texStorage2D(gl.TEXTURE_2D, all, gl.RGBA8, width, height)
    if (levels === 0) filter(gl.NEAREST, gl.NEAREST)
    else filter(all > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR, gl.LINEAR)
    return { texture, levels: all, width, height }
  }

  const textures = new Map()
  /** Those whose smaller levels don't show the last changes yet. */
  const stale = new Set()
  const pages = []
  const blank = make(1, 1, 1)
  const clips = gl.createTexture()
  const largest = gl.getParameter(gl.MAX_TEXTURE_SIZE)
  let next = 1
  let clipData = new Float32Array()

  const buffer = gl.createBuffer()
  let room = 0
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  for (let i = 0; i < 5; i++) {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribDivisor(i, 1)
  }
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)

  const openPage = (index, width, height) => {
    const own = pages[index]
    if (own?.width === width && own.height === height) return own
    if (own) {
      gl.deleteTexture(own.texture)
      gl.deleteFramebuffer(own.frame)
    }
    const page = make(width, height, 1)
    page.frame = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, page.frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, page.texture, 0)
    pages[index] = page
    return page
  }
  const lookUp = id => (id & PAGE ? pages[id & ~PAGE] : textures.get(id)) ?? blank
  const drawInstances = (first, count) => {
    // WebGL can't start at another instance, so the pointers do.
    const at = first * INSTANCE
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, INSTANCE, at)
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, INSTANCE, at + 16)
    gl.vertexAttribIPointer(2, 4, gl.UNSIGNED_INT, INSTANCE, at + 24)
    gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, INSTANCE, at + 40)
    gl.vertexAttribIPointer(4, 1, gl.UNSIGNED_INT, INSTANCE, at + 44)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)
  }

  return {
    vw_texture: (width, height, levels) => {
      if (width < 1 || height < 1 || width > largest || height > largest) return 0
      textures.set(next, make(width, height, levels))
      return next++
    },
    vw_update: (id, x, y, width, height, at, length) => {
      const own = textures.get(id)
      bind(0, own.texture)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes(at, length))
      if (own.levels > 1) stale.add(own)
    },
    vw_release: id => {
      const own = textures.get(id)
      if (!own) return
      gl.deleteTexture(own.texture)
      stale.delete(own)
      textures.delete(id)
    },
    vw_clips: (at, length) => {
      if (length === 0) return
      const inRow = CLIPS_IN_ROW * 12
      const rows = Math.ceil(length / inRow)
      if (clipData.length < rows * inRow) clipData = new Float32Array(rows * inRow)
      clipData.set(floats(at, length))
      bind(IMAGES - 1, clips)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, CLIPS_IN_ROW * 3, rows, 0, gl.RGBA, gl.FLOAT, clipData)
      filter(gl.NEAREST, gl.NEAREST)
    },
    vw_draw: (page, width, height, clearAt, clearLength, instancesAt, instancesLength, batchesAt, batchesLength, texturesAt, texturesLength) => {
      for (const own of stale) {
        bind(0, own.texture)
        gl.generateMipmap(gl.TEXTURE_2D)
      }
      stale.clear()
      if (page) {
        const pixels = length => Math.max(1, Math.ceil(length * size.density))
        const own = openPage(page - 1, pixels(width), pixels(height))
        gl.bindFramebuffer(gl.FRAMEBUFFER, own.frame)
        gl.viewport(0, 0, own.width, own.height)
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, canvas.width, canvas.height)
      }
      gl.clearColor(...floats(clearAt, clearLength))
      gl.clear(gl.COLOR_BUFFER_BIT)

      const instances = bytes(instancesAt, instancesLength * 4)
      if (instances.length > room) room = Math.ceil(instances.length * 1.5)
      // New memory each time, because the GPU may still read the old.
      gl.bufferData(gl.ARRAY_BUFFER, room, gl.STREAM_DRAW)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, instances)

      const batches = words(batchesAt, batchesLength)
      const ids = words(texturesAt, texturesLength)
      const kinds = i => instances[i * INSTANCE + INSTANCE - 4]
      let current
      for (let b = 0; b < batches.length; b += 5) {
        const [first, count, firstTexture, textureCount, clipped] = batches.subarray(b, b + 5)
        const use = clipped ? clipping : plain
        if (use !== current) {
          current = use
          gl.useProgram(use.program)
          // A page's picture is stored from the bottom up.
          gl.uniform3f(use.view, width, height, page ? -1 : 1)
        }
        const image = i => lookUp(i < textureCount ? ids[firstTexture + i] : 0).texture
        for (let i = 0; i < IMAGES - 1; i++) bind(i, image(i))
        bind(IMAGES - 1, clipped ? clips : image(IMAGES - 1))
        if (clipped && textureCount === IMAGES) {
          for (const [from, length, isLast] of split(kinds, first, count)) {
            bind(0, image(isLast ? IMAGES - 1 : 0))
            drawInstances(from, length)
          }
        } else {
          drawInstances(first, count)
        }
      }
    },
  }
}
