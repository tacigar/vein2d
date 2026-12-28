// The preload script of a window with views. Works with contextIsolation and the sandbox on.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('vein', {
  open: (name, at) => ipcRenderer.invoke('vein:open', name, at),
  place: (id, at, covered) => ipcRenderer.send('vein:place', id, at, covered),
  send: (id, text) => ipcRenderer.send('vein:send', id, text),
  close: id => ipcRenderer.send('vein:close', id),
  /** Calls `listener(id, text)` for each message, and returns a function that stops it. */
  listen: listener => {
    const pass = (_, id, text) => listener(id, text)
    ipcRenderer.on('vein:message', pass)
    return () => ipcRenderer.off('vein:message', pass)
  },
})
