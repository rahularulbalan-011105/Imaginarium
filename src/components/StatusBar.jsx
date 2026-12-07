import { useEffect, useState } from 'react'

// Shown only while the Claude (MCP) bridge is switched on (src/mcp/mcpBridge.js).
const MCP_LABEL = {
  connected:  ['Claude connected', 'bg-green-500'],
  connecting: ['Claude: connecting…', 'bg-amber-400'],
  waiting:    ['Claude: waiting for the MCP server', 'bg-gray-500'],
  replaced:   ['Claude: connected in another tab', 'bg-gray-500'],
}
// The bottom bar exists only while the Claude (MCP) bridge reports a status.
export default function StatusBar() {
  const [st, setSt] = useState(null)
  useEffect(() => {
    const on = (e) => setSt(e.detail)
    window.addEventListener('constructa:mcp-status', on)
    return () => window.removeEventListener('constructa:mcp-status', on)
  }, [])
  const l = MCP_LABEL[st]
  if (!l) return null
  return (
    <div className="flex items-center gap-4 px-4 h-7 text-[11px] text-gray-500 shrink-0"
      style={{ background: 'rgb(var(--g-900))', borderTop: '1px solid rgb(var(--g-700))' }}>
      <span className="flex items-center gap-1.5" title="Claude can edit this project through the Constructa MCP server (docs/MCP.md)">
        <span className={`w-1.5 h-1.5 rounded-full ${l[1]}`} />
        <span className="text-gray-300">{l[0]}</span>
      </span>
    </div>
  )
}
