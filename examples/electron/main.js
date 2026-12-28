const { app, BrowserWindow } = require('electron')
const path = require('node:path')
const { attachViews } = require('vein2d-electron/main')

exports.open = async () => {
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    // The page is see-through where the view is.
    transparent: true,
    titleBarStyle: 'hiddenInset',
    webPreferences: { preload: require.resolve('vein2d-electron/preload') },
  })
  attachViews(window, { folder: path.join(__dirname, '../../build/electron'), views: ['cards_view'] })
  await window.loadFile(path.join(__dirname, 'index.html'))
  return window
}

if (require.main === module || process.argv[1] === '.') app.whenReady().then(exports.open)
app.on('window-all-closed', () => app.quit())
