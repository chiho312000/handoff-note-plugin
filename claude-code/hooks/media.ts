// Pure: finds the inline media (image / document blocks, also inside tool_result) in API messages.
type Block = { type: string; [k: string]: unknown }
type Msg = { role: string; content: Block[] }
export type Media = { name: string; base64: string; label: string }

const EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf',
}

export function findMedia(messages: readonly Msg[]): Media[] {
  const toolInput = new Map<string, string>() // tool_use id → short label of its input
  const out: Media[] = []
  messages.forEach((m, i) => {
    for (const b of m.content) {
      if (b.type === 'tool_use') {
        const inp = (b.input ?? {}) as Record<string, unknown>
        const hint = inp.file_path ?? inp.filename ?? inp.path ?? inp.command ?? ''
        toolInput.set(String(b.id), `${String(b.name)} ${String(hint)}`.slice(0, 120))
      }
      const inner = b.type === 'tool_result' && Array.isArray(b.content) ? (b.content as Block[]) : [b]
      const from = b.type === 'tool_result' ? toolInput.get(String(b.tool_use_id)) ?? 'tool result' : `${m.role} message`
      for (const c of inner) {
        const src = c.source as { type?: string; media_type?: string; data?: string } | undefined
        if ((c.type !== 'image' && c.type !== 'document') || src?.type !== 'base64' || !src.data) continue
        const n = String(out.length + 1).padStart(3, '0')
        out.push({
          name: `${n}-msg${i}.${EXT[src.media_type ?? ''] ?? 'bin'}`,
          base64: src.data,
          label: from,
        })
      }
    }
  })
  return out
}
