/** Which code blocks are commands to run (a shell block, or an unmarked one that's all commands), and what to type. */

const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'fish', 'console', 'terminal', 'powershell', 'pwsh', 'ps', 'ps1', 'cmd', 'bat'])
const COMMANDS = /^(\$\s+)?(npm|npx|pnpm|yarn|bun|node|deno|git|gh|python3?|pip3?|uv|cargo|go|make|docker|kubectl|cd|ls|mkdir|rm|cp|mv|cat|curl|dotnet|mvn|gradle|ruby|bundle|rake|php|composer)\b/

/** A shell block's commands, as typed: "$ " prompts and output lines (in a console block) left out. */
export function shellCommands(code: string, lang: string): string | null {
  const lines = code.split('\n').filter((l) => l.trim())
  if (!lines.length) return null
  const shell = SHELL_LANGS.has(lang.toLowerCase())
  // An unmarked block counts when every line is a command.
  if (!shell && !(lang === '' && lines.length <= 6 && lines.every((l) => COMMANDS.test(l.trim())))) return null
  // A console session: only the prompted lines ($, or PowerShell's "PS C:\…>" - a bare ">" is npm's own output).
  const prompted = lines.filter((l) => /^\s*(\$|PS [^>]*>)\s/.test(l))
  const cmds = prompted.length ? prompted.map((l) => l.replace(/^\s*(\$|PS [^>]*>)\s+/, '')) : lines.filter((l) => !/^\s*#/.test(l))
  return cmds.length ? cmds.join('\n') : null
}
