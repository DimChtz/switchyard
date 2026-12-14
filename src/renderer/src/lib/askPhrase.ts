/**
 * What an agent asks to do, as it follows "wants to": "Running npm test" → "run npm test" (a tool's
 * line says what it's doing; a request says what it would do).
 */
const VERBS: [RegExp, string][] = [
  [/^Running /, 'run '],
  [/^Editing /, 'edit '],
  [/^Writing /, 'write '],
  [/^Reading /, 'read '],
  [/^Searching the web for /, 'search the web for '],
  [/^Searching for /, 'search for '],
  [/^Finding /, 'find '],
  [/^Fetching /, 'fetch '],
  [/^Subagent: /, 'start a subagent: '],
  [/^Using /, 'use '],
  [/^Updating its plan/, 'update its plan']
]

export function askPhrase(what: string | null | undefined): string {
  if (!what) return 'go ahead'
  for (const [re, to] of VERBS) if (re.test(what)) return what.replace(re, to)
  return `go ahead: ${what}`
}
