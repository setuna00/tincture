import { expect, test } from 'vitest'
import { agentSetup, type AgentClient } from './agent-setup'

const url = 'http://127.0.0.1:4530/mcp'
const key = `tc_${'a'.repeat(43)}`
const headers = { Authorization: `Bearer ${key}` }
const server = (client: AgentClient, k: string | null) => JSON.parse(agentSetup(client, url, k)).mcpServers.tincture

test('commands add the server for the whole user account, with the key as a Bearer header', () => {
  expect(agentSetup('claude', url, key)).toBe(`claude mcp add --transport http -s user tincture ${url} --header "Authorization: Bearer ${key}"`)
  expect(agentSetup('gemini', url, key)).toBe(`gemini mcp add -s user --transport http --header "Authorization: Bearer ${key}" --timeout 900000 tincture ${url}`)
})

test('Codex gets TOML with the header and a 15-minute tool timeout', () => {
  expect(agentSetup('codex', url, key)).toBe(`[mcp_servers.tincture]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${key}" }\ntool_timeout_sec = 900`)
})

test('each JSON client gets the type and timeout it needs', () => {
  expect(server('vscode', key)).toEqual({ type: 'http', url, headers, tools: ['*'] })
  // Cline rejects "http" and falls back to SSE without a type.
  expect(server('cline', key)).toEqual({ type: 'streamableHttp', url, headers, timeout: 900 })
  // Cherry Studio validates strictly: only fields it knows.
  expect(server('cherry', key)).toEqual({ type: 'streamableHttp', url, headers, timeout: 900 })
  expect(server('generic', key)).toEqual({ url, headers })
})

test('without a key (test mode) no header is written', () => {
  expect(agentSetup('claude', url, null)).toBe(`claude mcp add --transport http -s user tincture ${url}`)
  expect(agentSetup('gemini', url, null)).toBe(`gemini mcp add -s user --transport http --timeout 900000 tincture ${url}`)
  expect(agentSetup('codex', url, null)).toBe(`[mcp_servers.tincture]\nurl = "${url}"\ntool_timeout_sec = 900`)
  expect(server('generic', null)).toEqual({ url })
  for (const client of ['vscode', 'cline', 'cherry'] as const) expect(server(client, null)).not.toHaveProperty('headers')
})
