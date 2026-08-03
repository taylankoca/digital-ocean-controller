import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  Spinner,
} from '../components/ui'
import { callApi } from '../lib/utils'

interface AppRow {
  id: string
  spec: {
    name: string
    region?: string
    services?: {
      name: string
      github?: { repo?: string; branch?: string }
    }[]
  }
  default_ingress?: string
  live_url?: string
  active_deployment?: { phase?: string }
  in_progress_deployment?: { phase?: string }
  created_at?: string
}

function phaseOf(app: AppRow): string {
  return (
    app.in_progress_deployment?.phase ||
    app.active_deployment?.phase ||
    'UNKNOWN'
  )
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

function githubRepo(app: AppRow): string {
  return app.spec.services?.[0]?.github?.repo || '—'
}

function liveUrl(app: AppRow): string {
  return app.live_url || app.default_ingress || ''
}

export function AppsPage() {
  const [apps, setApps] = useState<AppRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setApps((await callApi(window.doApi.apps.list())) as AppRow[])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yükleme hatası')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div>
      <PageHeader
        title="App Platform"
        subtitle="GitHub’dan Next.js ve diğer node-js uygulamaları"
        actions={
          <>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => void load()}
            >
              Yenile
            </button>
            <Link to="/apps/new" className="btn-primary">
              Yeni App
            </Link>
          </>
        }
      />

      {error && <ErrorBanner message={error} />}
      {loading ? (
        <Spinner />
      ) : apps.length === 0 ? (
        <EmptyState message="Henüz App Platform uygulaması yok. GitHub’dan Next.js ile oluşturun." />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Ad</th>
                <th>Durum</th>
                <th>Canlı URL</th>
                <th>GitHub</th>
                <th>Bölge</th>
              </tr>
            </thead>
            <tbody>
              {apps.map((a) => {
                const phase = phaseOf(a)
                const url = liveUrl(a)
                return (
                  <tr key={a.id}>
                    <td>
                      <Link
                        to={`/apps/${a.id}`}
                        className="font-medium text-sky-300 hover:underline"
                      >
                        {a.spec.name}
                      </Link>
                      <div className="mt-0.5 font-mono text-[10px] text-white/35">
                        {a.id.slice(0, 8)}…
                      </div>
                    </td>
                    <td>
                      <span className="inline-flex items-center gap-1.5 text-sm">
                        <span
                          className={`h-2 w-2 rounded-full ${phaseDotClass(phase)}`}
                        />
                        {phase}
                      </span>
                    </td>
                    <td className="max-w-[220px] truncate text-sm">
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
                        <span className="text-white/40">—</span>
                      )}
                    </td>
                    <td className="font-mono text-xs text-white/70">
                      {githubRepo(a)}
                    </td>
                    <td className="text-sm text-white/70">
                      {a.spec.region || '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
