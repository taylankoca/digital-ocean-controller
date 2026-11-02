import { FormEvent, useState } from 'react'
import { ErrorBanner, PageHeader } from '../components/ui'
import { callApi } from '../lib/utils'

export function LoginPage({ onConnected }: { onConnected: () => void }) {
  const [host, setHost] = useState('')
  const [port, setPort] = useState(22)
  const [sshUser, setSshUser] = useState('root')
  const [sshPassword, setSshPassword] = useState('')
  const [mysqlRootPassword, setMysqlRootPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await callApi(
        window.scApi.session.login({
          host: host.trim(),
          port,
          sshUser: sshUser.trim() || 'root',
          sshPassword,
          mysqlRootPassword: mysqlRootPassword.trim() || undefined,
          label: host.trim(),
        }),
      )
      onConnected()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bağlantı başarısız')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto flex min-h-full max-w-lg flex-col justify-center p-6">
      <PageHeader
        title="Server Controller"
        subtitle="Sunucu IP’si, root kullanıcısı ve şifresi bu bilgisayarda saklanır."
      />
      {error && <ErrorBanner message={error} />}
      <form onSubmit={onSubmit} className="card space-y-3">
        <div>
          <label className="label">Host / IP</label>
          <input
            className="input"
            required
            placeholder="203.0.113.10"
            value={host}
            onChange={(e) => setHost(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">SSH kullanıcı</label>
            <input
              className="input"
              value={sshUser}
              onChange={(e) => setSshUser(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Port</label>
            <input
              className="input"
              type="number"
              min={1}
              value={port}
              onChange={(e) => setPort(Number(e.target.value) || 22)}
            />
          </div>
        </div>
        <div>
          <label className="label">Root / SSH şifresi</label>
          <input
            className="input"
            type="password"
            required
            value={sshPassword}
            onChange={(e) => setSshPassword(e.target.value)}
          />
        </div>
        <div>
          <label className="label">MySQL root şifresi (opsiyonel)</label>
          <input
            className="input"
            type="password"
            value={mysqlRootPassword}
            onChange={(e) => setMysqlRootPassword(e.target.value)}
          />
        </div>
        <button type="submit" className="btn-primary w-full" disabled={busy}>
          {busy ? 'Bağlanılıyor…' : 'Kaydet ve bağlan'}
        </button>
      </form>
    </div>
  )
}
