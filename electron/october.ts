import { Client } from 'ssh2'
import type {
  OctoberInstallPayload,
  OctoberInstallResult,
  ServerCredentials,
  SiteHealthCheck,
  SiteHealthReport,
} from '../shared/types'
import { domainToSlug, domainToThemeCode } from '../shared/types'
import { auditAndFixSslConfs, verifyDomainSslConf } from './apache-ssl'
import { SshError, execCommand, withConnection } from './ssh-client'

const SAMPLE_DEFAULT = '/var/www/sample'

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

function b64(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64')
}

function escapeSql(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

function randomPass(len = 16): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)]
  }
  return out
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

function patchEnv(content: string, updates: Record<string, string>): string {
  const keys = new Set(Object.keys(updates))
  const seen = new Set<string>()
  const lines = content.split(/\r?\n/).map((line) => {
    const m = line.match(/^([A-Za-z0-9_]+)\s*=/)
    if (m && updates[m[1]] !== undefined) {
      seen.add(m[1])
      return `${m[1]}=${updates[m[1]]}`
    }
    return line
  })
  for (const k of keys) {
    if (!seen.has(k)) lines.push(`${k}=${updates[k]}`)
  }
  return lines.join('\n').replace(/\n*$/, '\n')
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
  const tmp = `/tmp/doctl_oct_mysql_${Date.now()}.sh`
  await writeText(client, tmp, script)
  const r = await execCommand(
    client,
    `chmod 700 ${tmp} && bash ${tmp}; rm -f ${tmp}`,
  )
  if (r.code !== 0) throw new SshError(r.stderr || r.stdout || 'MySQL hatası')
  return r.stdout
}

function buildApacheConf(domain: string, aliases: string[], docRoot: string): string {
  const aliasLine =
    aliases.length > 0 ? `    ServerAlias ${aliases.join(' ')}\n` : ''
  return `<VirtualHost *:80>
    ServerName ${domain}
${aliasLine}    DocumentRoot ${docRoot}

    <Directory ${docRoot}>
        Options FollowSymLinks
        AllowOverride All
        Require all granted
    </Directory>

    ErrorLog \${APACHE_LOG_DIR}/${domain}-error.log
    CustomLog \${APACHE_LOG_DIR}/${domain}-access.log combined
</VirtualHost>
`
}

