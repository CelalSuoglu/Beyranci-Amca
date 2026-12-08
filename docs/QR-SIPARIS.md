# Restoran içi QR sandviç siparişi — kurulum ve test

_Dal: `sandvic-qr` · Aralık 2026_

Müşteri restorandaki tek QR kodu okutur → Tuzlu / Şekerli sandviç seçer → malzemelerini işaretler →
(isteğe bağlı ücretli içecek ekler) → adını yazar → gönderir → **sipariş numarası** alır (#001, #002 …, her gün sıfırlanır).
Sipariş mutfak paneline sesli düşer; mutfak "Hazırlanıyor → Hazır → Teslim edildi" der; "Hazır" olunca
müşterinin telefonu titrer ve numara yeşile döner. **Ödeme sistemde yok, kasada alınır.**

Altyapı genel kuruldu: sipariş kanalı `qr`; ileride `kiosk` ve `pos` (kasa) aynı API'yi, aynı numarayı ve aynı mutfak panelini kullanır.

## Ne değişti

| Dosya | Ne |
|---|---|
| `supabase/migrations/20261207_qr_orders.sql` | Sipariş kanalı, günlük numara, sandviç menüleri ve 35 malzeme, paket servis kuralları yalnızca paket servise |
| `src/app/sandvic/page.tsx`, `src/components/qr/SandvicOrder.tsx` | Müşterinin telefonda gördüğü sayfa |
| `src/app/api/qr/orders/…` | Sipariş oluşturma ve durum sorgulama |
| `src/lib/qr/*` | Menü okuma, fiyatı sunucuda hesaplama, doğrulama |
| `src/components/orders/KitchenDashboard.tsx` | QR siparişleri: büyük numara, isim, malzemeler madde madde, "+1 ÇAY", sahte sipariş iptali |
| `src/app/mutfak/fis/[id]/page.tsx` | QR siparişi için mutfak fişi |
| `docs/qr-siparis-kartlari.pdf` | Yazdırmaya hazır QR kartları (A4'te 4 kart + 1 büyük afiş) |

Paket servis sitesi, QR menü (`/qr-menu`) ve SEO sayfaları değişmedi.

## Korumalar

- QR adresinde gizli anahtar var (`?k=…`); anahtarsız istek reddedilir.
- Yalnızca çalışma saatlerinde ve mutfakta "Siparişleri durdur" kapalıyken sipariş alınır.
- Bir telefondan aynı anda tek açık sipariş (teslim edilince yenisi verilebilir).
- Fiyat ve malzeme adları sunucuda veritabanından hesaplanır; telefondan gelen fiyata güvenilmez.
- "Gönder"e iki kez basılsa da tek sipariş oluşur.
- Mutfakta her siparişte "İptal → Sahte sipariş" seçeneği.

## Kurulum — sırayla, canlıya dokunmadan

### 1. Test veritabanı (Supabase, ücretsiz)
1. supabase.com → **New project** → ad: `beyranci-test`, bölge: Frankfurt (eu-central-1).
2. **SQL Editor**'da `supabase/migrations/` klasöründeki dosyaları **isim sırasıyla** tek tek çalıştır (9 dosya, sonuncusu `20261207_qr_orders.sql`).
3. **Authentication → Users → Add user**: mutfak test hesabı (ör. `mutfak-test@beyranciamca.com`), "Auto confirm" açık.
4. SQL Editor: `UPDATE public.profiles SET role = 'staff' WHERE id = (SELECT id FROM auth.users WHERE email = 'mutfak-test@beyranciamca.com');`

### 2. Vercel ortam değişkenleri — ÇOK ÖNEMLİ
Bugünkü Supabase anahtarları büyük ihtimalle "All Environments" olarak tanımlı. Öyleyse test dalı **canlı veritabanına yazar**.

1. Vercel → proje → **Settings → Environment Variables**.
2. Mevcut `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` → yalnızca **Production** işaretli kalsın.
3. Aynı üç değişkeni **Preview** için, test projesinin değerleriyle (Supabase → Project Settings → API) yeniden ekle.
4. `QR_ORDER_KEY` ekle — **Production ve Preview**, değer: QR kartındaki anahtar (`docs/qr-siparis-kartlari.pdf` içindeki adresin `k=` sonrası).

### 3. Test adresi
`sandvic-qr` dalı GitHub'a gönderilince Vercel bir önizleme adresi üretir:
`https://<önizleme-adresi>/sandvic?k=<anahtar>` (QR kartı canlı adresi açar; testte bu adresi elle aç.)
Mutfak paneli: `https://<önizleme-adresi>/mutfak` (test mutfak hesabıyla).

### 4. Test listesi
- [ ] Telefonda sayfa açılıyor; Tuzlu ve Şekerli görünüyor, fiyat 200 TL, "1 çay dahil"
- [ ] Malzeme seçmeden "Sepete ekle" basılamıyor
- [ ] 2 sandviç + 1 ayran → toplam 450 TL
- [ ] Sandviçi düzenle / kaldır çalışıyor; sayfa yenilenince sepet duruyor
- [ ] Adsız gönderilemiyor
- [ ] Gönder → büyük numara (#001); mutfak panelinde ses + "#001 · Ad" + malzemeler + "+1 ÇAY"
- [ ] Mutfak "Hazırlanıyor" → müşteri ekranı 4 sn içinde değişiyor
- [ ] Mutfak "Hazır" → müşteri telefonu titriyor, numara yeşil
- [ ] "Teslim edildi" → müşteri "Afiyet olsun" + "Yeni sipariş ver"
- [ ] Açık sipariş varken ikinci sipariş verilemiyor
- [ ] `?k=` olmadan veya yanlış anahtarla sipariş reddediliyor
- [ ] Mutfakta "Siparişleri durdur" → müşteri sayfası gönderemiyor
- [ ] Mutfak fişi: numara büyük, malzemeler, çay; adres/telefon yok
- [ ] Paket servis (`/siparis`) eskisi gibi çalışıyor (1.250 TL alt sınır, adres zorunlu)

### 5. Canlıya alma (testler bittikten sonra)
1. **Önce** canlı Supabase'de yalnızca `20261207_qr_orders.sql` dosyasını çalıştır (geriye uyumludur; paket servisi etkilemez).
2. Sonra `sandvic-qr` dalını `main`'e birleştir → Vercel canlıya alır.
3. QR kartlarını yazdır.
Sorun olursa: Vercel → Deployments → önceki sürüm → **Instant Rollback**.

## Sonraki adımlar (istenirse)
- Yönetim panelinde malzemeyi "bugün yok" yapma ve fiyat değiştirme ekranı (veritabanı hazır).
- Bulut fiş yazıcısı ile fişin kendiliğinden çıkması.
- Salona "Hazır olan numaralar" TV ekranı.
- İngilizce menü.
