import { buildApp } from './app.ts'
import { DEFAULT_HOST, loadConfig, type Config } from './config.ts'

let config: Config
try {
  config = loadConfig()
} catch (e) {
  // Misconfigured environment (e.g. PE_ALLOWED_HOSTS without a password): refuse to start with a one-line reason.
  console.error(`后端无法启动：${(e as Error).message}`)
  process.exit(1)
}
const host = config.host ?? DEFAULT_HOST
const app = await buildApp(config)
try {
  await app.listen({ host, port: config.port })
} catch (e) {
  console.error(`后端无法启动（端口 ${config.port}）：${(e as Error).message}`)
  process.exit(1)
}
const where = config.server ? config.defaultLibraryDir : config.test ? `${config.defaultLibraryDir}\\<cookie>` : '见设置页'
console.log(`后端 http://${host.includes(':') ? `[${host}]` : host}:${config.port}${config.test ? '（测试模式）' : ''}${config.server ? (config.password !== undefined ? '（服务器模式 · 需要登录）' : '（服务器模式 · 只接受本机访问）') : ''} · 图库文件夹 ${where} · 程序目录 ${config.appDir}`)

const stop = () => void app.close().finally(() => process.exit(0))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
