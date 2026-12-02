import { useEffect, useRef } from 'react'
import { getSupabase } from '@/services/supabase'

const SOUND_KEY = 'umbane:notification-sound'
const SOUND_EVENT = 'umbane:notification-sound-change'
const ALERT_CATEGORIES = new Set(['tasks', 'tickets', 'general'])

export function getNotificationSoundEnabled(): boolean {
  try {
    return window.localStorage.getItem(SOUND_KEY) !== 'false'
  } catch {
    return true
  }
}

export function setNotificationSoundEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(SOUND_KEY, String(enabled))
    window.dispatchEvent(new CustomEvent(SOUND_EVENT, { detail: enabled }))
  } catch {
    // Sound remains enabled for this session if browser storage is unavailable.
  }
}

/** Plays a short, attention-getting tone. Browsers may require a prior user gesture. */
export function playNotificationAlert(): void {
  try {
    const AudioContextClass = window.AudioContext
    if (!AudioContextClass) return
    const context = new AudioContextClass()
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    const start = context.currentTime
    oscillator.type = 'sawtooth'
    oscillator.frequency.setValueAtTime(880, start)
    oscillator.frequency.setValueAtTime(660, start + 0.22)
    oscillator.frequency.setValueAtTime(880, start + 0.44)
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(0.45, start + 0.04)
    gain.gain.setValueAtTime(0.45, start + 0.16)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.72)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start(start)
    oscillator.stop(start + 0.74)
    oscillator.onended = () => void context.close()
    if (context.state === 'suspended') void context.resume().catch(() => undefined)
  } catch {
    // Audio is best-effort: browser autoplay and device settings can block it.
  }
}

export function getDeviceNotificationPermission(): NotificationPermission | 'unsupported' {
  return typeof window !== 'undefined' && 'Notification' in window
    ? Notification.permission
    : 'unsupported'
}

export async function requestDeviceNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  try {
    return await Notification.requestPermission()
  } catch {
    return Notification.permission
  }
}

/** Listens for this user's new in-app notifications while Umbane is open. */
export function useNotificationAlerts(userId: string | undefined): void {
  const soundEnabled = useRef(true)

  useEffect(() => {
    soundEnabled.current = getNotificationSoundEnabled()
    const onPreferenceChange = (event: Event) => {
      const detail = (event as CustomEvent<boolean>).detail
      soundEnabled.current = typeof detail === 'boolean' ? detail : getNotificationSoundEnabled()
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === SOUND_KEY) soundEnabled.current = event.newValue !== 'false'
    }
    window.addEventListener(SOUND_EVENT, onPreferenceChange)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(SOUND_EVENT, onPreferenceChange)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  useEffect(() => {
    if (!userId) return
    let channel: ReturnType<ReturnType<typeof getSupabase>['channel']> | undefined
    try {
      const supabase = getSupabase()
      channel = supabase
        .channel(`user-notifications:${userId}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'notifications',
            filter: `user_id=eq.${userId}`,
          },
          (payload) => {
            const row = payload.new as {
              id?: string
              title?: string
              body?: string | null
              category?: string
              in_app?: boolean
            }
            if (row.in_app === false || !ALERT_CATEGORIES.has(String(row.category))) return
            if (soundEnabled.current) playNotificationAlert()
            if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
              try {
                new Notification(row.title || 'Umbane notification', {
                  body: row.body || 'You have a new update.',
                  tag: row.id,
                })
              } catch {
                // Device notification support varies by browser and operating system.
              }
            }
          },
        )
        .subscribe()
    } catch {
      // A missing public environment or unavailable realtime connection must not block the app.
    }
    return () => {
      if (channel) void getSupabase().removeChannel(channel)
    }
  }, [userId])
}
