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
type PushWindow = Window & { taskPilotOneSignalReady?: Promise<OneSignalClient | null> }

export function PushNotificationSettings() {
  const [client, setClient] = useState<OneSignalClient | null>(null)
  const [state, setState] = useState<'loading' | 'unsupported' | 'unavailable' | 'off' | 'on' | 'blocked'>('loading')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let subscription: Subscription | undefined
    const update = () => {
      if (!active || !subscription) return
      setState(Notification.permission === 'denied' ? 'blocked' : subscription.optedIn ? 'on' : 'off')
    }
    const timeout = window.setTimeout(() => { if (active) setState(s => s === 'loading' ? 'unavailable' : s) }, 12000)
    const ready = (window as PushWindow).taskPilotOneSignalReady
    if (!ready) setState('unavailable')
    else void ready.then(sdk => {
      if (!active) return
      window.clearTimeout(timeout)
      if (!sdk) { setState('unavailable'); return }
      if (!('Notification' in window) || !sdk.Notifications.isPushSupported()) { setState('unsupported'); return }
      subscription = sdk.User.PushSubscription
      subscription.addEventListener('change', update)
      setClient(sdk)
      update()
    }).catch(() => { if (active) setState('unavailable') })
    return () => {
      active = false
      window.clearTimeout(timeout)
      subscription?.removeEventListener('change', update)
    }
  }, [])
  async function toggle() {
    if (!client || busy) return
    setBusy(true); setError('')
    try {
      const subscription = client.User.PushSubscription
      if (subscription.optedIn) await subscription.optOut()
      else {
        if (Notification.permission !== 'granted') await client.Notifications.requestPermission()
        if (Notification.permission === 'granted') await subscription.optIn()
      }
      setState(Notification.permission === 'denied' ? 'blocked' : subscription.optedIn ? 'on' : 'off')
    } catch { setError('Could not update notifications. Please try again.') }
    finally { setBusy(false) }
  }
  const descriptions = {
    loading: 'Checking browser support…',
    unsupported: 'This browser does not support web push. On iPhone or iPad, open the installed home-screen app.',
    unavailable: 'Notifications could not initialize. Try again on the deployed HTTPS site.',
    off: 'Enable push notifications on this browser.',
    on: 'Push notifications are enabled on this browser.',
    blocked: 'Notifications are blocked. Allow them in your browser site settings first.'
  }
  return <section id="notification-settings" className="panel key-settings-panel">
    <div className="panel-head"><div><div className="eyebrow">BROWSER NOTIFICATIONS</div><h2><Bell size={20} /> Web push</h2></div></div>
    <p role="status">{descriptions[state]}</p>
    <button type="button" className="primary" disabled={busy || (state !== 'on' && state !== 'off')} onClick={() => void toggle()}>{busy ? 'Updating…' : state === 'on' ? 'Disable notifications' : 'Enable notifications'}</button>
    {error && <div className="error" role="alert">{error}</div>}
  </section>
}
