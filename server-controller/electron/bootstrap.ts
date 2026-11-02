import { Client } from 'ssh2'
import type { ServerCredentials } from '../shared/types'
import { SshError, execCommand, withConnection } from './ssh-client'

export const SAMPLE_GIT_URL = 'git@github.com:taylankoca/sample.git'
export const SAMPLE_PATH = '/var/www/sample'
const KEY_PATH = '/root/.ssh/id_ed25519_doctl_sample'
const KEY_PUB = `${KEY_PATH}.pub`
const SSH_CONFIG = '/root/.ssh/config'

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

function randomPass(len = 16): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  let out = ''
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)]
  }
  return out
}

export interface StackVersions {
  apache: { present: boolean; version: string }
  php: { present: boolean; version: string }
  mysql: { present: boolean; version: string }
  git: { present: boolean; version: string }
  composer: { present: boolean; version: string }
  sample: { present: boolean; hasArtisan: boolean; path: string }
  ready: boolean
  notes: string[]
}

export interface GithubKeyInfo {
  privateKeyPath: string
  publicKeyPath: string
  publicKey: string
  fingerprint: string
  githubSshOk: boolean
  githubSshDetail: string
}

export interface BootstrapStepResult {
  ok: boolean
  log: string[]
  versions?: StackVersions
  githubKey?: GithubKeyInfo
  mysqlRootPassword?: string
}

async function probeVersions(client: Client): Promise<StackVersions> {
  const notes: string[] = []

  const apache = await execCommand(
    client,
    `apache2 -v 2>&1 | head -n 1 || httpd -v 2>&1 | head -n 1 || true`,
  )
  const apacheOut = (apache.stdout || apache.stderr).trim()
  const apachePresent = /Apache\/\d/i.test(apacheOut)

  const php = await execCommand(client, `php -v 2>&1 | head -n 1 || true`)
  const phpOut = (php.stdout || php.stderr).trim()
  const phpPresent = /^PHP \d/i.test(phpOut)

  const mysql = await execCommand(
    client,
    `mysql -V 2>&1 || mariadb -V 2>&1 || true`,
  )
  const mysqlOut = (mysql.stdout || mysql.stderr).trim()
  const mysqlPresent = /Distrib|MariaDB|Ver \d/i.test(mysqlOut)

  const git = await execCommand(client, `git --version 2>&1 || true`)
  const gitOut = (git.stdout || git.stderr).trim()
  const gitPresent = /git version/i.test(gitOut)

  const composer = await execCommand(
    client,
    `COMPOSER_ALLOW_SUPERUSER=1 composer --version 2>&1 || true`,
  )
  const composerOut = (composer.stdout || composer.stderr).trim()
  const composerPresent =
    /Composer version\s+\d/i.test(composerOut) ||
    (composer.code === 0 &&
      !/not found|No such file|command not found/i.test(composerOut))
  const composerVersionMatch = composerOut.match(/Composer version\s+[^\s]+[^\n]*/i)
  const composerVersion = composerVersionMatch
    ? composerVersionMatch[0]
    : composerPresent
      ? composerOut.split('\n').find((l) => /composer/i.test(l)) || composerOut.slice(0, 120)
      : 'yok'

  const sampleDir = await execCommand(
    client,
    `test -d ${shellQuote(SAMPLE_PATH)} && echo DIR`,
  )
  const artisan = await execCommand(
    client,
    `test -f ${shellQuote(`${SAMPLE_PATH}/artisan`)} && echo ART`,
  )
  const samplePresent = sampleDir.stdout.includes('DIR')
  const hasArtisan = artisan.stdout.includes('ART')

  if (!apachePresent) notes.push('Apache yok — yığın kurulumu gerekli')
  if (!phpPresent) notes.push('PHP yok — yığın kurulumu gerekli')
  else if (!/PHP 8\.2/i.test(phpOut) && !/PHP 8\.[3-9]/i.test(phpOut)) {
    notes.push(
      `PHP ≥8.2 bekleniyor (sample composer.json). Şu an: ${phpOut} — yığını yeniden kurun`,
    )
  }
  if (!mysqlPresent) notes.push('MySQL/MariaDB yok — yığın kurulumu gerekli')
  if (!gitPresent) notes.push('git yok — sample clone için gerekli')
  if (!composerPresent) notes.push('Composer yok — Composer kur adımını çalıştırın')
  if (!samplePresent || !hasArtisan) {
    notes.push('October sample (/var/www/sample) hazır değil')
  }

  const phpOkForSample =
    phpPresent && (/PHP 8\.2/i.test(phpOut) || /PHP 8\.[3-9]/i.test(phpOut))

  const ready =
    apachePresent &&
    phpOkForSample &&
    mysqlPresent &&
    gitPresent &&
    composerPresent &&
    samplePresent &&
    hasArtisan

  return {
    apache: {
      present: apachePresent,
      version: apachePresent ? apacheOut : 'yok',
    },
    php: { present: phpPresent, version: phpPresent ? phpOut : 'yok' },
    mysql: {
      present: mysqlPresent,
      version: mysqlPresent ? mysqlOut : 'yok',
    },
    git: { present: gitPresent, version: gitPresent ? gitOut : 'yok' },
    composer: {
      present: composerPresent,
      version: composerVersion,
    },
    sample: {
      present: samplePresent,
      hasArtisan,
      path: SAMPLE_PATH,
    },
    ready,
    notes,
  }
}

