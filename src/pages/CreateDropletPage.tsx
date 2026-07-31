import { FormEvent, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ErrorBanner, PageHeader, Spinner } from '../components/ui'
import { callApi } from '../lib/utils'
import type { AppSettings, DropletPreset } from '@shared/types'

interface Region {
  slug: string
  name: string
  available: boolean
}
interface Size {
  slug: string
  memory: number
  vcpus: number
  disk: number
  price_monthly: number
  available: boolean
  description: string
  regions: string[]
}
interface Image {
  id: number
  name: string
  distribution: string
  slug: string | null
  type: string
}
interface SshKey {
  id: number
  name: string
  fingerprint: string
}

export function CreateDropletPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [regions, setRegions] = useState<Region[]>([])
  const [sizes, setSizes] = useState<Size[]>([])
  const [images, setImages] = useState<Image[]>([])
  const [keys, setKeys] = useState<SshKey[]>([])
  const [presets, setPresets] = useState<DropletPreset[]>([])
  const [settings, setSettings] = useState<AppSettings | null>(null)

  const [name, setName] = useState('')
  const [region, setRegion] = useState('')
  const [size, setSize] = useState('')
  const [image, setImage] = useState('')
  const [sshKeyIds, setSshKeyIds] = useState<number[]>([])
  const [backups, setBackups] = useState(false)
  const [monitoring, setMonitoring] = useState(true)
  const [tags, setTags] = useState('')
  const [userData, setUserData] = useState('')
  const [selectedPreset, setSelectedPreset] = useState('')

  useEffect(() => {
    void (async () => {
      try {
        const [regs, szs, imgs, ssh, pr, st] = await Promise.all([
          callApi(window.doApi.meta.regions()),
          callApi(window.doApi.meta.sizes()),
          callApi(window.doApi.meta.images('distribution')),
          callApi(window.doApi.sshKeys.list()),
          callApi(window.doApi.presets.list()),
          callApi(window.doApi.settings.get()),
        ])
        setRegions((regs as Region[]).filter((r) => r.available))
        setSizes((szs as Size[]).filter((s) => s.available))
        setImages(imgs as Image[])
        setKeys(ssh as SshKey[])
        setPresets(pr)
        setSettings(st)
        setRegion(st.defaultRegion)
        setSize(st.defaultSize)
        setImage(st.defaultImage)
        setSshKeyIds(st.defaultSshKeyIds || [])
        setBackups(st.defaultBackups)
        setMonitoring(st.defaultMonitoring)

        const presetId = params.get('preset')
        if (presetId) {
          const p = pr.find((x) => x.id === presetId)
          if (p) applyPreset(p)
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Meta veri yüklenemedi')
      } finally {
        setLoading(false)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function applyPreset(p: DropletPreset) {
    setSelectedPreset(p.id)
    setRegion(p.region)
    setSize(p.size)
    setImage(p.image)
    setBackups(p.backups)
    setMonitoring(p.monitoring)
    setTags(p.tags.join(', '))
    setUserData(p.userData || '')
    if (!name) setName(`${p.id}-${Date.now().toString(36).slice(-4)}`)
  }

  function toggleKey(id: number) {
    setSshKeyIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const payload = {
        name: name.trim(),
        region,
        size,
        image,
        ssh_keys: sshKeyIds,
        backups,
        monitoring,
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        user_data: userData.trim() || undefined,
      }
      const droplet = await callApi(window.doApi.droplets.create(payload))
      navigate(`/droplets/${(droplet as { id: number }).id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Oluşturma başarısız')
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <Spinner label="Bölge / boyut / image yükleniyor…" />

  const filteredSizes = sizes.filter(
    (s) => !region || s.regions.includes(region),
  )

  return (
    <div>
      <PageHeader
        title="Yeni Droplet"
        subtitle="Preset seçin veya manuel yapılandırın"
      />
      {error && <ErrorBanner message={error} />}

      <div className="mb-6">
        <div className="label">App / default preset</div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p)}
              className={`rounded-lg border px-3 py-3 text-left transition ${
                selectedPreset === p.id
                  ? 'border-do-blue bg-do-blue/20'
                  : 'border-white/10 bg-do-slate/50 hover:border-white/25'
              }`}
            >
              <div className="text-sm font-medium">{p.name}</div>
              <div className="mt-1 text-xs text-white/50">{p.description}</div>
              <div className="mt-2 text-[10px] uppercase text-white/35">
                {p.size} · {p.region} · {p.image}
              </div>
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={onSubmit} className="card space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="label">İsim</label>
            <input
              className="input"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="my-app-prod"
            />
          </div>
          <div>
            <label className="label">Bölge</label>
            <select
              className="input"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              required
            >
              {regions.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {r.name} ({r.slug})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Boyut</label>
            <select
              className="input"
              value={size}
              onChange={(e) => setSize(e.target.value)}
              required
            >
              {filteredSizes.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.slug} — {s.vcpus}vCPU / {s.memory}MB / {s.disk}GB — $
                  {s.price_monthly}/ay
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Image (slug veya id)</label>
            <input
              className="input"
              list="image-list"
              value={image}
              onChange={(e) => setImage(e.target.value)}
              required
            />
            <datalist id="image-list">
              {images
                .filter((i) => i.slug)
                .map((i) => (
                  <option key={i.id} value={i.slug!}>
                    {i.distribution} {i.name}
                  </option>
                ))}
            </datalist>
          </div>
        </div>

        <div>
          <label className="label">SSH Keys</label>
          {keys.length === 0 ? (
            <p className="text-xs text-white/45">
              Hesapta SSH key yok. SSH Keys sayfasından ekleyebilirsiniz.
              {settings?.defaultSshKeyIds?.length
                ? ' (Varsayılan key id’leri ayarlarda tanımlı.)'
                : ''}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {keys.map((k) => (
                <label
                  key={k.id}
                  className={`cursor-pointer rounded border px-2 py-1 text-xs ${
                    sshKeyIds.includes(k.id)
                      ? 'border-do-blue bg-do-blue/20'
                      : 'border-white/15'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="mr-1"
                    checked={sshKeyIds.includes(k.id)}
                    onChange={() => toggleKey(k.id)}
                  />
                  {k.name}
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={backups}
              onChange={(e) => setBackups(e.target.checked)}
            />
            Backups
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={monitoring}
              onChange={(e) => setMonitoring(e.target.checked)}
            />
            Monitoring
          </label>
        </div>

        <div>
          <label className="label">Tags (virgülle)</label>
          <input
            className="input"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="prod, api"
          />
        </div>

        <div>
          <label className="label">User data (cloud-init)</label>
          <textarea
            className="input min-h-[140px] font-mono text-xs"
            value={userData}
            onChange={(e) => setUserData(e.target.value)}
            placeholder="#!/bin/bash&#10;..."
          />
        </div>

        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Oluşturuluyor…' : 'Droplet oluştur'}
        </button>
      </form>
    </div>
  )
}
