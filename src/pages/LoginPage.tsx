import { FormEvent, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { ErrorBanner, Spinner } from '../components/ui'

export function LoginPage() {
  const { login, loading, error: authError } = useAuth()
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await login(token.trim())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Giriş başarısız')
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner label="Oturum kontrol ediliyor…" />
      </div>
    )
  }

  return (
    <div className="flex h-full items-center justify-center bg-[radial-gradient(ellipse_at_center,_#0a3a6e_0%,_#031b4e_70%)] p-6">
      <div className="w-full max-w-md rounded-xl border border-white/10 bg-do-slate/70 p-8 shadow-2xl shadow-black/40 backdrop-blur">
        <div className="text-[10px] uppercase tracking-[0.25em] text-do-teal">
          DigitalOcean
        </div>
        <h1 className="mt-2 font-display text-3xl font-semibold text-white">
          Controller
        </h1>
        <p className="mt-2 text-sm text-white/55">
          Personal Access Token girerek hesabınızdaki droplet, snapshot, SSH key
          ve domainleri yönetin. Token yalnızca bu bilgisayarda saklanır.
        </p>

        {(error || authError) && (
          <div className="mt-4">
            <ErrorBanner message={error || authError || ''} />
          </div>
        )}

        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <div>
            <label className="label" htmlFor="token">
              API Token
            </label>
            <input
              id="token"
              className="input font-mono"
              type="password"
              autoComplete="off"
              placeholder="dop_v1_…"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
            />
          </div>
          <button
            type="submit"
            className="btn-primary w-full"
            disabled={busy || !token.trim()}
          >
            {busy ? 'Doğrulanıyor…' : 'Bağlan'}
          </button>
        </form>

        <p className="mt-4 text-xs text-white/40">
          Token oluşturmak için:{' '}
          <span className="text-white/60">
            cloud.digitalocean.com → API → Tokens
          </span>
        </p>
      </div>
    </div>
  )
}
