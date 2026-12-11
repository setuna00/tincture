import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

const root = () => ({ dataset: {} as Record<string, string> }) as unknown as HTMLElement

describe('<html data-platform>', () => {
  it('浏览器里按 userAgentData / navigator.platform 认', async () => {
    const { markPlatform, platformOf } = await import('./desktop')
    expect(['macOS', 'MacIntel', 'iPhone', 'iPad'].map(platformOf)).toEqual(['mac', 'mac', 'mac', 'mac'])
    expect(['Windows', 'Win32'].map(platformOf)).toEqual(['win', 'win'])
    expect(['Linux', 'Linux x86_64', 'Android', ''].map(platformOf)).toEqual(['linux', 'linux', 'linux', 'linux'])
    vi.stubGlobal('navigator', { userAgentData: { platform: 'macOS' }, platform: 'Win32' })
    const el = root()
    markPlatform(el)
    expect(el.dataset.platform).toBe('mac')
    vi.stubGlobal('navigator', { platform: 'Win32' })
    markPlatform(el)
    expect(el.dataset.platform).toBe('win')
  })

  it('桌面程序里用主进程给的', async () => {
    vi.stubGlobal('window', { peApp: { platform: 'linux' } })
    vi.stubGlobal('navigator', { platform: 'Win32' })
    const { markPlatform } = await import('./desktop')
    const el = root()
    markPlatform(el)
    expect(el.dataset.platform).toBe('linux')
  })

  it('Mac 桌面程序把红绿灯占的宽度设成 --wco-l，别处不设', async () => {
    vi.stubGlobal('window', { peApp: { platform: 'mac', titleBarInsetLeft: 78 } })
    const { markPlatform } = await import('./desktop')
    const props: Record<string, string> = {}
    const el = { dataset: {}, style: { setProperty: (k: string, v: string) => (props[k] = v) } } as unknown as HTMLElement
    markPlatform(el)
    expect([el.dataset.platform, props['--wco-l']]).toEqual(['mac', '78px'])
    vi.resetModules()
    vi.stubGlobal('window', { peApp: { platform: 'win' } })
    const again = await import('./desktop')
    const winProps: Record<string, string> = {}
    again.markPlatform({ dataset: {}, style: { setProperty: (k: string, v: string) => (winProps[k] = v) } } as unknown as HTMLElement)
    expect(winProps).toEqual({})
  })
})
