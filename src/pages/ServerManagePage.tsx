import { FormEvent, useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ErrorBanner, PageHeader, Spinner } from '../components/ui'
import { callApi, publicIp } from '../lib/utils'
import type {
  ManagedSite,
  OctoberInstallResult,
  ServerCredentials,
  SiteHealthReport,
  SiteSecretRecord,
} from '@shared/types'
import { domainToSlug, domainToThemeCode } from '@shared/types'
import { BootstrapWizard } from './BootstrapWizard'

type Tab = 'bootstrap' | 'sites' | 'create' | 'creds' | 'export' | 'advanced'

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function buildSiteInstallBlock(opts: {
  dropletId: number
  dropletName: string
  hostHint: string
  creds: ServerCredentials
  site: ManagedSite
  secrets: Partial<SiteSecretRecord> | null
}): string {
  const { dropletId, dropletName, hostHint, creds, site, secrets } = opts
  const slug = domainToSlug(site.domain)
  const theme = domainToThemeCode(site.domain)
  const folder = site.siteRoot || `/var/www/${slug}`
  const lines: string[] = [
    `# October kurulum — ${site.domain}`,
    `# Cursor teması geliştirmek için bu bloğu olduğu gibi yapıştırın`,
    '',
    `## Droplet`,
    `Name: ${dropletName || creds.label || dropletId}`,
    `Droplet ID: ${dropletId}`,
    `Public IP (DO): ${hostHint || '—'}`,
    '',
    `## SSH`,
    `Host: ${creds.host}`,
    `Port: ${creds.port || 22}`,
    `User: ${creds.sshUser || 'root'}`,
    `Password: ${creds.sshPassword || '—'}`,
    '',
    `## MySQL root`,
    `Host: localhost (SSH üzerinden)`,
    `User: root`,
    `Password: ${creds.mysqlRootPassword || '—'}`,
    '',
    `## Site / October`,
    `Domain: ${site.domain}`,
    `URL: https://${site.domain}`,
    `Folder: ${folder}`,
    `DocumentRoot: ${site.documentRoot || folder}`,
    `Theme code: ${theme}`,
    `Theme path: ${folder}/themes/${theme}`,
    `Apache conf: ${site.confAvailablePath || site.confPath || '—'}`,
    `SSL/Let's Encrypt: ${site.letsEncrypt.present ? 'yes' : 'no'}`,
    `DB_DATABASE: ${secrets?.database || site.env?.DB_DATABASE || slug}`,
    `DB_USERNAME: ${secrets?.dbUser || site.env?.DB_USERNAME || `${slug}_user`}`,
    `DB_PASSWORD: ${secrets?.dbPassword || site.env?.DB_PASSWORD || '—'}`,
    `October admin user: ${secrets?.adminUsername || 'admin'}`,
    `October admin password: ${secrets?.adminPassword || '—(kayıt yok; sunucuda .doctl-install.json bakın)'}`,
    `Backend: https://${site.domain}/backend`,
    '',
    `## Notlar`,
    `- Klasör slug: noktalar alt çizgi (dev2.alter.com.tr → /var/www/dev2_alter_com_tr)`,
    `- Tema kodu: noktalar tire + -theme (dev2-alter-com-tr-theme)`,
    `- themes ve storage: chmod 777; site kökü: 775 www-data`,
    '',
  ]
  return lines.join('\n')
}

