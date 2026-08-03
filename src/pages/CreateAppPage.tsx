import { FormEvent, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ErrorBanner, PageHeader } from '../components/ui'
import { callApi } from '../lib/utils'
import {
  APP_PLATFORM_INSTANCE_SIZES,
  APP_PLATFORM_REGIONS,
  type CreateAppPlatformPayload,
} from '@shared/types'

export function CreateAppPage() {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [name, setName] = useState('')
  const [region, setRegion] = useState('fra')
  const [githubRepo, setGithubRepo] = useState('')
  const [githubBranch, setGithubBranch] = useState('main')
  const [deployOnPush, setDeployOnPush] = useState(true)
  const [instanceSizeSlug, setInstanceSizeSlug] = useState(
    'apps-s-1vcpu-0.5gb',
  )
  const [httpPort, setHttpPort] = useState(8080)
  const [buildCommand, setBuildCommand] = useState('npm run build')
  const [runCommand, setRunCommand] = useState('npm start')
  const [sourceDir, setSourceDir] = useState('')
  const [customDomain, setCustomDomain] = useState('')

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const repo = githubRepo
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
    if (!repo.includes('/')) {
      setError('GitHub repo formatı: owner/repo')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const payload: CreateAppPlatformPayload = {
        name: name.trim(),
        region,
        githubRepo: repo,
        githubBranch: githubBranch.trim() || 'main',
        deployOnPush,
        instanceSizeSlug,
        httpPort,
        buildCommand: buildCommand.trim() || 'npm run build',
        runCommand: runCommand.trim() || 'npm start',
        sourceDir: sourceDir.trim() || undefined,
        customDomain: customDomain.trim() || undefined,
      }
      const app = (await callApi(
        window.doApi.apps.create(payload),
      )) as { id: string }
      navigate(`/apps/${app.id}`)
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'App oluşturulamadı (GitHub DO hesabına bağlı mı?)',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Yeni App Platform uygulaması"
        subtitle="GitHub’daki Next.js (node-js) projesini deploy et"
        actions={
          <Link to="/apps" className="btn-ghost">
            Listeye dön
          </Link>
        }
      />

      {error && <ErrorBanner message={error} />}

      <form onSubmit={onSubmit} className="card max-w-2xl space-y-4">
        <p className="text-sm text-white/55">
          Önkoşul: DigitalOcean hesabınızda{' '}
          <a
            href="https://cloud.digitalocean.com/apps/github/install"
            target="_blank"
            rel="noreferrer"
            className="text-sky-300 hover:underline"
          >
            GitHub bağlantısı
          </a>{' '}
          kurulu olmalı. Token’da App Platform yazma yetkisi gerekir.
        </p>

        <div>
          <label className="label">App adı</label>
          <input
            className="input"
            required
            placeholder="my-next-app"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Bölge</label>
            <select
              className="input"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
            >
              {APP_PLATFORM_REGIONS.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {r.label} ({r.slug})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Instance boyutu</label>
            <select
              className="input"
              value={instanceSizeSlug}
              onChange={(e) => setInstanceSizeSlug(e.target.value)}
            >
              {APP_PLATFORM_INSTANCE_SIZES.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="label">GitHub repo</label>
          <input
            className="input font-mono"
            required
            placeholder="owner/nextjs-repo"
            value={githubRepo}
            onChange={(e) => setGithubRepo(e.target.value)}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Branch</label>
            <input
              className="input"
              value={githubBranch}
              onChange={(e) => setGithubBranch(e.target.value)}
            />
          </div>
          <div>
            <label className="label">HTTP port</label>
            <input
              className="input"
              type="number"
              min={1}
              max={65535}
              value={httpPort}
              onChange={(e) => setHttpPort(Number(e.target.value) || 8080)}
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={deployOnPush}
            onChange={(e) => setDeployOnPush(e.target.checked)}
          />
          Push’ta otomatik deploy
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Build komutu</label>
            <input
              className="input font-mono text-sm"
              value={buildCommand}
              onChange={(e) => setBuildCommand(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Run komutu</label>
            <input
              className="input font-mono text-sm"
              value={runCommand}
              onChange={(e) => setRunCommand(e.target.value)}
            />
          </div>
        </div>

        <div>
          <label className="label">Source dir (opsiyonel)</label>
          <input
            className="input font-mono"
            placeholder="/"
            value={sourceDir}
            onChange={(e) => setSourceDir(e.target.value)}
          />
        </div>

        <div>
          <label className="label">Özel domain (opsiyonel)</label>
          <input
            className="input"
            placeholder="app.example.com"
            value={customDomain}
            onChange={(e) => setCustomDomain(e.target.value)}
          />
          <p className="mt-1 text-xs text-white/40">
            Domain zone’u DO’da olmalı; DNS CNAME App Platform’a yönlendirilir.
          </p>
        </div>

        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Oluşturuluyor…' : 'App oluştur ve deploy et'}
        </button>
      </form>
    </div>
  )
}
