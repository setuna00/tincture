export type Lang = 'zh' | 'en'

export const languageOf = (locale: string): Lang => locale.toLowerCase().startsWith('zh') ? 'zh' : 'en'

export const TEXT = {
  zh: { cut: '剪切', copy: '复制', paste: '粘贴', selectAll: '全选', startupFailed: '无法启动本地服务', showWindow: '显示窗口', quit: '退出' },
  en: { cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select all', startupFailed: 'Cannot start the local service', showWindow: 'Show window', quit: 'Quit' },
}
