import type { AgentKind, EffortLevel, PermMode } from '@shared/types'

/**
 * What the Start modal was last started with in a project - its model (for that agent), effort,
 * permission mode and Plan first - remembered on this machine: the next start begins from them.
 */

export interface StartPicks {
  agentKind: AgentKind
  model: string
  effort: EffortLevel | null
  permMode: PermMode | null
  planFirst: boolean
}

const key = (projectId: string): string => `sy.startPicks.${projectId}`

export function lastPicks(projectId: string): StartPicks | null {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(key(projectId))
    return raw ? (JSON.parse(raw) as StartPicks) : null
  } catch {
    return null
  }
}

export function savePicks(projectId: string, picks: StartPicks): void {
  try {
    localStorage.setItem(key(projectId), JSON.stringify(picks))
  } catch {
    // (Not remembered, then.)
  }
}
