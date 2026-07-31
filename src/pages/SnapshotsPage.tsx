import { FormEvent, useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  Spinner,
} from '../components/ui'
import { callApi, formatDate } from '../lib/utils'

interface Snapshot {
  id: string | number
  name: string
  created_at: string
  regions: string[]
  resource_id: string | number
  min_disk_size: number
  size_gigabytes: number
}

interface DropletOpt {
  id: number
  name: string
  region: { slug: string }
  size_slug: string
}

export function SnapshotsPage() {
  const navigate = useNavigate()
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [droplets, setDroplets] = useState<DropletOpt[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [fromDroplet, setFromDroplet] = useState('')
  const [snapName, setSnapName] = useState('')
  const [restoreName, setRestoreName] = useState('')
  const [restoreSnap, setRestoreSnap] = useState<Snapshot | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [snaps, drops] = await Promise.all([
        callApi(window.doApi.snapshots.list()),
        callApi(window.doApi.droplets.list()),
      ])
      setSnapshots(snaps as Snapshot[])
      setDroplets(drops as DropletOpt[])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yükleme hatası')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function createSnapshot(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await callApi(
        window.doApi.droplets.action(Number(fromDroplet), 'snapshot', {
          name: snapName.trim(),
        }),
      )
      setSnapName('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Snapshot başarısız')
    } finally {
      setBusy(false)
    }
  }

  async function deleteSnap(id: string | number) {
    if (!window.confirm('Bu snapshot silinsin mi?')) return
    setBusy(true)
    try {
      await callApi(window.doApi.snapshots.delete(id))
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Silme başarısız')
    } finally {
      setBusy(false)
    }
  }

  async function createFromSnapshot(e: FormEvent) {
    e.preventDefault()
    if (!restoreSnap) return
    setBusy(true)
    setError(null)
    try {
      const region = restoreSnap.regions[0]
      const droplet = await callApi(
        window.doApi.droplets.create({
          name: restoreName.trim(),
          region,
          size: 's-1vcpu-1gb',
          image: Number(restoreSnap.id),
          monitoring: true,
        }),
      )
      setRestoreSnap(null)
      setRestoreName('')
      navigate(`/droplets/${(droplet as { id: number }).id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Oluşturma başarısız')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Snapshotlar"
        subtitle="Droplet snapshot’ları alın, silin veya yeni sunucu oluşturun"
        actions={
          <button type="button" className="btn-ghost" onClick={() => void load()}>
            Yenile
          </button>
        }
      />
      {error && <ErrorBanner message={error} />}

      <form onSubmit={createSnapshot} className="card mb-6 flex flex-wrap items-end gap-3">
        <div>
          <label className="label">Kaynak droplet</label>
          <select
            className="input min-w-[200px]"
            required
            value={fromDroplet}
            onChange={(e) => setFromDroplet(e.target.value)}
          >
            <option value="">Seçin…</option>
            {droplets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Snapshot adı</label>
          <input
            className="input min-w-[200px]"
            required
            value={snapName}
            onChange={(e) => setSnapName(e.target.value)}
          />
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          Snapshot al
        </button>
      </form>

      {restoreSnap && (
        <form onSubmit={createFromSnapshot} className="card mb-6 space-y-3">
          <h2 className="text-sm font-semibold">
            Snapshot’tan droplet: {restoreSnap.name}
          </h2>
          <input
            className="input max-w-sm"
            required
            placeholder="Yeni droplet adı"
            value={restoreName}
            onChange={(e) => setRestoreName(e.target.value)}
          />
          <p className="text-xs text-white/45">
            Bölge: {restoreSnap.regions.join(', ') || '—'} · Min disk:{' '}
            {restoreSnap.min_disk_size} GB
          </p>
          <div className="flex gap-2">
            <button type="submit" className="btn-primary" disabled={busy}>
              Oluştur
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setRestoreSnap(null)}
            >
              İptal
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <Spinner />
      ) : snapshots.length === 0 ? (
        <EmptyState message="Snapshot bulunamadı." />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Ad</th>
                <th>Boyut</th>
                <th>Bölgeler</th>
                <th>Oluşturulma</th>
                <th>İşlem</th>
              </tr>
            </thead>
            <tbody>
              {snapshots.map((s) => (
                <tr key={String(s.id)}>
                  <td>{s.name}</td>
                  <td>{s.size_gigabytes?.toFixed?.(2) ?? s.size_gigabytes} GB</td>
                  <td className="text-xs">{(s.regions || []).join(', ')}</td>
                  <td className="text-xs">{formatDate(s.created_at)}</td>
                  <td>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        className="btn-ghost !px-2 !py-1 text-xs"
                        onClick={() => {
                          setRestoreSnap(s)
                          setRestoreName(`${s.name}-clone`)
                        }}
                      >
                        Droplet yarat
                      </button>
                      <button
                        type="button"
                        className="btn-danger !px-2 !py-1 text-xs"
                        disabled={busy}
                        onClick={() => void deleteSnap(s.id)}
                      >
                        Sil
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-4 text-xs text-white/40">
        Droplet detay sayfasından da snapshot alabilirsiniz.{' '}
        <Link to="/droplets" className="text-sky-300">
          Dropletler
        </Link>
      </p>
    </div>
  )
}
