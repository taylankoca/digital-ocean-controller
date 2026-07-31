import { FormEvent, useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  Spinner,
} from '../components/ui'
import { callApi, uid } from '../lib/utils'
import type { DropletPreset } from '@shared/types'

export function PresetsPage() {
  const [presets, setPresets] = useState<DropletPreset[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<DropletPreset | null>(null)

  const emptyForm = (): DropletPreset => ({
    id: uid('custom'),
    name: '',
    description: '',
    builtin: false,
    region: 'fra1',
    size: 's-1vcpu-1gb',
    image: 'ubuntu-24-04-x64',
    tags: [],
    backups: false,
    monitoring: true,
    userData: '',
  })

  const [form, setForm] = useState<DropletPreset>(emptyForm())

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setPresets(await callApi(window.doApi.presets.list()))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yükleme hatası')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  function startCreate() {
    setEditing(null)
    setForm(emptyForm())
  }

  function startEdit(p: DropletPreset) {
    if (p.builtin) {
      setEditing(null)
      setForm({
        ...p,
        id: uid('custom'),
        name: `${p.name} (kopya)`,
        builtin: false,
      })
      return
    }
    setEditing(p)
    setForm({ ...p })
  }

  async function onSave(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const tags =
        typeof (form as unknown as { tagsText?: string }).tagsText === 'string'
          ? []
          : form.tags
      const payload: DropletPreset = {
        ...form,
        tags: Array.isArray(form.tags) ? form.tags : tags,
        builtin: false,
      }
      const list = await callApi(window.doApi.presets.save(payload))
      setPresets(list)
      startCreate()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kayıt başarısız')
    } finally {
      setBusy(false)
    }
  }

  async function onDelete(id: string) {
    if (!window.confirm('Özel preset silinsin mi?')) return
    setBusy(true)
    try {
      setPresets(await callApi(window.doApi.presets.delete(id)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Silme başarısız')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Presetler"
        subtitle="Hazır app şablonları ve kendi varsayılanlarınız"
      />
      {error && <ErrorBanner message={error} />}

      {loading ? (
        <Spinner />
      ) : (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {presets.map((p) => (
            <div key={p.id} className="card flex flex-col">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium">{p.name}</div>
                  <div className="mt-1 text-xs text-white/50">
                    {p.description}
                  </div>
                </div>
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase text-white/50">
                  {p.builtin ? 'built-in' : 'özel'}
                </span>
              </div>
              <div className="mt-3 text-[11px] text-white/40">
                {p.size} · {p.region} · {p.image}
              </div>
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                <Link
                  to={`/create?preset=${encodeURIComponent(p.id)}`}
                  className="btn-primary !py-1.5 text-xs"
                >
                  Kullan
                </Link>
                <button
                  type="button"
                  className="btn-ghost !py-1.5 text-xs"
                  onClick={() => startEdit(p)}
                >
                  {p.builtin ? 'Kopyala' : 'Düzenle'}
                </button>
                {!p.builtin && (
                  <button
                    type="button"
                    className="btn-danger !py-1.5 text-xs"
                    disabled={busy}
                    onClick={() => void onDelete(p.id)}
                  >
                    Sil
                  </button>
                )}
              </div>
            </div>
          ))}
          {presets.length === 0 && (
            <EmptyState message="Preset yok." />
          )}
        </div>
      )}

      <form onSubmit={onSave} className="card space-y-3">
        <h2 className="text-sm font-semibold">
          {editing ? 'Preset düzenle' : 'Yeni özel preset'}
        </h2>
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label className="label">Ad</label>
            <input
              className="input"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Açıklama</label>
            <input
              className="input"
              value={form.description}
              onChange={(e) =>
                setForm({ ...form, description: e.target.value })
              }
            />
          </div>
          <div>
            <label className="label">Region</label>
            <input
              className="input"
              value={form.region}
              onChange={(e) => setForm({ ...form, region: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Size</label>
            <input
              className="input"
              value={form.size}
              onChange={(e) => setForm({ ...form, size: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Image</label>
            <input
              className="input"
              value={form.image}
              onChange={(e) => setForm({ ...form, image: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Tags (virgülle)</label>
            <input
              className="input"
              value={form.tags.join(', ')}
              onChange={(e) =>
                setForm({
                  ...form,
                  tags: e.target.value
                    .split(',')
                    .map((t) => t.trim())
                    .filter(Boolean),
                })
              }
            />
          </div>
        </div>
        <div className="flex gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.backups}
              onChange={(e) =>
                setForm({ ...form, backups: e.target.checked })
              }
            />
            Backups
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.monitoring}
              onChange={(e) =>
                setForm({ ...form, monitoring: e.target.checked })
              }
            />
            Monitoring
          </label>
        </div>
        <div>
          <label className="label">User data</label>
          <textarea
            className="input min-h-[120px] font-mono text-xs"
            value={form.userData || ''}
            onChange={(e) => setForm({ ...form, userData: e.target.value })}
          />
        </div>
        <div className="flex gap-2">
          <button type="submit" className="btn-primary" disabled={busy}>
            Kaydet
          </button>
          <button type="button" className="btn-ghost" onClick={startCreate}>
            Temizle
          </button>
        </div>
      </form>
    </div>
  )
}
