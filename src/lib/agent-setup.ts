// What Settings → AI copies for each MCP client; the key travels as a Bearer header, never in the URL.
// Tincture waits up to 15 minutes for the user, so clients that give up sooner by default are told to wait.
const WAIT_SECONDS = 900

export type AgentClient = 'claude' | 'codex' | 'gemini' | 'vscode' | 'cline' | 'cherry' | 'generic'

export function agentSetup(client: AgentClient, url: string, key: string | null): string {
  const bearer = key ? `Bearer ${key}` : null
  const headers = bearer ? { headers: { Authorization: bearer } } : {}
  const header = bearer ? ` --header "Authorization: ${bearer}"` : ''
  const json = (entry: object) => JSON.stringify({ mcpServers: { tincture: entry } }, null, 2)
  switch (client) {
    case 'claude':
      return `claude mcp add --transport http -s user tincture ${url}${header}`
    case 'gemini':
      return `gemini mcp add -s user --transport http${header} --timeout ${WAIT_SECONDS * 1000} tincture ${url}`
    case 'codex':
      return [
        '[mcp_servers.tincture]',
        `url = "${url}"`,
        ...(bearer ? [`http_headers = { Authorization = "${bearer}" }`] : []),
        `tool_timeout_sec = ${WAIT_SECONDS}`,
      ].join('\n')
    case 'vscode':
      return json({ type: 'http', url, ...headers, tools: ['*'] })
    // Both read a missing type as something else than Streamable HTTP, or may; both count the timeout in seconds.
    case 'cline':
    case 'cherry':
      return json({ type: 'streamableHttp', url, ...headers, timeout: WAIT_SECONDS })
    case 'generic':
      return json({ url, ...headers })
  }
}