export async function detectStack(
  creds: ServerCredentials,
): Promise<BootstrapStepResult> {
  const log: string[] = []
  return withConnection(creds, async (client) => {
    log.push('Sürümler okunuyor…')
    const versions = await probeVersions(client)
    log.push(`Apache: ${versions.apache.version}`)
    log.push(`PHP: ${versions.php.version}`)
    log.push(`MySQL: ${versions.mysql.version}`)
    log.push(`git: ${versions.git.version}`)
    log.push(
      `sample: ${versions.sample.present ? 'var' : 'yok'}${versions.sample.hasArtisan ? ' + artisan' : ''}`,
    )
    return { ok: true, log, versions }
  })
}

/** Apache + PHP 8.2 (ondrej) + MariaDB + git + certbot — sample composer ≥8.2 */
export async function installStack(
  creds: ServerCredentials,
): Promise<BootstrapStepResult> {
  const log: string[] = []
  return withConnection(creds, async (client) => {
    log.push('apt update + software-properties-common…')
    const prep = await execCommand(
      client,
      [
        'export DEBIAN_FRONTEND=noninteractive',
        'apt-get update -y',
        'apt-get install -y software-properties-common ca-certificates apt-transport-https curl unzip git',
      ].join(' && ') + ' 2>&1',
      300000,
    )
    log.push((prep.stdout || prep.stderr).trim().slice(-600) || 'prep OK')
    if (prep.code !== 0) {
      throw new SshError(
        `Ön paketler başarısız:\n${(prep.stderr || prep.stdout).slice(-2000)}`,
      )
    }

    log.push('PPA ondrej/php ekleniyor…')
    const ppa = await execCommand(
      client,
      'export DEBIAN_FRONTEND=noninteractive; add-apt-repository -y ppa:ondrej/php 2>&1; apt-get update -y 2>&1',
      300000,
    )
    log.push((ppa.stdout || ppa.stderr).trim().slice(-800))
    if (ppa.code !== 0) {
      throw new SshError(
        `ondrej/php PPA başarısız:\n${(ppa.stderr || ppa.stdout).slice(-2000)}`,
      )
    }

    const packages = [
      'apache2',
      'mariadb-server',
      'mariadb-client',
      'php8.2',
      'php8.2-cli',
      'php8.2-fpm',
      'php8.2-mysql',
      'php8.2-curl',
      'php8.2-xml',
      'php8.2-mbstring',
      'php8.2-zip',
      'php8.2-gd',
      'php8.2-bcmath',
      'php8.2-tokenizer',
      'libapache2-mod-php8.2',
      'certbot',
      'python3-certbot-apache',
    ].join(' ')

    log.push('Apache + PHP 8.2 + MariaDB + certbot kuruluyor…')
    log.push(
      '(sample composer.json PHP ≥8.2 ister; eski livstag PHP 7.4 artık uyumlu değil)',
    )
    const inst = await execCommand(
      client,
      `export DEBIAN_FRONTEND=noninteractive; apt-get install -y ${packages} 2>&1`,
      600000,
    )
    log.push((inst.stdout || inst.stderr).trim().slice(-1200))
    if (inst.code !== 0) {
      throw new SshError(
        `Paket kurulumu başarısız:\n${(inst.stderr || inst.stdout).slice(-2000)}`,
      )
    }

    log.push('PHP CLI varsayılanı → 8.2; Apache php8.2 modülü…')
    const phpSwitch = await execCommand(
      client,
      [
        'update-alternatives --set php /usr/bin/php8.2 2>&1 || true',
        'update-alternatives --set phpize /usr/bin/phpize8.2 2>&1 || true',
        'update-alternatives --set php-config /usr/bin/php-config8.2 2>&1 || true',
        'for m in php8.4 php8.3 php8.1 php8.0 php7.4 php7.3 php7.2; do a2dismod "$m" 2>/dev/null || true; done',
        'a2enmod php8.2 2>&1',
        'a2enmod rewrite ssl headers 2>&1',
        'systemctl enable apache2 mariadb php8.2-fpm 2>&1 || true',
        'systemctl restart php8.2-fpm 2>&1 || true',
        'systemctl restart apache2 2>&1',
        'systemctl restart mariadb 2>&1 || true',
        'systemctl restart nginx 2>/dev/null || true',
        'php -v 2>&1 | head -n 1',
      ].join('; '),
      180000,
    )
    log.push((phpSwitch.stdout || phpSwitch.stderr).trim())

    const phpVer = await execCommand(client, 'php -v 2>&1 | head -n 1')
    const phpLine = (phpVer.stdout || phpVer.stderr).trim()
    if (!/PHP 8\.2/i.test(phpLine) && !/PHP 8\.[3-9]/i.test(phpLine)) {
      throw new SshError(
        `PHP ≥8.2 aktif değil (sample için gerekli). Şu an: ${phpLine || 'bilinmiyor'}`,
      )
    }
    log.push(`PHP CLI doğrulandı: ${phpLine}`)

    await installComposerOnClient(client, log)

    const versions = await probeVersions(client)
    log.push('Yığın kurulumu tamam (PHP 8.2)')
    return { ok: true, log, versions }
  })
}

