import { FormEvent, useCallback, useEffect, useState } from 'react'
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  Spinner,
} from '../components/ui'
import { callApi } from '../lib/utils'

interface SshKey {
  id: number
  name: string
  fingerprint: string
  public_key: string
}

export function SshKeysPage() {
  const [keys, setKeys] = useState<SshKey[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [publicKey, setPublicKey] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setKeys((await callApi(window.doApi.sshKeys.list())) as SshKey[])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yükleme hatası')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function onCreate(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await callApi(
        window.doApi.sshKeys.create({
          name: name.trim(),
          public_key: publicKey.trim(),
        }),
      )
      setName('')
      setPublicKey('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ekleme başarısız')
    } finally {
      setBusy(false)
    }
  }

  async function onDelete(id: number) {
    if (!window.confirm('Bu SSH key silinsin mi?')) return
    setBusy(true)
    try {
      await callApi(window.doApi.sshKeys.delete(id))
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Silme başarısız')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="SSH Keys"
        subtitle="Hesap SSH anahtarlarını yönetin"
        actions={
          <button type="button" className="btn-ghost" onClick={() => void load()}>
            Yenile
          </button>
        }
      />
      {error && <ErrorBanner message={error} />}

      <form onSubmit={onCreate} className="card mb-6 space-y-3">
        <div>
          <label className="label">İsim</label>
          <input
            className="input max-w-md"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="laptop"
          />
        </div>
        <div>
          <label className="label">Public key</label>
          <textarea
            className="input min-h-[100px] font-mono text-xs"
            required
            value={publicKey}
            onChange={(e) => setPublicKey(e.target.value)}
            placeholder="ssh-ed25519 AAAA… comment"
          />
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          Key ekle
        </button>
      </form>

      {loading ? (
        <Spinner />
      ) : keys.length === 0 ? (
        <EmptyState message="SSH key bulunamadı." />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>İsim</th>
                <th>Fingerprint</th>
                <th>ID</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id}>
                  <td>{k.name}</td>
                  <td className="font-mono text-xs">{k.fingerprint}</td>
                  <td>{k.id}</td>
                  <td>
                    <button
                      type="button"
                      className="btn-danger !px-2 !py-1 text-xs"
                      disabled={busy}
                      onClick={() => void onDelete(k.id)}
                    >
                      Sil
                    </button>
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
