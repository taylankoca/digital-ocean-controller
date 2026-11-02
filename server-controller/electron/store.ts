import ElectronStore from 'electron-store'
import type { ServerCredentials, SiteSecretRecord } from '../shared/types'

const SERVER_ID = 1

type Schema = {
  server: ServerCredentials | null
  siteSecrets: Record<string, SiteSecretRecord>
}

const StoreCtor =
  (ElectronStore as unknown as { default?: typeof ElectronStore }).default ||
  ElectronStore

const store = new StoreCtor({
  name: 'server-controller',
  defaults: {
    server: null,
    siteSecrets: {},
  },
}) as ElectronStore<Schema>

export function getServer(): ServerCredentials | null {
  return store.get('server')
}

export function saveServer(creds: ServerCredentials): ServerCredentials {
  const next: ServerCredentials = {
    ...creds,
    dropletId: SERVER_ID,
    sshUser: creds.sshUser || 'root',
    port: creds.port || 22,
    updatedAt: new Date().toISOString(),
  }
  store.set('server', next)
  return next
}

export function clearServer(): void {
  store.set('server', null)
}

function siteSecretKey(domain: string): string {
  return domain.trim().toLowerCase()
}

export function saveSiteSecret(record: SiteSecretRecord): SiteSecretRecord {
  const all = { ...(store.get('siteSecrets') || {}) }
  const next = {
    ...record,
    dropletId: SERVER_ID,
    updatedAt: new Date().toISOString(),
  }
  all[siteSecretKey(record.domain)] = next
  store.set('siteSecrets', all)
  return next
}

export function getSiteSecret(domain: string): SiteSecretRecord | null {
  const all = store.get('siteSecrets') || {}
  return all[siteSecretKey(domain)] || null
}