async function installComposerOnClient(
  client: Client,
  log: string[],
): Promise<void> {
  const existing = await execCommand(
    client,
    'command -v composer >/dev/null && COMPOSER_ALLOW_SUPERUSER=1 composer --version -n 2>&1 || true',
  )
  const existingOut = (existing.stdout || existing.stderr).trim()
  if (/Composer version\s+\d/i.test(existingOut)) {
    const m = existingOut.match(/Composer version\s+[^\n]+/i)
    log.push(`Composer zaten var: ${m ? m[0] : existingOut.split('\n')[0]}`)
    return
  }

  const phpOk = await execCommand(client, 'command -v php >/dev/null && echo OK')
  if (!phpOk.stdout.includes('OK')) {
    throw new SshError('Composer için önce PHP kurulmalı (yığın kurulumu)')
  }

  log.push('Composer resmi installer ile kuruluyor…')
  const script = [
    'set -e',
    'export COMPOSER_ALLOW_SUPERUSER=1',
    'cd /tmp',
    'curl -sS https://getcomposer.org/installer -o composer-setup.php',
    'php composer-setup.php --install-dir=/usr/local/bin --filename=composer --quiet',
    'rm -f composer-setup.php',
    'chmod +x /usr/local/bin/composer',
    // symlink PATH için
    'ln -sf /usr/local/bin/composer /usr/bin/composer 2>/dev/null || true',
    'COMPOSER_ALLOW_SUPERUSER=1 /usr/local/bin/composer --version -n 2>&1',
  ].join('\n')

  let r = await execCommand(client, script, 180000)
  log.push((r.stdout || r.stderr).trim())

  const installedOk = /Composer version\s+\d/i.test(r.stdout + r.stderr)
  if (r.code !== 0 || !installedOk) {
    log.push('Resmi installer başarısız — apt composer deneniyor…')
    r = await execCommand(
      client,
      'export DEBIAN_FRONTEND=noninteractive; apt-get install -y composer 2>&1',
      300000,
    )
    log.push((r.stdout || r.stderr).trim().slice(-800))
  }

  const verify = await execCommand(
    client,
    'COMPOSER_ALLOW_SUPERUSER=1 composer --version -n 2>&1 || COMPOSER_ALLOW_SUPERUSER=1 /usr/local/bin/composer --version -n 2>&1 || true',
  )
  const verOut = (verify.stdout || verify.stderr).trim()
  const verMatch = verOut.match(/Composer version\s+[^\n]+/i)
  if (!verMatch) {
    // Binary var mı?
    const bin = await execCommand(
      client,
      'test -x /usr/local/bin/composer && echo LOCAL; command -v composer; true',
    )
    throw new SshError(
      `Composer kurulamadı veya doğrulanamadı.\n${verOut || '(sürüm çıktısı yok)'}\n${bin.stdout}`,
    )
  }
  log.push(`Composer OK: ${verMatch[0]}`)
}

