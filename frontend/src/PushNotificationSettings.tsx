import { useEffect, useState } from 'react'
import { Bell } from 'lucide-react'

type Subscription = {
  optedIn: boolean
  optIn: () => Promise<void>
  optOut: () => Promise<void>
  addEventListener: (event: 'change', handler: () => void) => void
  removeEventListener: (event: 'change', handler: () => void) => void
}
type OneSignalClient = {
  Notifications: { isPushSupported: () => boolean; requestPermission: () => Promise<unknown> }
  User: { PushSubscription: Subscription }
}
type PushWindow = Window & { taskPilotInitOneSignal?: () => Promise<OneSignalClient> }

export function PushNotificationSettings() {
  const [client, setClient] = useState<OneSignalClient | null>(null)
  const [state, setState] = useState<'loading' | 'unsupported' | 'unavailable' | 'off' | 'on' | 'blocked'>('loading')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    let subscription: Subscription | undefined
    const update = () => {
      if (!active || !subscription) return
      setState(Notification.permission === 'denied' ? 'blocked' : subscription.optedIn ? 'on' : 'off')
    }
    const init = (window as PushWindow).taskPilotInitOneSignal
    if (!('Notification' in window)) setState('unsupported')
    else if (!init) { setState('unavailable'); setError('Push service is unavailable. Reload the page and retry.') }
    else void init().then(sdk => {
      if (!active) return
      if (!sdk.Notifications.isPushSupported()) { setState('unsupported'); return }
      subscription = sdk.User.PushSubscription
      subscription.addEventListener('change', update)
      setClient(sdk)
      update()
    }).catch((e: unknown) => {
      if (active) { setState('unavailable'); setError(e instanceof Error ? e.message : 'Push service could not initialize.') }
    })
    return () => {
      active = false
      subscription?.removeEventListener('change', update)
    }
  }, [attempt])
  async function toggle() {
    if (busy) return
    if (state === 'unavailable') {
      setError(''); setState('loading'); setAttempt(n => n + 1); return
    }
    if (!client) return
    setBusy(true); setError('')
    try {
      const subscription = client.User.PushSubscription
      if (subscription.optedIn) await subscription.optOut()
      else {
        if (Notification.permission !== 'granted') await client.Notifications.requestPermission()
        if (Notification.permission === 'granted') await subscription.optIn()
      }
      setState(Notification.permission === 'denied' ? 'blocked' : subscription.optedIn ? 'on' : 'off')
      if (Notification.permission === 'granted' && !subscription.optedIn) setError('Subscription was not enabled. Please try again.')
    } catch { setError('Could not update notifications. Please try again.') }
    finally { setBusy(false) }
  }
  const descriptions = {
    loading: 'Checking browser support...',
    unsupported: 'This browser does not support web push. On iPhone or iPad, open the installed home-screen app.',
    unavailable: 'Notifications are not connected yet.',
    off: 'Enable push notifications on this browser.',
    on: 'Push notifications are enabled on this browser.',
    blocked: 'Notifications are blocked. Allow them in your browser site settings first.'
  }
  return <section id="notification-settings" className="panel key-settings-panel">
    <div className="panel-head"><div><div className="eyebrow">BROWSER NOTIFICATIONS</div><h2><Bell size={20} /> Web push</h2></div></div>
    <p role="status">{descriptions[state]}</p>
    <button type="button" className="primary" disabled={busy || state === 'loading' || state === 'unsupported' || state === 'blocked'} onClick={() => void toggle()}>{busy ? 'Updating...' : state === 'unavailable' ? 'Retry connection' : state === 'on' ? 'Disable notifications' : 'Enable notifications'}</button>
    {error && <div className="error" role="alert">{error}</div>}
  </section>
}
