import { expect, test } from 'vitest'
import { agentCommand, agentConfig } from './agent-setup'

const url = 'http://127.0.0.1:4530/mcp'
const key = `tc_${'a'.repeat(43)}`

test('command and configuration carry the key as a Bearer header', () => {
  expect(agentCommand(url, key)).toBe(`claude mcp add --transport http tincture ${url} --header "Authorization: Bearer ${key}"`)
  expect(JSON.parse(agentConfig(url, key))).toEqual({ mcpServers: { tincture: { url, headers: { Authorization: `Bearer ${key}` } } } })
})

test('without a key (test mode) only the address is copied', () => {
  expect(agentCommand(url, null)).toBe(`claude mcp add --transport http tincture ${url}`)
  expect(JSON.parse(agentConfig(url, null))).toEqual({ mcpServers: { tincture: { url } } })
})