/** Composer’ı kur / doğrula (ayrı adım) */
export async function installComposer(
  creds: ServerCredentials,
): Promise<BootstrapStepResult> {
  const log: string[] = []
  return withConnection(creds, async (client) => {
    await installComposerOnClient(client, log)
    const versions = await probeVersions(client)
    return { ok: true, log, versions }
  })
}

async function ensureGithubSshConfig(client: Client, log: string[]): Promise<void> {
  await execCommand(client, 'mkdir -p /root/.ssh && chmod 700 /root/.ssh')
  const block = [
    'Host github.com',
    '  HostName github.com',
    '  User git',
    `  IdentityFile ${KEY_PATH}`,
    '  IdentitiesOnly yes',
    '  StrictHostKeyChecking accept-new',
    '',
  ].join('\n')

  const has = await execCommand(
    client,
    `grep -q "IdentityFile ${KEY_PATH}" ${shellQuote(SSH_CONFIG)} 2>/dev/null && echo OK || echo NO`,
  )
  if (!has.stdout.includes('OK')) {
    const b64 = Buffer.from(block, 'utf8').toString('base64')
    await execCommand(
      client,
      `printf '%s' '${b64}' | base64 -d >> ${shellQuote(SSH_CONFIG)} && chmod 600 ${shellQuote(SSH_CONFIG)}`,
    )
    log.push('~/.ssh/config github.com IdentityFile eklendi')
  }
}

