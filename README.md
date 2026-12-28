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
