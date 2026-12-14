// A keep-alive connection that is still sending a response when the backend starts closing (what kept the app from quitting).
import { once } from 'node:events'
import http from 'node:http'
import net from 'node:net'
import type { AddressInfo } from 'node:net'
import { PassThrough } from 'node:stream'
import Fastify from 'fastify'
import { afterEach, expect, it } from 'vitest'
import { backendCloser } from './shutdown.ts'

const agents: http.Agent[] = []
afterEach(() => agents.splice(0).forEach((a) => a.destroy()))

/** A Fastify backend whose /big response stays open until `finish` is called; a keep-alive client has its headers. */
async function busyConnection() {
  const app = Fastify({ logger: false })
  const body = new PassThrough()
  app.get('/big', (_req, reply) => reply.type('application/octet-stream').send(body))
  await app.listen({ host: '127.0.0.1', port: 0 })
  const close = backendCloser(app)
  const agent = new http.Agent({ keepAlive: true })
  agents.push(agent)
  const req = http.get({ host: '127.0.0.1', port: (app.server.address() as AddressInfo).port, path: '/big', agent })
  body.write(Buffer.alloc(64 * 1024))
  const [res] = (await once(req, 'response')) as [http.IncomingMessage]
  res.resume()
  const finish = async () => {
    body.end(Buffer.alloc(64 * 1024))
    await once(res, 'end')
  }
  return { app, close, finish }
}

const settles = (p: Promise<unknown>, ms: number) => Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), ms))])

it('关后端时还在发的响应：发完变空闲就关掉，不等 keep-alive 72 秒', async () => {
  const { close, finish } = await busyConnection()
  const closing = close()
  await finish()
  expect(await settles(closing, 2000)).toBe(true)
})

it('对照：只调 server.close()，那条连接发完后一直挂着', async () => {
  const { app, finish } = await busyConnection()
  const closing = app.close()
  await finish()
  expect(await settles(closing, 1000)).toBe(false)
  app.server.closeAllConnections()
  await closing
})

it('响应一直发不完：到时限把剩下的连接都断掉', async () => {
  const { close } = await busyConnection()
  expect(await settles(close({ forceMs: 300 }), 2000)).toBe(true)
})

it('浏览器预先连上、一个请求都没发的连接：不拦着关', async () => {
  const app = Fastify({ logger: false })
  await app.listen({ host: '127.0.0.1', port: 0 })
  const close = backendCloser(app)
  const socket = net.connect((app.server.address() as AddressInfo).port, '127.0.0.1')
  await once(socket, 'connect')
  expect(await settles(close({ forceMs: 5000 }), 1500)).toBe(true)
  socket.destroy()
})

it('对照：只调 server.close()，那条空连接一直挂着', async () => {
  const app = Fastify({ logger: false })
  await app.listen({ host: '127.0.0.1', port: 0 })
  const socket = net.connect((app.server.address() as AddressInfo).port, '127.0.0.1')
  await once(socket, 'connect')
  const closing = app.close()
  expect(await settles(closing, 1000)).toBe(false)
  socket.destroy()
  await closing
})