export async function ensureGithubKey(
  creds: ServerCredentials,
): Promise<BootstrapStepResult> {
  const log: string[] = []
  return withConnection(creds, async (client) => {
    await execCommand(client, 'mkdir -p /root/.ssh && chmod 700 /root/.ssh')

    const exists = await execCommand(
      client,
      `test -f ${shellQuote(KEY_PATH)} && test -f ${shellQuote(KEY_PUB)} && echo OK`,
    )
    if (!exists.stdout.includes('OK')) {
      log.push('SSH key oluşturuluyor (ed25519)…')
      const gen = await execCommand(
        client,
        `ssh-keygen -t ed25519 -f ${shellQuote(KEY_PATH)} -N '' -C ${shellQuote('doctl-sample@digitalocean')} 2>&1`,
      )
      if (gen.code !== 0) {
        throw new SshError(`ssh-keygen başarısız:\n${gen.stderr || gen.stdout}`)
      }
      log.push('Key oluşturuldu')
    } else {
      log.push('Mevcut key kullanılıyor')
    }

    await ensureGithubSshConfig(client, log)

    const pub = await execCommand(client, `cat ${shellQuote(KEY_PUB)}`)
    if (pub.code !== 0 || !pub.stdout.trim()) {
      throw new SshError('Public key okunamadı')
    }
    const fp = await execCommand(
      client,
      `ssh-keygen -lf ${shellQuote(KEY_PUB)} 2>&1`,
    )

    // github.com host key
    await execCommand(
      client,
      'ssh-keyscan -t ed25519,rsa github.com >> /root/.ssh/known_hosts 2>/dev/null; chmod 600 /root/.ssh/known_hosts; true',
    )

    const test = await execCommand(
      client,
      'ssh -o BatchMode=yes -o ConnectTimeout=15 -T git@github.com 2>&1 || true',
      30000,
    )
    const detail = (test.stdout || test.stderr).trim()
    // GitHub returns exit 1 even on success with "successfully authenticated"
    const githubSshOk =
      /successfully authenticated/i.test(detail) ||
      /Hi .+! You've successfully authenticated/i.test(detail)

    if (githubSshOk) {
      log.push('GitHub SSH doğrulandı')
    } else {
      log.push(
        'GitHub henüz bu key’i tanımıyor — public key’i GitHub’a ekleyin',
      )
      log.push(detail.slice(0, 300) || '(ssh çıktısı boş)')
    }

    return {
      ok: true,
      log,
      githubKey: {
        privateKeyPath: KEY_PATH,
        publicKeyPath: KEY_PUB,
        publicKey: pub.stdout.trim(),
        fingerprint: (fp.stdout || fp.stderr).trim(),
        githubSshOk,
        githubSshDetail: detail,
      },
    }
  })
}

export async function testGithubAccess(
  creds: ServerCredentials,
): Promise<BootstrapStepResult> {
  return ensureGithubKey(creds)
}

