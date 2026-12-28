# vein2d の使い方

窓を開いて四角を1つ出すところから始めて、文字、クリック、アニメーション、カメラ、画像まで、1つのプログラムに少しずつ足していきます。完成したものは [`examples/first`](../examples/first/main.blood) にあります。

vein2d はまだ実験段階です。macOS（Apple Silicon）だけで動き、書き方も変わることがあります。

## 準備

```sh
brew install sdl3
export PATH="$HOME/.blood/bin:$PATH"   # blood が見つからないとき
blood run panel.main                   # 窓が開けば準備完了。Escape で終わります
```

このリポジトリの中に、自分のパッケージを1つ作ります。ここでは名前を `my` とします。

1. `examples/my/package.blood` を作ります。

   ```blood
   Package {
       name: "my"
       entry: "my.main"
       deps: [
           Dep { name: "coretext", allow_ffi: true },
           Dep { name: "image", source: .Blood },
           Dep { name: "sdl3", allow_ffi: true },
           Dep { name: "vein2d" },
           Dep { name: "vein2d.sdl", allow_ffi: true },
           Dep { name: "vein2d.text", allow_ffi: true },
       ]
   }
   ```

2. `workspace.blood` の `members` に `"examples/my"` を足します。

## 1. 窓を開いて四角を出す

`examples/my/main.blood` に次を書いて、`blood run my.main` で動かします。

```blood
namespace my

priv fn run() needs { sdl3.Sdl, coretext.CoreText, std.sys.Fs } fails { sdl3.Error, coretext.Error, image.Error, std.sys.IoError } {
    sdl3.init()?
    defer sdl3.quit()
    let window = vein2d.sdl.Window.open("はじめての vein2d", 800, 500, .Linear)?
    defer vein2d.sdl.Window.close(move window)

    let scene = vein2d.Scene.new()
    let world = scene.add(scene.root(), vein2d.Node {})
    let button = scene.add(world, vein2d.Node {
        x: 400.0
        y: 200.0
        shape: .Some(vein2d.Shape {
            width: 220.0
            height: 80.0
            radius: 16.0
            fill: vein2d.Color { r: 0.9, g: 0.3, b: 0.35 }
        })
    })
    // ① 準備

    let list = vein2d.DrawList.new()
    let mouse: (f32, f32) = (0.0, 0.0)
    let previous = sdl3.ticks_ns()
    loop {
        while sdl3.poll_event() is .Some(event) {
            match event {
                .Quit => return
                .KeyDown { key } if key == sdl3.KEY_ESCAPE => return
                .MouseMove { x, y } => mouse = (x, y)
                // ② 入力
                _ => {}
            }
        }
        let now = sdl3.ticks_ns()
        let seconds = std.num.min((now - previous).to_f32() / 1000000000.0, 0.05)
        previous = now
        // ③ 毎コマ

        let (width, height) = window.size()?
        list.set_bounds(.Some(vein2d.Rect { x: 0.0, y: 0.0, width, height }))
        list.clear()
        scene.draw(mut list)
        // ④ 描く直前
        let _ = window.draw(vein2d.Color { r: 0.09, g: 0.09, b: 0.12 }, list)?
    }
}

pub fn main() -> u8 {
    provide { std.sys.Host, sdl3.Sdl, coretext.CoreText } {
        try {
            run()?
            0
        } catch {
            sdl3.Error { message } => {
                std.sys.Stdio.eprintln("SDL: $message")
                1
            }
            _ => {
                std.sys.Stdio.eprintln("文字か画像を用意できませんでした")
                1
            }
        }
    }
}
```

流れは次の3段階です。

1. **シーン**（`Scene`）に、出したいもの（`Node`）を置きます。
2. 毎コマ、`scene.draw` がシーンを**描画リスト**（`DrawList`）に変えます。
3. `window.draw` がリストをまとめてGPUに渡します。

