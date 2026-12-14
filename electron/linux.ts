// Linux-only main-process setup; Windows and macOS skip it. Must run before the app's ready event.
import type { App } from 'electron'

/**
 * The .desktop file the deb, rpm and AppImage install (`APP_ID` in scripts/lib/release-linux.mjs). Electron 45 puts it in
 * CHROME_DESKTOP and derives both the Wayland app_id and the X11 WM_CLASS from it (native_window_views.cc, GetXdgAppId), so
 * docks and taskbars group the window under the installed launcher on either display server.
 */
export const DESKTOP_NAME = 'io.github.setuna00.tincture.desktop'

/**
 * Fcitx5 / IBus under native Wayland. Chromium 156 already turns IME on by default through the WaylandTextInputV3 feature
 * (wayland_input_method_context.cc IsImeEnabled); the switch keeps it on should a later Electron disable that feature.
 */
export const WAYLAND_IME = 'enable-wayland-ime'

type LinuxApp = Pick<App, 'setDesktopName'> & { commandLine: Pick<App['commandLine'], 'appendSwitch'> }

export function linuxStartup(app: LinuxApp, platform: NodeJS.Platform) {
  if (platform !== 'linux') return
  app.setDesktopName(DESKTOP_NAME)
  app.commandLine.appendSwitch(WAYLAND_IME)
}
