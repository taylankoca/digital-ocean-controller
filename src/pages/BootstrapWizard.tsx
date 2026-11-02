import { useCallback, useEffect, useState } from 'react'
import { ErrorBanner, Spinner } from '../components/ui'
import { callApi } from '../lib/utils'
import type { ServerCredentials } from '@shared/types'

interface StackVersions {
  apache: { present: boolean; version: string }
  php: { present: boolean; version: string }
  mysql: { present: boolean; version: string }
  git: { present: boolean; version: string }
  composer: { present: boolean; version: string }
  sample: { present: boolean; hasArtisan: boolean; path: string }
  ready: boolean
  notes: string[]
}

interface GithubKeyInfo {
  privateKeyPath: string
  publicKeyPath: string
  publicKey: string
  fingerprint: string
  githubSshOk: boolean
  githubSshDetail: string
}

interface BootstrapStepResult {
  ok: boolean
  log: string[]
  versions?: StackVersions
  githubKey?: GithubKeyInfo
  mysqlRootPassword?: string
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function VerRow({
  label,
  present,
  version,
}: {
  label: string
  present: boolean
  version: string
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded border border-white/10 px-3 py-2 text-sm">
      <div>
        <div className="font-medium">{label}</div>
        <div className="mt-0.5 font-mono text-xs text-white/55">{version}</div>
      </div>
      <span
        className={`shrink-0 text-xs ${present ? 'text-emerald-400' : 'text-amber-400'}`}
      >
        {present ? 'OK' : 'EKSİK'}
      </span>
    </div>
  )
}

export function BootstrapWizard({
  dropletId,
  creds,
  onError,
  onMessage,
  onCredsUpdated,
  busy,
  setBusy,
}: {
  dropletId: number
  creds: ServerCredentials
  onError: (m: string | null) => void
  onMessage: (m: string | null) => void
  onCredsUpdated: (c: ServerCredentials) => void
  busy: boolean
  setBusy: (b: boolean) => void
}) {
  const [versions, setVersions] = useState<StackVersions | null>(null)
  const [githubKey, setGithubKey] = useState<GithubKeyInfo | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [copied, setCopied] = useState(false)
  const [loading, setLoading] = useState(true)

  const applyResult = (r: BootstrapStepResult) => {
    if (r.versions) setVersions(r.versions)
    if (r.githubKey) setGithubKey(r.githubKey)
    if (r.log?.length) setLog((prev) => [...prev, ...r.log, '---'])
  }

  const refresh = useCallback(async () => {
    setLoading(true)
    onError(null)
    try {
      const r = (await callApi(
        window.doApi.server.bootstrapStatus(dropletId),
      )) as BootstrapStepResult
      if (r.versions) setVersions(r.versions)
      if (r.githubKey) setGithubKey(r.githubKey)
      else setGithubKey(null)
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Durum okunamadı')
    } finally {
      setLoading(false)
    }
  }, [dropletId, onError])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function run(
    label: string,
    fn: () => Promise<{ ok: true; data: BootstrapStepResult } | { ok: false; error: string }>,
  ): Promise<BootstrapStepResult | null> {
    setBusy(true)
    onError(null)
    setLog((prev) => [...prev, `▶ ${label}`])
    try {
      const r = await callApi(fn())
      applyResult(r)
      onMessage(r.log?.slice(-3).join('\n') || label + ' OK')
      return r
    } catch (e) {
      const msg = e instanceof Error ? e.message : `${label} başarısız`
      onError(msg)
      setLog((prev) => [...prev, `✗ ${msg}`, '---'])
      return null
    } finally {
      setBusy(false)
    }
  }

  async function copyPubKey() {
    if (!githubKey?.publicKey) return
    const ok = await copyText(githubKey.publicKey)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  async function saveMysqlPassword(password: string) {
    const next = { ...creds, mysqlRootPassword: password }
    await callApi(window.doApi.server.saveCreds(next))
    onCredsUpdated(next)
    onMessage('MySQL root parolası Kimlik bilgilerine kaydedildi')
  }

  if (loading && !versions) {
    return <Spinner label="Sunucu durumu okunuyor…" />
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-semibold">Temel kurulum</h2>
            <p className="mt-1 text-sm text-white/55">
              Yeni droplet’i October için hazırlar: Apache,{' '}
              <strong className="text-white/80">PHP 8.2</strong> (ondrej PPA;
              sample composer ≥8.2 ister), MariaDB, Composer, GitHub SSH key,{' '}
              <code className="text-white/80">/var/www/sample</code> (
              git@github.com:taylankoca/sample.git ).
            </p>
          </div>
          <button
            type="button"
            className="btn-ghost"
            disabled={busy}
            onClick={() => void refresh()}
          >
            Durumu yenile
          </button>
        </div>

        {versions?.ready ? (
          <div className="rounded border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-200">
            Sunucu hazır — Siteler / October kur sekmelerine geçebilirsiniz.
          </div>
        ) : (
          <div className="rounded border border-amber-500/30 bg-amber-950/20 px-3 py-2 text-sm text-amber-100/90">
            {(versions?.notes || ['Eksik adımlar var']).join(' · ')}
          </div>
        )}
      </div>

      {/* 1 Sürümler */}
      <div className="card space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-white/50">
          1 · Sürümler
        </h3>
        <p className="text-xs text-white/40">
          Sunucuda: <code>apache2 -v</code>, <code>php -v</code>,{' '}
          <code>mysql -V</code>
        </p>
        {versions ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <VerRow
              label="Apache"
              present={versions.apache.present}
              version={versions.apache.version}
            />
            <VerRow
              label="PHP"
              present={versions.php.present}
              version={versions.php.version}
            />
            <VerRow
              label="MySQL / MariaDB"
              present={versions.mysql.present}
              version={versions.mysql.version}
            />
            <VerRow
              label="git"
              present={versions.git.present}
              version={versions.git.version}
            />
            <VerRow
              label="Composer"
              present={versions.composer.present}
              version={versions.composer.version}
            />
            <VerRow
              label="/var/www/sample"
              present={versions.sample.present && versions.sample.hasArtisan}
              version={
                versions.sample.hasArtisan
                  ? `${versions.sample.path} (artisan OK)`
                  : versions.sample.present
                    ? `${versions.sample.path} (artisan yok)`
                    : 'yok'
              }
            />
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-ghost"
            disabled={busy}
            onClick={() =>
              void run('Sürüm tarama', () =>
                window.doApi.server.bootstrapDetect(dropletId),
              )
            }
          >
            Yeniden tara
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() =>
              void run('Yığın kurulumu', () =>
                window.doApi.server.bootstrapInstallStack(dropletId),
              )
            }
          >
            Apache + PHP 8.2 + MariaDB + git kur
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() =>
              void run('Composer kurulumu', () =>
                window.doApi.server.bootstrapInstallComposer(dropletId),
              )
            }
          >
            Composer kur
          </button>
        </div>
      </div>

      {/* 2 SSH Key */}
      <div className="card space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-white/50">
          2 · GitHub SSH key
        </h3>
        <p className="text-sm text-white/55">
          Sunucuda ed25519 key üretilir. Public key’i GitHub’a ekleyin:
        </p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-white/60">
          <li>
            Repo deploy key (önerilen):{' '}
            <a
              className="text-sky-300 hover:underline"
              href="https://github.com/taylankoca/sample/settings/keys"
              target="_blank"
              rel="noreferrer"
            >
              taylankoca/sample → Settings → Deploy keys
            </a>{' '}
            → Add deploy key (Allow write gerekmez)
          </li>
          <li>
            veya hesap SSH key:{' '}
            <a
              className="text-sky-300 hover:underline"
              href="https://github.com/settings/keys"
              target="_blank"
              rel="noreferrer"
            >
              github.com/settings/keys
            </a>
          </li>
        </ol>

        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() =>
            void run('SSH key', () =>
              window.doApi.server.bootstrapEnsureKey(dropletId),
            )
          }
        >
          SSH key oluştur / göster
        </button>

        {githubKey && (
          <div className="space-y-2 rounded border border-white/10 bg-do-navy/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-white/45">
                {githubKey.fingerprint || githubKey.publicKeyPath}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn-ghost !py-1 text-xs"
                  onClick={() => void copyPubKey()}
                >
                  {copied ? 'Kopyalandı' : 'Public key kopyala'}
                </button>
                <button
                  type="button"
                  className="btn-ghost !py-1 text-xs"
                  disabled={busy}
                  onClick={() =>
                    void run('GitHub test', () =>
                      window.doApi.server.bootstrapTestGithub(dropletId),
                    )
                  }
                >
                  GitHub bağlantısını test et
                </button>
              </div>
            </div>
            <textarea
              className="input min-h-[88px] font-mono text-xs"
              readOnly
              value={githubKey.publicKey}
            />
            <div
              className={`text-sm ${githubKey.githubSshOk ? 'text-emerald-300' : 'text-amber-300'}`}
            >
              {githubKey.githubSshOk
                ? 'GitHub SSH doğrulandı — sample clone edilebilir'
                : 'Key henüz GitHub’da değil veya erişim yok — ekleyip test edin'}
            </div>
          </div>
        )}
      </div>

      {/* 3 Sample */}
      <div className="card space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-white/50">
          3 · October sample
        </h3>
        <p className="text-sm text-white/55">
          <code className="text-white/80">git@github.com:taylankoca/sample.git</code>{' '}
          → <code className="text-white/80">/var/www/sample</code>
        </p>
        <button
          type="button"
          className="btn-primary"
          disabled={busy || (githubKey != null && !githubKey.githubSshOk)}
          onClick={() =>
            void run('Sample clone', () =>
              window.doApi.server.bootstrapCloneSample(dropletId),
            )
          }
        >
          Sample’ı indir / güncelle
        </button>
        {githubKey && !githubKey.githubSshOk && (
          <p className="text-xs text-amber-300/90">
            Önce GitHub’a public key ekleyip test edin.
          </p>
        )}
      </div>

      {/* 4 MySQL root */}
      <div className="card space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-white/50">
          4 · MySQL root parola
        </h3>
        <p className="text-sm text-white/55">
          Taze MariaDB’de root genelde socket ile girer; uygulama parola ister.
          Bu adım parola üretir/ayarlar ve Kimlik’e kaydeder.
        </p>
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => {
            void (async () => {
              const r = await run('MySQL root', () =>
                window.doApi.server.bootstrapMysqlRoot(dropletId),
              )
              if (r?.mysqlRootPassword) {
                try {
                  await saveMysqlPassword(r.mysqlRootPassword)
                  setLog((prev) => [
                    ...prev,
                    `MySQL root parola kaydedildi (${r.mysqlRootPassword!.length} karakter)`,
                    '---',
                  ])
                } catch (e) {
                  onError(
                    e instanceof Error
                      ? e.message
                      : 'Parola üretildi ama kaydedilemedi',
                  )
                }
              }
            })()
          }}
        >
          MySQL root parola ayarla + kaydet
        </button>
        {creds.mysqlRootPassword ? (
          <p className="font-mono text-xs text-white/50">
            Kayıtlı parola: {creds.mysqlRootPassword.slice(0, 4)}…
            {creds.mysqlRootPassword.slice(-2)} (
            {creds.mysqlRootPassword.length} karakter)
          </p>
        ) : (
          <p className="text-xs text-amber-300">Kimlik’te MySQL root yok</p>
        )}
      </div>

      {log.length > 0 && (
        <div className="card">
          <h3 className="mb-2 text-sm font-semibold text-white/50">Log</h3>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap font-mono text-xs text-white/65">
            {log.join('\n')}
          </pre>
        </div>
      )}
    </div>
  )
}
