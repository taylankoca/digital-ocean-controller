import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppSettings,
  CreateDnsRecordPayload,
  CreateDomainPayload,
  CreateDropletPayload,
  CreateSitePayload,
  CreateSshKeyPayload,
  CreateAppPlatformPayload,
  DropletPreset,
  MysqlCreateUserPayload,
  OctoberInstallPayload,
  ServerCredentials,
} from '../shared/types'

type Result<T> = { ok: true; data: T } | { ok: false; error: string }

const api = {
  auth: {
    status: (): Promise<Result<{ connected: boolean; account: unknown }>> =>
      ipcRenderer.invoke('auth:status'),
    setToken: (
      token: string,
    ): Promise<Result<{ connected: boolean; account: unknown }>> =>
      ipcRenderer.invoke('auth:setToken', token),
    clear: (): Promise<Result<{ connected: boolean; account: null }>> =>
      ipcRenderer.invoke('auth:clear'),
  },
  settings: {
    get: (): Promise<Result<AppSettings>> => ipcRenderer.invoke('settings:get'),
    set: (partial: Partial<AppSettings>): Promise<Result<AppSettings>> =>
      ipcRenderer.invoke('settings:set', partial),
  },
  presets: {
    list: (): Promise<Result<DropletPreset[]>> =>
      ipcRenderer.invoke('presets:list'),
    save: (preset: DropletPreset): Promise<Result<DropletPreset[]>> =>
      ipcRenderer.invoke('presets:save', preset),
    delete: (id: string): Promise<Result<DropletPreset[]>> =>
      ipcRenderer.invoke('presets:delete', id),
  },
  meta: {
    regions: () => ipcRenderer.invoke('meta:regions'),
    sizes: () => ipcRenderer.invoke('meta:sizes'),
    images: (type?: string) => ipcRenderer.invoke('meta:images', type),
  },
  droplets: {
    list: () => ipcRenderer.invoke('droplets:list'),
    get: (id: number) => ipcRenderer.invoke('droplets:get', id),
    create: (payload: CreateDropletPayload) =>
      ipcRenderer.invoke('droplets:create', payload),
    destroy: (id: number) => ipcRenderer.invoke('droplets:destroy', id),
    action: (id: number, type: string, extra?: Record<string, unknown>) =>
      ipcRenderer.invoke('droplets:action', id, type, extra || {}),
  },
  apps: {
    list: () => ipcRenderer.invoke('apps:list'),
    get: (id: string) => ipcRenderer.invoke('apps:get', id),
    create: (payload: CreateAppPlatformPayload) =>
      ipcRenderer.invoke('apps:create', payload),
    update: (id: string, spec: Record<string, unknown>) =>
      ipcRenderer.invoke('apps:update', id, spec),
    delete: (id: string) => ipcRenderer.invoke('apps:delete', id),
    deployments: (id: string) => ipcRenderer.invoke('apps:deployments', id),
    redeploy: (id: string) => ipcRenderer.invoke('apps:redeploy', id),
  },
  snapshots: {
    list: () => ipcRenderer.invoke('snapshots:list'),
    delete: (id: number | string) => ipcRenderer.invoke('snapshots:delete', id),
  },
  sshKeys: {
    list: () => ipcRenderer.invoke('sshKeys:list'),
    create: (payload: CreateSshKeyPayload) =>
      ipcRenderer.invoke('sshKeys:create', payload),
    delete: (id: number | string) => ipcRenderer.invoke('sshKeys:delete', id),
  },
  domains: {
    list: () => ipcRenderer.invoke('domains:list'),
    create: (payload: CreateDomainPayload) =>
      ipcRenderer.invoke('domains:create', payload),
    delete: (name: string) => ipcRenderer.invoke('domains:delete', name),
  },
  dns: {
    list: (domain: string) => ipcRenderer.invoke('dns:list', domain),
    create: (domain: string, payload: CreateDnsRecordPayload) =>
      ipcRenderer.invoke('dns:create', domain, payload),
    update: (
      domain: string,
      recordId: number,
      payload: CreateDnsRecordPayload,
    ) => ipcRenderer.invoke('dns:update', domain, recordId, payload),
    delete: (domain: string, recordId: number) =>
      ipcRenderer.invoke('dns:delete', domain, recordId),
  },
  server: {
    getCreds: (dropletId: number) =>
      ipcRenderer.invoke('server:creds:get', dropletId),
    listCreds: () => ipcRenderer.invoke('server:creds:list'),
    saveCreds: (creds: ServerCredentials) =>
      ipcRenderer.invoke('server:creds:save', creds),
    deleteCreds: (dropletId: number) =>
      ipcRenderer.invoke('server:creds:delete', dropletId),
    test: (dropletId: number) => ipcRenderer.invoke('server:test', dropletId),
    listDir: (dropletId: number, remotePath: string) =>
      ipcRenderer.invoke('server:listDir', dropletId, remotePath),
    readFile: (dropletId: number, remotePath: string) =>
      ipcRenderer.invoke('server:readFile', dropletId, remotePath),
    writeFile: (dropletId: number, remotePath: string, content: string) =>
      ipcRenderer.invoke('server:writeFile', dropletId, remotePath, content),
    createFile: (dropletId: number, remotePath: string, content?: string) =>
      ipcRenderer.invoke('server:createFile', dropletId, remotePath, content),
    createDir: (dropletId: number, remotePath: string) =>
      ipcRenderer.invoke('server:createDir', dropletId, remotePath),
    deletePath: (
      dropletId: number,
      remotePath: string,
      recursive?: boolean,
    ) =>
      ipcRenderer.invoke(
        'server:deletePath',
        dropletId,
        remotePath,
        recursive,
      ),
    apacheReload: (dropletId: number) =>
      ipcRenderer.invoke('server:apacheReload', dropletId),
    scanEnvs: (dropletId: number) =>
      ipcRenderer.invoke('server:scanEnvs', dropletId),
    mysqlUsers: (dropletId: number) =>
      ipcRenderer.invoke('server:mysql:users', dropletId),
    mysqlDatabases: (dropletId: number) =>
      ipcRenderer.invoke('server:mysql:databases', dropletId),
    mysqlSetRootPassword: (dropletId: number, newPassword: string) =>
      ipcRenderer.invoke(
        'server:mysql:setRootPassword',
        dropletId,
        newPassword,
      ),
    mysqlCreateUser: (dropletId: number, payload: MysqlCreateUserPayload) =>
      ipcRenderer.invoke('server:mysql:createUser', dropletId, payload),
    mysqlDropUser: (dropletId: number, username: string, host?: string) =>
      ipcRenderer.invoke('server:mysql:dropUser', dropletId, username, host),
    mysqlQuery: (dropletId: number, sql: string) =>
      ipcRenderer.invoke('server:mysql:query', dropletId, sql),
    sitesList: (dropletId: number) =>
      ipcRenderer.invoke('server:sites:list', dropletId),
    sitesCreate: (dropletId: number, payload: CreateSitePayload) =>
      ipcRenderer.invoke('server:sites:create', dropletId, payload),
    sitesUpdateConf: (
      dropletId: number,
      confPath: string,
      content: string,
    ) =>
      ipcRenderer.invoke(
        'server:sites:updateConf',
        dropletId,
        confPath,
        content,
      ),
    sitesUpdateEnv: (dropletId: number, envPath: string, content: string) =>
      ipcRenderer.invoke(
        'server:sites:updateEnv',
        dropletId,
        envPath,
        content,
      ),
    sitesLetsEncrypt: (
      dropletId: number,
      domain: string,
      email: string,
      aliases?: string[],
    ) =>
      ipcRenderer.invoke(
        'server:sites:letsEncrypt',
        dropletId,
        domain,
        email,
        aliases,
      ),
    sitesDisable: (dropletId: number, confName: string) =>
      ipcRenderer.invoke('server:sites:disable', dropletId, confName),
    sitesDelete: (
      dropletId: number,
      opts: {
        confName: string
        siteRoot?: string
        dropMysqlUser?: string
        dropMysqlDb?: string
        mysqlHost?: string
        removeFiles?: boolean
      },
    ) => ipcRenderer.invoke('server:sites:delete', dropletId, opts),
    apacheFixSsl: (dropletId: number) =>
      ipcRenderer.invoke('server:apache:fixSsl', dropletId),
    octoberInstall: (dropletId: number, payload: OctoberInstallPayload) =>
      ipcRenderer.invoke('server:october:install', dropletId, payload),
    octoberEnsure: (dropletId: number, payload: OctoberInstallPayload) =>
      ipcRenderer.invoke('server:october:ensure', dropletId, payload),
    octoberHealth: (dropletId: number, domain: string) =>
      ipcRenderer.invoke('server:october:health', dropletId, domain),
    octoberSecrets: (dropletId: number, domain: string) =>
      ipcRenderer.invoke('server:october:secrets', dropletId, domain),
    bootstrapStatus: (dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:status', dropletId),
    bootstrapDetect: (dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:detect', dropletId),
    bootstrapInstallStack: (dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:installStack', dropletId),
    bootstrapInstallComposer: (dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:installComposer', dropletId),
    bootstrapEnsureKey: (dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:ensureKey', dropletId),
    bootstrapTestGithub: (dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:testGithub', dropletId),
    bootstrapCloneSample: (dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:cloneSample', dropletId),
    bootstrapMysqlRoot: (dropletId: number, password?: string) =>
      ipcRenderer.invoke('server:bootstrap:mysqlRoot', dropletId, password),
  },
}

contextBridge.exposeInMainWorld('doApi', api)

export type DoApi = typeof api
