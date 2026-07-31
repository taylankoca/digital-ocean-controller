import { Client } from 'ssh2'
import type {
  CreateSitePayload,
  CreateSiteResult,
  EnvMysqlConfig,
  ManagedSite,
  ServerCredentials,
} from '../shared/types'
import {
  SshError,
  execCommand,
  withConnection,
} from './ssh-client'
import { auditAndFixSslConfs } from './apache-ssl'

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

function b64(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64')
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

async function readText(client: Client, remotePath: string): Promise<string> {
  const r = await execCommand(
    client,
    `python3 -c "import pathlib,sys; p=pathlib.Path(sys.argv[1]); sys.stdout.write(p.read_text(encoding='utf-8', errors='replace'))" ${shellQuote(remotePath)} 2>/dev/null || cat -- ${shellQuote(remotePath)}`,
  )
  if (r.code !== 0) throw new SshError(`Okunamadı: ${remotePath}`)
  return r.stdout
}

async function writeText(
  client: Client,
  remotePath: string,
  content: string,
): Promise<void> {
  const contentB64 = b64(content)
  const pathB64 = b64(remotePath)
  const r = await execCommand(
    client,
    [
      'python3 - <<\'PY\'',
      'import base64, pathlib',
      `p = pathlib.Path(base64.b64decode('${pathB64}').decode())`,
      'p.parent.mkdir(parents=True, exist_ok=True)',
      `p.write_bytes(base64.b64decode('${contentB64}'))`,
      'PY',
    ].join('\n'),
  )
  if (r.code !== 0) {
    const fb = await execCommand(
      client,
      `mkdir -p -- $(dirname -- ${shellQuote(remotePath)}) && printf '%s' '${contentB64}' | base64 -d > ${shellQuote(remotePath)}`,
    )
    if (fb.code !== 0) {
      throw new SshError(`Yazılamadı: ${remotePath}\n${fb.stderr || r.stderr}`)
    }
  }
}

async function mysqlOnClient(
  client: Client,
  rootPass: string,
  sql: string,
): Promise<string> {
  if (!rootPass) throw new SshError('MySQL root şifresi yok')
  const script = [
    '#!/bin/bash',
    'set -e',
    `PASS=$(printf '%s' '${b64(rootPass)}' | base64 -d)`,
    `SQL=$(printf '%s' '${b64(sql)}' | base64 -d)`,
    'export MYSQL_PWD="$PASS"',
    'mysql -uroot -N -B -e "$SQL"',
  ].join('\n')
  const tmp = `/tmp/doctl_sites_mysql_${Date.now()}.sh`
  await writeText(client, tmp, script)
  const r = await execCommand(client, `chmod 700 ${tmp} && bash ${tmp}; rm -f ${tmp}`)
  if (r.code !== 0) throw new SshError(r.stderr || r.stdout || 'MySQL hatası')
  return r.stdout
}

function parseVhost(conf: string): {
  domains: string[]
  documentRoot: string | null
  sslCert: string | null
  sslEnabled: boolean
} {
  const domains: string[] = []
  let documentRoot: string | null = null
  let sslCert: string | null = null

  for (const raw of conf.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const sn = line.match(/^ServerName\s+(\S+)/i)
    if (sn) domains.push(sn[1].toLowerCase())
    const sa = line.match(/^ServerAlias\s+(.+)/i)
    if (sa) {
      for (const a of sa[1].split(/\s+/)) {
        if (a && a !== '*') domains.push(a.toLowerCase())
      }
    }
    const dr = line.match(/^DocumentRoot\s+(\S+)/i)
    if (dr && !documentRoot) {
      documentRoot = dr[1].replace(/["']/g, '')
    }
    const cert = line.match(/^SSLCertificateFile\s+(\S+)/i)
    if (cert) sslCert = cert[1].replace(/["']/g, '')
  }

  const unique = [...new Set(domains)]
  return {
    domains: unique,
    documentRoot,
    sslCert,
    sslEnabled: /SSLEngine\s+on/i.test(conf) || !!sslCert || /:443/.test(conf),
  }
}

function siteRootFromDocRoot(docRoot: string): string {
  if (docRoot.endsWith('/public')) return docRoot.replace(/\/public$/, '')
  return docRoot
}

function slugifyDomain(domain: string): string {
  return domain
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 16)
}

function randomPass(len = 20): string {
  const chars =
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%'
  let out = ''
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)]
  }
  return out
}

async function findEnvNear(
  client: Client,
  docRoot: string | null,
): Promise<EnvMysqlConfig | null> {
  if (!docRoot) return null
  const siteRoot = siteRootFromDocRoot(docRoot)
  const candidates = [
    `${siteRoot}/.env`,
    `${docRoot}/.env`,
    `${siteRoot}/config/.env`,
  ]
  for (const envPath of candidates) {
    const check = await execCommand(
      client,
      `test -f ${shellQuote(envPath)} && echo OK`,
    )
    if (!check.stdout.includes('OK')) continue
    try {
      const content = await readText(client, envPath)
      const rawKeys = parseEnv(content)
      return {
        envPath,
        siteDir: siteRoot,
        DB_CONNECTION: rawKeys.DB_CONNECTION,
        DB_HOST: rawKeys.DB_HOST,
        DB_PORT: rawKeys.DB_PORT,
        DB_DATABASE: rawKeys.DB_DATABASE,
        DB_USERNAME: rawKeys.DB_USERNAME,
        DB_PASSWORD: rawKeys.DB_PASSWORD,
        rawKeys,
      }
    } catch {
      /* continue */
    }
  }
  return null
}

async function leInfo(
  client: Client,
  domain: string,
): Promise<ManagedSite['letsEncrypt']> {
  const livePath = `/etc/letsencrypt/live/${domain}`
  const check = await execCommand(
    client,
    `test -d ${shellQuote(livePath)} && echo OK`,
  )
  if (!check.stdout.includes('OK')) {
    return { present: false, livePath: null, expiry: null }
  }
  const exp = await execCommand(
    client,
    `openssl x509 -enddate -noout -in ${shellQuote(`${livePath}/cert.pem`)} 2>/dev/null | cut -d= -f2`,
  )
  return {
    present: true,
    livePath,
    expiry: exp.stdout.trim() || null,
  }
}

function buildApacheConf(opts: {
  domain: string
  aliases: string[]
  docRoot: string
}): string {
  const aliasLine =
    opts.aliases.length > 0
      ? `    ServerAlias ${opts.aliases.join(' ')}\n`
      : ''
  return `<VirtualHost *:80>
    ServerName ${opts.domain}
${aliasLine}    DocumentRoot ${opts.docRoot}

    <Directory ${opts.docRoot}>
        Options FollowSymLinks
        AllowOverride All
        Require all granted
    </Directory>

    ErrorLog \${APACHE_LOG_DIR}/${opts.domain}-error.log
    CustomLog \${APACHE_LOG_DIR}/${opts.domain}-access.log combined
</VirtualHost>
`
}

function buildEnv(opts: {
  dbName: string
  dbUser: string
  dbPass: string
  dbHost: string
}): string {
  return `APP_DEBUG=false
APP_URL=

DB_CONNECTION=mysql
DB_HOST=${opts.dbHost}
DB_PORT=3306
DB_DATABASE=${opts.dbName}
DB_USERNAME=${opts.dbUser}
DB_PASSWORD=${opts.dbPass}
`
}

export async function discoverSites(
  creds: ServerCredentials,
): Promise<ManagedSite[]> {
  return withConnection(creds, async (client) => {
    const list = await execCommand(
      client,
      `ls -1 /etc/apache2/sites-enabled 2>/dev/null | head -n 200`,
    )
    const names = list.stdout
      .split('\n')
      .map((s) => s.trim())
      // Certbot -le-ssl.conf aynı siteyi iki kez gösterir — atla
      .filter(
        (s) =>
          s &&
          s !== '000-default.conf' &&
          s !== 'default-ssl.conf' &&
          !/-le-ssl\.conf$/i.test(s),
      )

    const sites: ManagedSite[] = []
    const seenDomains = new Set<string>()

    for (const name of names) {
      const enabledPath = `/etc/apache2/sites-enabled/${name}`
      const resolved = await execCommand(
        client,
        `readlink -f ${shellQuote(enabledPath)} 2>/dev/null || echo ${shellQuote(enabledPath)}`,
      )
      const confAvailablePath = resolved.stdout.trim() || enabledPath
      let conf = ''
      try {
        conf = await readText(client, enabledPath)
      } catch {
        continue
      }
      const parsed = parseVhost(conf)
      const domain =
        parsed.domains[0] ||
        name.replace(/\.conf$/i, '').replace(/-le-ssl$/i, '').toLowerCase()
      if (seenDomains.has(domain)) continue
      seenDomains.add(domain)

      const aliases = parsed.domains.slice(1)
      const documentRoot = parsed.documentRoot || ''
      const siteRoot = documentRoot ? siteRootFromDocRoot(documentRoot) : ''
      const env = await findEnvNear(client, documentRoot || null)
      const le = await leInfo(client, domain)

      const php = await execCommand(
        client,
        `test -n ${shellQuote(documentRoot)} && find ${shellQuote(documentRoot)} -maxdepth 2 -name '*.php' 2>/dev/null | head -n 1`,
      )
      const october = await execCommand(
        client,
        `test -f ${shellQuote(`${siteRoot}/modules/system/classes/PluginBase.php`)} && echo OCT || (test -f ${shellQuote(`${siteRoot}/artisan`)} && grep -qi october ${shellQuote(`${siteRoot}/composer.json`)} 2>/dev/null && echo OCT || true)`,
      )

      sites.push({
        id: name,
        domain,
        aliases,
        enabled: true,
        confPath: enabledPath,
        confAvailablePath,
        documentRoot,
        siteRoot,
        confSnippet: conf.slice(0, 4000),
        sslEnabled: parsed.sslEnabled || le.present,
        sslCertPath: parsed.sslCert,
        letsEncrypt: le,
        env,
        phpDetected: !!php.stdout.trim(),
        octoberDetected: october.stdout.includes('OCT'),
      })
    }

    // HTTP conf silinmiş ama *-le-ssl.conf kalmış → hâlâ yönlendirir; listele
    const allEnabled = await execCommand(
      client,
      `ls -1 /etc/apache2/sites-enabled 2>/dev/null | head -n 200`,
    )
    for (const name of allEnabled.stdout
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s && /-le-ssl\.conf$/i.test(s))) {
      const domain = name
        .replace(/-le-ssl\.conf$/i, '')
        .toLowerCase()
      if (seenDomains.has(domain)) continue
      seenDomains.add(domain)
      const enabledPath = `/etc/apache2/sites-enabled/${name}`
      let conf = ''
      try {
        conf = await readText(client, enabledPath)
      } catch {
        continue
      }
      const parsed = parseVhost(conf)
      const documentRoot = parsed.documentRoot || ''
      const siteRoot = documentRoot ? siteRootFromDocRoot(documentRoot) : ''
      const env = await findEnvNear(client, documentRoot || null)
      const le = await leInfo(client, domain)
      sites.push({
        id: name,
        domain,
        aliases: parsed.domains.slice(1),
        enabled: true,
        confPath: enabledPath,
        confAvailablePath: enabledPath,
        documentRoot,
        siteRoot,
        confSnippet: conf.slice(0, 4000),
        sslEnabled: true,
        sslCertPath: parsed.sslCert,
        letsEncrypt: le,
        env,
        phpDetected: false,
        octoberDetected: false,
      })
    }

    // Also surface www dirs with .env but no vhost
    const envScan = await execCommand(
      client,
      `find /var/www -maxdepth 3 -type f -name '.env' 2>/dev/null | head -n 60`,
    )
    const knownRoots = new Set(
      sites.map((s) => s.siteRoot).filter(Boolean),
    )
    for (const envPath of envScan.stdout.split('\n').map((s) => s.trim()).filter(Boolean)) {
      const siteRoot = envPath.replace(/\/\.env$/, '')
      if (knownRoots.has(siteRoot)) continue
      // sample ve sistem klasörlerini listeye alma
      const folder = siteRoot.split('/').pop() || siteRoot
      if (
        folder === 'sample' ||
        folder === 'html' ||
        folder === 'html_backup' ||
        siteRoot === '/var/www'
      ) {
        continue
      }
      try {
        const content = await readText(client, envPath)
        const rawKeys = parseEnv(content)
        // Domain tahmini: APP_URL veya klasör adı
        let domain = folder
        if (rawKeys.APP_URL) {
          try {
            domain = new URL(rawKeys.APP_URL).hostname || folder
          } catch {
            /* keep folder */
          }
        }
        if (seenDomains.has(domain.toLowerCase())) continue
        seenDomains.add(domain.toLowerCase())

        sites.push({
          id: `orphan:${folder}`,
          domain: domain.toLowerCase(),
          aliases: [],
          enabled: false,
          confPath: '',
          confAvailablePath: '',
          documentRoot: siteRoot,
          siteRoot,
          confSnippet: '',
          sslEnabled: false,
          sslCertPath: null,
          letsEncrypt: { present: false, livePath: null, expiry: null },
          env: {
            envPath,
            siteDir: siteRoot,
            DB_CONNECTION: rawKeys.DB_CONNECTION,
            DB_HOST: rawKeys.DB_HOST,
            DB_PORT: rawKeys.DB_PORT,
            DB_DATABASE: rawKeys.DB_DATABASE,
            DB_USERNAME: rawKeys.DB_USERNAME,
            DB_PASSWORD: rawKeys.DB_PASSWORD,
            rawKeys,
          },
          phpDetected: true,
          octoberDetected: false,
        })
      } catch {
        /* skip */
      }
    }

    return sites.sort((a, b) => a.domain.localeCompare(b.domain))
  })
}

