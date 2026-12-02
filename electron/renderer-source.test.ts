import { expect, it } from 'vitest'
import { rendererSource } from './renderer-source.ts'

const env = { PE_DEV_URL: 'http://dev.invalid/', PE_WWW: 'dist' }

it('打包版始终加载内置 www', () => {
  expect(rendererSource(true, 'bundle/www', env)).toEqual({ devUrl: undefined, www: 'bundle/www' })
})

it('开发版接受热更新地址和静态目录，缺省使用内置 www', () => {
  expect(rendererSource(false, 'bundle/www', env)).toEqual({ devUrl: env.PE_DEV_URL, www: 'dist' })
  expect(rendererSource(false, 'bundle/www', {})).toEqual({ devUrl: undefined, www: 'bundle/www' })
})
