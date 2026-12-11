import path from 'node:path'

/**
 * Windows loads the multi-size ICO; other platforms get PNGs because Linux's nativeImage cannot read ICO.
 * The macOS tray takes the black template image (Electron picks @2x itself); the Dock icon is the bundle's ICNS.
 */
export function iconFile(dir: string, platform: NodeJS.Platform, use: 'window' | 'tray'): string {
  if (platform === 'win32') return path.join(dir, 'icon.ico')
  if (platform === 'darwin' && use === 'tray') return path.join(dir, 'trayTemplate.png')
  const n = use === 'window' ? 256 : 32
  return path.join(dir, 'icons', `${n}x${n}.png`)
}