export async function createSite(
  creds: ServerCredentials,
  payload: CreateSitePayload,
): Promise<CreateSiteResult> {
  const log: string[] = []
  const domain = payload.domain.trim().toLowerCase()
  if (!domain) throw new SshError('Domain gerekli')

  const aliases = (payload.aliases || [])
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean)
  const folder = (payload.folderName || domain).replace(/[^a-zA-Z0-9._-]/g, '')
  const siteRoot = `/var/www/${folder}`
  const publicDoc = payload.publicDocRoot !== false
  const docRoot = publicDoc ? `${siteRoot}/public` : siteRoot
  const slug = slugifyDomain(domain)
  const dbName = (payload.mysqlDatabase || slug).replace(/[^a-zA-Z0-9_]/g, '_')
  const dbUser = (payload.mysqlUsername || slug).replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 32)
  const dbPass = payload.mysqlPassword || randomPass()
  const dbHost = payload.mysqlHost || 'localhost'
  const confName = `${domain}.conf`
  const availablePath = `/etc/apache2/sites-available/${confName}`

  return withConnection(creds, async (client) => {
    log.push(`Klasör: ${siteRoot}`)
    await execCommand(
      client,
      `mkdir -p -- ${shellQuote(docRoot)} && chown -R www-data:www-data ${shellQuote(siteRoot)} 2>/dev/null || true`,
    )

    const indexPath = `${docRoot}/index.html`
    const hasIndex = await execCommand(
      client,
      `test -f ${shellQuote(indexPath)} || test -f ${shellQuote(`${docRoot}/index.php`)} && echo YES || echo NO`,
    )
    if (hasIndex.stdout.includes('NO')) {
      await writeText(
        client,
        indexPath,
        `<!doctype html><title>${domain}</title><h1>${domain}</h1><p>Kurulum hazır — dosyaları yükleyin.</p>`,
      )
      log.push('Geçici index.html yazıldı')
    }

    if (payload.createMysql !== false) {
      if (!creds.mysqlRootPassword) {
        throw new SshError('MySQL root şifresi kayıtlı değil')
      }
      log.push(`MySQL DB/user: ${dbName} / ${dbUser}`)
      await mysqlOnClient(
        client,
        creds.mysqlRootPassword,
        [
          `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
          `CREATE USER IF NOT EXISTS '${escapeSql(dbUser)}'@'${escapeSql(dbHost)}' IDENTIFIED BY '${escapeSql(dbPass)}';`,
          `GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${escapeSql(dbUser)}'@'${escapeSql(dbHost)}';`,
          'FLUSH PRIVILEGES;',
        ].join(' '),
      )
      log.push('MySQL database + kullanıcı oluşturuldu')
    }

    if (payload.writeEnv !== false) {
      const envPath = `${siteRoot}/.env`
      await writeText(
        client,
        envPath,
        buildEnv({ dbName, dbUser, dbPass, dbHost }),
      )
      log.push(`.env yazıldı: ${envPath}`)
    }

    const conf = buildApacheConf({ domain, aliases, docRoot })
    await writeText(client, availablePath, conf)
    log.push(`Apache conf: ${availablePath}`)

    await auditAndFixSslConfs(client, log)

    const en = await execCommand(
      client,
      `a2ensite ${shellQuote(confName)} 2>&1; apache2ctl configtest 2>&1`,
    )
    log.push(en.stdout.trim() || en.stderr.trim())
    if (en.code !== 0 && !/Syntax OK/i.test(en.stdout + en.stderr)) {
      throw new SshError(`Apache configtest başarısız:\n${en.stdout}\n${en.stderr}`)
    }
    await execCommand(
      client,
      'systemctl reload apache2 2>&1 || service apache2 reload 2>&1',
    )
    log.push('Apache reload OK')

    if (payload.enableSslCertbot) {
      const email = payload.certbotEmail || `admin@${domain}`
      log.push('Certbot başlatılıyor…')
      const cb = await execCommand(
        client,
        `certbot --apache -d ${shellQuote(domain)}${
          aliases.map((a) => ` -d ${shellQuote(a)}`).join('')
        } --non-interactive --agree-tos -m ${shellQuote(email)} --redirect 2>&1`,
        180000,
      )
      log.push(cb.stdout.trim() || cb.stderr.trim())
      if (cb.code !== 0) {
        log.push('Certbot uyarısı: sertifika alınamadı (DNS A kaydı / rate limit?)')
      }
    }

    // Return discovered site entry
    const all = await discoverSitesInner(client)
    const site =
      all.find((s) => s.domain === domain) ||
      ({
        id: confName,
        domain,
        aliases,
        enabled: true,
        confPath: `/etc/apache2/sites-enabled/${confName}`,
        confAvailablePath: availablePath,
        documentRoot: docRoot,
        siteRoot,
        confSnippet: conf,
        sslEnabled: !!payload.enableSslCertbot,
        sslCertPath: null,
        letsEncrypt: {
          present: !!payload.enableSslCertbot,
          livePath: `/etc/letsencrypt/live/${domain}`,
          expiry: null,
        },
        env: {
          envPath: `${siteRoot}/.env`,
          siteDir: siteRoot,
          DB_DATABASE: dbName,
          DB_USERNAME: dbUser,
          DB_PASSWORD: dbPass,
          DB_HOST: dbHost,
          rawKeys: {},
        },
        phpDetected: false,
        octoberDetected: false,
      } satisfies ManagedSite)

    log.push(`MySQL şifre (saklayın): ${dbPass}`)
    return { site, log }
  })
}

