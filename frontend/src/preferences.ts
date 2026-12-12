import {useSyncExternalStore} from 'react'

export type Theme = 'light' | 'dark' | 'system'
export type Motion = 'system' | 'reduced'
const preferenceChanged = 'fraudguard-preference-changed'
const systemTheme = '(prefers-color-scheme: dark)'

export function readTheme(): Theme {
  const theme = localStorage.getItem('theme')
  return theme === 'dark' || theme === 'system' ? theme : 'light'
}

export function readMotion(): Motion {
  return localStorage.getItem('motion') === 'reduced' ? 'reduced' : 'system'
}

function readInterval() {
  const interval = Number(localStorage.getItem('interval'))
  return [5000, 10000, 30000].includes(interval) ? interval : 5000
}

export function applyPreferences() {
  const theme = readTheme()
  document.documentElement.dataset.theme = theme === 'system'
    ? (matchMedia(systemTheme).matches ? 'dark' : 'light')
    : theme
  document.documentElement.dataset.motion = readMotion()
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (themeColor) themeColor.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
}

export function savePreference(key: 'theme' | 'motion' | 'interval', value: string) {
  localStorage.setItem(key, value)
  applyPreferences()
  window.dispatchEvent(new Event(preferenceChanged))
}

function subscribe(listener: () => void) {
  window.addEventListener('storage', listener)
  window.addEventListener(preferenceChanged, listener)
  return () => {
    window.removeEventListener('storage', listener)
    window.removeEventListener(preferenceChanged, listener)
  }
}

export function useTheme() {
  return useSyncExternalStore(subscribe, readTheme)
}

export function useMotion() {
  return useSyncExternalStore(subscribe, readMotion)
}

export function useRefreshInterval() {
  return useSyncExternalStore(subscribe, readInterval)
}

export function syncPreferences() {
  const scheme = matchMedia(systemTheme)
  scheme.addEventListener('change', applyPreferences)
  window.addEventListener('storage', applyPreferences)
  return () => {
    scheme.removeEventListener('change', applyPreferences)
    window.removeEventListener('storage', applyPreferences)
  }
}
