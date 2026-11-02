export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string }

export async function callApi<T>(
  promise: Promise<ApiResult<T>>,
): Promise<T> {
  const res = await promise
  if (!res.ok) throw new Error(res.error)
  return res.data
}

export function publicIp(droplet: {
  networks?: { v4?: { ip_address: string; type: string }[] }
}): string {
  const v4 = droplet.networks?.v4 || []
  const pub = v4.find((n) => n.type === 'public')
  return pub?.ip_address || v4[0]?.ip_address || '—'
}

export function statusColor(status: string): string {
  switch (status) {
    case 'active':
      return 'bg-emerald-500'
    case 'off':
      return 'bg-zinc-400'
    case 'new':
      return 'bg-sky-400'
    case 'archive':
      return 'bg-amber-500'
    default:
      return 'bg-yellow-400'
  }
}

export function formatRam(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB`
  return `${mb} MB`
}

export function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('tr-TR')
  } catch {
    return iso
  }
}

export function uid(prefix = 'p'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}
