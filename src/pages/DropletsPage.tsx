import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  Spinner,
  StatusDot,
} from '../components/ui'
import { callApi, formatRam, publicIp } from '../lib/utils'

interface DropletRow {
  id: number
  name: string
  status: string
  memory: number
  vcpus: number
  disk: number
  region: { slug: string; name: string }
  size_slug: string
  tags: string[]
  networks: { v4: { ip_address: string; type: string }[] }
  image: { name: string; distribution: string }
}

export function DropletsPage() {
  const [droplets, setDroplets] = useState<DropletRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await callApi(window.doApi.droplets.list())
      setDroplets(list as DropletRow[])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yükleme hatası')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function runAction(id: number, type: string) {
    setBusyId(id)
    setError(null)
    try {
      await callApi(window.doApi.droplets.action(id, type))
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'İşlem başarısız')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div>
      <PageHeader
        title="Dropletler"
        subtitle="Sunucuları listele, güç işlemleri uygula"
        actions={
          <>
            <button type="button" className="btn-ghost" onClick={() => void load()}>
              Yenile
            </button>
            <Link to="/create" className="btn-primary">
              Yeni Droplet
            </Link>
          </>
        }
      />

      {error && <ErrorBanner message={error} />}
      {loading ? (
        <Spinner />
      ) : droplets.length === 0 ? (
        <EmptyState message="Hesabınızda droplet bulunamadı." />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Ad</th>
                <th>Durum</th>
                <th>IP</th>
                <th>Bölge</th>
                <th>Kaynak</th>
                <th>Image</th>
                <th>Hızlı işlem</th>
              </tr>
            </thead>
            <tbody>
              {droplets.map((d) => (
                <tr key={d.id}>
                  <td>
                    <Link
                      to={`/droplets/${d.id}`}
                      className="font-medium text-sky-300 hover:underline"
                    >
                      {d.name}
                    </Link>
                    {d.tags?.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {d.tags.map((t) => (
                          <span
                            key={t}
                            className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white/60"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td>
                    <StatusDot status={d.status} />
                  </td>
                  <td className="font-mono text-xs">{publicIp(d)}</td>
                  <td>{d.region?.slug}</td>
                  <td className="text-xs text-white/70">
                    {d.vcpus} vCPU · {formatRam(d.memory)} · {d.disk} GB
                  </td>
                  <td className="text-xs text-white/60">
                    {d.image?.distribution} {d.image?.name}
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        className="btn-ghost !px-2 !py-1 text-xs"
                        disabled={busyId === d.id}
                        onClick={() => void runAction(d.id, 'reboot')}
                      >
                        Reboot
                      </button>
                      <button
                        type="button"
                        className="btn-ghost !px-2 !py-1 text-xs"
                        disabled={busyId === d.id}
                        onClick={() =>
                          void runAction(
                            d.id,
                            d.status === 'off' ? 'power_on' : 'power_off',
                          )
                        }
                      >
                        {d.status === 'off' ? 'Aç' : 'Kapat'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
