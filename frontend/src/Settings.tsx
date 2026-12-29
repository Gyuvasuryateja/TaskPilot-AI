import React, { useEffect, useState } from 'react'
import { KeyRound, ShieldCheck, Trash2, UserRound } from 'lucide-react'
import { firebaseUsageUrl, request } from './api'
import { PushNotificationSettings } from './PushNotificationSettings'

type KeyStatus = { configured: boolean; source: 'personal' | 'platform' | 'none'; masked: string | null; embedding_access: boolean | null; personal_saved?: boolean }

type AccountDetails = {
  displayName: string | null
  email: string | null
  kind?: 'local' | 'guest'
  firebaseUser?: { metadata?: { creationTime?: string; lastSignInTime?: string }; emailVerified: boolean }
}

function accountDate(value?: string) {
  if (!value) return 'Unavailable'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString()
}

class SettingsBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) { console.error('Settings display failed', error) }
  render() {
    if (this.state.failed) return <section className="panel key-settings-panel" role="alert">
      <h2>Settings could not be displayed</h2>
      <p>Your workspace is still available. Retry loading Settings.</p>
      <button className="primary" onClick={() => this.setState({ failed: false })}>Retry Settings</button>
    </section>
    return this.props.children
  }
}

class NotificationSettingsBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) { console.error('Notification settings display failed', error) }
  render() {
    if (this.state.failed) return <section className="panel key-settings-panel" role="alert">
      <h2>Web push is unavailable</h2><p>Account settings remain available.</p>
      <button className="secondary" onClick={() => this.setState({ failed: false })}>Retry notifications</button>
    </section>
    return this.props.children
  }
}

