import { FormEvent, useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ErrorBanner,
  PageHeader,
  Spinner,
} from '../components/ui'
import { callApi } from '../lib/utils'

interface AppDomain {
  domain: string
  type?: string
  zone?: string
}

interface AppService {
  name: string
  github?: {
    repo?: string
    branch?: string
    deploy_on_push?: boolean
  }
  instance_size_slug?: string
  http_port?: number
  build_command?: string
  run_command?: string
}

interface DoApp {
  id: string
  spec: {
    name: string
    region?: string
    services?: AppService[]
    domains?: AppDomain[]
    [key: string]: unknown
  }
  default_ingress?: string
  live_url?: string
  created_at?: string
  updated_at?: string
  active_deployment?: { id?: string; phase?: string; created_at?: string }
  in_progress_deployment?: { id?: string; phase?: string }
}

interface Deployment {
  id: string
  phase?: string
  cause?: string
  created_at?: string
  updated_at?: string
}

function phaseDotClass(phase: string): string {
  const p = phase.toUpperCase()
  if (p === 'ACTIVE') return 'bg-emerald-400'
  if (p.includes('ERROR') || p.includes('FAILED')) return 'bg-red-400'
  if (
    p.includes('BUILD') ||
    p.includes('DEPLOY') ||
    p.includes('PENDING') ||
    p.includes('PROGRESS')
  )
    return 'bg-amber-400'
  return 'bg-zinc-400'
}

