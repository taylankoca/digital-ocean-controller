const DO_API = 'https://api.digitalocean.com/v2'

export class DoApiError extends Error {
  status: number
  body: unknown

  constructor(message: string, status: number, body: unknown) {
    super(message)
    this.name = 'DoApiError'
    this.status = status
    this.body = body
  }
}

export class DigitalOceanClient {
  constructor(private token: string) {}

  private async request<T>(
    path: string,
    options: RequestInit = {},
  ): Promise<T> {
    const res = await fetch(`${DO_API}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(options.headers || {}),
      },
    })

    if (res.status === 204) {
      return undefined as T
    }

    const text = await res.text()
    let body: unknown = null
    if (text) {
      try {
        body = JSON.parse(text)
      } catch {
        body = text
      }
    }

    if (!res.ok) {
      const msg =
        typeof body === 'object' &&
        body &&
        'message' in body &&
        typeof (body as { message: unknown }).message === 'string'
          ? (body as { message: string }).message
          : `DigitalOcean API hatası (${res.status})`
      throw new DoApiError(msg, res.status, body)
    }

    return body as T
  }

  // Auth / Account
  getAccount() {
    return this.request<{ account: Record<string, unknown> }>('/account')
  }

  // Meta
  listRegions() {
    return this.request<{ regions: Region[] }>('/regions')
  }

  listSizes() {
    return this.request<{ sizes: Size[] }>('/sizes?per_page=200')
  }

  listImages(params: { type?: string; private?: boolean } = {}) {
    const q = new URLSearchParams({ per_page: '200' })
    if (params.type) q.set('type', params.type)
    if (params.private) q.set('private', 'true')
    return this.request<{ images: Image[] }>(`/images?${q}`)
  }

  // Droplets
  listDroplets() {
    return this.request<{ droplets: Droplet[] }>('/droplets?per_page=200')
  }

  getDroplet(id: number) {
    return this.request<{ droplet: Droplet }>(`/droplets/${id}`)
  }

  createDroplet(payload: Record<string, unknown>) {
    return this.request<{ droplet: Droplet }>('/droplets', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  }

  deleteDroplet(id: number) {
    return this.request<void>(`/droplets/${id}`, { method: 'DELETE' })
  }

  dropletAction(id: number, type: string, extra: Record<string, unknown> = {}) {
    return this.request<{ action: DoAction }>(`/droplets/${id}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type, ...extra }),
    })
  }

  // Snapshots (droplet snapshots via images type=snapshot)
  listSnapshots() {
    return this.request<{ snapshots: Snapshot[] }>(
      '/snapshots?resource_type=droplet&per_page=200',
    )
  }

  deleteSnapshot(id: number | string) {
    return this.request<void>(`/snapshots/${id}`, { method: 'DELETE' })
  }

  // SSH Keys
  listSshKeys() {
    return this.request<{ ssh_keys: SshKey[] }>('/account/keys?per_page=200')
  }

  createSshKey(payload: { name: string; public_key: string }) {
    return this.request<{ ssh_key: SshKey }>('/account/keys', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  }

  deleteSshKey(id: number | string) {
    return this.request<void>(`/account/keys/${id}`, { method: 'DELETE' })
  }

  // Domains
  listDomains() {
    return this.request<{ domains: Domain[] }>('/domains?per_page=200')
  }

  createDomain(payload: { name: string; ip_address?: string }) {
    return this.request<{ domain: Domain }>('/domains', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  }

  deleteDomain(name: string) {
    return this.request<void>(`/domains/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    })
  }

  listDnsRecords(domain: string) {
    return this.request<{ domain_records: DnsRecord[] }>(
      `/domains/${encodeURIComponent(domain)}/records?per_page=200`,
    )
  }

  createDnsRecord(domain: string, payload: Record<string, unknown>) {
    return this.request<{ domain_record: DnsRecord }>(
      `/domains/${encodeURIComponent(domain)}/records`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    )
  }

  updateDnsRecord(
    domain: string,
    recordId: number,
    payload: Record<string, unknown>,
  ) {
    return this.request<{ domain_record: DnsRecord }>(
      `/domains/${encodeURIComponent(domain)}/records/${recordId}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    )
  }

  deleteDnsRecord(domain: string, recordId: number) {
    return this.request<void>(
      `/domains/${encodeURIComponent(domain)}/records/${recordId}`,
      { method: 'DELETE' },
    )
  }
}

export interface Region {
  name: string
  slug: string
  features: string[]
  available: boolean
  sizes: string[]
}

export interface Size {
  slug: string
  memory: number
  vcpus: number
  disk: number
  transfer: number
  price_monthly: number
  price_hourly: number
  regions: string[]
  available: boolean
  description: string
}

export interface Image {
  id: number
  name: string
  type: string
  distribution: string
  slug: string | null
  public: boolean
  regions: string[]
  created_at: string
  min_disk_size: number
  size_gigabytes: number
  description: string
  status: string
}

export interface NetworkV4 {
  ip_address: string
  netmask: string
  gateway: string
  type: string
}

export interface Droplet {
  id: number
  name: string
  memory: number
  vcpus: number
  disk: number
  locked: boolean
  status: string
  kernel: unknown
  created_at: string
  features: string[]
  backup_ids: number[]
  snapshot_ids: number[]
  image: Image
  size: Size
  size_slug: string
  networks: { v4: NetworkV4[]; v6: unknown[] }
  region: Region
  tags: string[]
  volume_ids: string[]
  vpc_uuid?: string
}

export interface DoAction {
  id: number
  status: string
  type: string
  started_at: string
  completed_at: string | null
  resource_id: number
  resource_type: string
}

export interface Snapshot {
  id: string | number
  name: string
  created_at: string
  regions: string[]
  resource_id: string | number
  resource_type: string
  min_disk_size: number
  size_gigabytes: number
  tags?: string[]
}

export interface SshKey {
  id: number
  fingerprint: string
  public_key: string
  name: string
}

export interface Domain {
  name: string
  ttl: number
  zone_file: string
}

export interface DnsRecord {
  id: number
  type: string
  name: string
  data: string
  priority: number | null
  port: number | null
  ttl: number
  weight: number | null
  flags: number | null
  tag: string | null
}
