import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader, Spinner, ErrorBanner, StatusDot } from '../components/ui'
import { callApi, formatRam, publicIp } from '../lib/utils'

interface DropletRow {
  id: number
  name: string
  status: string
  memory: number
  vcpus: number
  region: { slug: string }
  size_slug: string
  networks: { v4: { ip_address: string; type: string }[] }
}

export function DashboardPage() {
  const [droplets, setDroplets] = useState<DropletRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        const list = await callApi(window.doApi.droplets.list())
        setDroplets(list as DropletRow[])
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Yükleme hatası')
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  const active = droplets.filter((d) => d.status === 'active').length
  const off = droplets.filter((d) => d.status === 'off').length

  return (
    <div>
      <PageHeader
        title="Özet"
        subtitle="Hesabınızdaki droplet durumuna hızlı bakış"
        actions={
          <Link to="/create" className="btn-primary">
            Yeni Droplet
          </Link>
        }
      />

      {error && <ErrorBanner message={error} />}
      {loading ? (
        <Spinner />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-3 gap-3">
            <div className="card">
              <div className="text-xs uppercase text-white/45">Toplam</div>
              <div className="mt-1 text-3xl font-semibold">{droplets.length}</div>
            </div>
            <div className="card">
              <div className="text-xs uppercase text-white/45">Aktif</div>
              <div className="mt-1 text-3xl font-semibold text-emerald-400">
                {active}
              </div>
            </div>
            <div className="card">
              <div className="text-xs uppercase text-white/45">Kapalı</div>
              <div className="mt-1 text-3xl font-semibold text-zinc-300">
                {off}
              </div>
            </div>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Ad</th>
                  <th>Durum</th>
                  <th>IP</th>
                  <th>Bölge</th>
                  <th>Boyut</th>
                </tr>
              </thead>
              <tbody>
                {droplets.slice(0, 8).map((d) => (
                  <tr key={d.id}>
                    <td>
                      <Link
                        to={`/droplets/${d.id}`}
                        className="text-sky-300 hover:underline"
                      >
                        {d.name}
                      </Link>
                    </td>
                    <td>
                      <StatusDot status={d.status} />
                    </td>
                    <td className="font-mono text-xs">{publicIp(d)}</td>
                    <td>{d.region?.slug}</td>
                    <td className="text-white/70">
                      {d.vcpus} vCPU · {formatRam(d.memory)}
                    </td>
                  </tr>
                ))}
                {droplets.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-white/45">
                      Henüz droplet yok.{' '}
                      <Link to="/create" className="text-sky-300">
                        Oluştur
                      </Link>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
