import { contextBridge, ipcRenderer } from 'electron'
import type {
  CreateSitePayload,
  MysqlCreateUserPayload,
  OctoberInstallPayload,
  ServerCredentials,
} from '../shared/types'

type Result<T> = { ok: true; data: T } | { ok: false; error: string }

const api = {
  session: {
    status: (): Promise<
      Result<{ connected: boolean; server: ServerCredentials | null }>
    > => ipcRenderer.invoke('session:status'),
    login: (input: {
      host: string
      port?: number
      sshUser?: string
      sshPassword: string
      mysqlRootPassword?: string
      label?: string
    }): Promise<Result<ServerCredentials>> =>
      ipcRenderer.invoke('session:login', input),
    logout: (): Promise<Result<boolean>> => ipcRenderer.invoke('session:logout'),
  },
  server: {
    getCreds: (_dropletId: number) => ipcRenderer.invoke('server:creds:get'),
    saveCreds: (creds: ServerCredentials) =>
      ipcRenderer.invoke('server:creds:save', creds),
    test: (_dropletId: number) => ipcRenderer.invoke('server:test'),
    listDir: (_dropletId: number, remotePath: string) =>
      ipcRenderer.invoke('server:listDir', 1, remotePath),
    readFile: (_dropletId: number, remotePath: string) =>
      ipcRenderer.invoke('server:readFile', 1, remotePath),
    writeFile: (_dropletId: number, remotePath: string, content: string) =>
      ipcRenderer.invoke('server:writeFile', 1, remotePath, content),
    createFile: (_dropletId: number, remotePath: string, content?: string) =>
      ipcRenderer.invoke('server:createFile', 1, remotePath, content),
    createDir: (_dropletId: number, remotePath: string) =>
      ipcRenderer.invoke('server:createDir', 1, remotePath),
    deletePath: (
      _dropletId: number,
      remotePath: string,
      recursive?: boolean,
    ) => ipcRenderer.invoke('server:deletePath', 1, remotePath, recursive),
    apacheReload: (_dropletId: number) => ipcRenderer.invoke('server:apacheReload'),
    scanEnvs: (_dropletId: number) => ipcRenderer.invoke('server:scanEnvs'),
    mysqlUsers: (_dropletId: number) => ipcRenderer.invoke('server:mysql:users'),
    mysqlDatabases: (_dropletId: number) =>
      ipcRenderer.invoke('server:mysql:databases'),
    mysqlSetRootPassword: (_dropletId: number, newPassword: string) =>
      ipcRenderer.invoke('server:mysql:setRootPassword', 1, newPassword),
    mysqlCreateUser: (_dropletId: number, payload: MysqlCreateUserPayload) =>
      ipcRenderer.invoke('server:mysql:createUser', 1, payload),
    mysqlDropUser: (_dropletId: number, username: string, host?: string) =>
      ipcRenderer.invoke('server:mysql:dropUser', 1, username, host),
    mysqlQuery: (_dropletId: number, sql: string) =>
      ipcRenderer.invoke('server:mysql:query', 1, sql),
    sitesList: (_dropletId: number) => ipcRenderer.invoke('server:sites:list'),
    sitesCreate: (_dropletId: number, payload: CreateSitePayload) =>
      ipcRenderer.invoke('server:sites:create', 1, payload),
    sitesUpdateConf: (
      _dropletId: number,
      confPath: string,
      content: string,
    ) => ipcRenderer.invoke('server:sites:updateConf', 1, confPath, content),
    sitesUpdateEnv: (_dropletId: number, envPath: string, content: string) =>
      ipcRenderer.invoke('server:sites:updateEnv', 1, envPath, content),
    sitesLetsEncrypt: (
      _dropletId: number,
      domain: string,
      email: string,
      aliases?: string[],
    ) =>
      ipcRenderer.invoke(
        'server:sites:letsEncrypt',
        1,
        domain,
        email,
        aliases,
      ),
    sitesDisable: (_dropletId: number, confName: string) =>
      ipcRenderer.invoke('server:sites:disable', 1, confName),
    sitesDelete: (
      _dropletId: number,
      opts: {
        confName: string
        siteRoot?: string
        dropMysqlUser?: string
        dropMysqlDb?: string
        mysqlHost?: string
        removeFiles?: boolean
      },
    ) => ipcRenderer.invoke('server:sites:delete', 1, opts),
    apacheFixSsl: (_dropletId: number) =>
      ipcRenderer.invoke('server:apache:fixSsl'),
    octoberInstall: (_dropletId: number, payload: OctoberInstallPayload) =>
      ipcRenderer.invoke('server:october:install', 1, payload),
    octoberEnsure: (_dropletId: number, payload: OctoberInstallPayload) =>
      ipcRenderer.invoke('server:october:ensure', 1, payload),
    octoberHealth: (_dropletId: number, domain: string) =>
      ipcRenderer.invoke('server:october:health', 1, domain),
    octoberSecrets: (_dropletId: number, domain: string) =>
      ipcRenderer.invoke('server:october:secrets', 1, domain),
    bootstrapStatus: (_dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:status'),
    bootstrapDetect: (_dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:detect'),
    bootstrapInstallStack: (_dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:installStack'),
    bootstrapInstallComposer: (_dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:installComposer'),
    bootstrapEnsureKey: (_dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:ensureKey'),
    bootstrapTestGithub: (_dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:testGithub'),
    bootstrapCloneSample: (_dropletId: number) =>
      ipcRenderer.invoke('server:bootstrap:cloneSample'),
    bootstrapMysqlRoot: (_dropletId: number, password?: string) =>
      ipcRenderer.invoke('server:bootstrap:mysqlRoot', 1, password),
  },
}

contextBridge.exposeInMainWorld('scApi', api)

export type ScApi = typeof api