async function discoverSitesInner(client: Client): Promise<ManagedSite[]> {
  // lightweight: call same logic with a fake wrapper — reuse by exporting discover on connection
  // For simplicity after create, re-parse the conf we wrote is enough; full rediscover:
  const list = await execCommand(
    client,
    `ls -1 /etc/apache2/sites-enabled 2>/dev/null`,
  )
  const names = list.stdout
    .split('\n')
    .map((s) => s.trim())
    .filter(
      (s) =>
        s &&
        !s.startsWith('000-default') &&
        !/-le-ssl\.conf$/i.test(s),
    )
  const sites: ManagedSite[] = []
  const seen = new Set<string>()
  for (const name of names) {
    const enabledPath = `/etc/apache2/sites-enabled/${name}`
    try {
      const conf = await readText(client, enabledPath)
      const parsed = parseVhost(conf)
      const domain =
        parsed.domains[0] ||
        name.replace(/\.conf$/i, '').replace(/-le-ssl$/i, '').toLowerCase()
      if (seen.has(domain)) continue
      seen.add(domain)
      const documentRoot = parsed.documentRoot || ''
      const siteRoot = documentRoot ? siteRootFromDocRoot(documentRoot) : ''
      sites.push({
        id: name,
        domain,
        aliases: parsed.domains.slice(1),
        enabled: true,
        confPath: enabledPath,
        confAvailablePath: enabledPath,
        documentRoot,
        siteRoot,
        confSnippet: conf.slice(0, 2000),
        sslEnabled: parsed.sslEnabled,
        sslCertPath: parsed.sslCert,
        letsEncrypt: await leInfo(client, domain),
        env: await findEnvNear(client, documentRoot || null),
        phpDetected: false,
        octoberDetected: false,
      })
    } catch {
      /* skip */
    }
  }
  return sites
}

