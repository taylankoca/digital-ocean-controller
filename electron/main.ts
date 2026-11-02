import {
  app,
  BrowserWindow,
  ipcMain,
  shell,
} from 'electron'
import path from 'path'
import { DigitalOceanClient, DoApiError } from './do-client'
import {
  deleteCustomPreset,
  deleteServerCredentials,
  getAllPresets,
  getServerCredentials,
  getSettings,
  getSiteSecret,
  getToken,
  listServerCredentials,
  saveCustomPreset,
  saveServerCredentials,
  saveSiteSecret,
  setSettings,
  setToken,
} from './store'
import * as ssh from './ssh-client'
import * as sites from './sites'
import * as october from './october'
import * as bootstrap from './bootstrap'
import type {
  CreateDnsRecordPayload,
  CreateDomainPayload,
  CreateDropletPayload,
  CreateSshKeyPayload,
  CreateAppPlatformPayload,
  DropletPreset,
  AppSettings,
  MysqlCreateUserPayload,
  ServerCredentials,
  CreateSitePayload,
  OctoberInstallPayload,
} from '../shared/types'
import { buildNextJsAppSpec } from '../shared/types'
import type { DoAppSpec } from './do-client'

let mainWindow: BrowserWindow | null = null

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: 'DigitalOcean Controller',
    backgroundColor: '#031B4E',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function clientOrThrow(): DigitalOceanClient {
  const token = getToken()
  if (!token) {
    throw new Error('API token tanımlı değil. Ayarlardan token girin.')
  }
  return new DigitalOceanClient(token)
}

function wrap<T>(fn: () => Promise<T>): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  return fn()
    .then((data) => ({ ok: true as const, data }))
    .catch((err: unknown) => {
      const message =
        err instanceof DoApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Bilinmeyen hata'
      return { ok: false as const, error: message }
    })
}

