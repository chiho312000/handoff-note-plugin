import type { Register } from 'claude-code'
import { findMedia } from './media.ts'
import { DEFAULT_TEMPLATE } from './template.ts'

// Set at session.start from the transcript path (<claude dir>/projects/<project>/<id>.jsonl).
let DIR = '' // <claude dir>/handoffs
let TEMPLATE = '' // <claude dir>/handoff_template.md, optional
let LOG = ''
const MAX_STEP_CALLS = 6 // tool calls the handoff turn may use to finish the current step
const CHECKLIST =
  'the goal, the current state, the decisions, the files and paths in use, the open problems, ' +
  'the running processes or agents, and the exact next steps'

// Module variables: they survive the session swap ($.state is per session); a reload resets them.
// watch → writing (handoff turn runs) → resuming (first turn of the new session) → watch
let phase: 'watch' | 'writing' | 'resuming' | 'busy' = 'watch'
let enabled = true
let file = ''
let mediaDir = ''
let stepCalls = 0
let swapping = false // true while our own $.session.compact() runs
let title = '' // the session title, carried into the new session after the clear

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
const inHandoffDir = (e: object) =>
  ['file_path', 'path', 'command'].some(k => {
    const v = (e as Record<string, unknown>)[k]
    return typeof v === 'string' && !!DIR && v.replace(/\\/g, '/').includes(DIR)
  })

// Top level on purpose: the engine refuses a module that passes $ to a function defined inside register.
async function report($: any, msg: string, toast = true) {
  if (toast) $.ui.toast(msg)
  if (!LOG) return
  try {
    const old = (await $.fs.exists(LOG)) ? await $.fs.read(LOG) : ''
    await $.fs.write(LOG, `${old}${new Date().toISOString()} phase=${phase} ${msg}\n`)
  } catch {}
}

