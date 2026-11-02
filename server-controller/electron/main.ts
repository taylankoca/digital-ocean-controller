import { app, BrowserWindow, ipcMain, shell } from 'electron'
import path from 'path'
import * as ssh from './ssh-client'
import * as sites from './sites'
import * as october from './october'
import * as bootstrap from './bootstrap'
import {
  clearServer,
  getServer,
  getSiteSecret,
  saveServer,
  saveSiteSecret,
} from './store'
import type {
  CreateSitePayload,
  MysqlCreateUserPayload,
  OctoberInstallPayload,
  ServerCredentials,
} from '../shared/types'

let mainWindow: BrowserWindow | null = null

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: 'Server Controller',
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
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function wrap<T>(
  fn: () => Promise<T>,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  return fn()
    .then((data) => ({ ok: true as const, data }))
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : 'Bilinmeyen hata'
      return { ok: false as const, error: message }
    })
}

function requireCreds(): ServerCredentials {
  const creds = getServer()
  if (!creds?.host || !creds.sshPassword) {
    throw new Error('Sunucu girişi yok. Host ve root şifresini kaydedin.')
  }
  return creds
}

function registerIpc() {
  ipcMain.handle('session:status', async () => {
    const server = getServer()
    return {
      ok: true,
      data: { connected: !!(server?.host && server.sshPassword), server },
    }
  })

  ipcMain.handle(
    'session:login',
    async (
      _e,
      input: {
        host: string
        port?: number
        sshUser?: string
        sshPassword: string
        mysqlRootPassword?: string
        label?: string
      },
    ) =>
      wrap(async () => {
        const creds: ServerCredentials = {
          dropletId: 1,
          label: input.label?.trim() || input.host.trim(),
          host: input.host.trim(),
          port: input.port || 22,
          sshUser: (input.sshUser || 'root').trim() || 'root',
          sshPassword: input.sshPassword,
          mysqlRootPassword: input.mysqlRootPassword || '',
          updatedAt: '',
        }
        await ssh.testConnection(creds)
        return saveServer(creds)
      }),
  )

  ipcMain.handle('session:logout', async () => {
    clearServer()
    return { ok: true, data: true }
  })

  ipcMain.handle('server:creds:get', async () => {
    return { ok: true, data: getServer() }
  })
  ipcMain.handle('server:creds:save', async (_e, creds: ServerCredentials) => {
    return { ok: true, data: saveServer(creds) }
  })

  ipcMain.handle('server:test', async () =>
    wrap(async () => ssh.testConnection(requireCreds())),
  )
  ipcMain.handle('server:listDir', async (_e, _id: number, remotePath: string) =>
    wrap(async () => ssh.listDir(requireCreds(), remotePath)),
  )
  ipcMain.handle('server:readFile', async (_e, _id: number, remotePath: string) =>
    wrap(async () => ssh.readFile(requireCreds(), remotePath)),
  )
  ipcMain.handle(
    'server:writeFile',
    async (_e, _id: number, remotePath: string, content: string) =>
      wrap(async () => ssh.writeFile(requireCreds(), remotePath, content)),
  )
  ipcMain.handle(
    'server:createFile',
    async (_e, _id: number, remotePath: string, content?: string) =>
      wrap(async () =>
        ssh.createFile(requireCreds(), remotePath, content || ''),
      ),
  )
  ipcMain.handle('server:createDir', async (_e, _id: number, remotePath: string) =>
    wrap(async () => ssh.createDir(requireCreds(), remotePath)),
  )
  ipcMain.handle(
    'server:deletePath',
    async (_e, _id: number, remotePath: string, recursive?: boolean) =>
      wrap(async () => ssh.deletePath(requireCreds(), remotePath, !!recursive)),
  )
  ipcMain.handle('server:apacheReload', async () =>
    wrap(async () => ssh.apacheReload(requireCreds())),
  )
  ipcMain.handle('server:scanEnvs', async () =>
    wrap(async () => ssh.scanWwwEnvs(requireCreds())),
  )
  ipcMain.handle('server:mysql:users', async () =>
    wrap(async () => ssh.mysqlListUsers(requireCreds())),
  )
  ipcMain.handle('server:mysql:databases', async () =>
    wrap(async () => ssh.mysqlListDatabases(requireCreds())),
  )
  ipcMain.handle(
    'server:mysql:setRootPassword',
    async (_e, _id: number, newPassword: string) =>
      wrap(async () => {
        const creds = requireCreds()
        await ssh.mysqlSetRootPassword(creds, newPassword)
        saveServer({ ...creds, mysqlRootPassword: newPassword })
        return true
      }),
  )
  ipcMain.handle(
    'server:mysql:createUser',
    async (_e, _id: number, payload: MysqlCreateUserPayload) =>
      wrap(async () => ssh.mysqlCreateUser(requireCreds(), payload)),
  )
  ipcMain.handle(
    'server:mysql:dropUser',
    async (_e, _id: number, username: string, host?: string) =>
      wrap(async () =>
        ssh.mysqlDropUser(requireCreds(), username, host || 'localhost'),
      ),
  )
  ipcMain.handle('server:mysql:query', async (_e, _id: number, sql: string) =>
    wrap(async () => ssh.mysqlExec(requireCreds(), sql)),
  )

  ipcMain.handle('server:sites:list', async () =>
    wrap(async () => sites.discoverSites(requireCreds())),
  )
  ipcMain.handle(
    'server:sites:create',
    async (_e, _id: number, payload: CreateSitePayload) =>
      wrap(async () => sites.createSite(requireCreds(), payload)),
  )
  ipcMain.handle(
    'server:sites:updateConf',
    async (_e, _id: number, confPath: string, content: string) =>
      wrap(async () => sites.updateSiteConf(requireCreds(), confPath, content)),
  )
  ipcMain.handle(
    'server:sites:updateEnv',
    async (_e, _id: number, envPath: string, content: string) =>
      wrap(async () => sites.updateSiteEnv(requireCreds(), envPath, content)),
  )
  ipcMain.handle(
    'server:sites:letsEncrypt',
    async (
      _e,
      _id: number,
      domain: string,
      email: string,
      aliases?: string[],
    ) =>
      wrap(async () =>
        sites.issueLetsEncrypt(requireCreds(), domain, email, aliases || []),
      ),
  )
  ipcMain.handle(
    'server:sites:disable',
    async (_e, _id: number, confName: string) =>
      wrap(async () => sites.disableSite(requireCreds(), confName)),
  )
  ipcMain.handle(
    'server:sites:delete',
    async (
      _e,
      _id: number,
      opts: {
        confName: string
        siteRoot?: string
        dropMysqlUser?: string
        dropMysqlDb?: string
        mysqlHost?: string
        removeFiles?: boolean
      },
    ) => wrap(async () => sites.deleteSite(requireCreds(), opts)),
  )
  ipcMain.handle('server:apache:fixSsl', async () =>
    wrap(async () => sites.fixSslConfs(requireCreds())),
  )

  ipcMain.handle(
    'server:october:install',
    async (_e, _id: number, payload: OctoberInstallPayload) =>
      wrap(async () => {
        const result = await october.installOctober(requireCreds(), payload)
        saveSiteSecret({
          dropletId: 1,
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
    async (_e, _id: number, payload: OctoberInstallPayload) =>
      wrap(async () => {
        const result = await october.ensureOctober(requireCreds(), payload)
        saveSiteSecret({
          dropletId: 1,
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
    async (_e, _id: number, domain: string) =>
      wrap(async () => october.checkOctoberSite(requireCreds(), domain)),
  )
  ipcMain.handle(
    'server:october:secrets',
    async (_e, _id: number, domain: string) =>
      wrap(async () => {
        const local = getSiteSecret(domain)
        if (local) return local
        return october.readInstallSecrets(requireCreds(), domain)
      }),
  )

  ipcMain.handle('server:bootstrap:status', async () =>
    wrap(async () => bootstrap.fullBootstrapStatus(requireCreds())),
  )
  ipcMain.handle('server:bootstrap:detect', async () =>
    wrap(async () => bootstrap.detectStack(requireCreds())),
  )
  ipcMain.handle('server:bootstrap:installStack', async () =>
    wrap(async () => bootstrap.installStack(requireCreds())),
  )
  ipcMain.handle('server:bootstrap:installComposer', async () =>
    wrap(async () => bootstrap.installComposer(requireCreds())),
  )
  ipcMain.handle('server:bootstrap:ensureKey', async () =>
    wrap(async () => bootstrap.ensureGithubKey(requireCreds())),
  )
  ipcMain.handle('server:bootstrap:testGithub', async () =>
    wrap(async () => bootstrap.testGithubAccess(requireCreds())),
  )
  ipcMain.handle('server:bootstrap:cloneSample', async () =>
    wrap(async () => bootstrap.cloneSample(requireCreds())),
  )
  ipcMain.handle(
    'server:bootstrap:mysqlRoot',
    async (_e, _id: number, password?: string) =>
      wrap(async () =>
        bootstrap.ensureMysqlRootPassword(requireCreds(), password),
      ),
  )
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