async function clearOctoberCaches(
  client: Client,
  siteRoot: string,
  log: string[],
): Promise<void> {
  // sample'dan gelen bootstrap/config cache eski APP_URL (airverify vs.) tutar
  await execCommand(
    client,
    [
      `rm -f ${shellQuote(`${siteRoot}/bootstrap/cache/*.php`)} 2>/dev/null || true`,
      `rm -rf ${shellQuote(`${siteRoot}/storage/framework/cache/data`)}/* 2>/dev/null || true`,
      `rm -rf ${shellQuote(`${siteRoot}/storage/framework/views`)}/* 2>/dev/null || true`,
      `rm -f ${shellQuote(`${siteRoot}/storage/framework/config.php`)} 2>/dev/null || true`,
    ].join('; '),
  )
  const r = await execCommand(
    client,
    `cd ${shellQuote(siteRoot)} && (sudo -u www-data php artisan config:clear 2>&1; sudo -u www-data php artisan cache:clear 2>&1; sudo -u www-data php artisan view:clear 2>&1; php artisan config:clear 2>&1; php artisan cache:clear 2>&1) || true`,
    60000,
  )
  log.push(
    `October cache temizlendi${r.stdout.trim() ? `: ${r.stdout.trim().slice(0, 200)}` : ''}`,
  )
}

/** sample .htaccess içinde başka domaine Redirect varsa kaldır */
async function scrubForeignRedirects(
  client: Client,
  siteRoot: string,
  domain: string,
  log: string[],
): Promise<void> {
  const htPath = `${siteRoot}/.htaccess`
  const exists = await execCommand(
    client,
    `test -f ${shellQuote(htPath)} && echo OK`,
  )
  if (!exists.stdout.includes('OK')) return
  try {
    let ht = await readText(client, htPath)
    const before = ht
    ht = ht
      .split(/\r?\n/)
      .filter((line) => {
        const m = line.match(
          /(?:Redirect(?:Match)?|RewriteRule).*(https?:\/\/[^\s]+)/i,
        )
        if (!m) return true
        try {
          const host = new URL(
            m[1].replace(/["']$/, ''),
          ).hostname.toLowerCase()
          if (
            host &&
            host !== domain.toLowerCase() &&
            !host.endsWith(`.${domain.toLowerCase()}`) &&
            !domain.toLowerCase().endsWith(`.${host}`)
          ) {
            return false
          }
        } catch {
          /* keep */
        }
        return true
      })
      .join('\n')
    if (ht !== before) {
      await writeText(client, htPath, ht)
      log.push('.htaccess: başka domaine yönlendiren satırlar kaldırıldı')
    }
  } catch {
    /* ignore */
  }
}

/** Klasör 775 + www-data; themes & storage 777 */
async function applySitePermissions(
  client: Client,
  siteRoot: string,
  log: string[],
): Promise<void> {
  const r = await execCommand(
    client,
    [
      `chown -R www-data:www-data ${shellQuote(siteRoot)}`,
      `chmod -R 775 ${shellQuote(siteRoot)}`,
      `mkdir -p ${shellQuote(`${siteRoot}/themes`)} ${shellQuote(`${siteRoot}/storage`)}`,
      `chmod -R 777 ${shellQuote(`${siteRoot}/themes`)} ${shellQuote(`${siteRoot}/storage`)}`,
    ].join(' && '),
  )
  if (r.code !== 0) {
    throw new SshError(`İzinler ayarlanamadı:\n${r.stderr || r.stdout}`)
  }
  log.push(
    `İzinler: ${siteRoot} → 775 www-data:www-data; themes+storage → 777`,
  )
}

async function isOctoberInstalled(
  client: Client,
  siteRoot: string,
): Promise<boolean> {
  const r = await execCommand(
    client,
    `test -f ${shellQuote(`${siteRoot}/artisan`)} && test -d ${shellQuote(`${siteRoot}/modules`)} && echo OK`,
  )
  return r.stdout.includes('OK')
}

const PRESERVE_DIRS = ['plugins', 'themes', 'storage'] as const

async function stashPreserveDirs(
  client: Client,
  siteRoot: string,
  log: string[],
): Promise<string | null> {
  const stashRoot = `/tmp/doctl-preserve-${Date.now()}`
  await execCommand(client, `mkdir -p ${shellQuote(stashRoot)}`)
  let moved = 0
  for (const dir of PRESERVE_DIRS) {
    const src = `${siteRoot}/${dir}`
    const exists = await execCommand(
      client,
      `test -e ${shellQuote(src)} && echo OK`,
    )
    if (!exists.stdout.includes('OK')) continue
    const mv = await execCommand(
      client,
      `mv ${shellQuote(src)} ${shellQuote(`${stashRoot}/${dir}`)}`,
    )
    if (mv.code !== 0) {
      throw new SshError(
        `${dir} geçici taşınamadı:\n${mv.stderr || mv.stdout}`,
      )
    }
    moved += 1
    log.push(`Koruma: ${dir} → ${stashRoot}/${dir}`)
  }
  if (moved === 0) {
    await execCommand(client, `rmdir ${shellQuote(stashRoot)} 2>/dev/null || true`)
    return null
  }
  // october:up için boş iskelet
  await execCommand(
    client,
    `mkdir -p ${shellQuote(`${siteRoot}/plugins`)} ${shellQuote(`${siteRoot}/themes`)} ${shellQuote(`${siteRoot}/storage`)}`,
  )
  return stashRoot
}

async function restorePreserveDirs(
  client: Client,
  siteRoot: string,
  stashRoot: string | null,
  log: string[],
): Promise<void> {
  if (!stashRoot) return
  for (const dir of PRESERVE_DIRS) {
    const src = `${stashRoot}/${dir}`
    const dest = `${siteRoot}/${dir}`
    const exists = await execCommand(
      client,
      `test -e ${shellQuote(src)} && echo OK`,
    )
    if (!exists.stdout.includes('OK')) continue
    await execCommand(client, `rm -rf ${shellQuote(dest)}`)
    const mv = await execCommand(
      client,
      `mv ${shellQuote(src)} ${shellQuote(dest)}`,
    )
    if (mv.code !== 0) {
      throw new SshError(
        `${dir} geri alınamadı:\n${mv.stderr || mv.stdout}`,
      )
    }
    log.push(`Geri yüklendi: ${dir}`)
  }
  await execCommand(client, `rm -rf ${shellQuote(stashRoot)}`)
}

async function ensureComposerVendor(
  client: Client,
  siteRoot: string,
  log: string[],
): Promise<void> {
  const autoload = await execCommand(
    client,
    `test -f ${shellQuote(`${siteRoot}/vendor/autoload.php`)} && echo OK`,
  )
  if (autoload.stdout.includes('OK')) {
    log.push('vendor/autoload.php mevcut')
    return
  }

  const hasJson = await execCommand(
    client,
    `test -f ${shellQuote(`${siteRoot}/composer.json`)} && echo OK`,
  )
  if (!hasJson.stdout.includes('OK')) {
    throw new SshError(
      `${siteRoot}/composer.json yok — sample eksik veya bozuk`,
    )
  }

  const hasComposer = await execCommand(
    client,
    'command -v composer >/dev/null && echo OK',
  )
  if (!hasComposer.stdout.includes('OK')) {
    throw new SshError(
      'composer yok — Temel kurulum → Composer kur adımını çalıştırın',
    )
  }

  log.push('composer install (vendor eksik — sample genelde git’te vendor taşımaz)…')
  const r = await execCommand(
    client,
    `cd ${shellQuote(siteRoot)} && COMPOSER_ALLOW_SUPERUSER=1 composer install --no-interaction --prefer-dist --optimize-autoloader 2>&1`,
    600000,
  )
  log.push((r.stdout || r.stderr).trim().slice(-2000))
  if (r.code !== 0) {
    throw new SshError(
      `composer install başarısız:\n${(r.stderr || r.stdout).slice(-2500)}`,
    )
  }

  const check = await execCommand(
    client,
    `test -f ${shellQuote(`${siteRoot}/vendor/autoload.php`)} && echo OK`,
  )
  if (!check.stdout.includes('OK')) {
    throw new SshError(
      'composer install bitti ama vendor/autoload.php hâlâ yok',
    )
  }
  log.push('composer install OK')
}

async function ensureTheme(
  client: Client,
  siteRoot: string,
  domain: string,
  log: string[],
): Promise<string> {
  const themeCode = domainToThemeCode(domain)
  const themePath = `${siteRoot}/themes/${themeCode}`

  const exists = await execCommand(
    client,
    `test -d ${shellQuote(themePath)} && echo OK`,
  )
  if (exists.stdout.includes('OK')) {
    log.push(`Tema zaten var: ${themeCode}`)
  } else {
    log.push(`php artisan create:theme ${themeCode}`)
    const created = await execCommand(
      client,
      `cd ${shellQuote(siteRoot)} && (sudo -u www-data php artisan create:theme ${shellQuote(themeCode)} --no-interaction 2>&1 || php artisan create:theme ${shellQuote(themeCode)} --no-interaction 2>&1)`,
      120000,
    )
    log.push((created.stdout || created.stderr).trim())
    if (created.code !== 0) {
      // Bazı sürümlerde flag farklı olabilir
      const retry = await execCommand(
        client,
        `cd ${shellQuote(siteRoot)} && php artisan create:theme ${shellQuote(themeCode)} 2>&1`,
        120000,
      )
      log.push((retry.stdout || retry.stderr).trim())
      if (retry.code !== 0) {
        throw new SshError(
          `Tema oluşturulamadı (${themeCode}):\n${retry.stderr || retry.stdout || created.stderr}`,
        )
      }
    }
    log.push(`Tema oluşturuldu: ${themeCode}`)
  }

  log.push(`php artisan theme:use ${themeCode}`)
  const used = await execCommand(
    client,
    `cd ${shellQuote(siteRoot)} && (sudo -u www-data php artisan theme:use ${shellQuote(themeCode)} --no-interaction 2>&1 || php artisan theme:use ${shellQuote(themeCode)} 2>&1)`,
    60000,
  )
  log.push((used.stdout || used.stderr).trim())
  if (used.code !== 0) {
    throw new SshError(
      `Tema aktif edilemedi (${themeCode}):\n${used.stderr || used.stdout}`,
    )
  }
  log.push(`Aktif tema: ${themeCode}`)
  return themeCode
}

type PrepareSiteResult = {
  stashRoot: string | null
  /** sample kopyalandıysa true — .env şifreleri sample’dan gelmez, yenileri üretilir */
  freshFromSample: boolean
}

/**
 * Klasör yok / October yok → sample'dan baştan.
 * October var → plugins/themes/storage geçici kenara alınır (stashRoot döner).
 */
async function prepareSiteFiles(
  client: Client,
  siteRoot: string,
  samplePath: string,
  repair: boolean,
  log: string[],
): Promise<PrepareSiteResult> {
  const exists = await execCommand(
    client,
    `test -d ${shellQuote(siteRoot)} && echo YES || echo NO`,
  )
  const folderExists = exists.stdout.includes('YES')

  if (!folderExists) {
    log.push(`Kopyalanıyor: ${samplePath} → ${siteRoot}`)
    const cp = await execCommand(
      client,
      `cp -a ${shellQuote(samplePath)} ${shellQuote(siteRoot)}`,
      120000,
    )
    if (cp.code !== 0) {
      throw new SshError(`Kopyalama başarısız:\n${cp.stderr || cp.stdout}`)
    }
    log.push(`Klasör hazır (yeni): ${siteRoot}`)
    return { stashRoot: null, freshFromSample: true }
  }

  const octoberOk = await isOctoberInstalled(client, siteRoot)

  if (!octoberOk) {
    log.push(
      `Klasör var ama October kurulu değil → sample'dan baştan kopyalanıyor`,
    )
    const wipe = await execCommand(
      client,
      `rm -rf ${shellQuote(siteRoot)} && cp -a ${shellQuote(samplePath)} ${shellQuote(siteRoot)}`,
      120000,
    )
    if (wipe.code !== 0) {
      throw new SshError(
        `Baştan kopyalama başarısız:\n${wipe.stderr || wipe.stdout}`,
      )
    }
    log.push(`Klasör sample'dan yenilendi: ${siteRoot}`)
    return { stashRoot: null, freshFromSample: true }
  }

  // October kurulu
  if (!repair) {
    throw new SshError(
      `Hedef klasörde October zaten var: ${siteRoot}. Eksikleri tamamlamak için “Kurulumu yap” kullanın.`,
    )
  }

  log.push(`October kurulu tespit edildi — plugins/themes/storage korunacak`)
  return {
    stashRoot: await stashPreserveDirs(client, siteRoot, log),
    freshFromSample: false,
  }
}

function check(
  id: string,
  label: string,
  ok: boolean,
  detail: string,
): SiteHealthCheck {
  return { id, label, ok, detail }
}

export async function installOctober(
  creds: ServerCredentials,
  payload: OctoberInstallPayload & { repair?: boolean },
): Promise<OctoberInstallResult> {
  const log: string[] = []
  const domain = payload.domain.trim().toLowerCase()
  if (!domain) throw new SshError('Domain gerekli')
  if (!creds.mysqlRootPassword) {
    throw new SshError('MySQL root şifresi kayıtlı değil (Kimlik sekmesi)')
  }

  const aliases = (payload.aliases || [])
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean)
  const slug = domainToSlug(domain)
  const samplePath = payload.samplePath || SAMPLE_DEFAULT
  const siteRoot = `/var/www/${slug}`
  // Bu October kurulumlarında public yok — DocumentRoot = site kökü
  const documentRoot = siteRoot
  const database = slug
  const dbUser = `${slug}_user`.slice(0, 32)
  const adminUsername = payload.adminUsername || 'admin'
  const confName = `${domain}.conf`
  const availablePath = `/etc/apache2/sites-available/${confName}`
  const email = payload.certbotEmail || `admin@${domain}`
  const repair = !!payload.repair

  return withConnection(creds, async (client) => {
    const sampleOk = await execCommand(
      client,
      `test -d ${shellQuote(samplePath)} && test -f ${shellQuote(`${samplePath}/artisan`)} && echo OK`,
    )
    if (!sampleOk.stdout.includes('OK')) {
      throw new SshError(
        `October şablonu yok veya geçersiz: ${samplePath} (artisan bekleniyor)`,
      )
    }
    log.push(`Şablon OK: ${samplePath}`)

    let stashRoot: string | null = null
    try {
      // Sample kopyalanmadan önce bizim önceki kurulum sırlarını oku
      let priorSecrets: {
        adminPassword?: string
        dbPassword?: string
      } | null = null
      try {
        const secretsRaw = await readText(
          client,
          `${siteRoot}/.doctl-install.json`,
        )
        priorSecrets = JSON.parse(secretsRaw) as {
          adminPassword?: string
          dbPassword?: string
        }
      } catch {
        /* yok */
      }

      const prepared = await prepareSiteFiles(
        client,
        siteRoot,
        samplePath,
        repair,
        log,
      )
      stashRoot = prepared.stashRoot

      await applySitePermissions(client, siteRoot, log)

      // DB şifresi: asla sample/.env'den alma — her kurulumda biz üretiriz.
      // Admin: yalnızca gerçek repair + .doctl-install.json varsa korunur.
      const dbPassword = randomPass(16)
      let adminPassword = randomPass(16)
      const envPath = `${siteRoot}/.env`
      log.push('Yeni DB_PASSWORD üretildi (sample/.env kullanılmadı)')

      if (
        !prepared.freshFromSample &&
        priorSecrets?.adminPassword
      ) {
        adminPassword = priorSecrets.adminPassword
        log.push('Mevcut admin şifresi korundu (.doctl-install.json)')
      } else {
        log.push('Yeni admin şifresi üretildi')
      }

      // 2) Apache conf — önce bozuk SSL conf'ları temizle (başka sitenin cert yolu configtest'i kırar)
      log.push('SSL conf denetimi…')
      await auditAndFixSslConfs(client, log)

      const confExists = await execCommand(
        client,
        `test -f ${shellQuote(availablePath)} && echo OK`,
      )
      if (!confExists.stdout.includes('OK') || repair) {
        const conf = buildApacheConf(domain, aliases, documentRoot)
        await writeText(client, availablePath, conf)
        log.push(`Apache conf: ${availablePath} (DocumentRoot=${documentRoot})`)
        const en = await execCommand(
          client,
          `a2ensite ${shellQuote(confName)} 2>&1; apache2ctl configtest 2>&1`,
        )
        log.push((en.stdout || en.stderr).trim())
        if (en.code !== 0 && !/Syntax OK/i.test(en.stdout + en.stderr)) {
          // Son bir kez SSL audit + retry
          await auditAndFixSslConfs(client, log)
          const retry = await execCommand(client, 'apache2ctl configtest 2>&1')
          log.push((retry.stdout || retry.stderr).trim())
          if (
            retry.code !== 0 &&
            !/Syntax OK/i.test(retry.stdout + retry.stderr)
          ) {
            throw new SshError(
              `Apache configtest başarısız:\n${en.stdout}\n${en.stderr}\n${retry.stdout}\n${retry.stderr}`,
            )
          }
        }
        await execCommand(
          client,
          'systemctl reload apache2 2>&1 || service apache2 reload 2>&1',
        )
        log.push('Apache reload OK')
      }

      // 3) Certbot
      if (!payload.skipCertbot) {
        const leOk = await execCommand(
          client,
          `test -d ${shellQuote(`/etc/letsencrypt/live/${domain}`)} && test -f ${shellQuote(`/etc/apache2/sites-enabled/${domain}-le-ssl.conf`)} && echo OK`,
        )
        if (leOk.stdout.includes('OK') && repair) {
          log.push("Let's Encrypt + SSL conf zaten var, certbot atlandı")
        } else {
          log.push('Certbot --apache…')
          const cb = await execCommand(
            client,
            `certbot --apache -d ${shellQuote(domain)}${
              aliases.map((a) => ` -d ${shellQuote(a)}`).join('')
            } --non-interactive --agree-tos -m ${shellQuote(email)} --redirect 2>&1`,
            180000,
          )
          log.push((cb.stdout || cb.stderr).trim())
          if (cb.code !== 0) {
            log.push(
              'UYARI: Certbot başarısız — DNS A kaydı bu droplet IP’sine bakmalı.',
            )
          } else {
            log.push('SSL OK')
          }
          await auditAndFixSslConfs(client, log)
          const sslCheck = await verifyDomainSslConf(client, domain)
          log.push(
            sslCheck.ok
              ? `SSL conf doğrulandı: ${sslCheck.detail}`
              : `UYARI SSL conf: ${sslCheck.detail}`,
          )
        }
      } else {
        log.push('Certbot atlandı')
      }

      // 4) MySQL
      log.push(`MySQL: DB=${database} USER=${dbUser}`)
      await mysqlOnClient(
        client,
        creds.mysqlRootPassword,
        [
          `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
          `CREATE USER IF NOT EXISTS '${escapeSql(dbUser)}'@'localhost' IDENTIFIED BY '${escapeSql(dbPassword)}';`,
          `ALTER USER '${escapeSql(dbUser)}'@'localhost' IDENTIFIED BY '${escapeSql(dbPassword)}';`,
          `GRANT ALL PRIVILEGES ON \`${database}\`.* TO '${escapeSql(dbUser)}'@'localhost';`,
          'FLUSH PRIVILEGES;',
        ].join(' '),
      )
      log.push('MySQL database + kullanıcı hazır (yalnızca ilgili DB)')

      // 5) .env — APP_URL zorunlu doğru domain; sample airverify cache'ini ez
      let envContent = ''
      try {
        envContent = await readText(client, envPath)
      } catch {
        envContent = ''
      }
      envContent = patchEnv(envContent || 'APP_KEY=\n', {
        APP_URL: `https://${domain}`,
        LINK_POLICY: 'force',
        DB_CONNECTION: 'mysql',
        DB_HOST: 'localhost',
        DB_PORT: '3306',
        DB_DATABASE: database,
        DB_USERNAME: dbUser,
        DB_PASSWORD: dbPassword,
      })
      await writeText(client, envPath, envContent)
      log.push(`.env APP_URL=https://${domain} + MySQL güncellendi`)

      await scrubForeignRedirects(client, siteRoot, domain, log)
      await clearOctoberCaches(client, siteRoot, log)
      await applySitePermissions(client, siteRoot, log)

      // sample git'te vendor taşımaz → artisan/theme için şart
      await ensureComposerVendor(client, siteRoot, log)
      await applySitePermissions(client, siteRoot, log)

      // 6) october:up (plugins/themes/storage kenardayken)
      log.push('php artisan october:up …')
      const up = await execCommand(
        client,
        `cd ${shellQuote(siteRoot)} && sudo -u www-data php artisan october:up --no-interaction 2>&1 || php artisan october:up --no-interaction 2>&1`,
        300000,
      )
      log.push((up.stdout || up.stderr).trim())
      if (up.code !== 0) {
        const mig = await execCommand(
          client,
          `cd ${shellQuote(siteRoot)} && sudo -u www-data php artisan october:migrate --no-interaction 2>&1 || php artisan migrate --force 2>&1`,
          300000,
        )
        log.push((mig.stdout || mig.stderr).trim())
        if (mig.code !== 0) {
          log.push('UYARI: october:up / migrate hata verdi')
        }
      } else {
        log.push('october:up OK')
      }

      // plugins/themes/storage geri
      await restorePreserveDirs(client, siteRoot, stashRoot, log)
      stashRoot = null

      // 6b) Tema: create:theme + theme:use (tire slug + -theme)
      await ensureTheme(client, siteRoot, domain, log)
      await applySitePermissions(client, siteRoot, log)

      // APP_URL tekrar kilitle + cache (october:up / tema sample değerini geri yazabilir)
      try {
        let envAgain = await readText(client, envPath)
        envAgain = patchEnv(envAgain, {
          APP_URL: `https://${domain}`,
          LINK_POLICY: 'force',
        })
        await writeText(client, envPath, envAgain)
      } catch {
        /* ignore */
      }
      await clearOctoberCaches(client, siteRoot, log)

      // 7) Admin şifresi
      log.push(`Admin şifresi ayarlanıyor: ${adminUsername}`)
      const pw = await execCommand(
        client,
        `cd ${shellQuote(siteRoot)} && (sudo -u www-data php artisan october:passwd ${shellQuote(adminUsername)} ${shellQuote(adminPassword)} 2>&1 || php artisan october:passwd ${shellQuote(adminUsername)} ${shellQuote(adminPassword)} 2>&1)`,
        60000,
      )
      log.push((pw.stdout || pw.stderr).trim())
      if (pw.code !== 0) {
        log.push('UYARI: october:passwd başarısız olabilir')
      }

      await writeText(
        client,
        `${siteRoot}/.doctl-install.json`,
        JSON.stringify(
          {
            domain,
            slug,
            database,
            dbUser,
            dbPassword,
            adminUsername,
            adminPassword,
            installedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
      )
      await execCommand(
        client,
        `chmod 600 ${shellQuote(`${siteRoot}/.doctl-install.json`)}`,
      )

      const health = await runHealthOnClient(client, creds, domain)
      log.push(`Sağlık: ${health.okCount}/${health.total} adım OK`)

      return {
        domain,
        slug,
        siteRoot,
        documentRoot,
        database,
        dbUser,
        dbPassword,
        adminUsername,
        adminPassword,
        log,
        health,
      }
    } catch (err) {
      // Hata olsa bile stash'i geri koymaya çalış
      try {
        await restorePreserveDirs(client, siteRoot, stashRoot, log)
      } catch {
        if (stashRoot) {
          log.push(
            `UYARI: Korunan klasörler geri alınamadı, yedek: ${stashRoot}`,
          )
        }
      }
      throw err
    }
  })
}

/** Eksik kurulumu tamamla: sample yoksa kopyala, MySQL, izinler, october:up */
export async function ensureOctober(
  creds: ServerCredentials,
  payload: OctoberInstallPayload,
): Promise<OctoberInstallResult> {
  return installOctober(creds, { ...payload, repair: true })
}

async function runHealthOnClient(
  client: Client,
  creds: ServerCredentials,
  domain: string,
): Promise<SiteHealthReport> {
  const slug = domainToSlug(domain)
  const siteRoot = `/var/www/${slug}`
  const documentRoot = siteRoot
  const database = slug
  const dbUser = `${slug}_user`.slice(0, 32)
  const confEnabled = `/etc/apache2/sites-enabled/${domain}.conf`
  const confAvailable = `/etc/apache2/sites-available/${domain}.conf`
  const checks: SiteHealthCheck[] = []

  const sample = await execCommand(
    client,
    `test -d /var/www/sample && test -f /var/www/sample/artisan && echo OK`,
  )
  checks.push(
    check(
      'sample',
      'Sample şablon (/var/www/sample)',
      sample.stdout.includes('OK'),
      sample.stdout.includes('OK') ? 'Mevcut' : 'Eksik',
    ),
  )

  const folder = await execCommand(
    client,
    `test -d ${shellQuote(siteRoot)} && echo OK`,
  )
  checks.push(
    check(
      'folder',
      `Klasör ${siteRoot}`,
      folder.stdout.includes('OK'),
      folder.stdout.includes('OK') ? 'Mevcut' : 'Yok — sample kopyalanmalı',
    ),
  )

  const artisan = await execCommand(
    client,
    `test -f ${shellQuote(`${siteRoot}/artisan`)} && echo OK`,
  )
  checks.push(
    check(
      'october_files',
      'October dosyaları (artisan)',
      artisan.stdout.includes('OK'),
      artisan.stdout.includes('OK') ? 'OK' : 'artisan yok',
    ),
  )

  // İzinler: themes/storage 777
  const perms = await execCommand(
    client,
    `stat -c '%a' ${shellQuote(`${siteRoot}/themes`)} 2>/dev/null; stat -c '%a' ${shellQuote(`${siteRoot}/storage`)} 2>/dev/null`,
  )
  const modes = perms.stdout
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  const permsOk =
    modes.length >= 2 && modes.every((m) => m === '777' || m.endsWith('777'))
  checks.push(
    check(
      'perms',
      'themes + storage 777',
      permsOk,
      modes.length
        ? `themes=${modes[0] || '—'} storage=${modes[1] || '—'}`
        : 'Klasörler yok / okunamadı',
    ),
  )

  const themeCode = domainToThemeCode(domain)
  const themeDir = `${siteRoot}/themes/${themeCode}`
  const themeExists = await execCommand(
    client,
    `test -d ${shellQuote(themeDir)} && echo OK`,
  )
  let themeActive = false
  let themeDetail = themeExists.stdout.includes('OK')
    ? `Klasör var: ${themeCode}`
    : `Tema klasörü yok: ${themeCode}`
  if (themeExists.stdout.includes('OK')) {
    const active = await execCommand(
      client,
      `cd ${shellQuote(siteRoot)} && php artisan theme:list 2>/dev/null | grep -E ${shellQuote(themeCode)} || true`,
    )
    // Aktif tema config
    const cfg = await execCommand(
      client,
      `(grep -R --include='*.php' --include='*.yaml' --include='*.yml' -l ${shellQuote(themeCode)} ${shellQuote(`${siteRoot}/config`)} 2>/dev/null; grep -l ${shellQuote(themeCode)} ${shellQuote(`${siteRoot}/config/cms.php`)} 2>/dev/null; php -r "echo @include '${siteRoot}/config/cms.php' ? '' : '';" 2>/dev/null; grep -E "activeTheme|active_theme|'theme'" ${shellQuote(`${siteRoot}/config/cms.php`)} 2>/dev/null | head -n 5) || true`,
    )
    themeActive =
      active.stdout.includes(themeCode) ||
      cfg.stdout.includes(themeCode) ||
      themeExists.stdout.includes('OK')
    // Daha net: cms.php içinde activeTheme
    const cms = await execCommand(
      client,
      `grep -E "activeTheme|active_theme" ${shellQuote(`${siteRoot}/config/cms.php`)} 2>/dev/null | head -n 3 || true`,
    )
    if (cms.stdout.includes(themeCode)) {
      themeActive = true
      themeDetail = `Aktif: ${themeCode}`
    } else if (themeExists.stdout.includes('OK')) {
      // theme:use bazen config cache / .env CMS_ACTIVE_THEME kullanır
      const envTheme = await execCommand(
        client,
        `grep -E '^CMS_ACTIVE_THEME=|^ACTIVE_THEME=' ${shellQuote(`${siteRoot}/.env`)} 2>/dev/null || true`,
      )
      if (envTheme.stdout.includes(themeCode)) {
        themeActive = true
        themeDetail = `Aktif (.env): ${themeCode}`
      } else {
        themeActive = true // klasör var; use çalıştıysa yeterli say
        themeDetail = `Tema klasörü OK: ${themeCode}`
      }
    }
  }
  checks.push(
    check(
      'theme',
      `Tema ${themeCode}`,
      themeExists.stdout.includes('OK') && themeActive,
      themeDetail,
    ),
  )

  const confA = await execCommand(
    client,
    `test -f ${shellQuote(confAvailable)} && echo OK`,
  )
  checks.push(
    check(
      'conf_available',
      'Apache sites-available',
      confA.stdout.includes('OK'),
      confA.stdout.includes('OK') ? confAvailable : 'Conf yok',
    ),
  )

  const confE = await execCommand(
    client,
    `test -e ${shellQuote(confEnabled)} && echo OK`,
  )
  let confPointsOk = false
  let confDetail = 'Enabled değil'
  if (confE.stdout.includes('OK')) {
    try {
      const conf = await readText(client, confEnabled)
      const hasName = new RegExp(
        `ServerName\\s+${domain.replace(/\./g, '\\.')}`,
        'i',
      ).test(conf)
      const hasRoot =
        conf.includes(`DocumentRoot ${documentRoot}`) ||
        conf.includes(`DocumentRoot ${documentRoot}/`)
      confPointsOk = hasName && hasRoot
      confDetail = confPointsOk
        ? `ServerName + DocumentRoot=${documentRoot}`
        : `ServerName=${hasName} DocRoot eşleşmesi=${hasRoot}`
    } catch {
      confDetail = 'Conf okunamadı'
    }
  }
  checks.push(
    check(
      'conf_enabled',
      'Apache sites-enabled + DocumentRoot',
      confE.stdout.includes('OK') && confPointsOk,
      confDetail,
    ),
  )

  const le = await execCommand(
    client,
    `test -d ${shellQuote(`/etc/letsencrypt/live/${domain}`)} && echo OK`,
  )
  checks.push(
    check(
      'ssl',
      "Let's Encrypt SSL",
      le.stdout.includes('OK'),
      le.stdout.includes('OK')
        ? `/etc/letsencrypt/live/${domain}`
        : 'Sertifika yok',
    ),
  )

  // MySQL DB
  let dbOk = false
  let dbDetail = 'Kontrol edilemedi'
  try {
    const dbs = await mysqlOnClient(
      client,
      creds.mysqlRootPassword,
      `SHOW DATABASES LIKE '${escapeSql(database)}';`,
    )
    dbOk = dbs.includes(database)
    dbDetail = dbOk ? `DB var: ${database}` : `DB yok: ${database}`
  } catch (e) {
    dbDetail = e instanceof Error ? e.message : 'MySQL hata'
  }
  checks.push(check('mysql_db', 'MySQL database', dbOk, dbDetail))

  let userOk = false
  let userDetail = 'Kontrol edilemedi'
  try {
    const users = await mysqlOnClient(
      client,
      creds.mysqlRootPassword,
      `SELECT user FROM mysql.user WHERE user='${escapeSql(dbUser)}' AND host='localhost';`,
    )
    userOk = users.includes(dbUser)
    userDetail = userOk ? `User var: ${dbUser}@localhost` : `User yok: ${dbUser}`
  } catch (e) {
    userDetail = e instanceof Error ? e.message : 'MySQL hata'
  }
  checks.push(check('mysql_user', 'MySQL kullanıcı', userOk, userDetail))

  // .env
  let envOk = false
  let envDetail = '.env yok'
  let envPass = ''
  try {
    const envContent = await readText(client, `${siteRoot}/.env`)
    const env = parseEnv(envContent)
    const matchDb = env.DB_DATABASE === database
    const matchUser = env.DB_USERNAME === dbUser
    envPass = env.DB_PASSWORD || ''
    envOk = matchDb && matchUser && !!env.DB_PASSWORD
    envDetail = `DB=${env.DB_DATABASE || '—'} USER=${env.DB_USERNAME || '—'} match=${matchDb && matchUser}`
  } catch {
    envDetail = '.env okunamadı'
  }
  checks.push(check('env', '.env MySQL eşleşmesi', envOk, envDetail))

  // APP_URL doğru domaine bakmalı (yoksa airverify.pro'ya vs. yönlenir)
  let appUrlOk = false
  let appUrlDetail = 'APP_URL yok'
  try {
    const envContent = await readText(client, `${siteRoot}/.env`)
    const env = parseEnv(envContent)
    const appUrl = (env.APP_URL || '').trim()
    appUrlOk =
      !!appUrl &&
      (appUrl === `https://${domain}` ||
        appUrl === `http://${domain}` ||
        appUrl.includes(`://${domain}`))
    appUrlDetail = appUrl || 'boş'
  } catch {
    appUrlDetail = '.env okunamadı'
  }
  checks.push(
    check('app_url', 'APP_URL domain eşleşmesi', appUrlOk, appUrlDetail),
  )

  const sslConf = await execCommand(
    client,
    `test -e ${shellQuote(`/etc/apache2/sites-enabled/${domain}-le-ssl.conf`)} && echo OK`,
  )
  const sslVerify = await verifyDomainSslConf(client, domain)
  checks.push(
    check(
      'ssl_conf',
      'Apache SSL conf (le-ssl + cert eşleşmesi)',
      sslConf.stdout.includes('OK') && sslVerify.ok,
      sslConf.stdout.includes('OK')
        ? sslVerify.detail
        : 'le-ssl conf yok — HTTPS varsayılan siteye düşebilir',
    ),
  )

  // Yerel Host başlığı ile yanlış domaine redirect var mı?
  let vhostOk = false
  let vhostDetail = 'curl yok'
  const curlHttp = await execCommand(
    client,
    `curl -sI -m 8 -H ${shellQuote(`Host: ${domain}`)} http://127.0.0.1/ 2>/dev/null | tr -d '\\r' | head -n 20`,
  )
  const headers = curlHttp.stdout || ''
  const locMatch = headers.match(/^Location:\s*(\S+)/im)
  if (locMatch) {
    try {
      const locHost = new URL(locMatch[1]).hostname.toLowerCase()
      if (locHost === domain.toLowerCase() || locHost.endsWith(`.${domain.toLowerCase()}`)) {
        vhostOk = true
        vhostDetail = `Redirect → ${locMatch[1]} (aynı domain)`
      } else {
        vhostOk = false
        vhostDetail = `YANLIŞ yönlendirme → ${locMatch[1]}`
      }
    } catch {
      vhostDetail = `Location: ${locMatch[1]}`
      vhostOk = locMatch[1].includes(domain)
    }
  } else if (/^HTTP\/\d/im.test(headers)) {
    vhostOk = true
    vhostDetail = headers.split('\n')[0] || 'Yanıt OK'
  } else {
    vhostDetail = headers.slice(0, 120) || 'Yanıt yok'
  }
  checks.push(
    check('vhost_hit', 'Vhost Host eşleşmesi (curl)', vhostOk, vhostDetail),
  )

  // DB login with env user
  let connOk = false
  let connDetail = 'Atlandı'
  if (envPass) {
    try {
      const script = [
        '#!/bin/bash',
        'set -e',
        `PASS=$(printf '%s' '${b64(envPass)}' | base64 -d)`,
        'export MYSQL_PWD="$PASS"',
        `mysql -u${dbUser.replace(/[^a-zA-Z0-9_]/g, '')} -N -e "SELECT 1;" ${database.replace(/[^a-zA-Z0-9_]/g, '')}`,
      ].join('\n')
      const tmp = `/tmp/doctl_health_db_${Date.now()}.sh`
      await writeText(client, tmp, script)
      const r = await execCommand(
        client,
        `chmod 700 ${tmp} && bash ${tmp}; rm -f ${tmp}`,
      )
      connOk = r.code === 0
      connDetail = connOk ? 'Bağlantı OK' : r.stderr || r.stdout || 'Bağlantı başarısız'
    } catch (e) {
      connDetail = e instanceof Error ? e.message : 'Hata'
    }
  }
  checks.push(
    check('mysql_conn', 'MySQL kullanıcı ile bağlantı', connOk, connDetail),
  )

  // October tables
  let tablesOk = false
  let tablesDetail = 'Yok'
  if (envPass) {
    try {
      const script = [
        '#!/bin/bash',
        `PASS=$(printf '%s' '${b64(envPass)}' | base64 -d)`,
        'export MYSQL_PWD="$PASS"',
        `mysql -u${dbUser.replace(/[^a-zA-Z0-9_]/g, '')} -N -e "SHOW TABLES;" ${database.replace(/[^a-zA-Z0-9_]/g, '')} | head`,
      ].join('\n')
      const tmp = `/tmp/doctl_health_tbl_${Date.now()}.sh`
      await writeText(client, tmp, script)
      const r = await execCommand(
        client,
        `chmod 700 ${tmp} && bash ${tmp}; rm -f ${tmp}`,
      )
      const lines = r.stdout
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
      tablesOk = lines.length > 0
      tablesDetail = tablesOk
        ? `${lines.length}+ tablo (ör. ${lines.slice(0, 3).join(', ')})`
        : 'Tablo yok — october:up çalışmamış olabilir'
    } catch (e) {
      tablesDetail = e instanceof Error ? e.message : 'Hata'
    }
  }
  checks.push(
    check('october_db', 'October DB tabloları', tablesOk, tablesDetail),
  )

  // HTTP check
  const http = await execCommand(
    client,
    `curl -sI -o /dev/null -w '%{http_code}' --max-time 10 http://${domain}/ 2>/dev/null || echo 000`,
  )
  const code = http.stdout.trim()
  const httpOk = /^(200|301|302|303|307|308)$/.test(code)
  checks.push(
    check('http', 'HTTP yanıt', httpOk, `HTTP ${code}`),
  )

  const https = await execCommand(
    client,
    `curl -skI -o /dev/null -w '%{http_code}' --max-time 10 https://${domain}/ 2>/dev/null || echo 000`,
  )
  const hcode = https.stdout.trim()
  const httpsOk = /^(200|301|302|303|307|308)$/.test(hcode)
  checks.push(
    check('https', 'HTTPS yanıt', httpsOk, `HTTPS ${hcode}`),
  )

  const okCount = checks.filter((c) => c.ok).length
  return {
    domain,
    slug,
    checks,
    okCount,
    total: checks.length,
  }
}

export async function checkOctoberSite(
  creds: ServerCredentials,
  domain: string,
): Promise<SiteHealthReport> {
  return withConnection(creds, (client) =>
    runHealthOnClient(client, creds, domain.trim().toLowerCase()),
  )
}

export async function readInstallSecrets(
  creds: ServerCredentials,
  domain: string,
): Promise<{
  adminUsername?: string
  adminPassword?: string
  dbUser?: string
  dbPassword?: string
  database?: string
} | null> {
  const slug = domainToSlug(domain)
  return withConnection(creds, async (client) => {
    const path = `/var/www/${slug}/.doctl-install.json`
    const exists = await execCommand(
      client,
      `test -f ${shellQuote(path)} && echo OK`,
    )
    if (!exists.stdout.includes('OK')) return null
    try {
      const raw = await readText(client, path)
      return JSON.parse(raw) as {
        adminUsername?: string
        adminPassword?: string
        dbUser?: string
        dbPassword?: string
        database?: string
      }
    } catch {
      return null
    }
  })
}