export function ServerManagePage() {
  const { id } = useParams()
  const dropletId = Number(id)
  const [tab, setTab] = useState<Tab>('sites')
  const [dropletName, setDropletName] = useState('')
  const [hostHint, setHostHint] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [hasCreds, setHasCreds] = useState(false)

  const [creds, setCreds] = useState<ServerCredentials>({
    dropletId,
    label: '',
    host: '',
    port: 22,
    sshUser: 'root',
    sshPassword: '',
    mysqlRootPassword: '',
    updatedAt: '',
  })

  const [sites, setSites] = useState<ManagedSite[]>([])
  const [sitesLoading, setSitesLoading] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      setLoading(true)
      try {
        const [d, saved] = await Promise.all([
          callApi(window.doApi.droplets.get(dropletId)),
          callApi(window.doApi.server.getCreds(dropletId)),
        ])
        const droplet = d as {
          name: string
          networks: { v4: { ip_address: string; type: string }[] }
        }
        setDropletName(droplet.name)
        const ip = publicIp(droplet)
        setHostHint(ip === '—' ? '' : ip)
        if (saved) {
          setCreds(saved as ServerCredentials)
          setHasCreds(!!(saved as ServerCredentials).sshPassword)
          setTab('sites')
        } else {
          setCreds((c) => ({
            ...c,
            dropletId,
            label: droplet.name,
            host: ip === '—' ? '' : ip,
          }))
          setHasCreds(false)
          setTab('creds')
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Yükleme hatası')
      } finally {
        setLoading(false)
      }
    })()
  }, [dropletId])

  const loadSites = useCallback(async () => {
    if (!hasCreds) return
    setSitesLoading(true)
    setError(null)
    try {
      const list = (await callApi(
        window.doApi.server.sitesList(dropletId),
      )) as ManagedSite[]
      setSites(list)
      setSelectedId((prev) => {
        if (prev && list.some((s) => s.id === prev)) return prev
        return list[0]?.id || null
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Siteler yüklenemedi')
    } finally {
      setSitesLoading(false)
    }
  }, [dropletId, hasCreds])

  useEffect(() => {
    if (hasCreds && (tab === 'sites' || tab === 'export')) void loadSites()
  }, [hasCreds, tab, loadSites])

  async function saveCreds(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const saved = (await callApi(
        window.doApi.server.saveCreds({
          ...creds,
          dropletId,
          host: creds.host.trim(),
          sshUser: creds.sshUser.trim() || 'root',
        }),
      )) as ServerCredentials
      setCreds(saved)
      setHasCreds(!!saved.sshPassword)
      await callApi(window.doApi.server.test(dropletId))
      setMessage(
        'Kimlik kaydedildi, SSH OK. Temel kurulum ile sunucuyu hazırlayabilirsiniz.',
      )
      setTab('bootstrap')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kayıt/test başarısız')
    } finally {
      setBusy(false)
    }
  }

  const selected = sites.find((s) => s.id === selectedId) || null

  if (loading) return <Spinner label="Sunucu bilgileri yükleniyor…" />

  const tabs: { id: Tab; label: string }[] = [
    { id: 'bootstrap', label: 'Temel kurulum' },
    { id: 'sites', label: 'Siteler' },
    { id: 'create', label: 'October kur' },
    { id: 'creds', label: 'Kimlik' },
    { id: 'export', label: 'Kopyala' },
    { id: 'advanced', label: 'Gelişmiş' },
  ]

  return (
    <div>
      <PageHeader
        title={dropletName || `Droplet #${dropletId}`}
        subtitle="Adres = Apache conf + klasör + MySQL + Let's Encrypt"
        actions={
          <Link to={`/droplets/${dropletId}`} className="btn-ghost">
            Droplet detay
          </Link>
        }
      />

      {error && <ErrorBanner message={error} />}
      {message && (
        <div className="mb-4 whitespace-pre-wrap rounded-md border border-emerald-500/30 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-200">
          {message}
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-1 border-b border-white/10 pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            disabled={t.id !== 'creds' && !hasCreds}
            className={`rounded-md px-3 py-1.5 text-sm disabled:opacity-40 ${
              tab === t.id
                ? 'bg-do-blue/30 text-white'
                : 'text-white/60 hover:bg-white/5'
            }`}
            onClick={() => {
              setTab(t.id)
              setError(null)
              setMessage(null)
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'creds' && (
        <form onSubmit={saveCreds} className="card max-w-xl space-y-3">
          <p className="text-sm text-white/55">
            Bir kez SSH root + MySQL root girin. Yeni droplet’te önce{' '}
            <strong className="text-white/80">Temel kurulum</strong> ile yığın +
            sample hazırlayın.
          </p>
          <div>
            <label className="label">Etiket</label>
            <input
              className="input"
              value={creds.label}
              onChange={(e) => setCreds({ ...creds, label: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="label">
                Host / IP {hostHint ? `(${hostHint})` : ''}
              </label>
              <input
                className="input font-mono"
                required
                value={creds.host}
                onChange={(e) => setCreds({ ...creds, host: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Port</label>
              <input
                className="input"
                type="number"
                value={creds.port}
                onChange={(e) =>
                  setCreds({ ...creds, port: Number(e.target.value) || 22 })
                }
              />
            </div>
          </div>
          <div>
            <label className="label">SSH kullanıcı</label>
            <input
              className="input"
              value={creds.sshUser}
              onChange={(e) => setCreds({ ...creds, sshUser: e.target.value })}
            />
          </div>
          <div>
            <label className="label">SSH şifre</label>
            <input
              className="input font-mono"
              type="password"
              autoComplete="off"
              value={creds.sshPassword}
              onChange={(e) =>
                setCreds({ ...creds, sshPassword: e.target.value })
              }
            />
          </div>
          <div>
            <label className="label">MySQL root şifre</label>
            <input
              className="input font-mono"
              type="password"
              autoComplete="off"
              value={creds.mysqlRootPassword}
              onChange={(e) =>
                setCreds({ ...creds, mysqlRootPassword: e.target.value })
              }
            />
          </div>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Kaydediliyor…' : 'Kaydet ve bağlan'}
          </button>
        </form>
      )}

      {tab === 'bootstrap' && (
        <BootstrapWizard
          dropletId={dropletId}
          creds={creds}
          onError={setError}
          onMessage={setMessage}
          onCredsUpdated={(c) => {
            setCreds(c)
            setHasCreds(!!c.sshPassword)
          }}
          busy={busy}
          setBusy={setBusy}
        />
      )}

      {tab === 'sites' && (
        <SitesPanel
          dropletId={dropletId}
          dropletName={dropletName}
          hostHint={hostHint}
          creds={creds}
          sites={sites}
          loading={sitesLoading}
          selected={selected}
          onSelect={setSelectedId}
          onRefresh={() => void loadSites()}
          onError={setError}
          onMessage={setMessage}
          busy={busy}
          setBusy={setBusy}
        />
      )}

      {tab === 'create' && (
        <OctoberInstallWizard
          dropletId={dropletId}
          busy={busy}
          setBusy={setBusy}
          onError={setError}
          onMessage={setMessage}
          onCreated={() => {
            setTab('sites')
            void loadSites()
          }}
        />
      )}

      {tab === 'export' && (
        <CredentialsExportPanel
          dropletId={dropletId}
          dropletName={dropletName}
          hostHint={hostHint}
          creds={creds}
          sites={sites}
          onError={setError}
          onLoadSites={() => void loadSites()}
        />
      )}

      {tab === 'advanced' && (
        <div className="card space-y-3 text-sm text-white/60">
          <p>
            Klasör gezmek yerine <strong className="text-white">Siteler</strong>{' '}
            sekmesini kullanın. Her adres için conf, .env, MySQL ve LE orada.
          </p>
          <p>
            Certbot bazen bir sitenin SSL conf’una başka sitenin sertifika
            yolunu yazabilir (ör. gis → /live/dev1/…). Bu Apache configtest’i
            bozar. Aşağıdaki düğme tüm *-le-ssl.conf dosyalarını denetler.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => void loadSites()}
            >
              Siteleri yeniden tara
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => {
                void (async () => {
                  setBusy(true)
                  setError(null)
                  try {
                    const log = (await callApi(
                      window.doApi.server.apacheFixSsl(dropletId),
                    )) as string[]
                    setMessage(log.join('\n'))
                    void loadSites()
                  } catch (e) {
                    setError(
                      e instanceof Error ? e.message : 'SSL denetim başarısız',
                    )
                  } finally {
                    setBusy(false)
                  }
                })()
              }}
            >
              SSL conf’ları denetle / düzelt
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function SitesPanel({
  dropletId,
  dropletName,
  hostHint,
  creds,
  sites,
  loading,
  selected,
  onSelect,
  onRefresh,
  onError,
  onMessage,
  busy,
  setBusy,
}: {
  dropletId: number
  dropletName: string
  hostHint: string
  creds: ServerCredentials
  sites: ManagedSite[]
  loading: boolean
  selected: ManagedSite | null
  onSelect: (id: string) => void
  onRefresh: () => void
  onError: (m: string | null) => void
  onMessage: (m: string | null) => void
  busy: boolean
  setBusy: (b: boolean) => void
}) {
  const [confText, setConfText] = useState('')
  const [envText, setEnvText] = useState('')
  const [leEmail, setLeEmail] = useState('')
  const [panel, setPanel] = useState<'overview' | 'conf' | 'env' | 'health'>(
    'overview',
  )
  const [health, setHealth] = useState<SiteHealthReport | null>(null)
  const [secrets, setSecrets] = useState<Partial<SiteSecretRecord> | null>(null)
  const [siteCopied, setSiteCopied] = useState(false)
  const [quickDomain, setQuickDomain] = useState('')

  async function installByDomain(rawDomain: string) {
    const domain = rawDomain.trim().toLowerCase()
    if (!domain) {
      onError('Domain girin (ör. dev4.alter.com.tr)')
      return
    }
    if (
      !window.confirm(
        `${domain} için kurulum / yeniden kurulum başlasın mı?\n\n• Klasör yoksa sample'dan kopyalanır\n• Varsa eksikler tamamlanır (plugins/themes/storage korunur)\n• Apache + MySQL + .env + tema + admin\n• DNS A kaydı bu droplet IP’sine bakmalı`,
      )
    ) {
      return
    }
    setBusy(true)
    onError(null)
    try {
      const r = (await callApi(
        window.doApi.server.octoberEnsure(dropletId, {
          domain,
          skipCertbot: false,
        }),
      )) as OctoberInstallResult
      setSecrets({
        adminUsername: r.adminUsername,
        adminPassword: r.adminPassword,
        dbUser: r.dbUser,
        dbPassword: r.dbPassword,
        database: r.database,
      })
      setHealth(r.health)
      setPanel('health')
      onMessage(
        [
          ...r.log,
          '',
          `Admin: ${r.adminUsername} / ${r.adminPassword}`,
          `MySQL: ${r.dbUser} / ${r.dbPassword}`,
        ].join('\n'),
      )
      setQuickDomain('')
      onRefresh()
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Kurulum başarısız')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!selected) {
      setConfText('')
      setEnvText('')
      return
    }
    setConfText(selected.confSnippet || '')
    setLeEmail(`admin@${selected.domain}`)
    setHealth(null)
    setSecrets(null)
    setSiteCopied(false)
    void (async () => {
      try {
        const sec = await callApi(
          window.doApi.server.octoberSecrets(dropletId, selected.domain),
        )
        setSecrets(sec as Partial<SiteSecretRecord>)
      } catch {
        setSecrets(null)
      }
      if (selected.confAvailablePath || selected.confPath) {
        try {
          const path = selected.confAvailablePath || selected.confPath
          if (path) {
            const t = await callApi(
              window.doApi.server.readFile(dropletId, path),
            )
            setConfText(t as string)
          }
        } catch {
          setConfText(selected.confSnippet || '')
        }
      }
      if (selected.env?.envPath) {
        try {
          const t = await callApi(
            window.doApi.server.readFile(dropletId, selected.env.envPath),
          )
          setEnvText(t as string)
        } catch {
          setEnvText('')
        }
      } else {
        setEnvText('')
      }
    })()
  }, [selected, dropletId])

  async function runEnsure() {
    if (!selected) return
    if (
      !window.confirm(
        `${selected.domain} için eksik kurulumu tamamla?\n\n• October yoksa: sample'dan baştan kopyala\n• October varsa: plugins/themes/storage kenara al → kurulum → geri koy\n• Tema: {tire-slug}-theme oluştur + theme:use\n• chmod 775 + www-data; themes/storage 777\n• MySQL + .env + october:up`,
      )
    ) {
      return
    }
    setBusy(true)
    onError(null)
    try {
      const r = (await callApi(
        window.doApi.server.octoberEnsure(dropletId, {
          domain: selected.domain,
          aliases: selected.aliases,
          skipCertbot: selected.letsEncrypt.present,
        }),
      )) as OctoberInstallResult
      setSecrets({
        adminUsername: r.adminUsername,
        adminPassword: r.adminPassword,
        dbUser: r.dbUser,
        dbPassword: r.dbPassword,
        database: r.database,
      })
      setHealth(r.health)
      setPanel('health')
      onMessage(
        [
          ...r.log,
          '',
          `Admin: ${r.adminUsername} / ${r.adminPassword}`,
          `MySQL: ${r.dbUser} / ${r.dbPassword}`,
        ].join('\n'),
      )
      onRefresh()
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Kurulum tamamlanamadı')
    } finally {
      setBusy(false)
    }
  }

  async function runHealth() {
    if (!selected) return
    setBusy(true)
    onError(null)
    try {
      const report = (await callApi(
        window.doApi.server.octoberHealth(dropletId, selected.domain),
      )) as SiteHealthReport
      setHealth(report)
      setPanel('health')
      onMessage(
        `Kontrol: ${report.okCount}/${report.total} adım OK`,
      )
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Kontrol başarısız')
    } finally {
      setBusy(false)
    }
  }

  async function copySiteInstall() {
    if (!selected) return
    onError(null)
    let sec = secrets
    if (!sec) {
      try {
        sec = (await callApi(
          window.doApi.server.octoberSecrets(dropletId, selected.domain),
        )) as Partial<SiteSecretRecord>
        setSecrets(sec)
      } catch {
        sec = null
      }
    }
    const text = buildSiteInstallBlock({
      dropletId,
      dropletName,
      hostHint,
      creds,
      site: selected,
      secrets: sec,
    })
    const ok = await copyText(text)
    if (ok) {
      setSiteCopied(true)
      onMessage(`${selected.domain} kurulum bilgileri panoya kopyalandı`)
      setTimeout(() => setSiteCopied(false), 2000)
    } else {
      onError('Panoya kopyalanamadı')
    }
  }

  async function saveConf() {
    if (!selected) return
    const path = selected.confAvailablePath || selected.confPath
    if (!path) {
      onError('Conf yolu yok (orphan site)')
      return
    }
    setBusy(true)
    onError(null)
    try {
      await callApi(
        window.doApi.server.sitesUpdateConf(dropletId, path, confText),
      )
      onMessage('Apache conf kaydedildi + reload')
      onRefresh()
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Conf kaydı başarısız')
    } finally {
      setBusy(false)
    }
  }

  async function saveEnv() {
    if (!selected?.env?.envPath) {
      onError('.env yolu yok')
      return
    }
    setBusy(true)
    onError(null)
    try {
      await callApi(
        window.doApi.server.sitesUpdateEnv(
          dropletId,
          selected.env.envPath,
          envText,
        ),
      )
      onMessage('.env kaydedildi')
      onRefresh()
    } catch (e) {
      onError(e instanceof Error ? e.message : '.env kaydı başarısız')
    } finally {
      setBusy(false)
    }
  }

  async function runCertbot() {
    if (!selected) return
    setBusy(true)
    onError(null)
    try {
      const out = await callApi(
        window.doApi.server.sitesLetsEncrypt(
          dropletId,
          selected.domain,
          leEmail || `admin@${selected.domain}`,
          selected.aliases,
        ),
      )
      onMessage(String(out))
      onRefresh()
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Certbot başarısız')
    } finally {
      setBusy(false)
    }
  }

  async function removeSite() {
    if (!selected || !selected.confPath) return
    if (
      !window.confirm(
        `${selected.domain} sitesi apache’den kaldırılacak.\nMySQL ve dosyalar için ayrıca sorulacak.`,
      )
    ) {
      return
    }
    const dropDb = selected.env?.DB_DATABASE
    const dropUser = selected.env?.DB_USERNAME
    const removeFiles = window.confirm(
      'Site klasörünü de silmek ister misiniz? (/var/www/...)',
    )
    const dropMysql =
      dropDb || dropUser
        ? window.confirm(
            `MySQL DB/user silinsin mi?\nDB: ${dropDb || '—'}\nUser: ${dropUser || '—'}`,
          )
        : false

    setBusy(true)
    onError(null)
    try {
      const confName = selected.id.includes(':')
        ? ''
        : selected.id.endsWith('.conf')
          ? selected.id
          : `${selected.domain}.conf`
      if (!confName) {
        onError('Bu orphan kurulum; sadece dosya/mysql elle yönetin.')
        return
      }
      const log = await callApi(
        window.doApi.server.sitesDelete(dropletId, {
          confName,
          siteRoot: selected.siteRoot,
          removeFiles,
          dropMysqlDb: dropMysql ? dropDb : undefined,
          dropMysqlUser: dropMysql ? dropUser : undefined,
          mysqlHost: selected.env?.DB_HOST || 'localhost',
        }),
      )
      onMessage((log as string[]).join('\n'))
      onRefresh()
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Silme başarısız')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <div className="card !p-2">
        <div className="mb-2 flex items-center justify-between px-2 pt-1">
          <span className="text-xs uppercase text-white/45">Adresler</span>
          <button
            type="button"
            className="text-xs text-sky-300"
            onClick={onRefresh}
          >
            Tara
          </button>
        </div>
        <form
          className="mb-2 space-y-1.5 border-b border-white/10 px-2 pb-3"
          onSubmit={(e) => {
            e.preventDefault()
            void installByDomain(quickDomain)
          }}
        >
          <label className="text-[10px] uppercase tracking-wide text-white/40">
            Domain yaz → kur / yeniden kur
          </label>
          <input
            className="input !py-1.5 text-sm"
            placeholder="dev4.alter.com.tr"
            value={quickDomain}
            disabled={busy}
            onChange={(e) => setQuickDomain(e.target.value)}
          />
          <button
            type="submit"
            className="btn-primary w-full !py-1.5 text-xs"
            disabled={busy || !quickDomain.trim()}
          >
            {busy ? 'Kuruluyor…' : 'Kurulumu başlat'}
          </button>
        </form>
        {loading ? (
          <Spinner />
        ) : sites.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-white/40">
            Listede site yok. Yukarıya domain yazıp kurun.
          </p>
        ) : (
          <ul className="max-h-[560px] space-y-0.5 overflow-auto">
            {sites.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onSelect(s.id)}
                  className={`w-full rounded-md px-3 py-2 text-left text-sm ${
                    selected?.id === s.id
                      ? 'bg-do-blue/25 text-white'
                      : 'text-white/75 hover:bg-white/5'
                  }`}
                >
                  <div className="truncate font-medium">{s.domain}</div>
                  <div className="mt-0.5 flex flex-wrap gap-1 text-[10px] text-white/40">
                    {s.enabled ? (
                      <span className="text-emerald-400">enabled</span>
                    ) : (
                      <span className="text-amber-400">orphan</span>
                    )}
                    {s.letsEncrypt.present && (
                      <span className="text-sky-300">LE</span>
                    )}
                    {/-le-ssl\.conf$/i.test(s.id) &&
                      !sites.some(
                        (x) =>
                          x.domain === s.domain && !/-le-ssl\.conf$/i.test(x.id),
                      ) && (
                      <span className="text-amber-300">ssl-kalıntı</span>
                    )}
                    {s.octoberDetected && <span>October</span>}
                    {s.env?.DB_DATABASE && <span>DB</span>}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        {!selected ? (
          <div className="card py-16 text-center text-sm text-white/40">
            Soldan bir adres seçin
          </div>
        ) : (
          <div className="space-y-4">
            <div className="card">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold">{selected.domain}</h2>
                  {selected.aliases.length > 0 && (
                    <p className="text-xs text-white/45">
                      Alias: {selected.aliases.join(', ')}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={`btn-ghost !py-1.5 text-xs ${panel === 'overview' ? '!bg-white/10' : ''}`}
                    onClick={() => setPanel('overview')}
                  >
                    Özet
                  </button>
                  <button
                    type="button"
                    className={`btn-ghost !py-1.5 text-xs ${panel === 'health' ? '!bg-white/10' : ''}`}
                    onClick={() => {
                      setPanel('health')
                      if (!health) void runHealth()
                    }}
                  >
                    Kontrol
                  </button>
                  <button
                    type="button"
                    className={`btn-ghost !py-1.5 text-xs ${panel === 'conf' ? '!bg-white/10' : ''}`}
                    onClick={() => setPanel('conf')}
                  >
                    Apache conf
                  </button>
                  <button
                    type="button"
                    className={`btn-ghost !py-1.5 text-xs ${panel === 'env' ? '!bg-white/10' : ''}`}
                    onClick={() => setPanel('env')}
                  >
                    .env
                  </button>
                </div>
              </div>

              {panel === 'overview' && (
                <div className="mt-4 space-y-4">
                  <div className="grid gap-3 text-sm sm:grid-cols-2">
                    <Info
                      label="Slug / klasör"
                      value={domainToSlug(selected.domain)}
                    />
                    <Info
                      label="DocumentRoot"
                      value={selected.documentRoot || '—'}
                    />
                    <Info label="Site root" value={selected.siteRoot || '—'} />
                    <Info
                      label="Conf"
                      value={
                        selected.confAvailablePath || selected.confPath || '—'
                      }
                    />
                    <Info
                      label="Let's Encrypt"
                      value={
                        selected.letsEncrypt.present
                          ? `Var${selected.letsEncrypt.expiry ? ` · ${selected.letsEncrypt.expiry}` : ''}`
                          : 'Yok'
                      }
                    />
                    <Info
                      label="MySQL DB"
                      value={selected.env?.DB_DATABASE || '—'}
                    />
                    <Info
                      label="MySQL user"
                      value={selected.env?.DB_USERNAME || '—'}
                    />
                    <Info
                      label="MySQL pass (.env)"
                      value={selected.env?.DB_PASSWORD || '—'}
                    />
                  </div>

                  {(secrets?.adminPassword || secrets?.dbPassword) && (
                    <div className="rounded border border-do-teal/40 bg-do-teal/10 p-3 text-sm">
                      <div className="text-xs uppercase text-do-teal">
                        Kurulum sırları (saklanan)
                      </div>
                      <div className="mt-2 grid gap-2 font-mono text-xs sm:grid-cols-2">
                        <div>
                          Admin:{' '}
                          {secrets.adminUsername || 'admin'} /{' '}
                          {secrets.adminPassword || '—'}
                        </div>
                        <div>
                          DB user: {secrets.dbUser || '—'} /{' '}
                          {secrets.dbPassword || '—'}
                        </div>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    className="btn-primary"
                    disabled={busy}
                    onClick={() => void runEnsure()}
                  >
                    Kurulumu yap / tamamla
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={busy}
                    onClick={() => void copySiteInstall()}
                  >
                    {siteCopied ? 'Kopyalandı' : 'Bu kurulumu kopyala'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={busy}
                    onClick={() => void runHealth()}
                  >
                    Tüm adımları kontrol et
                  </button>
                </div>
              )}

              {panel === 'health' && (
                <div className="mt-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-sm text-white/60">
                      {health
                        ? `${health.okCount}/${health.total} OK`
                        : 'Henüz çalıştırılmadı'}
                    </div>
                    <button
                      type="button"
                      className="btn-ghost !py-1.5 text-xs"
                      disabled={busy}
                      onClick={() => void runHealth()}
                    >
                      Yeniden kontrol
                    </button>
                  </div>
                  {health ? (
                    <ul className="space-y-1">
                      {health.checks.map((c) => (
                        <li
                          key={c.id}
                          className={`flex items-start justify-between gap-3 rounded border px-3 py-2 text-sm ${
                            c.ok
                              ? 'border-emerald-500/30 bg-emerald-950/30'
                              : 'border-red-500/30 bg-red-950/30'
                          }`}
                        >
                          <div>
                            <div className="font-medium">
                              {c.ok ? '✓' : '✗'} {c.label}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-white/55">
                              {c.detail}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-white/45">
                      Kontrol butonuna basın — Apache, klasör, SSL, MySQL, .env,
                      october tabloları, HTTP/HTTPS test edilir.
                    </p>
                  )}
                </div>
              )}

              {panel === 'conf' && (
                <div className="mt-4 space-y-3">
                  <textarea
                    className="input min-h-[320px] font-mono text-xs"
                    value={confText}
                    onChange={(e) => setConfText(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={busy}
                    onClick={() => void saveConf()}
                  >
                    Conf kaydet + apache reload
                  </button>
                </div>
              )}

              {panel === 'env' && (
                <div className="mt-4 space-y-3">
                  {selected.env?.envPath ? (
                    <>
                      <div className="font-mono text-xs text-white/45">
                        {selected.env.envPath}
                      </div>
                      <textarea
                        className="input min-h-[280px] font-mono text-xs"
                        value={envText}
                        onChange={(e) => setEnvText(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={busy}
                        onClick={() => void saveEnv()}
                      >
                        .env kaydet
                      </button>
                    </>
                  ) : (
                    <p className="text-sm text-white/45">
                      Bu site için .env bulunamadı.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="card space-y-3">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-white/50">
                Let&apos;s Encrypt
              </h3>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[200px] flex-1">
                  <label className="label">E-posta</label>
                  <input
                    className="input"
                    value={leEmail}
                    onChange={(e) => setLeEmail(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy}
                  onClick={() => void runCertbot()}
                >
                  Certbot çalıştır
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-danger"
                disabled={busy || !selected.enabled}
                onClick={() => void removeSite()}
              >
                Siteyi kaldır
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-white/10 bg-do-navy/40 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-white/40">
        {label}
      </div>
      <div className="mt-1 break-all font-mono text-xs text-white/85">
        {value}
      </div>
    </div>
  )
}

function OctoberInstallWizard({
  dropletId,
  busy,
  setBusy,
  onError,
  onMessage,
  onCreated,
}: {
  dropletId: number
  busy: boolean
  setBusy: (b: boolean) => void
  onError: (m: string | null) => void
  onMessage: (m: string | null) => void
  onCreated: () => void
}) {
  const [domain, setDomain] = useState('')
  const [aliases, setAliases] = useState('')
  const [email, setEmail] = useState('')
  const [skipCertbot, setSkipCertbot] = useState(false)
  const [result, setResult] = useState<OctoberInstallResult | null>(null)

  const slug = domain.trim() ? domainToSlug(domain) : ''
  const preview = slug
    ? {
        folder: `/var/www/${slug}`,
        db: slug,
        user: `${slug}_user`,
      }
    : null

  useEffect(() => {
    const d = domain.trim().toLowerCase()
    if (d && !email) setEmail(`admin@${d}`)
  }, [domain, email])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (
      !window.confirm(
        `${domain} için October kurulumu başlayacak.\n\nÖnkoşul: DNS A kaydı bu droplet IP’sine bakmalı.\nŞablon: /var/www/sample\n\nDevam?`,
      )
    ) {
      return
    }
    setBusy(true)
    onError(null)
    setResult(null)
    onMessage(null)
    try {
      const r = (await callApi(
        window.doApi.server.octoberEnsure(dropletId, {
          domain: domain.trim().toLowerCase(),
          aliases: aliases
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean),
          certbotEmail: email || undefined,
          skipCertbot,
        }),
      )) as OctoberInstallResult
      setResult(r)
      onMessage(
        [
          ...r.log,
          '',
          '=== KİMLİK BİLGİLERİ ===',
          `Admin: ${r.adminUsername} / ${r.adminPassword}`,
          `MySQL: ${r.dbUser} / ${r.dbPassword}`,
          `DB: ${r.database}`,
          `Klasör: ${r.siteRoot}`,
          `Sağlık: ${r.health.okCount}/${r.health.total}`,
        ].join('\n'),
      )
    } catch (err) {
      onError(err instanceof Error ? err.message : 'October kurulum başarısız')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={onSubmit} className="card max-w-2xl space-y-4">
        <p className="text-sm text-white/55">
          DNS’i droplet’e yönlendirdikten sonra domain yazıp kurun (veya
          Siteler sekmesinden). Eksik / kaldırılmış site için de aynı form
          yeniden kurulum yapar.
        </p>
        <div>
          <label className="label">Domain</label>
          <input
            className="input"
            required
            placeholder="felsefe.taylankoca.com"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
          />
        </div>
        <div>
          <label className="label">Alias (virgülle, opsiyonel)</label>
          <input
            className="input"
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
          />
        </div>
        <div>
          <label className="label">Certbot e-posta</label>
          <input
            className="input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={skipCertbot}
            onChange={(e) => setSkipCertbot(e.target.checked)}
          />
          Certbot’u atla (DNS henüz hazır değilse)
        </label>

        {preview && (
          <div className="rounded border border-white/10 bg-do-navy/50 p-3 font-mono text-xs text-white/70">
            <div>klasör: {preview.folder}</div>
            <div>database: {preview.db}</div>
            <div>user: {preview.user} (12 karakter şifre üretilecek)</div>
            <div>tema: {domainToThemeCode(domain || 'ornek.com')}</div>
            <div>DocumentRoot: {preview.folder} (public yok)</div>
          </div>
        )}

        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Kuruluyor (birkaç dk sürebilir)…' : 'October kurulumunu başlat'}
        </button>
      </form>

      {result && (
        <div className="card max-w-2xl space-y-3">
          <h3 className="font-semibold text-emerald-300">Kurulum tamam</h3>
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            <Info label="Admin kullanıcı" value={result.adminUsername} />
            <Info label="Admin şifre" value={result.adminPassword} />
            <Info label="MySQL user" value={result.dbUser} />
            <Info label="MySQL şifre" value={result.dbPassword} />
            <Info label="Database" value={result.database} />
            <Info
              label="Sağlık"
              value={`${result.health.okCount}/${result.health.total}`}
            />
          </div>
          <ul className="space-y-1">
            {result.health.checks.map((c) => (
              <li
                key={c.id}
                className={`rounded px-2 py-1 text-xs ${
                  c.ok ? 'bg-emerald-950/40 text-emerald-200' : 'bg-red-950/40 text-red-200'
                }`}
              >
                {c.ok ? '✓' : '✗'} {c.label}: {c.detail}
              </li>
            ))}
          </ul>
          <button type="button" className="btn-primary" onClick={onCreated}>
            Siteler listesine git
          </button>
        </div>
      )}
    </div>
  )
}

function CredentialsExportPanel({
  dropletId,
  dropletName,
  hostHint,
  creds,
  sites,
  onError,
  onLoadSites,
}: {
  dropletId: number
  dropletName: string
  hostHint: string
  creds: ServerCredentials
  sites: ManagedSite[]
  onError: (m: string | null) => void
  onLoadSites: () => void
}) {
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)

  const build = useCallback(async () => {
    setLoading(true)
    onError(null)
    setCopied(false)
    try {
      onLoadSites()
      const lines: string[] = []
      lines.push(`# DigitalOcean / October — sunucu özeti`)
      lines.push(`# Cursor teması geliştirmek için bu bloğu olduğu gibi yapıştırın`)
      lines.push('')
      lines.push(`## Droplet`)
      lines.push(`Name: ${dropletName || creds.label || dropletId}`)
      lines.push(`Droplet ID: ${dropletId}`)
      lines.push(`Public IP (DO): ${hostHint || '—'}`)
      lines.push('')
      lines.push(`## SSH`)
      lines.push(`Host: ${creds.host}`)
      lines.push(`Port: ${creds.port || 22}`)
      lines.push(`User: ${creds.sshUser || 'root'}`)
      lines.push(`Password: ${creds.sshPassword || '—'}`)
      lines.push('')
      lines.push(`## MySQL root`)
      lines.push(`Host: localhost (SSH üzerinden)`)
      lines.push(`User: root`)
      lines.push(`Password: ${creds.mysqlRootPassword || '—'}`)
      lines.push('')
      lines.push(`## Siteler / October kurulumları`)
      lines.push('')

      const list =
        sites.length > 0
          ? sites
          : ((await callApi(
              window.doApi.server.sitesList(dropletId),
            )) as ManagedSite[])

      for (const site of list) {
        let secrets: Partial<SiteSecretRecord> | null = null
        try {
          secrets = (await callApi(
            window.doApi.server.octoberSecrets(dropletId, site.domain),
          )) as Partial<SiteSecretRecord>
        } catch {
          secrets = null
        }

        const slug = domainToSlug(site.domain)
        const theme = domainToThemeCode(site.domain)
        const folder = site.siteRoot || `/var/www/${slug}`

        lines.push(`### ${site.domain}`)
        lines.push(`URL: https://${site.domain}`)
        lines.push(`Folder: ${folder}`)
        lines.push(`DocumentRoot: ${site.documentRoot || folder}`)
        lines.push(`Theme code: ${theme}`)
        lines.push(`Theme path: ${folder}/themes/${theme}`)
        lines.push(
          `Apache conf: ${site.confAvailablePath || site.confPath || '—'}`,
        )
        lines.push(
          `SSL/Let's Encrypt: ${site.letsEncrypt.present ? 'yes' : 'no'}`,
        )
        lines.push(
          `DB_DATABASE: ${secrets?.database || site.env?.DB_DATABASE || slug}`,
        )
        lines.push(
          `DB_USERNAME: ${secrets?.dbUser || site.env?.DB_USERNAME || `${slug}_user`}`,
        )
        lines.push(
          `DB_PASSWORD: ${secrets?.dbPassword || site.env?.DB_PASSWORD || '—'}`,
        )
        lines.push(
          `October admin user: ${secrets?.adminUsername || 'admin'}`,
        )
        lines.push(
          `October admin password: ${secrets?.adminPassword || '—(kayıt yok; sunucuda .doctl-install.json bakın)'}`,
        )
        lines.push(`Backend: https://${site.domain}/backend`)
        lines.push('')
      }

      lines.push(`## Notlar`)
      lines.push(
        `- Klasör slug: noktalar alt çizgi (dev2.alter.com.tr → /var/www/dev2_alter_com_tr)`,
      )
      lines.push(
        `- Tema kodu: noktalar tire + -theme (dev2-alter-com-tr-theme)`,
      )
      lines.push(`- themes ve storage: chmod 777; site kökü: 775 www-data`)
      lines.push('')

      setText(lines.join('\n'))
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Dışa aktarım başarısız')
    } finally {
      setLoading(false)
    }
  }, [
    dropletId,
    dropletName,
    hostHint,
    creds,
    sites,
    onError,
    onLoadSites,
  ])

  useEffect(() => {
    void build()
  }, [build])

  async function copyAll() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      const el = document.getElementById(
        'creds-export-text',
      ) as HTMLTextAreaElement | null
      el?.select()
      document.execCommand('copy')
      setCopied(true)
    }
  }

  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Sunucu bilgileri (tek blok)</h2>
          <p className="mt-1 text-sm text-white/55">
            SSH, MySQL root ve tüm sitelerin October/MySQL/admin bilgileri.
            Kopyalayıp başka bir Cursor sohbetine yapıştırın.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn-ghost"
            disabled={loading}
            onClick={() => void build()}
          >
            Yenile
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={loading || !text}
            onClick={() => void copyAll()}
          >
            {copied ? 'Kopyalandı' : 'Tümünü kopyala'}
          </button>
        </div>
      </div>
      {loading ? (
        <Spinner label="Bilgiler toplanıyor…" />
      ) : (
        <textarea
          id="creds-export-text"
          className="input min-h-[480px] font-mono text-xs"
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
        />
      )}
    </div>
  )
}