function registerIpc() {
  // Auth
  ipcMain.handle('auth:status', async () => {
    const token = getToken()
    if (!token) {
      return { ok: true, data: { connected: false, account: null } }
    }
    return wrap(async () => {
      const client = new DigitalOceanClient(token)
      const { account } = await client.getAccount()
      return { connected: true, account }
    })
  })

  ipcMain.handle('auth:setToken', async (_e, token: string) => {
    return wrap(async () => {
      const client = new DigitalOceanClient(token.trim())
      const { account } = await client.getAccount()
      setToken(token.trim())
      return { connected: true, account }
    })
  })

  ipcMain.handle('auth:clear', async () => {
    setToken(null)
    return { ok: true, data: { connected: false, account: null } }
  })

  // Settings
  ipcMain.handle('settings:get', async () => {
    return { ok: true, data: getSettings() }
  })

  ipcMain.handle('settings:set', async (_e, partial: Partial<AppSettings>) => {
    return { ok: true, data: setSettings(partial) }
  })

  // Presets
  ipcMain.handle('presets:list', async () => {
    return { ok: true, data: getAllPresets() }
  })

  ipcMain.handle('presets:save', async (_e, preset: DropletPreset) => {
    return { ok: true, data: saveCustomPreset(preset) }
  })

  ipcMain.handle('presets:delete', async (_e, id: string) => {
    return { ok: true, data: deleteCustomPreset(id) }
  })

  // Meta
  ipcMain.handle('meta:regions', async () =>
    wrap(async () => (await clientOrThrow().listRegions()).regions),
  )
  ipcMain.handle('meta:sizes', async () =>
    wrap(async () => (await clientOrThrow().listSizes()).sizes),
  )
  ipcMain.handle('meta:images', async (_e, type?: string) =>
    wrap(async () => (await clientOrThrow().listImages({ type })).images),
  )

  // Droplets
  ipcMain.handle('droplets:list', async () =>
    wrap(async () => (await clientOrThrow().listDroplets()).droplets),
  )
  ipcMain.handle('droplets:get', async (_e, id: number) =>
    wrap(async () => (await clientOrThrow().getDroplet(id)).droplet),
  )
  ipcMain.handle('droplets:create', async (_e, payload: CreateDropletPayload) =>
    wrap(async () => (await clientOrThrow().createDroplet(payload as unknown as Record<string, unknown>)).droplet),
  )
  ipcMain.handle('droplets:destroy', async (_e, id: number) =>
    wrap(async () => {
      await clientOrThrow().deleteDroplet(id)
      return true
    }),
  )
  ipcMain.handle(
    'droplets:action',
    async (
      _e,
      id: number,
      type: string,
      extra: Record<string, unknown> = {},
    ) =>
      wrap(async () => (await clientOrThrow().dropletAction(id, type, extra)).action),
  )

  // App Platform
  ipcMain.handle('apps:list', async () =>
    wrap(async () => (await clientOrThrow().listApps()).apps),
  )
  ipcMain.handle('apps:get', async (_e, id: string) =>
    wrap(async () => (await clientOrThrow().getApp(id)).app),
  )
  ipcMain.handle(
    'apps:create',
    async (_e, payload: CreateAppPlatformPayload) =>
      wrap(async () => {
        const spec = buildNextJsAppSpec(payload) as DoAppSpec
        return (await clientOrThrow().createApp(spec)).app
      }),
  )
  ipcMain.handle(
    'apps:update',
    async (_e, id: string, spec: Record<string, unknown>) =>
      wrap(
        async () =>
          (await clientOrThrow().updateApp(id, spec as DoAppSpec)).app,
      ),
  )
  ipcMain.handle('apps:delete', async (_e, id: string) =>
    wrap(async () => {
      await clientOrThrow().deleteApp(id)
      return true
    }),
  )
  ipcMain.handle('apps:deployments', async (_e, id: string) =>
    wrap(async () => (await clientOrThrow().listDeployments(id)).deployments),
  )
  ipcMain.handle('apps:redeploy', async (_e, id: string) =>
    wrap(
      async () => (await clientOrThrow().createDeployment(id, true)).deployment,
    ),
  )

  // Snapshots
  ipcMain.handle('snapshots:list', async () =>
    wrap(async () => (await clientOrThrow().listSnapshots()).snapshots),
  )
  ipcMain.handle('snapshots:delete', async (_e, id: number | string) =>
    wrap(async () => {
      await clientOrThrow().deleteSnapshot(id)
      return true
    }),
  )

  // SSH Keys
  ipcMain.handle('sshKeys:list', async () =>
    wrap(async () => (await clientOrThrow().listSshKeys()).ssh_keys),
  )
  ipcMain.handle('sshKeys:create', async (_e, payload: CreateSshKeyPayload) =>
    wrap(async () => (await clientOrThrow().createSshKey(payload)).ssh_key),
  )
  ipcMain.handle('sshKeys:delete', async (_e, id: number | string) =>
    wrap(async () => {
      await clientOrThrow().deleteSshKey(id)
      return true
    }),
  )

  // Domains
  ipcMain.handle('domains:list', async () =>
    wrap(async () => (await clientOrThrow().listDomains()).domains),
  )
  ipcMain.handle('domains:create', async (_e, payload: CreateDomainPayload) =>
    wrap(async () => (await clientOrThrow().createDomain(payload)).domain),
  )
  ipcMain.handle('domains:delete', async (_e, name: string) =>
    wrap(async () => {
      await clientOrThrow().deleteDomain(name)
      return true
    }),
  )

  // DNS
  ipcMain.handle('dns:list', async (_e, domain: string) =>
    wrap(async () => (await clientOrThrow().listDnsRecords(domain)).domain_records),
  )
  ipcMain.handle(
    'dns:create',
    async (_e, domain: string, payload: CreateDnsRecordPayload) =>
      wrap(
        async () =>
          (
            await clientOrThrow().createDnsRecord(
              domain,
              payload as unknown as Record<string, unknown>,
            )
          ).domain_record,
      ),
  )
  ipcMain.handle(
    'dns:update',
    async (
      _e,
      domain: string,
      recordId: number,
      payload: CreateDnsRecordPayload,
    ) =>
      wrap(
        async () =>
          (
            await clientOrThrow().updateDnsRecord(
              domain,
              recordId,
              payload as unknown as Record<string, unknown>,
            )
          ).domain_record,
      ),
  )
  ipcMain.handle(
    'dns:delete',
    async (_e, domain: string, recordId: number) =>
      wrap(async () => {
        await clientOrThrow().deleteDnsRecord(domain, recordId)
        return true
      }),
  )

  // Server credentials + SSH management
  ipcMain.handle('server:creds:get', async (_e, dropletId: number) => {
    return { ok: true, data: getServerCredentials(dropletId) }
  })
  ipcMain.handle('server:creds:list', async () => {
    return { ok: true, data: listServerCredentials() }
  })
  ipcMain.handle(
    'server:creds:save',
    async (_e, creds: ServerCredentials) => {
      return { ok: true, data: saveServerCredentials(creds) }
    },
  )
  ipcMain.handle('server:creds:delete', async (_e, dropletId: number) => {
    return { ok: true, data: deleteServerCredentials(dropletId) }
  })

  ipcMain.handle('server:test', async (_e, dropletId: number) =>
    wrap(async () => {
      const creds = requireCreds(dropletId)
      return ssh.testConnection(creds)
    }),
  )

  ipcMain.handle(
    'server:listDir',
    async (_e, dropletId: number, remotePath: string) =>
      wrap(async () => ssh.listDir(requireCreds(dropletId), remotePath)),
  )
  ipcMain.handle(
    'server:readFile',
    async (_e, dropletId: number, remotePath: string) =>
      wrap(async () => ssh.readFile(requireCreds(dropletId), remotePath)),
  )
  ipcMain.handle(
    'server:writeFile',
    async (_e, dropletId: number, remotePath: string, content: string) =>
      wrap(async () =>
        ssh.writeFile(requireCreds(dropletId), remotePath, content),
      ),
  )
  ipcMain.handle(
    'server:createFile',
    async (_e, dropletId: number, remotePath: string, content?: string) =>
      wrap(async () =>
        ssh.createFile(requireCreds(dropletId), remotePath, content || ''),
      ),
  )
  ipcMain.handle(
    'server:createDir',
    async (_e, dropletId: number, remotePath: string) =>
      wrap(async () => ssh.createDir(requireCreds(dropletId), remotePath)),
  )
  ipcMain.handle(
    'server:deletePath',
    async (_e, dropletId: number, remotePath: string, recursive?: boolean) =>
      wrap(async () =>
        ssh.deletePath(requireCreds(dropletId), remotePath, !!recursive),
      ),
  )
  ipcMain.handle('server:apacheReload', async (_e, dropletId: number) =>
    wrap(async () => ssh.apacheReload(requireCreds(dropletId))),
  )
  ipcMain.handle('server:scanEnvs', async (_e, dropletId: number) =>
    wrap(async () => ssh.scanWwwEnvs(requireCreds(dropletId))),
  )
  ipcMain.handle('server:mysql:users', async (_e, dropletId: number) =>
    wrap(async () => ssh.mysqlListUsers(requireCreds(dropletId))),
  )
  ipcMain.handle('server:mysql:databases', async (_e, dropletId: number) =>
    wrap(async () => ssh.mysqlListDatabases(requireCreds(dropletId))),
  )
  ipcMain.handle(
    'server:mysql:setRootPassword',
    async (_e, dropletId: number, newPassword: string) =>
      wrap(async () => {
        const creds = requireCreds(dropletId)
        await ssh.mysqlSetRootPassword(creds, newPassword)
        saveServerCredentials({ ...creds, mysqlRootPassword: newPassword })
        return true
      }),
  )
  ipcMain.handle(
    'server:mysql:createUser',
    async (_e, dropletId: number, payload: MysqlCreateUserPayload) =>
      wrap(async () =>
        ssh.mysqlCreateUser(requireCreds(dropletId), payload),
      ),
  )
  ipcMain.handle(
    'server:mysql:dropUser',
    async (_e, dropletId: number, username: string, host?: string) =>
      wrap(async () =>
        ssh.mysqlDropUser(requireCreds(dropletId), username, host || 'localhost'),
      ),
  )
  ipcMain.handle(
    'server:mysql:query',
    async (_e, dropletId: number, sql: string) =>
      wrap(async () => ssh.mysqlExec(requireCreds(dropletId), sql)),
  )

  // Site-centric management
  ipcMain.handle('server:sites:list', async (_e, dropletId: number) =>
    wrap(async () => sites.discoverSites(requireCreds(dropletId))),
  )
  ipcMain.handle(
    'server:sites:create',
    async (_e, dropletId: number, payload: CreateSitePayload) =>
      wrap(async () => sites.createSite(requireCreds(dropletId), payload)),
  )
  ipcMain.handle(
    'server:sites:updateConf',
    async (_e, dropletId: number, confPath: string, content: string) =>
      wrap(async () =>
        sites.updateSiteConf(requireCreds(dropletId), confPath, content),
      ),
  )
  ipcMain.handle(
    'server:sites:updateEnv',
    async (_e, dropletId: number, envPath: string, content: string) =>
      wrap(async () =>
        sites.updateSiteEnv(requireCreds(dropletId), envPath, content),
      ),
  )
  ipcMain.handle(
    'server:sites:letsEncrypt',
    async (
      _e,
      dropletId: number,
      domain: string,
      email: string,
      aliases?: string[],
    ) =>
      wrap(async () =>
        sites.issueLetsEncrypt(
          requireCreds(dropletId),
          domain,
          email,
          aliases || [],
        ),
      ),
  )
  ipcMain.handle(
    'server:sites:disable',
    async (_e, dropletId: number, confName: string) =>
      wrap(async () => sites.disableSite(requireCreds(dropletId), confName)),
  )
  ipcMain.handle(
    'server:sites:delete',
    async (
      _e,
      dropletId: number,
      opts: {
        confName: string
        siteRoot?: string
        dropMysqlUser?: string
        dropMysqlDb?: string
        mysqlHost?: string
        removeFiles?: boolean
      },
    ) =>
      wrap(async () => sites.deleteSite(requireCreds(dropletId), opts)),
  )
  ipcMain.handle('server:apache:fixSsl', async (_e, dropletId: number) =>
    wrap(async () => sites.fixSslConfs(requireCreds(dropletId))),
  )

  ipcMain.handle(
    'server:october:install',
    async (_e, dropletId: number, payload: OctoberInstallPayload) =>
      wrap(async () => {
        const result = await october.installOctober(
          requireCreds(dropletId),
          payload,
        )
        saveSiteSecret({
          dropletId,
          domain: result.domain,
          slug: result.slug,
          database: result.database,
          dbUser: result.dbUser,
          dbPassword: result.dbPassword,
          adminUsername: result.adminUsername,
          adminPassword: result.adminPassword,
          updatedAt: new Date().toISOString(),
        })
        return result
      }),
  )
  ipcMain.handle(
    'server:october:ensure',
    async (_e, dropletId: number, payload: OctoberInstallPayload) =>
      wrap(async () => {
        const result = await october.ensureOctober(
          requireCreds(dropletId),
          payload,
        )
        saveSiteSecret({
          dropletId,
          domain: result.domain,
          slug: result.slug,
          database: result.database,
          dbUser: result.dbUser,
          dbPassword: result.dbPassword,
          adminUsername: result.adminUsername,
          adminPassword: result.adminPassword,
          updatedAt: new Date().toISOString(),
        })
        return result
      }),
  )
  ipcMain.handle(
    'server:october:health',
    async (_e, dropletId: number, domain: string) =>
      wrap(async () =>
        october.checkOctoberSite(requireCreds(dropletId), domain),
      ),
  )
  ipcMain.handle(
    'server:october:secrets',
    async (_e, dropletId: number, domain: string) =>
      wrap(async () => {
        const local = getSiteSecret(dropletId, domain)
        if (local) return local
        const remote = await october.readInstallSecrets(
          requireCreds(dropletId),
          domain,
        )
        return remote
      }),
  )

  // Temel kurulum (LEMP + GitHub key + sample)
  ipcMain.handle('server:bootstrap:status', async (_e, dropletId: number) =>
    wrap(async () => bootstrap.fullBootstrapStatus(requireCreds(dropletId))),
  )
  ipcMain.handle('server:bootstrap:detect', async (_e, dropletId: number) =>
    wrap(async () => bootstrap.detectStack(requireCreds(dropletId))),
  )
  ipcMain.handle('server:bootstrap:installStack', async (_e, dropletId: number) =>
    wrap(async () => bootstrap.installStack(requireCreds(dropletId))),
  )
  ipcMain.handle('server:bootstrap:installComposer', async (_e, dropletId: number) =>
    wrap(async () => bootstrap.installComposer(requireCreds(dropletId))),
  )
  ipcMain.handle('server:bootstrap:ensureKey', async (_e, dropletId: number) =>
    wrap(async () => bootstrap.ensureGithubKey(requireCreds(dropletId))),
  )
  ipcMain.handle('server:bootstrap:testGithub', async (_e, dropletId: number) =>
    wrap(async () => bootstrap.testGithubAccess(requireCreds(dropletId))),
  )
  ipcMain.handle('server:bootstrap:cloneSample', async (_e, dropletId: number) =>
    wrap(async () => bootstrap.cloneSample(requireCreds(dropletId))),
  )
  ipcMain.handle(
    'server:bootstrap:mysqlRoot',
    async (_e, dropletId: number, password?: string) =>
      wrap(async () =>
        bootstrap.ensureMysqlRootPassword(requireCreds(dropletId), password),
      ),
  )
}

function requireCreds(dropletId: number): ServerCredentials {
  const creds = getServerCredentials(dropletId)
  if (!creds?.host || !creds.sshPassword) {
    throw new Error(
      'Bu droplet için SSH bilgileri kayıtlı değil. Önce kimlik bilgilerini kaydedin.',
    )
  }
  return creds
}

app.whenReady().then(() => {
  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