export async function updateSiteConf(
  creds: ServerCredentials,
  confAvailablePath: string,
  content: string,
): Promise<string> {
  return withConnection(creds, async (client) => {
    await writeText(client, confAvailablePath, content)
    const test = await execCommand(client, 'apache2ctl configtest 2>&1')
    if (test.code !== 0 && !/Syntax OK/i.test(test.stdout + test.stderr)) {
      throw new SshError(`configtest başarısız:\n${test.stdout}`)
    }
    await execCommand(
      client,
      'systemctl reload apache2 2>&1 || service apache2 reload 2>&1',
    )
    return test.stdout.trim()
  })
}

export async function updateSiteEnv(
  creds: ServerCredentials,
  envPath: string,
  content: string,
): Promise<boolean> {
  return withConnection(creds, async (client) => {
    await writeText(client, envPath, content)
    return true
  })
}

export async function issueLetsEncrypt(
  creds: ServerCredentials,
  domain: string,
  email: string,
  aliases: string[] = [],
): Promise<string> {
  return withConnection(creds, async (client) => {
    const r = await execCommand(
      client,
      `certbot --apache -d ${shellQuote(domain)}${
        aliases.map((a) => ` -d ${shellQuote(a)}`).join('')
      } --non-interactive --agree-tos -m ${shellQuote(email)} --redirect 2>&1`,
      180000,
    )
    if (r.code !== 0) {
      throw new SshError(r.stdout || r.stderr || 'Certbot başarısız')
    }
    return r.stdout
  })
}

