import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ErrorBanner,
  PageHeader,
  Spinner,
  StatusDot,
} from '../components/ui'
import { callApi, formatDate, formatRam, publicIp } from '../lib/utils'

interface DropletDetail {
  id: number
  name: string
  status: string
  memory: number
  vcpus: number
  disk: number
  locked: boolean
  created_at: string
  features: string[]
  backup_ids: number[]
  snapshot_ids: number[]
  size_slug: string
  tags: string[]
  region: { slug: string; name: string }
  image: { id: number; name: string; distribution: string; slug: string | null }
  networks: { v4: { ip_address: string; netmask: string; gateway: string; type: string }[] }
  size: { price_monthly: number; price_hourly: number }
}

export function DropletDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const dropletId = Number(id)
  const [droplet, setDroplet] = useState<DropletDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [snapshotName, setSnapshotName] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const d = await callApi(window.doApi.droplets.get(dropletId))
      setDroplet(d as DropletDetail)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yükleme hatası')
    } finally {
      setLoading(false)
    }
  }, [dropletId])

  useEffect(() => {
    void load()
  }, [load])

  async function runAction(type: string, extra?: Record<string, unknown>, okMsg?: string) {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      await callApi(window.doApi.droplets.action(dropletId, type, extra))
      setMessage(okMsg || `İşlem gönderildi: ${type}`)
      setTimeout(() => void load(), 1500)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'İşlem başarısız')
    } finally {
      setBusy(false)
    }
  }

  async function destroy() {
    if (
      !window.confirm(
        `"${droplet?.name}" droplet’i kalıcı olarak silinecek. Emin misiniz?`,
      )
    ) {
      return
    }
    setBusy(true)
    try {
      await callApi(window.doApi.droplets.destroy(dropletId))
      navigate('/droplets')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Silme başarısız')
      setBusy(false)
    }
  }

  if (loading) return <Spinner />
  if (!droplet) {
    return (
      <div>
        <ErrorBanner message={error || 'Droplet bulunamadı'} />
        <Link to="/droplets" className="btn-ghost">
          Geri
        </Link>
      </div>
    )
  }

  const hasBackups = droplet.features?.includes('backups')

  return (
    <div>
      <PageHeader
        title={droplet.name}
        subtitle={`ID ${droplet.id} · ${droplet.region.name} (${droplet.region.slug})`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to={`/droplets/${droplet.id}/server`} className="btn-primary">
              Sunucu yönetimi / Temel kurulum
            </Link>
            <Link to="/droplets" className="btn-ghost">
              Listeye dön
            </Link>
          </div>
        }
      />

      {error && <ErrorBanner message={error} />}
      {message && (
        <div className="mb-4 rounded-md border border-emerald-500/30 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-200">
          {message}
        </div>
      )}

      <div className="mb-6 grid gap-4 md:grid-cols-2">
        <div className="card space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-white/50">Durum</span>
            <StatusDot status={droplet.status} />
          </div>
          <div className="flex justify-between">
            <span className="text-white/50">IP</span>
            <span className="font-mono">{publicIp(droplet)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-white/50">Boyut</span>
            <span>
              {droplet.size_slug} · {droplet.vcpus} vCPU ·{' '}
              {formatRam(droplet.memory)} · {droplet.disk} GB
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-white/50">Image</span>
            <span>
              {droplet.image.distribution} {droplet.image.name}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-white/50">Oluşturulma</span>
            <span>{formatDate(droplet.created_at)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-white/50">Fiyat</span>
            <span>
              ${droplet.size?.price_monthly}/ay · $
              {droplet.size?.price_hourly}/saat
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-white/50">Backup</span>
            <span>{hasBackups ? 'Açık' : 'Kapalı'}</span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="shrink-0 text-white/50">Features</span>
            <span className="text-right text-xs text-white/70">
              {(droplet.features || []).join(', ') || '—'}
            </span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="shrink-0 text-white/50">Tags</span>
            <span className="text-right text-xs">
              {(droplet.tags || []).join(', ') || '—'}
            </span>
          </div>
        </div>

        <div className="card">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-white/50">
            Ağ (IPv4)
          </h2>
          <div className="space-y-2">
            {(droplet.networks?.v4 || []).map((n) => (
              <div
                key={`${n.type}-${n.ip_address}`}
                className="rounded border border-white/10 bg-do-navy/40 px-3 py-2 text-xs"
              >
                <div className="font-mono text-sm text-sky-200">
                  {n.ip_address}
                </div>
                <div className="mt-1 text-white/50">
                  {n.type} · mask {n.netmask} · gw {n.gateway}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card mb-4">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-white/50">
          Güç & bakım
        </h2>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() => void runAction('power_on', {}, 'Açma isteği gönderildi')}
          >
            Power On
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={busy}
            onClick={() => void runAction('power_off', {}, 'Kapatma isteği gönderildi')}
          >
            Power Off
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={busy}
            onClick={() => void runAction('shutdown', {}, 'Shutdown isteği gönderildi')}
          >
            Shutdown
          </button>
          <button
            type="button"
            className="btn-warn"
            disabled={busy}
            onClick={() => void runAction('reboot', {}, 'Reboot isteği gönderildi')}
          >
            Reboot
          </button>
          <button
            type="button"
            className="btn-warn"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  'Root şifresi sıfırlanacak. Yeni şifre DigitalOcean hesabınızdaki e-posta adresine gönderilir. Devam?',
                )
              ) {
                void runAction(
                  'password_reset',
                  {},
                  'Şifre sıfırlama başlatıldı — e-postanızı kontrol edin',
                )
              }
            }}
          >
            Root şifre sıfırla
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={busy}
            onClick={() =>
              void runAction(
                hasBackups ? 'disable_backups' : 'enable_backups',
                {},
                hasBackups ? 'Backup kapatıldı' : 'Backup açıldı',
              )
            }
          >
            {hasBackups ? 'Backup kapat' : 'Backup aç'}
          </button>
          <button
            type="button"
            className="btn-danger"
            disabled={busy}
            onClick={() => void destroy()}
          >
            Droplet’i sil
          </button>
        </div>
      </div>

      <div className="card">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-white/50">
          Snapshot al
        </h2>
        <div className="flex flex-wrap gap-2">
          <input
            className="input max-w-xs"
            placeholder={`${droplet.name}-snap`}
            value={snapshotName}
            onChange={(e) => setSnapshotName(e.target.value)}
          />
          <button
            type="button"
            className="btn-primary"
            disabled={busy || !snapshotName.trim()}
            onClick={() =>
              void runAction(
                'snapshot',
                { name: snapshotName.trim() },
                'Snapshot isteği gönderildi',
              )
            }
          >
            Snapshot oluştur
          </button>
        </div>
        <p className="mt-2 text-xs text-white/40">
          Snapshot’lar Snapshotlar sayfasında listelenir.
        </p>
      </div>
    </div>
  )
}
