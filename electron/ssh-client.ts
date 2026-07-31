import { Client, type ConnectConfig, type SFTPWrapper } from 'ssh2'
import type {
  EnvMysqlConfig,
  MysqlCreateUserPayload,
  MysqlUserRow,
  RemoteFileEntry,
  ServerCredentials,
} from '../shared/types'

export class SshError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SshError'
  }
}

function connectConfig(creds: ServerCredentials): ConnectConfig {
  return {
    host: creds.host,
    port: creds.port || 22,
    username: creds.sshUser || 'root',
    password: creds.sshPassword,
    readyTimeout: 20000,
    tryKeyboard: false,
  }
}

export function withConnection<T>(
  creds: ServerCredentials,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const client = new Client()
    let settled = false

    const fail = (err: unknown) => {
      if (settled) return
      settled = true
      try {
        client.end()
      } catch {
        /* ignore */
      }
      reject(err instanceof Error ? err : new SshError(String(err)))
    }

    client
      .on('ready', () => {
        void fn(client)
          .then((result) => {
            if (settled) return
            settled = true
            client.end()
            resolve(result)
          })
          .catch(fail)
      })
      .on('error', fail)
      .connect(connectConfig(creds))
  })
}

export function execCommand(
  client: Client,
  command: string,
  timeoutMs = 60000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new SshError(`Komut zaman aşımı (${timeoutMs}ms)`))
    }, timeoutMs)

    client.exec(command, (err, stream) => {
      if (err) {
        clearTimeout(timer)
        reject(err)
        return
      }
      let stdout = ''
      let stderr = ''
      stream
        .on('close', (code: number) => {
          clearTimeout(timer)
          resolve({ code: code ?? 0, stdout, stderr })
        })
        .on('data', (data: Buffer) => {
          stdout += data.toString('utf8')
        })
      stream.stderr.on('data', (data: Buffer) => {
        stderr += data.toString('utf8')
      })
    })
  })
}

function withSftp<T>(
  client: Client,
  fn: (sftp: SFTPWrapper) => Promise<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    client.sftp((err, sftp) => {
      if (err) {
        reject(err)
        return
      }
      void fn(sftp)
        .then(resolve)
        .catch(reject)
        .finally(() => {
          try {
            sftp.end()
          } catch {
            /* ignore */
          }
        })
    })
  })
}

export async function testConnection(creds: ServerCredentials) {
  return withConnection(creds, async (client) => {
    const r = await execCommand(client, 'uname -a && hostname && whoami')
    if (r.code !== 0) {
      throw new SshError(r.stderr || 'Bağlantı komutu başarısız')
    }
    return { ok: true, output: r.stdout.trim() }
  })
}

export async function listDir(
  creds: ServerCredentials,
  remotePath: string,
): Promise<RemoteFileEntry[]> {
  return withConnection(creds, (client) =>
    withSftp(client, (sftp) =>
      new Promise((resolve, reject) => {
        sftp.readdir(remotePath, (err, list) => {
          if (err) {
            reject(new SshError(`${remotePath}: ${err.message}`))
            return
          }
          const entries: RemoteFileEntry[] = list
            .map((item) => {
              const isDir = (item.attrs.mode! & 0o40000) === 0o40000
              const isFile = (item.attrs.mode! & 0o100000) === 0o100000
              return {
                name: item.filename,
                path: `${remotePath.replace(/\/$/, '')}/${item.filename}`,
                type: isDir ? 'dir' : isFile ? 'file' : 'other',
                size: item.attrs.size || 0,
                modifyTime: (item.attrs.mtime || 0) * 1000,
              } as RemoteFileEntry
            })
            .sort((a, b) => {
              if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
              return a.name.localeCompare(b.name)
            })
          resolve(entries)
        })
      }),
    ),
  )
}