/** Clone veya güncelle /var/www/sample */
export async function cloneSample(
  creds: ServerCredentials,
): Promise<BootstrapStepResult> {
  const log: string[] = []
  return withConnection(creds, async (client) => {
    await ensureGithubSshConfig(client, log)

    // www-data sahipliği + root ile git → dubious ownership
    await execCommand(
      client,
      `git config --global --add safe.directory ${shellQuote(SAMPLE_PATH)} 2>&1 || true`,
    )
    log.push(`git safe.directory: ${SAMPLE_PATH}`)

    const keyOk = await execCommand(
      client,
      `test -f ${shellQuote(KEY_PATH)} && echo OK`,
    )
    if (!keyOk.stdout.includes('OK')) {
      throw new SshError(
        'SSH key yok. Önce “SSH key oluştur” adımını çalıştırın.',
      )
    }

    const auth = await execCommand(
      client,
      'ssh -o BatchMode=yes -o ConnectTimeout=15 -T git@github.com 2>&1 || true',
      30000,
    )
    const authDetail = (auth.stdout || auth.stderr).trim()
    if (
      !/successfully authenticated/i.test(authDetail) &&
      !/Hi .+! You've successfully authenticated/i.test(authDetail)
    ) {
      throw new SshError(
        `GitHub SSH başarısız. Public key’i GitHub’a (Deploy key veya SSH keys) ekleyin.\n${authDetail}`,
      )
    }
    log.push('GitHub SSH OK')

    const hasSample = await execCommand(
      client,
      `test -d ${shellQuote(`${SAMPLE_PATH}/.git`)} && echo GIT`,
    )

    if (hasSample.stdout.includes('GIT')) {
      log.push('sample zaten git repo — pull…')
      const pull = await execCommand(
        client,
        `cd ${shellQuote(SAMPLE_PATH)} && git pull --ff-only 2>&1`,
        300000,
      )
      log.push((pull.stdout || pull.stderr).trim())
      if (pull.code !== 0) {
        throw new SshError(`git pull başarısız:\n${pull.stderr || pull.stdout}`)
      }
    } else {
      const exists = await execCommand(
        client,
        `test -e ${shellQuote(SAMPLE_PATH)} && echo YES || echo NO`,
      )
      if (exists.stdout.includes('YES')) {
        log.push('Eski /var/www/sample yedekleniyor…')
        await execCommand(
          client,
          `mv ${shellQuote(SAMPLE_PATH)} ${shellQuote(`${SAMPLE_PATH}.bak.${Date.now()}`)}`,
        )
      }
      log.push(`git clone ${SAMPLE_GIT_URL} → ${SAMPLE_PATH}`)
      const clone = await execCommand(
        client,
        `git clone ${shellQuote(SAMPLE_GIT_URL)} ${shellQuote(SAMPLE_PATH)} 2>&1`,
        600000,
      )
      log.push((clone.stdout || clone.stderr).trim())
      if (clone.code !== 0) {
        throw new SshError(
          `git clone başarısız:\n${clone.stderr || clone.stdout}`,
        )
      }
    }

    await execCommand(
      client,
      [
        `chown -R www-data:www-data ${shellQuote(SAMPLE_PATH)}`,
        `chmod -R 755 ${shellQuote(SAMPLE_PATH)}`,
        `mkdir -p ${shellQuote(`${SAMPLE_PATH}/storage`)} ${shellQuote(`${SAMPLE_PATH}/themes`)}`,
        `chmod -R 777 ${shellQuote(`${SAMPLE_PATH}/storage`)} ${shellQuote(`${SAMPLE_PATH}/themes`)} 2>/dev/null || true`,
      ].join(' && '),
    )
    log.push('İzinler: www-data, storage/themes 777')

    const artisan = await execCommand(
      client,
      `test -f ${shellQuote(`${SAMPLE_PATH}/artisan`)} && echo OK`,
    )
    if (!artisan.stdout.includes('OK')) {
      throw new SshError(
        `${SAMPLE_PATH} içinde artisan yok — repo içeriğini kontrol edin`,
      )
    }
    log.push('artisan OK')

    // sample repo genelde vendor içermez
    const vendor = await execCommand(
      client,
      `test -f ${shellQuote(`${SAMPLE_PATH}/vendor/autoload.php`)} && echo OK`,
    )
    if (!vendor.stdout.includes('OK')) {
      log.push('sample için composer install…')
      const ci = await execCommand(
        client,
        `cd ${shellQuote(SAMPLE_PATH)} && COMPOSER_ALLOW_SUPERUSER=1 composer install --no-interaction --prefer-dist --optimize-autoloader 2>&1`,
        600000,
      )
      log.push((ci.stdout || ci.stderr).trim().slice(-1500))
      if (ci.code !== 0) {
        throw new SshError(
          `sample composer install başarısız:\n${(ci.stderr || ci.stdout).slice(-2000)}`,
        )
      }
    } else {
      log.push('sample vendor zaten var')
    }

    await execCommand(
      client,
      [
        `chown -R www-data:www-data ${shellQuote(SAMPLE_PATH)}`,
        `chmod -R 755 ${shellQuote(SAMPLE_PATH)}`,
        `mkdir -p ${shellQuote(`${SAMPLE_PATH}/storage`)} ${shellQuote(`${SAMPLE_PATH}/themes`)}`,
        `chmod -R 777 ${shellQuote(`${SAMPLE_PATH}/storage`)} ${shellQuote(`${SAMPLE_PATH}/themes`)} 2>/dev/null || true`,
      ].join(' && '),
    )
    log.push('İzinler yeniden uygulandı; October sample hazır')

    const versions = await probeVersions(client)
    return { ok: true, log, versions }
  })
}

