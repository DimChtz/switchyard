import { useEffect } from 'react'
import { useAppSelector } from '../store/AppStore'
import { liveTasks } from './derive'
import { needsYou } from './status'

/**
 * The app's icon says how many agents need you: a count on the taskbar button (Windows) or the dock
 * (macOS, and Linux where it's supported); and it flashes (bounces) when one more starts to, while
 * Switchyard isn't in front. Settings → General → Notifications. Nothing from a muted project.
 */
export function useAppBadge(): void {
  const count = useAppSelector((s) => liveTasks(s).filter((t) => needsYou(t) && !s.prefs.mutedProjects.includes(t.projectId)).length)
  const show = useAppSelector((s) => s.prefs.badge !== false)
  const flash = useAppSelector((s) => s.prefs.flashOnAsk !== false)
  useEffect(() => {
    window.api.sys.badge(count, show, show && count ? badgeImage(count) : null, flash)
  }, [count, show, flash])
}

/** The count as a picture (Windows draws it over the taskbar icon's corner): a red dot, white digits. */
export function badgeImage(count: number): string | null {
  const size = 32
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const g = canvas.getContext('2d')
  if (!g) return null
  // The OS's colors, not the theme's: it sits on the taskbar, light or dark.
  g.fillStyle = '#e5484d'
  g.beginPath()
  g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
  g.fill()
  const text = count > 9 ? '9+' : String(count)
  g.fillStyle = '#ffffff'
  g.font = `700 ${text.length > 1 ? 17 : 21}px "Segoe UI", system-ui, sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, size / 2, size / 2 + 1)
  return canvas.toDataURL('image/png')
}