座標の単位はポイントで、左上が原点、右と下が正の向きです。ノードは木になっていて、親を動かす、回す、薄くすると、子にも効きます。後から足した子ほど手前に出ます。

ノードを変えるときは `scene.update` を使います。変えなかった項目はそのままです。

以下の節では、`// ①` から `// ④` の印の場所に、コードを足していきます。

## 2. 文字を載せる

フォントを開き、`label` で文字をラベルにして、ノードに付けます。

```blood
    // ① 準備
    let font = vein2d.text.Font.system(22.0, window.pixel_density())?
    defer vein2d.text.Font.close(move font, mut window.renderer)
    let caption = font.label(mut window.renderer, "押してください", .{})?
    let caption_node = scene.add(button, vein2d.Node {
        touchable: false
        label: .Some(vein2d.Label { anchor_x: 0.5, anchor_y: 0.5, ..caption })
    })
    let help = font.label(
        mut window.renderer,
        "長い文章は、wrapで指定した幅で折り返します。日本語とEnglishが混ざっていても大丈夫です。",
        wrap: 360.0,
        color: vein2d.Color { r: 0.7, g: 0.72, b: 0.8 },
    )?
    let _ = scene.add(world, vein2d.Node { x: 220.0, y: 290.0, label: .Some(help) })
```

- `anchor_x` と `anchor_y` は、ラベルのどこをノードの位置に合わせるかです。`0.5` で中央になります。
- `touchable: false` のノードは、マウスに反応しません。文字の上を押しても、下の四角が反応します。
- 縁取りは `outline: 3.0`、中央揃えは `align: .Center` を足します。

## 3. クリックに答える

`scene.hit` は、その位置で一番手前にあるノードを返します。

```blood
                // ② 入力
                .MouseDown { button: pressed, x, y } if pressed == sdl3.BUTTON_LEFT => {
                    if scene.hit(x, y) == .Some(button) {
                        count += 1
                        let text = font.label(mut window.renderer, "$count 回", .{})?
                        scene.update(caption_node) { mut n =>
                            n.label = .Some(vein2d.Label { anchor_x: 0.5, anchor_y: 0.5, ..text.clone() })
                        }
                    }
                }
```

```blood
    // ① 準備
    let count: u64 = 0
```

当たり判定は形のとおりです。角丸の外側を押しても反応しません。

## 4. 滑らかに動かす

`Motions` は、ノードの位置、回転、拡大率、透明度を、時間をかけて変えます。

```blood
    // ① 準備
    let motions = vein2d.Motions.new()
```

```blood
        // ③ 毎コマ
        let pointed = scene.hit(mouse.0, mouse.1) == .Some(button)
        motions.scale_to(scene, button, if pointed { 1.15 } else { 1.0 }, .{ seconds: 0.2 })
        motions.step(mut scene, seconds)
```

マウスを載せると、四角がふわっと大きくなります。毎コマ同じ行き先を渡しても、やり直しにはなりません。途中で行き先が変わると、今の速さのまま滑らかに向きを変えます。

色など、ほかの値を動かすときは `Tween` を使い、`step` が返す値を自分で反映します。

## 5. 広い世界を動き回る

`Camera` は、世界を載せたノード1つを動かします。世界の中身がどれだけ多くても、動かす手間は同じです。

```blood
    // ① 準備
    let camera = vein2d.Camera.new(0.25, 8.0)
    camera.limits = .Some(vein2d.Rect { x: -400.0, y: -250.0, width: 1600.0, height: 1000.0 })
    let last_mouse: (f32, f32) = (0.0, 0.0)
```

```blood
                // ② 入力
                .MouseDown { button: pressed, .. } if pressed == sdl3.BUTTON_RIGHT => camera.hold()
                .MouseUp { button: pressed, .. } if pressed == sdl3.BUTTON_RIGHT => camera.release()
                .Wheel { y, .. } => camera.zoom(std.f32.exp(y * 0.1), mouse.0, mouse.1)
                .Pinch { scale } => camera.zoom(scale, mouse.0, mouse.1)
```

