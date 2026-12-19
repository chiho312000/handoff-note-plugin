# handoff-notes

This repository holds the same handoff idea for two agents:

| Agent | Plugin | Where |
|---|---|---|
| Hermes | `handoff-notes` (Python) | the repository root; see [Hermes](#hermes) |
| Claude Code | `auto-handoff` (hooks module) | `claude-code/`; see [Claude Code](#claude-code) |

Both write a handoff near the context limit, then reset the context to it **in the same session** and continue.

## Hermes

Hermes plugin (v0.8.4, standalone) that keeps a long-running chat going across context compressions.

- **Every compression:** the summary Hermes writes is saved as a Markdown note.
- **From the Nth compression on** (N = `handoff_after`, default 2): the agent writes a handoff and the chat carries forward from it, so summaries don't keep piling on top of each other.

## Installation

**Requires Hermes 0.22.3 or later.** That release added the `post_compaction` hook and session-keyed `inject_message`, which the plugin uses. Check yours with `hermes --version`.

Plugins are installed per profile. In the steps below, `<profile>` is the profile folder (for example `%LOCALAPPDATA%\hermes\profiles\gamebot`) and `<name>` is its profile name (for example `gamebot`).

1. **Copy the plugin folder into the profile.** Leave out `__pycache__`, `claude-code` and `.claude-plugin` (the Claude Code plugin).
   If an older copy is already there, back it up first, following the existing `backups\handoff-notes.bak-<date>-<version>` naming:

   ```powershell
   $src = "<path to this handoff-notes folder>"
   $dst = "<profile>\plugins\handoff-notes"
   if (Test-Path $dst) { Copy-Item $dst "<profile>\backups\handoff-notes.bak-$(Get-Date -f yyyyMMdd)-<old version>" -Recurse }
   robocopy $src $dst /E /XD __pycache__ claude-code .claude-plugin
   ```

2. **Enable the plugin**, either with the CLI:

   ```powershell
   hermes -p <name> plugins enable handoff-notes
   ```

   or by adding `handoff-notes` to `plugins.enabled` in `<profile>\config.yaml` yourself.

3. **Add the plugin's entry** under `plugins.entries` in `<profile>\config.yaml`. The [Configuration](#configuration) section below shows the block.
   Without `allow_gateway_injection: true`, the plugin still writes notes and handoffs, but the user has to `/new` by hand.

4. **Restart the gateway** so the plugin loads:

   ```powershell
   hermes -p <name> gateway restart
   ```

5. **Check that it loaded.** The profile's gateway log should contain `handoff-notes: handoff after N compressions`.
   If it shows `ignoring settings.handoff_after=...` instead, the value is invalid and the plugin is using 2.
   Optionally run the self-tests; see [Testing](#testing).

To uninstall, run `hermes -p <name> plugins disable handoff-notes`, then restart the gateway.
The notes in `<profile>\handoffs\` are kept.

## What it does

1. **Save a note per compression.** The summarizer reply is saved to
   `<profile>/handoffs/<yyyy-mm-dd>/<HHMMSS>-<session>-c<n>.md`. Here `n` counts this session's compressions.
   When the compression commits, the note also gets `messages_removed`, `tokens_before`, `tokens_after` and `trigger`.
   If the compression was aborted, those fields stay blank.
   Compressions of the post-turn background review are skipped: the review runs under the chat's session id,
   but compacting its own context must not count as a note or reset the chat.
   The log shows `compression: skipped, from the background review of <session>`.
2. **Ask for a handoff at compression N.** The agent is told to:
   - finish the current atomic step (at most 6 more tool calls);
   - append a `# Handoff` section to the note;
   - tell the user, then stop.

   While this happens, other tool calls are blocked. Calls that touch the handoffs folder are always allowed.
3. **Carry the chat forward** (gateway only), once the turn ends and the chat is idle (its post-turn background review has also finished; evicting the agent mid-review would abort that review's stream):
   - **Every gateway chat** (Local routes and messaging chats, with or without a session authority): the chat continues **in the same session**.
     The history is soft-archived, the handoff is injected inline, and the compression count restarts.
     If that reset fails, the plugin falls back to `/compress here 1`.
   - **No gateway in the process, or `/autohandoff off`:** the user is told to start `/new` themselves.

The plugin logs failures and never raises them, so it never blocks or aborts a compression.

## Configuration

Set this in the profile's `config.yaml`:

```yaml
plugins:
  enabled:
    - handoff-notes
  entries:
    handoff-notes:
      allow_gateway_injection: true   # required for auto-continue
      settings:
        handoff_after: 2              # compressions before the handoff carries the chat forward
```

| Key | Default | Meaning |
|---|---|---|
| `allow_gateway_injection` | — | Lets the plugin inject the "continue" message. Without it the user has to `/new` by hand. |
| `settings.handoff_after` | `2` | Compression count that triggers the handoff. Must be an integer ≥ 1; any other value logs a warning and falls back to 2. |

`handoff_after` must sit under `settings:`. That is where Hermes's `ctx.get_config` looks, and Hermes ignores misplaced keys without warning.
The value is read when the plugin loads, so restart the gateway after changing it.
The log then shows `handoff-notes: handoff after N compressions`.

## Command

`/autohandoff on|off|status` turns automatic carry-forward on or off for the current chat.
`status` also shows the compressions since the last handoff, for example `Compressions since the last handoff: 1 of 2.`
The setting is kept in memory only, so a gateway restart forgets `off`.

## Handoff template

The agent fills in the `### Handoff template` section of `agents.md` in the session's working directory.
If that section doesn't exist, it uses `handoff_template.md` from this folder, which you can edit.

## Files

| File | Purpose |
|---|---|
| `__init__.py` | The plugin |
| `plugin.yaml` | Manifest and hook list |
| `handoff_template.md` | Default handoff template (Claude Code uses the same text, in `claude-code/hooks/template.ts`) |
| `selftest_handoff_after.py` | Checks that `handoff_after` is read from config and that bad values are rejected |
| `selftest_review_compaction.py` | Checks that a background-review compression writes no note, and a chat compression still does |
| `selftest_reset.py` | Checks the in-place reset against a temp SessionDB |
| `selftest_status.py` | Checks the compression count in `/autohandoff status` (no Hermes needed: `python selftest_status.py`) |

## Testing

Run the self-tests with Hermes's own interpreter, the one `%LOCALAPPDATA%\hermes\bin\hermes.cmd` launches:

```powershell
& "$env:LOCALAPPDATA\hermes\tools\python-3.14.7+20260901-win32-x64\python.exe" selftest_handoff_after.py
```

Both tests import `hermes_bootstrap`. If a Hermes update is pending, that import can install dependencies first.

Debug traces are logged at INFO with the prefix `handoff-notes[dbg]` in `gateway.log` / `agent.log`.
`llm\scripts\handoff-summary-report.ps1` builds a per-session table of summary sizes from the notes.

## Claude Code

`auto-handoff` (in `claude-code/`) does the same for Claude Code, without waiting for a compaction:

1. When the context reaches `threshold` tokens (default 900000) and the session is idle, it asks the agent to finish the current step (at most 6 tool calls) and write a handoff to `~/.claude/handoffs/handoff-<time>.md`. Inline images and documents are saved first to `handoff-<time>-media/`.
2. It resets the context to that handoff **in the same session** (same id and title): its own `session.compact` hook answers with the handoff alone, so no summary model call is made.
3. It sends a prompt to continue from the handoff's next step.

If the in-place reset fails, it falls back to a clear (new session) and keeps the session title. An auto compaction that fires first is also written as a handoff.

### Install

At the prompt of a terminal session:

```
/plugin install auto-handoff --marketplace chiho312000/handoff-note-plugin
```

From a shell: `claude plugin install auto-handoff --marketplace chiho312000/handoff-note-plugin`.
In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `chiho312000/handoff-note-plugin`, then Add plugin.

Restart Claude Code fully after the install or after a change of `threshold`.

### Settings and command

| Item | Meaning |
|---|---|
| `threshold` option | Context tokens at which the handoff starts. Keep it below the auto-compact point. Set it with `claude plugin configure auto-handoff@handoff-note-plugin`. |
| `~/.claude/handoff_template.md` | Optional template for the handoff. Without it, the plugin uses the same default as Hermes (`handoff_template.md`, built into `claude-code/hooks/template.ts`). |
| `/autohandoff on\|off\|status` | Turns the handoff on or off; `status` shows the phase and the context tokens against the threshold. |

The log is `~/.claude/handoffs/auto-handoff.log`. Its line `context reset, session A -> B` shows A = B when the session was kept.

### Files

| File | Purpose |
|---|---|
| `.claude-plugin/marketplace.json` | Makes this repository a Claude Code marketplace |
| `claude-code/.claude-plugin/plugin.json` | Manifest and the `threshold` option |
| `claude-code/hooks/register.ts` | The hooks module |
| `claude-code/hooks/media.ts` | Finds the inline media to save before the reset |
| `claude-code/hooks/template.ts` | Default handoff template: a copy of the root `handoff_template.md`. Change both together. |
| `claude-code/hooks/media.test.ts` | Test for `media.ts`: `claude plugin test claude-code` |