export async function readFile(
  creds: ServerCredentials,
  remotePath: string,
  maxBytes = 2_000_000,
): Promise<string> {
  return withConnection(creds, (client) =>
    withSftp(client, (sftp) =>
      new Promise((resolve, reject) => {
        sftp.stat(remotePath, (statErr, stats) => {
          if (statErr) {
            reject(new SshError(statErr.message))
            return
          }
          if (stats.size > maxBytes) {
            reject(
              new SshError(
                `Dosya çok büyük (${stats.size} bayt). Limit ${maxBytes}.`,
              ),
            )
            return
          }
          const chunks: Buffer[] = []
          const stream = sftp.createReadStream(remotePath)
          stream.on('data', (c: Buffer) => chunks.push(c))
          stream.on('error', reject)
          stream.on('end', () => {
            resolve(Buffer.concat(chunks).toString('utf8'))
          })
        })
      }),
    ),
  )
}

export async function writeFile(
  creds: ServerCredentials,
  remotePath: string,
  content: string,
): Promise<boolean> {
  return withConnection(creds, (client) =>
    withSftp(client, (sftp) =>
      new Promise((resolve, reject) => {
        const stream = sftp.createWriteStream(remotePath)
        stream.on('error', reject)
        stream.on('close', () => resolve(true))
        stream.end(Buffer.from(content, 'utf8'))
      }),
    ),
  )
}

export async function createFile(
  creds: ServerCredentials,
  remotePath: string,
  content = '',
): Promise<boolean> {
  return writeFile(creds, remotePath, content)
}

export async function createDir(
  creds: ServerCredentials,
  remotePath: string,
): Promise<boolean> {
  return withConnection(creds, async (client) => {
    const r = await execCommand(
      client,
      `mkdir -p -- ${shellQuote(remotePath)}`,
    )
    if (r.code !== 0) throw new SshError(r.stderr || 'Klasör oluşturulamadı')
    return true
  })
}

export async function deletePath(
  creds: ServerCredentials,
  remotePath: string,
  recursive = false,
): Promise<boolean> {
  return withConnection(creds, async (client) => {
    const cmd = recursive
      ? `rm -rf -- ${shellQuote(remotePath)}`
      : `rm -f -- ${shellQuote(remotePath)}`
    const r = await execCommand(client, cmd)
    if (r.code !== 0) throw new SshError(r.stderr || 'Silinemedi')
    return true
  })
}

export async function apacheReload(creds: ServerCredentials) {
  return withConnection(creds, async (client) => {
    const check = await execCommand(client, 'apache2ctl configtest 2>&1')
    if (check.code !== 0) {
      throw new SshError(`configtest başarısız:\n${check.stdout || check.stderr}`)
    }
    const reload = await execCommand(
      client,
      'systemctl reload apache2 2>&1 || service apache2 reload 2>&1',
    )
    return {
      configtest: check.stdout.trim(),
      reload: (reload.stdout || reload.stderr).trim(),
      code: reload.code,
    }
  })
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

function b64(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64')
}

/** Run mysql as root using MYSQL_PWD via base64 to avoid shell metachar issues. */
export async function mysqlExec(
  creds: ServerCredentials,
  sql: string,
  opts: { asUser?: string; asPassword?: string } = {},
): Promise<string> {
  const user = opts.asUser || 'root'
  const pass =
    opts.asPassword !== undefined ? opts.asPassword : creds.mysqlRootPassword
  if (!pass && user === 'root') {
    throw new SshError('MySQL root şifresi kayıtlı değil.')
  }

  return withConnection(creds, async (client) => {
    const remoteScript = [
      '#!/bin/bash',
      'set -e',
      `PASS=$(printf '%s' '${b64(pass)}' | base64 -d)`,
      `SQL=$(printf '%s' '${b64(sql)}' | base64 -d)`,
      'export MYSQL_PWD="$PASS"',
      `mysql -u${user.replace(/[^a-zA-Z0-9_]/g, '')} -N -B -e "$SQL"`,
    ].join('\n')

    const path = `/tmp/doctl_mysql_${Date.now()}.sh`
    await withSftp(client, (sftp) =>
      new Promise<void>((resolve, reject) => {
        const ws = sftp.createWriteStream(path, { mode: 0o700 })
        ws.on('error', reject)
        ws.on('close', () => resolve())
        ws.end(Buffer.from(remoteScript, 'utf8'))
      }),
    )

    const r = await execCommand(client, `bash ${path}; rm -f ${path}`)
    if (r.code !== 0) {
      throw new SshError(r.stderr || r.stdout || 'MySQL komutu başarısız')
    }
    return r.stdout
  })
}

export async function mysqlListUsers(
  creds: ServerCredentials,
): Promise<MysqlUserRow[]> {
  const out = await mysqlExec(
    creds,
    "SELECT user, host FROM mysql.user ORDER BY user, host;",
  )
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [user, host] = line.split('\t')
      return { user: user || '', host: host || '%' }
    })
}