/** MariaDB root için parola belirle (uygulama SSH MySQL için) */
export async function ensureMysqlRootPassword(
  creds: ServerCredentials,
  preferredPassword?: string,
): Promise<BootstrapStepResult> {
  const log: string[] = []
  const password =
    preferredPassword?.trim() || creds.mysqlRootPassword?.trim() || randomPass(16)

  return withConnection(creds, async (client) => {
    // Önce mevcut parola ile dene
    if (creds.mysqlRootPassword) {
      const tryExisting = await execCommand(
        client,
        `export MYSQL_PWD=${shellQuote(creds.mysqlRootPassword)}; mysql -uroot -e "SELECT 1" 2>&1`,
      )
      if (tryExisting.code === 0) {
        log.push('Kayıtlı MySQL root parolası çalışıyor')
        return { ok: true, log, mysqlRootPassword: creds.mysqlRootPassword }
      }
    }

    // unix_socket (sudo mysql) ile yeni parola
    log.push('MySQL root parolası ayarlanıyor (unix_socket)…')
    const sql = `ALTER USER 'root'@'localhost' IDENTIFIED VIA mysql_native_password USING PASSWORD('${password.replace(/'/g, "''")}'); FLUSH PRIVILEGES;`
    const set = await execCommand(
      client,
      `sudo mysql -e ${shellQuote(sql)} 2>&1 || mysql -uroot -e ${shellQuote(sql)} 2>&1`,
    )
    log.push((set.stdout || set.stderr).trim() || 'ALTER USER çalıştırıldı')
    if (set.code !== 0) {
      throw new SshError(
        `MySQL root parola ayarlanamadı:\n${set.stderr || set.stdout}`,
      )
    }

    const verify = await execCommand(
      client,
      `export MYSQL_PWD=${shellQuote(password)}; mysql -uroot -e "SELECT 1" 2>&1`,
    )
    if (verify.code !== 0) {
      throw new SshError(
        `Parola doğrulanamadı:\n${verify.stderr || verify.stdout}`,
      )
    }
    log.push('MySQL root parola hazır — Kimlik sekmesine kaydedin')
    return { ok: true, log, mysqlRootPassword: password }
  })
}

export async function fullBootstrapStatus(
  creds: ServerCredentials,
): Promise<BootstrapStepResult> {
  const log: string[] = []
  return withConnection(creds, async (client) => {
    const versions = await probeVersions(client)
    let githubKey: GithubKeyInfo | undefined
    const keyExists = await execCommand(
      client,
      `test -f ${shellQuote(KEY_PUB)} && echo OK`,
    )
    if (keyExists.stdout.includes('OK')) {
      const pub = await execCommand(client, `cat ${shellQuote(KEY_PUB)}`)
      const fp = await execCommand(
        client,
        `ssh-keygen -lf ${shellQuote(KEY_PUB)} 2>&1`,
      )
      const test = await execCommand(
        client,
        'ssh -o BatchMode=yes -o ConnectTimeout=10 -T git@github.com 2>&1 || true',
        20000,
      )
      const detail = (test.stdout || test.stderr).trim()
      githubKey = {
        privateKeyPath: KEY_PATH,
        publicKeyPath: KEY_PUB,
        publicKey: pub.stdout.trim(),
        fingerprint: (fp.stdout || fp.stderr).trim(),
        githubSshOk:
          /successfully authenticated/i.test(detail) ||
          /Hi .+! You've successfully authenticated/i.test(detail),
        githubSshDetail: detail,
      }
    }
    log.push(versions.ready ? 'Sunucu October için hazır' : 'Eksikler var')
    return { ok: true, log, versions, githubKey }
  })
}