export async function disableSite(
  creds: ServerCredentials,
  confName: string,
): Promise<string> {
  return withConnection(creds, async (client) => {
    const name = confName.replace(/^.*\//, '')
    const r = await execCommand(client, `a2dissite ${shellQuote(name)} 2>&1`)
    await execCommand(
      client,
      'systemctl reload apache2 2>&1 || service apache2 reload 2>&1',
    )
    return r.stdout || r.stderr
  })
}

export async function deleteSite(
  creds: ServerCredentials,
  opts: {
    confName: string
    siteRoot?: string
    dropMysqlUser?: string
    dropMysqlDb?: string
    mysqlHost?: string
    removeFiles?: boolean
  },
): Promise<string[]> {
  const log: string[] = []
  return withConnection(creds, async (client) => {
    const name = opts.confName.replace(/^.*\//, '')
    const base = name.replace(/\.conf$/i, '').replace(/-le-ssl$/i, '')
    const confs = [`${base}.conf`, `${base}-le-ssl.conf`]

    for (const conf of confs) {
      await execCommand(client, `a2dissite ${shellQuote(conf)} 2>&1 || true`)
      await execCommand(
        client,
        `rm -f ${shellQuote(`/etc/apache2/sites-enabled/${conf}`)} ${shellQuote(`/etc/apache2/sites-available/${conf}`)}`,
      )
      log.push(`Apache site kaldırıldı: ${conf}`)
    }

    // Let's Encrypt sertifikası / yenileme kalıntısı
    const certDel = await execCommand(
      client,
      `certbot delete --cert-name ${shellQuote(base)} --non-interactive 2>&1 || true`,
      60000,
    )
    const certOut = (certDel.stdout || certDel.stderr).trim()
    if (certOut) log.push(certOut)

    // Bu sertifikaya bakan başka site conf'ları kalmış olabilir → düzelt/disable
    log.push('SSL conf denetimi (silme sonrası)…')
    await auditAndFixSslConfs(client, log)

    if (opts.dropMysqlDb || opts.dropMysqlUser) {
      const host = opts.mysqlHost || 'localhost'
      const parts: string[] = []
      if (opts.dropMysqlUser) {
        parts.push(
          `DROP USER IF EXISTS '${escapeSql(opts.dropMysqlUser)}'@'${escapeSql(host)}';`,
        )
      }
      if (opts.dropMysqlDb) {
        parts.push(`DROP DATABASE IF EXISTS \`${opts.dropMysqlDb.replace(/`/g, '')}\`;`)
      }
      parts.push('FLUSH PRIVILEGES;')
      await mysqlOnClient(client, creds.mysqlRootPassword, parts.join(' '))
      log.push('MySQL kullanıcı/DB silindi')
    }

    if (opts.removeFiles && opts.siteRoot?.startsWith('/var/www/')) {
      await execCommand(client, `rm -rf -- ${shellQuote(opts.siteRoot)}`)
      log.push(`Dosyalar silindi: ${opts.siteRoot}`)
    }

    await execCommand(
      client,
      'systemctl reload apache2 2>&1 || service apache2 reload 2>&1',
    )
    log.push('Apache reload OK')
    return log
  })
}

/** Bozuk / karışmış SSL conf'ları düzelt (UI butonu) */
export async function fixSslConfs(
  creds: ServerCredentials,
): Promise<string[]> {
  const log: string[] = []
  return withConnection(creds, async (client) => {
    log.push('SSL conf denetimi başlıyor…')
    const r = await auditAndFixSslConfs(client, log)
    log.push(
      `Sonuç: ${r.ok} OK, ${r.fixed} düzeltildi, ${r.disabled} devre dışı`,
    )
    const t = await execCommand(client, 'apache2ctl configtest 2>&1')
    log.push((t.stdout || t.stderr).trim())
    if (/Syntax OK/i.test(t.stdout + t.stderr)) {
      await execCommand(
        client,
        'systemctl reload apache2 2>&1 || service apache2 reload 2>&1',
      )
      log.push('Apache reload OK')
    }
    return log
  })
}
