import { FormEvent, useEffect, useState } from 'react'
import { ErrorBanner, PageHeader, Spinner } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { callApi } from '../lib/utils'
import type { AppSettings } from '@shared/types'

interface SshKey {
  id: number
  name: string
}

export function SettingsPage() {
  const { account, logout, refresh } = useAuth()
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [keys, setKeys] = useState<SshKey[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [newToken, setNewToken] = useState('')

  useEffect(() => {
    void (async () => {
      try {
        const [st, ssh] = await Promise.all([
          callApi(window.doApi.settings.get()),
          callApi(window.doApi.sshKeys.list()).catch(() => [] as SshKey[]),
        ])
        setSettings(st)
        setKeys(ssh as SshKey[])
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Ayarlar yüklenemedi')
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  async function saveSettings(e: FormEvent) {
    e.preventDefault()
    if (!settings) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const next = await callApi(window.doApi.settings.set(settings))
      setSettings(next)
      setMessage('Varsayılanlar kaydedildi')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kayıt başarısız')
    } finally {
      setBusy(false)
    }
  }

  async function updateToken(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await callApi(window.doApi.auth.setToken(newToken.trim()))
      setNewToken('')
      setMessage('Token güncellendi')
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Token geçersiz')
    } finally {
      setBusy(false)
    }
  }

  function toggleKey(id: number) {
    if (!settings) return
    const ids = settings.defaultSshKeyIds.includes(id)
      ? settings.defaultSshKeyIds.filter((x) => x !== id)
      : [...settings.defaultSshKeyIds, id]
    setSettings({ ...settings, defaultSshKeyIds: ids })
  }

  if (loading || !settings) return <Spinner />

  return (
    <div>
      <PageHeader
        title="Ayarlar"
        subtitle="API token ve varsayılan droplet tercihleri"
      />
      {error && <ErrorBanner message={error} />}
      {message && (
        <div className="mb-4 rounded-md border border-emerald-500/30 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-200">
          {message}
        </div>
      )}

      <div className="card mb-6 text-sm">
        <div className="text-xs uppercase text-white/45">Bağlı hesap</div>
        <div className="mt-1">
          {typeof account?.email === 'string' ? account.email : '—'}
        </div>
        <div className="mt-1 text-white/50">
          Status:{' '}
          {typeof account?.status === 'string' ? account.status : '—'} · UUID:{' '}
          {typeof account?.uuid === 'string' ? account.uuid : '—'}
        </div>
        <button
          type="button"
          className="btn-danger mt-4"
          onClick={() => void logout()}
        >
          Çıkış / Token sil
        </button>
      </div>

      <form onSubmit={updateToken} className="card mb-6 space-y-3">
        <h2 className="text-sm font-semibold">Token değiştir</h2>
        <input
          className="input font-mono"
          type="password"
          value={newToken}
          onChange={(e) => setNewToken(e.target.value)}
          placeholder="Yeni dop_v1_…"
        />
        <button
          type="submit"
          className="btn-primary"
          disabled={busy || !newToken.trim()}
        >
          Token’ı güncelle
        </button>
      </form>

      <form onSubmit={saveSettings} className="card space-y-3">
        <h2 className="text-sm font-semibold">Varsayılan droplet ayarları</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label className="label">Region</label>
            <input
              className="input"
              value={settings.defaultRegion}
              onChange={(e) =>
                setSettings({ ...settings, defaultRegion: e.target.value })
              }
            />
          </div>
          <div>
            <label className="label">Size</label>
            <input
              className="input"
              value={settings.defaultSize}
              onChange={(e) =>
                setSettings({ ...settings, defaultSize: e.target.value })
              }
            />
          </div>
          <div>
            <label className="label">Image</label>
            <input
              className="input"
              value={settings.defaultImage}
              onChange={(e) =>
                setSettings({ ...settings, defaultImage: e.target.value })
              }
            />
          </div>
        </div>
        <div className="flex gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={settings.defaultBackups}
              onChange={(e) =>
                setSettings({ ...settings, defaultBackups: e.target.checked })
              }
            />
            Backups varsayılan açık
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={settings.defaultMonitoring}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  defaultMonitoring: e.target.checked,
                })
              }
            />
            Monitoring varsayılan açık
          </label>
        </div>
        <div>
          <label className="label">Varsayılan SSH keys</label>
          {keys.length === 0 ? (
            <p className="text-xs text-white/45">SSH key bulunamadı.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {keys.map((k) => (
                <label
                  key={k.id}
                  className={`cursor-pointer rounded border px-2 py-1 text-xs ${
                    settings.defaultSshKeyIds.includes(k.id)
                      ? 'border-do-blue bg-do-blue/20'
                      : 'border-white/15'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="mr-1"
                    checked={settings.defaultSshKeyIds.includes(k.id)}
                    onChange={() => toggleKey(k.id)}
                  />
                  {k.name}
                </label>
              ))}
            </div>
          )}
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          Kaydet
        </button>
      </form>
    </div>
  )
}
