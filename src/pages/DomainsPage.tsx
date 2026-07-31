import { FormEvent, useCallback, useEffect, useState } from 'react'
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  Spinner,
} from '../components/ui'
import { callApi } from '../lib/utils'

interface Domain {
  name: string
  ttl: number
}

interface DnsRecord {
  id: number
  type: string
  name: string
  data: string
  priority: number | null
  ttl: number
  port: number | null
  weight: number | null
}

const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA']

export function DomainsPage() {
  const [domains, setDomains] = useState<Domain[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [records, setRecords] = useState<DnsRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [recordsLoading, setRecordsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [newDomain, setNewDomain] = useState('')
  const [newIp, setNewIp] = useState('')

  const [recType, setRecType] = useState('A')
  const [recName, setRecName] = useState('@')
  const [recData, setRecData] = useState('')
  const [recTtl, setRecTtl] = useState(3600)
  const [recPriority, setRecPriority] = useState(10)
  const [editingId, setEditingId] = useState<number | null>(null)

  const loadDomains = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setDomains((await callApi(window.doApi.domains.list())) as Domain[])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yükleme hatası')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadRecords = useCallback(async (domain: string) => {
    setRecordsLoading(true)
    setError(null)
    try {
      setRecords((await callApi(window.doApi.dns.list(domain))) as DnsRecord[])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'DNS kayıtları yüklenemedi')
    } finally {
      setRecordsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadDomains()
  }, [loadDomains])

  useEffect(() => {
    if (selected) void loadRecords(selected)
    else setRecords([])
  }, [selected, loadRecords])

  async function createDomain(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await callApi(
        window.doApi.domains.create({
          name: newDomain.trim(),
          ip_address: newIp.trim() || undefined,
        }),
      )
      setNewDomain('')
      setNewIp('')
      await loadDomains()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Domain eklenemedi')
    } finally {
      setBusy(false)
    }
  }

  async function deleteDomain(name: string) {
    if (!window.confirm(`"${name}" domaini silinsin mi?`)) return
    setBusy(true)
    try {
      await callApi(window.doApi.domains.delete(name))
      if (selected === name) setSelected(null)
      await loadDomains()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Silme başarısız')
    } finally {
      setBusy(false)
    }
  }

  function startEdit(r: DnsRecord) {
    setEditingId(r.id)
    setRecType(r.type)
    setRecName(r.name)
    setRecData(r.data)
    setRecTtl(r.ttl)
    setRecPriority(r.priority ?? 10)
  }

  function resetRecordForm() {
    setEditingId(null)
    setRecType('A')
    setRecName('@')
    setRecData('')
    setRecTtl(3600)
    setRecPriority(10)
  }

  async function saveRecord(e: FormEvent) {
    e.preventDefault()
    if (!selected) return
    setBusy(true)
    setError(null)
    const payload = {
      type: recType,
      name: recName,
      data: recData,
      ttl: recTtl,
      priority: ['MX', 'SRV'].includes(recType) ? recPriority : undefined,
    }
    try {
      if (editingId) {
        await callApi(window.doApi.dns.update(selected, editingId, payload))
      } else {
        await callApi(window.doApi.dns.create(selected, payload))
      }
      resetRecordForm()
      await loadRecords(selected)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kayıt kaydedilemedi')
    } finally {
      setBusy(false)
    }
  }

  async function deleteRecord(id: number) {
    if (!selected || !window.confirm('DNS kaydı silinsin mi?')) return
    setBusy(true)
    try {
      await callApi(window.doApi.dns.delete(selected, id))
      await loadRecords(selected)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Silme başarısız')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Domainler & DNS"
        subtitle="Domain ekleyin ve DNS kayıtlarını yönetin"
        actions={
          <button
            type="button"
            className="btn-ghost"
            onClick={() => void loadDomains()}
          >
            Yenile
          </button>
        }
      />
      {error && <ErrorBanner message={error} />}

      <form
        onSubmit={createDomain}
        className="card mb-6 flex flex-wrap items-end gap-3"
      >
        <div>
          <label className="label">Domain</label>
          <input
            className="input min-w-[220px]"
            required
            value={newDomain}
            onChange={(e) => setNewDomain(e.target.value)}
            placeholder="ornek.com"
          />
        </div>
        <div>
          <label className="label">IP (opsiyonel A kaydı)</label>
          <input
            className="input min-w-[160px]"
            value={newIp}
            onChange={(e) => setNewIp(e.target.value)}
            placeholder="1.2.3.4"
          />
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          Domain ekle
        </button>
      </form>

      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <div className="card !p-2">
          {loading ? (
            <Spinner />
          ) : domains.length === 0 ? (
            <EmptyState message="Domain yok." />
          ) : (
            <ul className="space-y-1">
              {domains.map((d) => (
                <li key={d.name}>
                  <button
                    type="button"
                    onClick={() => setSelected(d.name)}
                    className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm ${
                      selected === d.name
                        ? 'bg-do-blue/25 text-white'
                        : 'hover:bg-white/5 text-white/80'
                    }`}
                  >
                    <span className="truncate">{d.name}</span>
                    <span
                      role="button"
                      tabIndex={0}
                      className="ml-2 text-xs text-red-300 hover:underline"
                      onClick={(e) => {
                        e.stopPropagation()
                        void deleteDomain(d.name)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.stopPropagation()
                          void deleteDomain(d.name)
                        }
                      }}
                    >
                      Sil
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          {!selected ? (
            <EmptyState message="DNS kayıtları için bir domain seçin." />
          ) : (
            <>
              <form onSubmit={saveRecord} className="card mb-4 space-y-3">
                <h2 className="text-sm font-semibold">
                  {editingId ? 'Kayıt düzenle' : 'Yeni DNS kaydı'} — {selected}
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="label">Tip</label>
                    <select
                      className="input"
                      value={recType}
                      onChange={(e) => setRecType(e.target.value)}
                    >
                      {RECORD_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label">İsim</label>
                    <input
                      className="input"
                      value={recName}
                      onChange={(e) => setRecName(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label className="label">Data</label>
                    <input
                      className="input"
                      value={recData}
                      onChange={(e) => setRecData(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label className="label">TTL</label>
                    <input
                      className="input"
                      type="number"
                      value={recTtl}
                      onChange={(e) => setRecTtl(Number(e.target.value))}
                    />
                  </div>
                  {['MX', 'SRV'].includes(recType) && (
                    <div>
                      <label className="label">Priority</label>
                      <input
                        className="input"
                        type="number"
                        value={recPriority}
                        onChange={(e) => setRecPriority(Number(e.target.value))}
                      />
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <button type="submit" className="btn-primary" disabled={busy}>
                    {editingId ? 'Güncelle' : 'Ekle'}
                  </button>
                  {editingId && (
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={resetRecordForm}
                    >
                      İptal
                    </button>
                  )}
                </div>
              </form>

              {recordsLoading ? (
                <Spinner />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Tip</th>
                        <th>İsim</th>
                        <th>Data</th>
                        <th>TTL</th>
                        <th>Prio</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {records.map((r) => (
                        <tr key={r.id}>
                          <td>{r.type}</td>
                          <td className="font-mono text-xs">{r.name}</td>
                          <td className="max-w-[240px] truncate font-mono text-xs">
                            {r.data}
                          </td>
                          <td>{r.ttl}</td>
                          <td>{r.priority ?? '—'}</td>
                          <td>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                className="btn-ghost !px-2 !py-1 text-xs"
                                onClick={() => startEdit(r)}
                              >
                                Düzenle
                              </button>
                              <button
                                type="button"
                                className="btn-danger !px-2 !py-1 text-xs"
                                disabled={busy}
                                onClick={() => void deleteRecord(r.id)}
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
            </>
          )}
        </div>
      </div>
    </div>
  )
}
