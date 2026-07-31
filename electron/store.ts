import ElectronStore from 'electron-store'
import {
  AppSettings,
  BUILTIN_PRESETS,
  DEFAULT_SETTINGS,
  DropletPreset,
  ServerCredentials,
  SiteSecretRecord,
  StoredData,
} from '../shared/types'

type Schema = {
  token: string | null
  settings: AppSettings
  customPresets: DropletPreset[]
  serverCredentials: Record<string, ServerCredentials>
  siteSecrets: Record<string, SiteSecretRecord>
}

const StoreCtor =
  (ElectronStore as unknown as { default?: typeof ElectronStore }).default ||
  ElectronStore

const store = new StoreCtor({
  name: 'do-controller',
  defaults: {
    token: null,
    settings: DEFAULT_SETTINGS,
    customPresets: [],
    serverCredentials: {},
    siteSecrets: {},
  },
}) as ElectronStore<Schema>

export function getToken(): string | null {
  return store.get('token')
}

export function setToken(token: string | null): void {
  store.set('token', token)
}

export function getSettings(): AppSettings {
  return store.get('settings')
}

export function setSettings(settings: Partial<AppSettings>): AppSettings {
  const next = { ...getSettings(), ...settings }
  store.set('settings', next)
  return next
}

export function getCustomPresets(): DropletPreset[] {
  return store.get('customPresets') || []
}

export function getAllPresets(): DropletPreset[] {
  return [...BUILTIN_PRESETS, ...getCustomPresets()]
}

export function saveCustomPreset(preset: DropletPreset): DropletPreset[] {
  const list = getCustomPresets().filter((p) => p.id !== preset.id)
  list.push({ ...preset, builtin: false })
  store.set('customPresets', list)
  return getAllPresets()
}

export function deleteCustomPreset(id: string): DropletPreset[] {
  const list = getCustomPresets().filter((p) => p.id !== id)
  store.set('customPresets', list)
  return getAllPresets()
}

export function getServerCredentials(
  dropletId: number,
): ServerCredentials | null {
  const all = store.get('serverCredentials') || {}
  return all[String(dropletId)] || null
}

export function listServerCredentials(): ServerCredentials[] {
  return Object.values(store.get('serverCredentials') || {})
}

export function saveServerCredentials(
  creds: ServerCredentials,
): ServerCredentials {
  const all = { ...(store.get('serverCredentials') || {}) }
  const next: ServerCredentials = {
    ...creds,
    updatedAt: new Date().toISOString(),
  }
  all[String(creds.dropletId)] = next
  store.set('serverCredentials', all)
  return next
}

export function deleteServerCredentials(dropletId: number): boolean {
  const all = { ...(store.get('serverCredentials') || {}) }
  delete all[String(dropletId)]
  store.set('serverCredentials', all)
  return true
}

function siteSecretKey(dropletId: number, domain: string): string {
  return `${dropletId}:${domain.trim().toLowerCase()}`
}

export function saveSiteSecret(record: SiteSecretRecord): SiteSecretRecord {
  const all = { ...(store.get('siteSecrets') || {}) }
  const next = { ...record, updatedAt: new Date().toISOString() }
  all[siteSecretKey(record.dropletId, record.domain)] = next
  store.set('siteSecrets', all)
  return next
}

export function getSiteSecret(
  dropletId: number,
  domain: string,
): SiteSecretRecord | null {
  const all = store.get('siteSecrets') || {}
  return all[siteSecretKey(dropletId, domain)] || null
}

export function dumpStore(): StoredData {
  return {
    token: getToken(),
    settings: getSettings(),
    customPresets: getCustomPresets(),
  }
}
