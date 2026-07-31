export interface AppSettings {
  defaultRegion: string
  defaultSize: string
  defaultImage: string
  defaultSshKeyIds: number[]
  defaultBackups: boolean
  defaultMonitoring: boolean
}

export interface DropletPreset {
  id: string
  name: string
  description: string
  builtin: boolean
  region: string
  size: string
  image: string
  tags: string[]
  backups: boolean
  monitoring: boolean
  userData?: string
}

export interface StoredData {
  token: string | null
  settings: AppSettings
  customPresets: DropletPreset[]
}

export const DEFAULT_SETTINGS: AppSettings = {
  defaultRegion: 'fra1',
  defaultSize: 's-1vcpu-1gb',
  defaultImage: 'ubuntu-24-04-x64',
  defaultSshKeyIds: [],
  defaultBackups: false,
  defaultMonitoring: true,
}

export const BUILTIN_PRESETS: DropletPreset[] = [
  {
    id: 'ubuntu-bare',
    name: 'Ubuntu Bare',
    description: 'Temiz Ubuntu 24.04 — genel amaçlı',
    builtin: true,
    region: 'fra1',
    size: 's-1vcpu-1gb',
    image: 'ubuntu-24-04-x64',
    tags: ['ubuntu'],
    backups: false,
    monitoring: true,
  },
  {
    id: 'nodejs',
    name: 'Node.js',
    description: 'Ubuntu + Node.js 20 LTS (cloud-init)',
    builtin: true,
    region: 'fra1',
    size: 's-1vcpu-1gb',
    image: 'ubuntu-24-04-x64',
    tags: ['nodejs', 'app'],
    backups: false,
    monitoring: true,
    userData: `#!/bin/bash
set -e
apt-get update
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs
node -v > /root/node-version.txt
`,
  },
  {
    id: 'docker',
    name: 'Docker',
    description: 'Ubuntu + Docker Engine + Compose',
    builtin: true,
    region: 'fra1',
    size: 's-1vcpu-2gb',
    image: 'ubuntu-24-04-x64',
    tags: ['docker'],
    backups: false,
    monitoring: true,
    userData: `#!/bin/bash
set -e
apt-get update
apt-get install -y ca-certificates curl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
systemctl enable --now docker
`,
  },
  {
    id: 'nginx',
    name: 'Nginx',
    description: 'Ubuntu + Nginx web sunucusu',
    builtin: true,
    region: 'fra1',
    size: 's-1vcpu-1gb',
    image: 'ubuntu-24-04-x64',
    tags: ['nginx', 'web'],
    backups: false,
    monitoring: true,
    userData: `#!/bin/bash
set -e
apt-get update
apt-get install -y nginx
systemctl enable --now nginx
`,
  },
  {
    id: 'wordpress',
    name: 'WordPress',
    description: 'DigitalOcean WordPress 1-Click image',
    builtin: true,
    region: 'fra1',
    size: 's-1vcpu-1gb',
    image: 'wordpress-20-04',
    tags: ['wordpress', 'cms'],
    backups: true,
    monitoring: true,
  },
]

export type DropletActionType =
  | 'power_on'
  | 'power_off'
  | 'reboot'
  | 'shutdown'
  | 'password_reset'
  | 'enable_backups'
  | 'disable_backups'
  | 'snapshot'

export interface CreateDropletPayload {
  name: string
  region: string
  size: string
  image: string | number
  ssh_keys?: (number | string)[]
  backups?: boolean
  monitoring?: boolean
  ipv6?: boolean
  tags?: string[]
  user_data?: string
}

export interface CreateDomainPayload {
  name: string
  ip_address?: string
}

export interface CreateDnsRecordPayload {
  type: string
  name: string
  data: string
  priority?: number | null
  port?: number | null
  ttl?: number
  weight?: number | null
  flags?: number | null
  tag?: string | null
}

export interface CreateSshKeyPayload {
  name: string
  public_key: string
}

/** Per-droplet SSH + MySQL credentials (stored locally only). */
export interface ServerCredentials {
  dropletId: number
  label: string
  host: string
  port: number
  sshUser: string
  sshPassword: string
  mysqlRootPassword: string
  updatedAt: string
}

export interface RemoteFileEntry {
  name: string
  path: string
  type: 'file' | 'dir' | 'other'
  size: number
  modifyTime: number
}

export interface EnvMysqlConfig {
  envPath: string
  siteDir: string
  DB_CONNECTION?: string
  DB_HOST?: string
  DB_PORT?: string
  DB_DATABASE?: string
  DB_USERNAME?: string
  DB_PASSWORD?: string
  rawKeys: Record<string, string>
}

export interface MysqlUserRow {
  user: string
  host: string
}

export interface MysqlCreateUserPayload {
  username: string
  password: string
  database?: string
  host?: string
  privileges?: string
}

/** One web address / installation (vhost + docroot + mysql + LE). */
export interface ManagedSite {
  id: string
  domain: string
  aliases: string[]
  enabled: boolean
  confPath: string
  confAvailablePath: string
  documentRoot: string
  siteRoot: string
  confSnippet: string
  sslEnabled: boolean
  sslCertPath: string | null
  letsEncrypt: {
    present: boolean
    livePath: string | null
    expiry: string | null
  }
  env: EnvMysqlConfig | null
  phpDetected: boolean
  octoberDetected: boolean
}

export interface CreateSitePayload {
  domain: string
  aliases?: string[]
  /** Folder under /var/www, default = domain */
  folderName?: string
  /** Use .../public as DocumentRoot (October/Laravel) */
  publicDocRoot?: boolean
  mysqlDatabase?: string
  mysqlUsername?: string
  mysqlPassword?: string
  mysqlHost?: string
  createMysql?: boolean
  writeEnv?: boolean
  enableSslCertbot?: boolean
  certbotEmail?: string
  phpVersionHint?: string
}

export interface CreateSiteResult {
  site: ManagedSite
  log: string[]
}

/** Domain → slug: felsefe.taylankoca.com → felsefe_taylankoca_com */
export function domainToSlug(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/\./g, '_')
    .replace(/[^a-z0-9_]/g, '')
}

/** Domain → theme code: dev2.alter.com.tr → dev2-alter-com-tr-theme */
export function domainToThemeCode(domain: string): string {
  const base = domain
    .trim()
    .toLowerCase()
    .replace(/\./g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return `${base}-theme`
}

export interface OctoberInstallPayload {
  domain: string
  aliases?: string[]
  /** Default /var/www/sample */
  samplePath?: string
  certbotEmail?: string
  skipCertbot?: boolean
  adminUsername?: string
}

export interface OctoberInstallResult {
  domain: string
  slug: string
  siteRoot: string
  documentRoot: string
  database: string
  dbUser: string
  dbPassword: string
  adminUsername: string
  adminPassword: string
  log: string[]
  health: SiteHealthReport
}

export interface SiteHealthCheck {
  id: string
  label: string
  ok: boolean
  detail: string
}

export interface SiteHealthReport {
  domain: string
  slug: string
  checks: SiteHealthCheck[]
  okCount: number
  total: number
}

export interface SiteSecretRecord {
  dropletId: number
  domain: string
  slug: string
  database: string
  dbUser: string
  dbPassword: string
  adminUsername: string
  adminPassword: string
  updatedAt: string
}
