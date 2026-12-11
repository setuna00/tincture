// Electron's sandboxed preload requires CommonJS, so this bridge must remain a .cjs file.
const { contextBridge, ipcRenderer } = require('electron')

if (process.argv.includes('--pe-dark')) {
  const mark = () => document.documentElement?.classList.add('dark')
  if (document.documentElement) mark()
  // Preload can run before the root element exists; observe its creation to apply the theme before the first paint.
  new MutationObserver((_, ob) => {
    if (!document.documentElement) return
    mark()
    ob.disconnect()
  }).observe(document, { childList: true })
}

// The main process passes the width of the macOS traffic lights plus margins (0 elsewhere); the page keeps its top-left row clear of it.
const insetArg = process.argv.find((a) => a.startsWith('--pe-title-inset-left='))
const titleBarInsetLeft = Number(insetArg?.slice('--pe-title-inset-left='.length)) || 0

contextBridge.exposeInMainWorld('peApp', {
  platform: process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux',
  titleBarInsetLeft,
  setTheme: (theme) => ipcRenderer.send('pe:theme', theme),
  setLanguage: (lang) => ipcRenderer.send('pe:language', lang),
  token: {
    get: () => ipcRenderer.invoke('pe:token-get'),
    set: (token) => ipcRenderer.invoke('pe:token-set', token),
  },
  aiKeys: {
    get: () => ipcRenderer.invoke('pe:ai-keys-get'),
    set: (keys) => ipcRenderer.invoke('pe:ai-keys-set', keys),
  },
  pickFolder: (current) => ipcRenderer.invoke('pe:pick-folder', current),
  flash: () => ipcRenderer.send('pe:flash'),
  // Background mode can start with the app (--background) or later, when it is launched again with --background.
  onBackground: (cb) => {
    ipcRenderer.on('pe:background', () => cb())
    void ipcRenderer.invoke('pe:background').then((on) => on && cb())
  },
  unattended: () => ipcRenderer.invoke('pe:unattended'),
  dragOut: {
    find: (key) => ipcRenderer.invoke('pe:drag-find', key),
    write: (file) => ipcRenderer.invoke('pe:drag-write', file),
    start: (paths, icon, scale) => ipcRenderer.send('pe:drag-start', { paths, icon, scale }),
    onEnd: (cb) => ipcRenderer.on('pe:drag-end', () => cb()),
  },
  // Await the renderer flush before acknowledging close; echo the attempt id so reopening invalidates stale acknowledgements.
  onBeforeClose: (cb, onCancel) => {
    ipcRenderer.on('pe:cancel-close', () => onCancel())
    ipcRenderer.on('pe:before-close', async (_e, id) => {
      try {
        if (await cb()) ipcRenderer.send('pe:close-ready', id)
      } catch (e) {
        // Only the main process deadline may close without a confirmed flush.
        console.error('Could not confirm pending writes before close', e)
      }
    })
    ipcRenderer.send('pe:can-flush')
  },
})