```blood
        // ③ 毎コマ
        if camera.is_held() { camera.drag(mouse.0 - last_mouse.0, mouse.1 - last_mouse.1) }
        last_mouse = mouse
        let (screen_width, screen_height) = window.size()?
        camera.resize(screen_width, screen_height)
        camera.step(seconds)
        scene.update(world) { mut n => camera.place(mut n) }
```

```blood
        // ④ 描く直前
        font.sharpen(mut window.renderer, mut list)?
```

右ボタンで世界をつかんで動かし、ホイールか2本指で拡大縮小します。`font.sharpen` は、拡大した文字を描き直して、くっきりさせます。

`limits` は動ける範囲です。端より先へ引っぱると重くなり、離すと弾んで戻ります。弾ませたくないときは `camera.elastic = false`、範囲を決めないときは `limits` の行を消します。

ほかに、次のことができます。

- `camera.go_to(x, y, 2.0, .{ seconds: 0.8, ease: .InOut })` は、その場所が画面の中央に2倍で映るまで、滑らかに移動します。1回だけ呼びます。
- `camera.go_to_fit(四角, 20.0, .{ seconds: 0.8 })` は、四角の全体が映るところまで移動します。
- `camera.follow(x, y)` を `step` の前に毎コマ呼ぶと、少し遅れて滑らかに追いかけます。

メニューのように動かしたくないものは、`world` ではなく `scene.root()` の下に置きます。

## 6. 画像を出す

```blood
    // ① 準備
    let sheet = window.add_image(std.sys.Fs.read("examples/slime/slime.png")?)?
    let slime = sheet.part(vein2d.Rect { x: 0.0, y: 0.0, width: sheet.width / 4.0, height: sheet.height })
    let _ = scene.add(world, vein2d.Node { x: 120.0, y: 200.0, scale_x: 4.0, scale_y: 4.0, sprite: .Some(slime) })
```

`sheet.sprite()` なら画像全体、`sheet.part(...)` なら一部だけを出します。大きなドット絵をくっきり見せたいときは、窓を開くときの `.Linear` を `.Nearest` に変えます。

## 自分のプロジェクトで使う

このリポジトリの外に、自分のプロジェクトを作ることもできます。次の順に実行します。`vein2d.sdl` と `vein2d.text` は `sdl3` と `coretext` を使うので、後に足します。

```sh
blood new hello
cd hello
vein2d() { blood pkg add https://github.com/tacigar/vein2d.git --branch=main "$@"; }
vein2d --name=vein2d --path=pkg/vein2d
vein2d --name=sdl3 --path=pkg/sdl3 --allow-ffi
vein2d --name=coretext --path=pkg/coretext --allow-ffi
vein2d --name=vein2d.sdl --path=pkg/vein2d_sdl --allow-ffi
vein2d --name=vein2d.text --path=pkg/vein2d_text --allow-ffi
blood pkg add image
```

あとは `main.blood` に1節のプログラムを書き、先頭を `namespace hello` に変えて、`blood run` で動かします。6節の画像は、自分のプロジェクトに置いたファイルの場所に書き換えてください。

- リポジトリが非公開の間は、GitHubから取得できる認証が手元に必要です。
- 使う版は `package.lock` に記録されます。新しい版にするときは `blood pkg update` を実行します。

## もっと表現する

どれも `Node` か `Shape` の項目を足すだけです。

| したいこと | 書き方 |
|---|---|
| 枠線 | `Shape { border: 2.0, border_color: ..., ... }` |
| グラデーション | `Shape { gradient: .Some(vein2d.Gradient { to: ..., angle: 0.8 }), ... }` |
| 影 | `blur: 10.0` を付けた黒い `Shape` を、先に（奥に）置く |
| 円、直線 | `vein2d.Shape.circle(...)`、`vein2d.Node.line(...)` |
| 曲線でつなぐ | `Node { curve: .Some(vein2d.Curve.link(始点, 終点, 太さ, 色)) }` |
| 枠の中だけ見せる | `Node { clip: .Some(vein2d.Clip { rect: ..., radius: 12.0 }) }` |
| 重なったものを1枚の絵として薄くする | `Node { alpha: 0.5, fade_as_one: true }` |

