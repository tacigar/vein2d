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

# Without waiting for the display, and with frame times printed at the end:
blood build sprites.main -o build/sprites && ./build/sprites 100000 600
```

## Known gaps

- With vsync on, SDL's Metal backend sometimes doesn't wait for the display (a plain C program does
  the same), so an app can draw thousands of frames per second. There is no frame limiter yet.
- Resources can't be released one at a time: a texture lives as long as its renderer.
