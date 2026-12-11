type Run = (cmd: string, args: string[], options: object) => unknown
type Info = { APP_NAME: string; version: string }

export const APP_BUNDLE_ID: string
export const MIN_MACOS: string
export const ARCHS: string[]
export const KEEP_LPROJ: string[]
export const TRAY_ICONS: string[]
export function archFromArgs(argv: readonly string[], host?: string): string
export function mac(
  arch?: string,
  options?: { run?: Run; identity?: string; host?: string },
): {
  arch: string
  sqlitePrebuild: string
  copyIcons(appDir: string): void
  packagerOptions(): Record<string, unknown>
  executable(made: string, APP_NAME: string): string
  finish(made: string, info: Info): Promise<void>
  archive(stage: string, made: string, info: Info): { name: string; size: number }[]
}
export function trimLproj(app: string, keep?: readonly string[]): Promise<number>
export function copyNotices(made: string, resources: string): void
export function sign(app: string, identity: string, exec: (cmd: string, args: string[]) => unknown): void
