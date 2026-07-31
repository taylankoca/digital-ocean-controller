import { Client } from 'ssh2'
import { SshError, execCommand } from './ssh-client'

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

function b64(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64')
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

function domainFromLeSslName(name: string): string {
  return name
    .replace(/^.*\//, '')
    .replace(/-le-ssl\.conf$/i, '')
    .toLowerCase()
}

function certDomainFromPath(certPath: string): string | null {
  const m = certPath.match(/\/letsencrypt\/live\/([^/]+)\//i)
  return m ? m[1].toLowerCase() : null
}

function extractCertPaths(conf: string): {
  fullchain: string | null
  privkey: string | null
  serverName: string | null
} {
  let fullchain: string | null = null
  let privkey: string | null = null
  let serverName: string | null = null
  for (const raw of conf.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const sn = line.match(/^ServerName\s+(\S+)/i)
    if (sn) serverName = sn[1].toLowerCase()
    const cf = line.match(/^SSLCertificateFile\s+(\S+)/i)
    if (cf) fullchain = cf[1].replace(/["']/g, '')
    const ck = line.match(/^SSLCertificateKeyFile\s+(\S+)/i)
    if (ck) privkey = ck[1].replace(/["']/g, '')
  }
  return { fullchain, privkey, serverName }
}

/**
 * Certbot bazen yanlış vhost'a başka sitenin sertifika yolunu yazar
 * (ör. gis-le-ssl.conf → /live/dev1/.../fullchain.pem).
 * Ayrıca bir site silinince diğer conf o yola bakmaya devam edebilir.
 *
 * Bu denetim her *-le-ssl.conf için:
 * - dosya adındaki domain ↔ SSLCertificateFile live/ domain eşleşmeli
 * - fullchain.pem gerçekten var olmalı
 * Eşleşmezse doğru sertifika varsa yolları düzeltir; yoksa conf'u disable eder
 * ki apache2ctl configtest tüm kurulumları kilitlemesin.
 */
export async function auditAndFixSslConfs(
  client: Client,
  log: string[],
): Promise<{ fixed: number; disabled: number; ok: number }> {
  let fixed = 0
  let disabled = 0
  let ok = 0

  const list = await execCommand(
    client,
    `ls -1 /etc/apache2/sites-available/*-le-ssl.conf 2>/dev/null; ls -1 /etc/apache2/sites-enabled/*-le-ssl.conf 2>/dev/null`,
  )
  const names = [
    ...new Set(
      list.stdout
        .split('\n')
        .map((s) => s.trim())
        .filter((s) => s && /-le-ssl\.conf$/i.test(s))
        .map((s) => s.replace(/^.*\//, '')),
    ),
  ]

  for (const name of names) {
    const expectedDomain = domainFromLeSslName(name)
    const available = `/etc/apache2/sites-available/${name}`
    const enabled = `/etc/apache2/sites-enabled/${name}`

    const pathToRead = (
      await execCommand(
        client,
        `test -f ${shellQuote(available)} && echo A || (test -e ${shellQuote(enabled)} && echo E || echo N)`,
      )
    ).stdout.includes('A')
      ? available
      : enabled

    if (
      !(
        await execCommand(
          client,
          `test -e ${shellQuote(pathToRead)} && echo OK`,
        )
      ).stdout.includes('OK')
    ) {
      continue
    }

    let conf: string
    try {
      conf = await readText(client, pathToRead)
    } catch {
      continue
    }

    const { fullchain, serverName } = extractCertPaths(conf)
    const confDomain = (serverName || expectedDomain).toLowerCase()
    const certDomain = fullchain ? certDomainFromPath(fullchain) : null

    const expectedFull = `/etc/letsencrypt/live/${confDomain}/fullchain.pem`
    const expectedKey = `/etc/letsencrypt/live/${confDomain}/privkey.pem`
    const certExists = (
      await execCommand(
        client,
        `test -s ${shellQuote(expectedFull)} && test -s ${shellQuote(expectedKey)} && echo OK`,
      )
    ).stdout.includes('OK')

    const pathMismatch =
      !!certDomain && certDomain !== confDomain && certDomain !== expectedDomain
    const fileMissing = !fullchain
      ? true
      : !(
          await execCommand(
            client,
            `test -s ${shellQuote(fullchain)} && echo OK`,
          )
        ).stdout.includes('OK')

    if (!pathMismatch && !fileMissing && certDomain === confDomain) {
      ok++
      continue
    }

    log.push(
      `SSL uyumsuz: ${name} → ServerName/domain=${confDomain}, cert=${certDomain || '—'}, missing=${fileMissing}`,
    )

    if (certExists) {
      let next = conf
      if (fullchain) {
        next = next.replace(
          new RegExp(
            `SSLCertificateFile\\s+${fullchain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
            'i',
          ),
          `SSLCertificateFile ${expectedFull}`,
        )
      } else if (!/SSLCertificateFile/i.test(next)) {
        next = next.replace(
          /<\/VirtualHost>/i,
          `    SSLCertificateFile ${expectedFull}\n    SSLCertificateKeyFile ${expectedKey}\n</VirtualHost>`,
        )
      }
      next = next.replace(
        /SSLCertificateKeyFile\s+\S+/gi,
        `SSLCertificateKeyFile ${expectedKey}`,
      )
      // Letsencrypt live path genel düzeltme
      next = next.replace(
        /\/etc\/letsencrypt\/live\/[^/]+\//g,
        `/etc/letsencrypt/live/${confDomain}/`,
      )
      await writeText(client, available, next)
      // enabled symlink/kopya varsa available'a yazmak yetmeyebilir
      const enIsFile = await execCommand(
        client,
        `test -f ${shellQuote(enabled)} && ! test -L ${shellQuote(enabled)} && echo FILE`,
      )
      if (enIsFile.stdout.includes('FILE')) {
        await writeText(client, enabled, next)
      }
      await execCommand(client, `a2ensite ${shellQuote(name)} 2>&1 || true`)
      log.push(
        `SSL düzeltildi: ${name} → /etc/letsencrypt/live/${confDomain}/`,
      )
      fixed++
    } else {
      await execCommand(client, `a2dissite ${shellQuote(name)} 2>&1 || true`)
      await execCommand(
        client,
        `rm -f ${shellQuote(enabled)}`,
      )
      // available'ı bozulmuş halde bırakma — .broken olarak sakla ki configtest kırılmasın
      // (sites-available'daki dosyalar include edilmez; sadece enabled)
      // Ama bazen IncludeOptional sites-enabled/*.conf dışında available da okunmaz — OK
      // enabled'da kopya dosya kalmasın yeter
      const brokenPath = `${available}.broken-${Date.now()}`
      await execCommand(
        client,
        `mv -f ${shellQuote(available)} ${shellQuote(brokenPath)} 2>/dev/null || true`,
      )
      log.push(
        `SSL conf devre dışı (sertifika yok): ${name} → ${brokenPath}. Certbot ile yeniden alınmalı.`,
      )
      disabled++
    }
  }

  if (fixed + disabled > 0) {
    const t = await execCommand(client, 'apache2ctl configtest 2>&1')
    log.push((t.stdout || t.stderr).trim())
  } else if (names.length > 0) {
    log.push(`SSL denetim: ${ok}/${names.length} conf OK`)
  }

  return { fixed, disabled, ok }
}

/** Tek domain için le-ssl conf'un doğru sertifikaya baktığını doğrula */
export async function verifyDomainSslConf(
  client: Client,
  domain: string,
): Promise<{ ok: boolean; detail: string }> {
  const name = `${domain}-le-ssl.conf`
  const enabled = `/etc/apache2/sites-enabled/${name}`
  const available = `/etc/apache2/sites-available/${name}`
  const path =
    (
      await execCommand(
        client,
        `test -e ${shellQuote(enabled)} && echo E || (test -f ${shellQuote(available)} && echo A || echo N)`,
      )
    ).stdout.includes('E')
      ? enabled
      : available

  if (
    !(
      await execCommand(client, `test -e ${shellQuote(path)} && echo OK`)
    ).stdout.includes('OK')
  ) {
    return { ok: false, detail: 'le-ssl conf yok' }
  }

  let conf: string
  try {
    conf = await readText(client, path)
  } catch {
    return { ok: false, detail: 'conf okunamadı' }
  }

  const { fullchain } = extractCertPaths(conf)
  const certDomain = fullchain ? certDomainFromPath(fullchain) : null
  if (!fullchain) return { ok: false, detail: 'SSLCertificateFile yok' }
  if (certDomain !== domain.toLowerCase()) {
    return {
      ok: false,
      detail: `Sertifika karışmış: conf=${domain} ama cert=${certDomain}`,
    }
  }
  const exists = (
    await execCommand(client, `test -s ${shellQuote(fullchain)} && echo OK`)
  ).stdout.includes('OK')
  if (!exists) {
    return { ok: false, detail: `Sertifika dosyası yok: ${fullchain}` }
  }
  return { ok: true, detail: fullchain }
}