## 粒を飛ばす

火花、ほこり、煙のような細かい粒は `Particles` が動かします。粒の1つ1つはノードではないので、何千個あっても軽く済みます。

```blood
// 準備
let sparks = vein2d.Particles.new(vein2d.Look { radius: 4.0, pull_y: 400.0, drag: 1.0 })
let sparks_node = scene.add(world, vein2d.Node {})

// 出したいとき
sparks.emit(30, .{ x: 400.0, y: 200.0, min_speed: 50.0, max_speed: 250.0 })

// 毎コマ
sparks.step(seconds)
scene.update(sparks_node) { mut n => sparks.show(mut n) }
```

- `Look` は粒の見た目と、かかる力です。大きさと色は、一生の間に `end_radius` と `end_color` へ変わります。
- 出し方は `emit` の項目で決めます。向きは `angle` と `spread`、寿命は `min_seconds` と `max_seconds` です。
- 噴水や煙のように出し続けるときは、`emit` の代わりに毎コマ `pour(1秒あたりの数, seconds, ...)` を呼びます。

## 音を鳴らす

音は `vein2d` ではなく `sdl3` の機能です。`sdl3.init()` の後に `Speaker` を開きます。

```blood
let speaker = sdl3.Speaker.open()?
defer sdl3.Speaker.close(move speaker)
let hit = sdl3.decode_wav(std.sys.Fs.read("hit.wav")?, .Mono)?
let song = sdl3.decode_wav(std.sys.Fs.read("song.wav")?, .Stereo)?

speaker.start_music(song, .Stereo, volume: 0.6)?   // 止めるまで繰り返す
speaker.play(hit, volume: 0.8, pitch: 1.2)?        // 重ねて鳴らせる
```

## アプリにする

`tools/make-app` は、ダブルクリックで動くアプリを作ります。SDL3や画像も中に入るので、Homebrewのない場所でも動きます。

```sh
tools/make-app パッケージ名 アプリ名 アイコン.png 入れるファイル...
tools/make-app meadow Meadow examples/meadow/icon.png examples/slime/slime.png
```

できあがりは `build/Meadow.app` です。入れたファイルは、`sdl3.base_path()` が返すフォルダの下に、同じ道筋で置かれます。`"${sdl3.base_path()?}examples/slime/slime.png"` のように読みます。`meadow` の `read_own` は、アプリでもリポジトリからの実行でも読める書き方の例です。

Appleの開発者登録による署名はしていません。ほかのMacでは最初に開くときに止められるので、「システム設定」の「プライバシーとセキュリティ」で許可してもらう必要があります。

## 速く保つには

- ものがたくさんある世界では、まとまりごとに親ノードを作り、`extent` に全体を囲む四角を入れます。画面の外にあるまとまりは、まるごと飛ばされます。
- ラベルを作るのは、文字が変わったときだけにします。
- 動かないものは、毎コマ `scene.update` する必要はありません。

詳しくは README の「Drawing fast」と「Known gaps」にあります。

## 次に見る例

| 例 | 見どころ |
|---|---|
| `panel` | ボタン、スイッチ、ゲージ |
| `drag`、`graph` | つかんで動かす、線でつなぐ |
| `scroll` | 1000行の一覧を枠の中でスクロール |
| `shuffle` | たくさんのものを並び替える |
| `slime` | 画像のコマ送り |
| `crowd` | 3600枚のカードを動き回る |
| `meadow` | 効果音とBGMつきの小さなゲーム。キーを押している間だけ歩く、カメラが追いかける、手前と奥の重なり |