export async function mysqlListDatabases(
  creds: ServerCredentials,
): Promise<string[]> {
  const out = await mysqlExec(creds, 'SHOW DATABASES;')
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter(
      (d) =>
        d &&
        !['information_schema', 'performance_schema', 'mysql', 'sys'].includes(
          d,
        ),
    )
}

export async function mysqlSetRootPassword(
  creds: ServerCredentials,
  newPassword: string,
): Promise<boolean> {
  // Try modern ALTER USER then fallback
  try {
    await mysqlExec(
      creds,
      `ALTER USER 'root'@'localhost' IDENTIFIED BY '${escapeSql(newPassword)}'; FLUSH PRIVILEGES;`,
    )
  } catch {
    await mysqlExec(
      creds,
      `SET PASSWORD FOR 'root'@'localhost' = PASSWORD('${escapeSql(newPassword)}'); FLUSH PRIVILEGES;`,
    )
  }
  return true
}

export async function mysqlCreateUser(
  creds: ServerCredentials,
  payload: MysqlCreateUserPayload,
): Promise<boolean> {
  const host = payload.host || 'localhost'
  const privs = payload.privileges || 'ALL PRIVILEGES'
  const db = payload.database || '*'
  const grants = db === '*' ? '*.*' : `\`${db.replace(/`/g, '')}\`.*`

  const sql = [
    `CREATE USER IF NOT EXISTS '${escapeSql(payload.username)}'@'${escapeSql(host)}' IDENTIFIED BY '${escapeSql(payload.password)}';`,
    `GRANT ${privs} ON ${grants} TO '${escapeSql(payload.username)}'@'${escapeSql(host)}';`,
    'FLUSH PRIVILEGES;',
  ].join(' ')

  await mysqlExec(creds, sql)
  return true
}

export async function mysqlDropUser(
  creds: ServerCredentials,
  username: string,
  host = 'localhost',
): Promise<boolean> {
  await mysqlExec(
    creds,
    `DROP USER IF EXISTS '${escapeSql(username)}'@'${escapeSql(host)}'; FLUSH PRIVILEGES;`,
  )
  return true
}

function escapeSql(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

function parseEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    out[key] = val
  }
  return out
}

export async function scanWwwEnvs(
  creds: ServerCredentials,
  root = '/var/www',
): Promise<EnvMysqlConfig[]> {
  return withConnection(creds, async (client) => {
    // Find .env files up to depth 4 under /var/www
    const r = await execCommand(
      client,
      `find ${shellQuote(root)} -maxdepth 4 -type f -name '.env' 2>/dev/null | head -n 80`,
    )
    const paths = r.stdout
      .split('\n')
      .map((p) => p.trim())
      .filter(Boolean)

    const results: EnvMysqlConfig[] = []
    for (const envPath of paths) {
      try {
        const content = await readFileViaClient(client, envPath)
        const rawKeys = parseEnv(content)
        const siteDir = envPath.replace(/\/\.env$/, '')
        results.push({
          envPath,
          siteDir,
          DB_CONNECTION: rawKeys.DB_CONNECTION,
          DB_HOST: rawKeys.DB_HOST,
          DB_PORT: rawKeys.DB_PORT,
          DB_DATABASE: rawKeys.DB_DATABASE,
          DB_USERNAME: rawKeys.DB_USERNAME,
          DB_PASSWORD: rawKeys.DB_PASSWORD,
          rawKeys,
        })
      } catch {
        /* skip unreadable */
      }
    }
    return results
  })
}

function readFileViaClient(client: Client, remotePath: string): Promise<string> {
  return withSftp(client, (sftp) =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      const stream = sftp.createReadStream(remotePath)
      stream.on('data', (c: Buffer) => chunks.push(c))
      stream.on('error', reject)
      stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    }),
  )
}
