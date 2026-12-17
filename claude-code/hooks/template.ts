// The default handoff template: the Hermes plugin's handoff_template.md (repository root). Keep the two the same.
// A ~/.claude/handoff_template.md file, when it exists, is used in its place.
export const DEFAULT_TEMPLATE = `# Handoff — <date/time>
**Goal:** <one line>
**Done & verified:** <items, with how they were verified>
**Current state:** <files changed, what is running, key paths>
**Tried and failed (don't repeat):** <hypothesis → result>
**Next step:** <one concrete action>
**Open questions for the user:** <if any>`
