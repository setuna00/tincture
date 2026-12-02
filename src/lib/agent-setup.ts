// What Settings → AI copies for MCP clients; the key travels as a Bearer header, never in the URL.
export const agentCommand = (url: string, key: string | null) =>
  `claude mcp add --transport http tincture ${url}${key ? ` --header "Authorization: Bearer ${key}"` : ''}`

export const agentConfig = (url: string, key: string | null) =>
  JSON.stringify({ mcpServers: { tincture: key ? { url, headers: { Authorization: `Bearer ${key}` } } : { url } } }, null, 2)