export function AppDetailPage() {
  const { id } = useParams()
  const appId = id || ''
  const navigate = useNavigate()

  const [app, setApp] = useState<DoApp | null>(null)
  const [deployments, setDeployments] = useState<Deployment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [newDomain, setNewDomain] = useState('')

  const load = useCallback(async () => {
    if (!appId) return
    setLoading(true)
    setError(null)
    try {
      const [a, deps] = await Promise.all([
        callApi(window.doApi.apps.get(appId)),
        callApi(window.doApi.apps.deployments(appId)),
      ])
      setApp(a as DoApp)
      setDeployments((deps as Deployment[]) || [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yükleme hatası')
    } finally {
      setLoading(false)
    }
  }, [appId])

  useEffect(() => {
    void load()
  }, [load])

  async function redeploy() {
    if (!appId) return
    setBusy(true)
    setError(null)
    try {
      await callApi(window.doApi.apps.redeploy(appId))
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Redeploy başarısız')
    } finally {
      setBusy(false)
    }
  }

  async function destroy() {
    if (!app) return
    if (
      !window.confirm(
        `${app.spec.name} silinecek. Bu işlem geri alınamaz. Devam?`,
      )
    ) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await callApi(window.doApi.apps.delete(appId))
      navigate('/apps')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Silme başarısız')
      setBusy(false)
    }
  }

  async function addDomain(e: FormEvent) {
    e.preventDefault()
    if (!app) return
    const domain = newDomain.trim().toLowerCase()
    if (!domain) return
    setBusy(true)
    setError(null)
    try {
      const domains = [...(app.spec.domains || [])]
      if (domains.some((d) => d.domain === domain)) {
        setError('Domain zaten ekli')
        setBusy(false)
        return
      }
      domains.push({
        domain,
        type: domains.length === 0 ? 'PRIMARY' : 'ALIAS',
      })
      const nextSpec = { ...app.spec, domains }
      await callApi(window.doApi.apps.update(appId, nextSpec))
      setNewDomain('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Domain eklenemedi')
    } finally {
      setBusy(false)
    }
  }

  async function removeDomain(domain: string) {
    if (!app) return
    if (!window.confirm(`${domain} kaldırilsın mı?`)) return
    setBusy(true)
    setError(null)
    try {
      const domains = (app.spec.domains || []).filter((d) => d.domain !== domain)
      const nextSpec = { ...app.spec, domains }
      await callApi(window.doApi.apps.update(appId, nextSpec))
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Domain kaldırılamadı')
    } finally {
      setBusy(false)
    }
  }

  if (loading && !app) {
    return <Spinner label="App yükleniyor…" />
  }

  if (!app) {
    return (
      <div>
        {error && <ErrorBanner message={error} />}
        <Link to="/apps" className="btn-ghost">
          Listeye dön
        </Link>
      </div>
    )
  }

  const svc = app.spec.services?.[0]
  const phase =
    app.in_progress_deployment?.phase ||
    app.active_deployment?.phase ||
    'UNKNOWN'
  const url = app.live_url || app.default_ingress || ''

  return (
    <div className="space-y-4">
      <PageHeader
        title={app.spec.name}
        subtitle={`App Platform · ${app.spec.region || '—'}`}
        actions={
          <>
            <Link to="/apps" className="btn-ghost">
              Liste
            </Link>
            <button
              type="button"
              className="btn-ghost"
              disabled={busy}
              onClick={() => void load()}
            >
              Yenile
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => void redeploy()}
            >
              Yeniden deploy
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={busy}
              onClick={() => void destroy()}
            >
              Sil
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} />}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card">
          <div className="text-xs uppercase text-white/45">Durum</div>
          <div className="mt-1 flex items-center gap-2 text-lg font-semibold">
            <span className={`h-2 w-2 rounded-full ${phaseDotClass(phase)}`} />
            {phase}
          </div>
        </div>
        <div className="card">
          <div className="text-xs uppercase text-white/45">Canlı URL</div>
          <div className="mt-1 truncate text-sm">
            {url ? (
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="text-sky-300 hover:underline"
              >
                {url.replace(/^https?:\/\//, '')}
              </a>
            ) : (
              '—'
            )}
          </div>
        </div>
        <div className="card">
          <div className="text-xs uppercase text-white/45">Oluşturulma</div>
          <div className="mt-1 text-sm text-white/80">
            {app.created_at
              ? new Date(app.created_at).toLocaleString()
              : '—'}
          </div>
        </div>
        <div className="card">
          <div className="text-xs uppercase text-white/45">Instance</div>
          <div className="mt-1 font-mono text-xs text-white/80">
            {svc?.instance_size_slug || '—'}
          </div>
        </div>
      </div>

      <div className="card space-y-2">
        <h2 className="font-semibold">GitHub kaynağı</h2>
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <span className="text-white/45">Repo: </span>
            <span className="font-mono">{svc?.github?.repo || '—'}</span>
          </div>
          <div>
            <span className="text-white/45">Branch: </span>
            <span className="font-mono">{svc?.github?.branch || '—'}</span>
          </div>
          <div>
            <span className="text-white/45">Deploy on push: </span>
            {svc?.github?.deploy_on_push === false ? 'Hayır' : 'Evet'}
          </div>
          <div>
            <span className="text-white/45">Port / build: </span>
            <span className="font-mono text-xs">
              {svc?.http_port || '—'} · {svc?.build_command || '—'}
            </span>
          </div>
        </div>
      </div>

      <div className="card space-y-3">
        <h2 className="font-semibold">Networking / domainler</h2>
        <p className="text-sm text-white/50">
          Varsayılan ingress:{' '}
          <span className="font-mono text-white/70">
            {app.default_ingress || '—'}
          </span>
        </p>
        {(app.spec.domains || []).length === 0 ? (
          <p className="text-sm text-white/40">Özel domain yok.</p>
        ) : (
          <ul className="space-y-1">
            {(app.spec.domains || []).map((d) => (
              <li
                key={d.domain}
                className="flex items-center justify-between gap-2 rounded border border-white/10 px-3 py-2 text-sm"
              >
                <div>
                  <span className="font-mono">{d.domain}</span>
                  <span className="ml-2 text-xs text-white/40">
                    {d.type || 'ALIAS'}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-ghost !py-1 text-xs"
                  disabled={busy}
                  onClick={() => void removeDomain(d.domain)}
                >
                  Kaldır
                </button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={addDomain} className="flex flex-wrap gap-2">
          <input
            className="input min-w-[200px] flex-1"
            placeholder="app.example.com"
            value={newDomain}
            onChange={(e) => setNewDomain(e.target.value)}
          />
          <button
            type="submit"
            className="btn-primary"
            disabled={busy || !newDomain.trim()}
          >
            Domain ekle
          </button>
        </form>
      </div>

      <div className="card space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Deployments</h2>
          <span className="text-xs text-white/40">
            {deployments.length} kayıt
          </span>
        </div>
        {deployments.length === 0 ? (
          <p className="text-sm text-white/40">Henüz deployment yok.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Phase</th>
                  <th>Cause</th>
                  <th>Oluşturulma</th>
                  <th>ID</th>
                </tr>
              </thead>
              <tbody>
                {deployments.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`h-2 w-2 rounded-full ${phaseDotClass(d.phase || '')}`}
                        />
                        {d.phase || '—'}
                      </span>
                    </td>
                    <td className="text-sm text-white/60">{d.cause || '—'}</td>
                    <td className="text-sm text-white/60">
                      {d.created_at
                        ? new Date(d.created_at).toLocaleString()
                        : '—'}
                    </td>
                    <td className="font-mono text-[10px] text-white/40">
                      {d.id.slice(0, 8)}…
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
