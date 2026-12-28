# vein2d

A native 2D graphics library for [Blood](https://github.com/anomalyco/blood). Unofficial, and at an
early experimental stage.

| Package | Role |
|---|---|
| `vein2d` | Scene, transforms and batching. Pure Blood, no FFI. |
| `vein2d.sdl` | Draws `vein2d` output with SDL3. |
| `sdl3` | Standalone SDL3 bindings. Knows nothing about `vein2d`. |

## Requirements

macOS 15+ on Apple Silicon, Blood 0.0.25, Xcode Command Line Tools and `brew install sdl3`.

## Try it

```sh
blood test                       # includes an offscreen GPU rendering test
blood run triangle.main          # Escape quits
blood run triangle.main -- 60    # stops after 60 frames
blood run sprites.main           # 10000 bouncing sprites
blood run orbits.main            # planets and moons in a scene tree
blood run drag.main              # cards to pick up with the mouse

# Without waiting for the display, and with frame times printed at the end:
blood build sprites.main -o build/sprites && ./build/sprites 100000 600
```

## Known gaps

- `Scene.hit` tests sprite rectangles, so the transparent corners of a round sprite count.
- With vsync on, SDL's Metal backend sometimes doesn't wait for the display (a plain C program does
  the same). `vein2d.sdl.Window` caps the frame rate itself; the `triangle` example, which uses
  `sdl3` alone, doesn't.
- A texture lives as long as its renderer; textures can't be released one at a time.
- A group's alpha multiplies into each sprite, so overlapping sprites in a faded group show through
  each other.