export const register: Register = (on, options) => {
  const threshold = Number(options.threshold ?? 900_000)

  on('session.start', async ($, e, next) => {
    const { transcriptPath } = await $.session.info()
    const claudeDir = transcriptPath.replace(/\\/g, '/').split('/projects/')[0]
    DIR = `${claudeDir}/handoffs`
    TEMPLATE = `${claudeDir}/handoff_template.md`
    LOG = `${DIR}/auto-handoff.log`
    await $.command.register({ name: 'autohandoff', description: 'Auto handoff: on | off | status' })
    return next(e)
  }).catch(async ($, e, next) => {
    await report($, `auto-handoff: session.start failed: ${String(next.error)}`)
    return next(e)
  })

  on('command.run', { command: 'autohandoff' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'on' || arg === 'off') enabled = arg === 'on'
    else if (arg !== '' && arg !== 'status') return { text: 'Usage: /autohandoff on | off | status' }
    const { context } = await $.session.usage()
    return {
      text:
        `auto-handoff is ${enabled ? 'on' : 'off'} (phase: ${phase}). ` +
        `Context: ${context.tokens ?? 0} of ${threshold} tokens. Handoffs: ${DIR}.`,
    }
  })

  // Keep the session title when the fallback clear makes a new session: read it on each prompt, set it on the resume prompt.
  on('classic.UserPromptSubmit', async ($, e, next) => {
    const r = await next(e)
    if (phase === 'resuming' && title) return { ...r, sessionTitle: r.sessionTitle ?? title }
    if (e.session_title) title = e.session_title
    return r
  }).catch(($, e, next) => next(e))

  // The clear: our own compact answers with the handoff alone, so the same session continues from it.
  on('session.compact', { trigger: 'plugin' }, async ($, e, next) => {
    if (!swapping) return next(e)
    const text = `Handoff from the earlier context of this session (${file}):\n\n${await $.fs.read(file)}`
    return { messages: [{ role: 'user', text, toolUses: [] }] }
  })

  // Fallback: when auto compact fires first (one big turn), make its summary a handoff too.
  on('session.compact', { trigger: 'auto' }, ($, e, next) =>
    next({ ...e, instructions: `Write the summary as a handoff: ${CHECKLIST}. ${e.instructions ?? ''}` }),
  ).catch(($, e, next) => next(e))

  // Handoff turn: allow a few calls to finish the current step, then only calls on the handoff folder.
  on('tool.call', ($, e, next) => {
    if (phase !== 'writing' || e.agentId || inHandoffDir(e)) return next(e)
    if (++stepCalls <= MAX_STEP_CALLS) return next(e)
    return { deny: `auto-handoff: the step limit is reached. Write the handoff to ${file} now.` }
  }).catch(($, e, next) => next(e))

  on('session.state', ($, e, next) => {
    if (e.status !== 'idle' || phase === 'busy') return next(e)
    if (!DIR || (phase === 'watch' && !enabled)) return next(e)
    const from = phase
    phase = 'busy'
    // Run outside the state hook: the calls below change the session state themselves.
    $.clock.after(0, async () => {
      try {
        if (from === 'resuming') {
          phase = 'watch' // the resume turn has ended; usage now belongs to the new session
          return
        }
        if (from === 'watch') {
          const { context } = await $.session.usage()
          if ((context.tokens ?? 0) < threshold) {
            phase = 'watch'
            return
          }
          const id = stamp()
          file = `${DIR}/handoff-${id}.md`
          mediaDir = `${DIR}/handoff-${id}-media`

          // Save every inline image / document first, so the handoff can stay text only.
          const media = findMedia(await $.session.messages({ as: 'api' }))
          for (const m of media) await $.fs.write(`${mediaDir}/${m.name}`, { base64: m.base64 })
          const list = media.length
            ? `The media of this conversation is saved, in the order it appeared:\n` +
              media.map(m => `- ${mediaDir}/${m.name} (from: ${m.label})`).join('\n') + '\n'
            : 'This conversation holds no inline media.\n'
          const own = (await $.fs.exists(TEMPLATE)) ? await $.fs.read(TEMPLATE) : DEFAULT_TEMPLATE
          const template = `Fill in this template:\n\n${own}\n`

          stepCalls = 0
          phase = 'writing'
          await $.prompt.submit({
            text:
              `The context is almost full. Write a handoff file to ${file} so that a new session can continue this work.\n` +
              `First finish the current atomic step, with at most ${MAX_STEP_CALLS} tool calls. Then write the handoff and stop. Do not start new work.\n` +
              template +
              `The handoff must be text only (Markdown). Do not embed images or base64 data. ` +
              `Refer to media only by the saved paths below, and say in one line what each needed file shows.\n` +
              list,
          })
          return
        }
        // from === 'writing': the handoff turn has ended.
        if (!(await $.fs.exists(file))) {
          phase = 'watch'
          await report($, `auto-handoff: ${file} was not written. The context is kept.`)
          return
        }
        const before = await $.session.id()
        let reset: { skip?: string }
        swapping = true
        try {
          reset = await $.session.compact()
        } catch (err) {
          reset = { skip: String(err) }
        } finally {
          swapping = false
        }
        if (reset.skip) {
          // Fallback: a new, empty session, as /clear does.
          await report($, `auto-handoff: in-place reset failed (${reset.skip}); clearing to a new session.`, false)
          const loaded = await $.session.load({ messages: [] })
          if (loaded.skip) {
            phase = 'watch'
            await report($, `auto-handoff: the clear was skipped (${loaded.skip}).`)
            return
          }
        }
        await report($, `auto-handoff: context reset, session ${before} -> ${await $.session.id()}`, false)
        phase = 'resuming'
        await $.prompt.submit({
          text:
            `The context was reset to the handoff in ${file}. Continue the work it describes from its next step. ` +
            `Media from the old session is in ${mediaDir}. Open a media file only when the next step needs it.`,
        })
      } catch (err) {
        phase = 'watch'
        await report($, `auto-handoff failed: ${String(err)}\n${(err as Error)?.stack ?? ''}`)
      }
    })
    return next(e)
  }).catch(($, e, next) => next(e))
}
