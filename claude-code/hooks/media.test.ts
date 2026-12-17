import { expect, test } from 'claude-code/testing'
import { findMedia } from './media.ts'

test('finds top-level and tool_result media, skips text and url images', () => {
  const found = findMedia([
    { role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'C:/x/shot.jpg' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBB' } },
      { type: 'image', source: { type: 'url', url: 'https://x' } },
    ] }] },
  ])
  expect(found.map(f => f.name)).toEqual(['001-msg0.png', '002-msg2.jpg'])
  expect(found[1]?.label).toBe('Read C:/x/shot.jpg')
  expect(found[0]?.label).toBe('user message')
})
