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
    `composer --version 2>&1 | head -n 1 || true`,
  )
  const composerOut = (composer.stdout || composer.stderr).trim()
  const composerPresent = /Composer version/i.test(composerOut)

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
  if (!mysqlPresent) notes.push('MySQL/MariaDB yok — yığın kurulumu gerekli')
  if (!gitPresent) notes.push('git yok — sample clone için gerekli')
  if (!samplePresent || !hasArtisan) {
    notes.push('October sample (/var/www/sample) hazır değil')
  }

  const ready =
    apachePresent &&
    phpPresent &&
    mysqlPresent &&
    gitPresent &&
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
      version: composerPresent ? composerOut : 'yok',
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

/** Apache + PHP + MariaDB + git + certbot + rewrite — Ubuntu odaklı */
export async function installStack(
  creds: ServerCredentials,
): Promise<BootstrapStepResult> {
  const log: string[] = []
  return withConnection(creds, async (client) => {
    log.push('apt update…')
    const upd = await execCommand(
      client,
      'export DEBIAN_FRONTEND=noninteractive; apt-get update -y 2>&1',
      300000,
    )
    log.push((upd.stdout || upd.stderr).trim().slice(-800) || 'apt update OK')

    const packages = [
      'apache2',
      'mariadb-server',
      'mariadb-client',
      'php',
      'libapache2-mod-php',
      'php-mysql',
      'php-xml',
      'php-mbstring',
      'php-curl',
      'php-zip',
      'php-gd',
      'php-cli',
      'php-bcmath',
      'php-tokenizer',
      'php-json',
      'git',
      'unzip',
      'curl',
      'certbot',
      'python3-certbot-apache',
    ].join(' ')

    log.push('Paketler kuruluyor (Apache, PHP, MariaDB, git, certbot)…')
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

    await execCommand(
      client,
      'a2enmod rewrite ssl headers 2>&1; systemctl enable apache2 mariadb 2>&1; systemctl restart apache2 2>&1; systemctl restart mariadb 2>&1 || true',
      120000,
    )
    log.push('Apache modülleri + servisler OK')

    // Composer (opsiyonel)
    const hasComposer = await execCommand(
      client,
      'command -v composer >/dev/null && echo OK',
    )
    if (!hasComposer.stdout.includes('OK')) {
      log.push('Composer kuruluyor…')
      await execCommand(
        client,
        `curl -sS https://getcomposer.org/installer | php -- --install-dir=/usr/local/bin --filename=composer 2>&1 || true`,
        180000,
      )
    }

    const versions = await probeVersions(client)
    log.push('Yığın kurulumu tamam')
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
    log.push('artisan OK — October sample hazır')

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
