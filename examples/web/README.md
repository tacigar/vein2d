# vein2d in a browser

The page of [../electron](../electron), with the same view compiled to WebAssembly, and `gallery.html`, which
shows one of everything that vein2d draws.

    npm install
    npm start          # http://localhost:3920

`npx playwright install` once, and then `npm run check`, uses both in the engines of Chrome, Safari and Firefox.
`npm run build` needs a clang that knows wasm32 and wasm-opt: see [tools/make-web-view](../../tools/make-web-view).
