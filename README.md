# vein2d

A native 2D graphics library for [Blood](https://github.com/anomalyco/blood). Unofficial, and at an
early experimental stage.

| Package | Role |
|---|---|
| `vein2d` | Scene, camera, motion, particles, transforms and batching. Pure Blood, no FFI. |
| `vein2d.sdl` | Draws `vein2d` output with SDL3. |
| `vein2d.text` | Turns text into `vein2d` labels with CoreText. macOS only. |
| `vein2d.electron` | Puts `vein2d` views inside Electron windows, with a React component. |
| `sdl3` | Standalone SDL3 bindings. Knows nothing about `vein2d`. Also plays sounds and looping music. |
| `coretext` | Standalone CoreText bindings for shaping and drawing glyphs. |

## Requirements

macOS 15+ on Apple Silicon, Blood 0.0.25, Xcode Command Line Tools and `brew install sdl3`.

## Learn it

[docs/guide.md](docs/guide.md) (in Japanese) builds one program step by step: shapes, text, clicks,
motion, a camera and pictures. It also shows how to use vein2d from a project of your own.

## Try it

```sh
blood test                       # includes an offscreen GPU rendering test
blood run first.main             # the finished program of the guide
blood run triangle.main          # Escape quits
blood run triangle.main -- 60    # stops after 60 frames
blood run sprites.main           # 10000 bouncing sprites
blood run orbits.main            # planets and moons in a scene tree
blood run drag.main              # cards to pick up with the mouse
blood run slime.main             # sprite-sheet animation from a PNG
blood run text.main              # Japanese, emoji and a changing counter
blood run panel.main             # a button, a switch and a gauge made of shapes and text
blood run crowd.main             # 3600 cards to pan and zoom through
blood run scroll.main            # a scrolling list in a rounded frame
blood run graph.main             # boxes to drag, joined by curves
blood run shuffle.main           # tiles that glide from one arrangement to the next
blood run meadow.main           # a small game with sounds and music: a slime gathers dewdrops

# Without waiting for the display, and with frame times printed at the end:
blood build sprites.main -o build/sprites && ./build/sprites 100000 600

# Time spent on the CPU and the GPU, without a window:
blood build crowd.main -o build/crowd && ./build/crowd bench
```

## Making an app

```sh
tools/make-app meadow Meadow examples/meadow/icon.png examples/slime/slime.png
```

builds `build/Meadow.app`, which brings SDL3 and its files along. It isn't signed with a developer
account, so on another Mac the first start has to be allowed in the system settings.

## Inside Electron

[examples/electron](examples/electron) shows a native view next to and behind React elements. The view
draws on a thread of its own and gets the mouse straight from macOS, so it stays smooth while the page's
JavaScript is busy.

- The Blood side is a package that exports `vein_view_run` and talks through `vein2d.electron.Host`.
  `tools/make-electron-view PACKAGE` builds it.
- The JavaScript side is `pkg/vein2d_electron/js`: `attachViews` for the main process, a preload script and
  `<VeinView view="..." onMessage={...} />`. Both sides send each other texts.
- A view is behind the page. While one is open, the window and everything behind the view lose their
  backgrounds, and the nearest color is painted around the view instead.
  `backdrop-filter` doesn't blur a view, and it can't go between two elements.
- What the page shows in front of a view gets the mouse instead of the view: its children, and what comes
  later in the document, unless it has `pointer-events: none`. The page gets every event too, and the
  view gets no keys.
- Without React, use `openView(element, name, onMessage)` from `vein2d-electron/view`.
- A package in another project can be a view too: `tools/make-electron-view PACKAGE FOLDER PROJECT`.
- For an app to give to others, copy the whole folder that `tools/make-electron-view` fills, SDL3 included,
  and keep it outside `asar` (`extraResources` in electron-builder): macOS can't load libraries from
  inside an archive. Give its path under `process.resourcesPath` to `attachViews`, and let the app's own
  signing cover the files.

## In a browser

The same views run in a browser as WebAssembly, drawn with WebGL 2, without changes to their code:
[examples/web](examples/web) shows the page above that way.

- `tools/make-web-view PACKAGE [FOLDER [PROJECT]]` builds one. It needs a clang that knows wasm32, such as the one of
  wasi-sdk, and Binaryen's wasm-opt.
- `window.vein = webViews({ wasm, startWorker })` from `pkg/vein2d_web/js` takes the place of the preload script.
  `<VeinView>` and `openView` then work as in Electron.
- Each view draws in a worker of its own, so it stays smooth while the page is busy, and the page while the view is.
- A strict Content-Security-Policy has to allow `'wasm-unsafe-eval'` in `script-src`, and the worker's script.
- A view can use of `vein2d.sdl` and `sdl3` what `pkg/vein2d_web` has, and nothing of `std.sys`: there are no files.
  `Font.named` opens a font that the page can use.
- Text with letters that join, such as Arabic, is one picture for each line. Firefox may leave such text out.
- If the browser takes the graphics away, the view stops and `onError` is told.

## Before a push

`git config core.hooksPath .githooks`, once per clone, makes `git push` run `blood check`, `blood lint`
and `blood test` on the pushed commit first, checks that `examples/first` matches the guide
(`tools/guide-example` writes it), and stops if anything fails.

## Drawing fast

- Start each frame with `DrawList.begin` and the window's size, so that whatever is outside isn't drawn.
- In a world much larger than the window, give groups an `extent`. Everything below a group out of
  sight is then skipped at once.
- Shapes, text and up to 16 textures share one draw call. Beyond 16, sprites that are drawn one after
  another should use the same few textures.
- Move the world with a `Camera`, which changes one node.
- `Node.clip` hides what children show outside a rounded rectangle. Clips don't add draw calls, and
  only what crosses an edge is cut pixel by pixel. Rows of a long list should have an `extent`.
- Groups that fade as one share pictures: 3600 of them side by side take two draw calls. Each level of
  such groups inside one another adds a pass, and their area is drawn twice.
- A curve takes an instance for each short piece, from 2 to 128 depending on how large it is on
  screen. Pieces out of sight are left out.
- For thousands of small things use `Node.dots`, or `Particles`, which fills them in: a dot takes one
  instance and no node.
- To keep text sharp while zooming, call `Font.sharpen` after `Scene.draw`. It redraws only the
  letters in sight, and spreads many of them over a few frames.

## Known gaps

- Sound: WAV is the only file format, one piece of music plays at a time, and all of it stays in memory.
- `Scene.hit` tests sprites by their rectangle, so the transparent corners of a round one count.
  Shapes are tested by their outline.
- With vsync on, SDL's Metal backend sometimes doesn't wait for the display (a plain C program does
  the same). `vein2d.sdl.Window` caps the frame rate itself; the `triangle` example, which uses
  `sdl3` alone, doesn't.
- Particles are round dots. They can't be pictures, and don't bounce off anything.
- Clips are rectangles and rounded rectangles; a picture can't be a mask.
- A group's alpha multiplies into each sprite, so overlapping sprites in a faded group show through
  each other. Set `Node.fade_as_one` to fade the group like one picture; it needs
  `DrawList.begin`.
- Shapes are rectangles, rounded rectangles, circles, lines and curves. There are no ellipses or
  polygons, curves can't be dashed, and gradients are straight, between two colors, and not for
  blurred shapes or curves. Shapes can be blurred, for shadows and glows; pictures and text can't.
- Each wrapped line of a right-to-left paragraph takes its direction from its own first letter.
- Glyphs stay in memory until their font is closed.
- `Motions` changes a node's place, turn, scale and alpha. For anything else, such as colors, step a
  `Tween` and set the value yourself.
- Text that is neither turned nor scaled lines up with the screen's pixels, so it moves in steps of a
  pixel. Set `Label.pixel` to 0 for text that should glide slowly.
- Enlarged text is sharp only if `Font.sharpen` runs every frame, and up to lines of about 512
  pixels. Scaled down, text stays smooth to about a quarter of its size.
- Frames packed side by side in one image can bleed into each other when they are drawn small with
  the `Linear` filter. Leave clear pixels between them.