function SettingsContent({ account, onSignIn }: { account: AccountDetails; onSignIn: () => void }) {
  const [status, setStatus] = useState<KeyStatus | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [statusUnavailable, setStatusUnavailable] = useState(false)
  const load = async () => {
    try {
      const result = await request<KeyStatus>('/settings/sarvam-key')
      if (!result || !['personal', 'platform', 'none'].includes(result.source)) throw new Error('Key status is unavailable.')
      setStatus(result); setStatusUnavailable(false); setError('')
    } catch (e) {
      setStatusUnavailable(true)
      setError(e instanceof Error ? e.message : 'Key status is unavailable.')
    }
  }
  useEffect(() => { if (account.kind !== 'guest') void load() }, [account.kind])
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setMessage('')
    try {
      const next = await request<KeyStatus>('/settings/sarvam-key', { key }, 'PUT')
      setStatus(next); window.dispatchEvent(new Event('taskpilot:key-updated')); setKey(''); setMessage('Key validated for EmbeddingGemma 2 and saved encrypted to your account.')
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  async function remove() {
    setBusy(true); setError(''); setMessage('')
    try { setStatus(await request<KeyStatus>('/settings/sarvam-key', undefined, 'DELETE')); window.dispatchEvent(new Event('taskpilot:key-updated')); setMessage('Your personal key was removed.') }
    catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return <>
    <div className="heading"><div><div className="eyebrow">ACCOUNT PREFERENCES</div><h1>Settings</h1><p>Manage your account, browser notifications and workspace preferences.</p></div></div>
    <section id="account-settings" className="panel key-settings-panel">
      <div className="panel-head"><div><div className="eyebrow">PROFILE</div><h2><UserRound size={20} /> My account</h2></div></div>
      {account.kind === 'guest' ? <><p>You are using a guest workspace. Sign in to view your account details.</p><button className="primary" onClick={onSignIn}>Sign in or create account</button></> :
        <dl className="account-details">
          <div><dt>Username</dt><dd>{account.displayName || (account.email?.endsWith('@taskpilot.local') ? account.email.split('@')[0] : 'Not set')}</dd></div>
          <div><dt>Account type</dt><dd>{account.kind === 'local' ? 'TaskPilot account' : 'Firebase account'}</dd></div>
          {account.email && !account.email.endsWith('@taskpilot.local') && <div><dt>Email</dt><dd>{account.email}</dd></div>}
          {account.firebaseUser?.metadata?.creationTime && <div><dt>Created</dt><dd>{accountDate(account.firebaseUser.metadata?.creationTime)}</dd></div>}
          {account.firebaseUser?.metadata?.lastSignInTime && <div><dt>Last sign-in</dt><dd>{accountDate(account.firebaseUser.metadata?.lastSignInTime)}</dd></div>}
        </dl>}
    </section>
    <NotificationSettingsBoundary><PushNotificationSettings /></NotificationSettingsBoundary>
    {account.kind !== 'guest' && <section className="panel key-settings-panel">
      <div className="panel-head"><div><div className="eyebrow">SARVAM API ACCESS</div><h2><KeyRound size={20} /> API access</h2></div>
        <span className={'pill ' + (status?.configured ? 'medium' : 'low')}>{statusUnavailable ? 'Unavailable' : !status ? 'Checking' : status.source === 'platform' ? 'Ready · Workspace key' : status.source === 'personal' ? 'Personal key' : 'Not configured'}</span>
      </div>
      <p>Every AI feature in TaskPilot runs automatically on the built-in workspace Sarvam API key—no personal key or setup is needed.</p>
      {status?.source === 'platform' && <div className="key-status key-status-ok"><ShieldCheck size={18} /><div><strong>Active · Using workspace key by default</strong><small>{status.personal_saved && status.masked ? `Optional backup key saved (${status.masked}) for fallback if needed.` : 'All chats, research, voice, translation, and study tools are ready to use right away.'}</small></div></div>}
      {status?.source === 'personal' && <div className="key-status key-status-ok"><ShieldCheck size={18} /><div><strong>Connected · {status.masked} · EmbeddingGemma 2 access verified</strong><small>Used automatically while no workspace key is set on the backend.</small></div></div>}
      {status?.source === 'none' && <div className="key-status">No workspace Sarvam API key is configured on the backend yet. You can optionally add your own key below.</div>}
      {statusUnavailable && <div className="key-status" role="status">
        <span>Key status could not be loaded. Your account details and notification settings remain available.</span>
        {error.startsWith('Workspace storage quota') && <a href={firebaseUsageUrl} target="_blank" rel="noopener noreferrer">View Firestore usage</a>}
        <button className="text-btn" type="button" onClick={() => void load()}>Retry status</button>
      </div>}
      <details style={{ marginTop: 12 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Optional: add your own Sarvam API key later</summary>
        <p style={{ marginTop: 10 }}>Only needed if you want a personal backup key saved encrypted to your account.</p>
        <a className="secondary" href="https://indus.sarvam.ai/key-management" target="_blank" rel="noopener noreferrer">Get a Sarvam API key</a>
        <form className="key-entry-form" onSubmit={save} style={{ marginTop: 12 }}>
          <label htmlFor="sarvam-api-key">Sarvam API key</label>
          <input id="sarvam-api-key" type="password" autoComplete="new-password" spellCheck={false} value={key} onChange={e => setKey(e.target.value)} placeholder="Paste your Sarvam API key" />
          <small>Validated against EmbeddingGemma 2, encrypted with a backend-only secret, and never returned to this page.</small>
          {message && <div className="success-message" role="status">{message}</div>}{error && <div className="error" role="alert">{error}</div>}
          <div className="button-row"><button className="primary" disabled={busy || !key.trim()}>{busy ? 'Checking and saving…' : 'Validate and save key'}</button>{(status?.personal_saved || status?.source === 'personal') && <button className="secondary" type="button" disabled={busy} onClick={() => void remove()}><Trash2 size={16} /> Remove key</button>}</div>
        </form>
      </details>
      <div className="key-security-note"><ShieldCheck size={17} /><span>Your workspace key stays strictly on the server. Optional personal keys are encrypted and scoped to your signed-in account.</span></div>
    </section>}
  </>
}

export function Settings(props: { account: AccountDetails; onSignIn: () => void }) {
  return <SettingsBoundary><SettingsContent {...props} /></SettingsBoundary>
}
