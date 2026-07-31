# DigitalOcean Controller (Windows)

Electron masaüstü uygulaması: DigitalOcean API token ile droplet, snapshot, SSH key ve domain/DNS yönetimi.

## Gereksinimler

- Node.js 20+
- Windows 10/11
- DigitalOcean Personal Access Token

## Geliştirme

```bash
npm install
npm run dev
```

## Üretim derlemesi

```bash
npm run build
```

Windows NSIS kurulum dosyası:

```bash
npm run dist:win
```

veya çift tıklayın: `Kurulum-Olustur.bat`

Çıktı: `release/DigitalOcean Controller-1.0.0-Setup.exe`

## Bu bilgisayarda açmak

- `Baslat.bat` — çift tıkla, uygulama açılır
- veya doğrudan: `release\win-unpacked\DigitalOcean Controller.exe`

## Başka bilgisayarlara yüklemek

1. Bu PC’de `Kurulum-Olustur.bat` (veya `npm run dist:win`) çalıştırın.
2. Şu dosyayı kopyalayın (tek dosya yeter):

   `release\DigitalOcean Controller-1.0.0-Setup.exe`

3. Hedef Windows PC’de Setup’a çift tıklayın → kurulum sihirbazı → Masaüstü kısayolu oluşur.
4. Hedef bilgisayarda **Node.js gerekmez**; sadece Windows 10/11 (64-bit) yeter.

Not: İmzasız uygulama uyarısı çıkabilir (“Windows korumalı bilgisayarınızı korudu”). **Ek bilgi → Yine de çalıştır** ile devam edilebilir.

## Özellikler

- API token girişi ve yerel saklama (`electron-store`)
- Droplet listesi / detay / silme
- Power on/off, reboot, shutdown, root şifre sıfırlama
- Yeni droplet oluşturma + app preset’leri (Node, Docker, Nginx, WordPress, Ubuntu)
- Kullanıcı tanımlı preset’ler
- Snapshot alma / silme / snapshot’tan droplet
- SSH key yönetimi
- Domain ve DNS kayıt CRUD
- Varsayılan region / size / image / SSH key ayarları
- **Sunucu yönetimi (SSH):** droplet başına root SSH + MySQL root şifresi; `/etc/apache2` ve `/var/www` gezinme/düzenleme; `.env` MySQL dökümü; MySQL kullanıcı ekle/sil; root şifre değiştir

## Güvenlik

- Token yalnızca Electron main process’te tutulur; renderer’a sızmaz
- `contextIsolation: true`, `nodeIntegration: false`

## Notlar

- Root şifre sıfırlama sonrası yeni şifre DigitalOcean hesabınızdaki e-postaya gönderilir (DO API davranışı).
- Spaces, Kubernetes, Load Balancer ve Firewall bu sürümde yoktur.
