type Info = { APP_NAME: string; version: string; electronVersion: string }

export const EXECUTABLE: string
export const APP_ID: string
export const linux: {
  sqlitePrebuild: string
  copyIcons(appDir: string): void
  packagerOptions(): Record<string, unknown>
  executable(made: string): string
  archive(stage: string, made: string, info: Info): { name: string; size: number }
}
