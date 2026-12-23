<p align="center">
  <img src="assets/logo.svg" width="96" alt="Köprü logosu" />
</p>

<h1 align="center">Köprü</h1>

<p align="center">
  <b>Telefonunla bilgisayarın arasında köprü.</b><br />
  Dosya, fotoğraf, video ve yazıyı iki yönde taşı. Android telefonunun ekranını bilgisayardan gör ve kullan.<br />
  Telefona hiçbir şey kurman gerekmez.
</p>

<p align="center">
  <a href="https://github.com/cankaragoz11/kopru/releases/latest/download/Kopru_x64-setup.exe"><img alt="Windows için indir" src="https://img.shields.io/badge/Windows%20i%C3%A7in%20indir-Kopru__x64--setup.exe-ff5b1f?style=for-the-badge&logo=windows&logoColor=white" /></a>
</p>

<p align="center">
  <a href="https://github.com/cankaragoz11/kopru/releases/latest"><img alt="Sürüm 1.1.0" src="https://img.shields.io/badge/s%C3%BCr%C3%BCm-1.1.0-ff5b1f" /></a>
  <img alt="Windows 10/11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-1a1512" />
  <img alt="Tauri 2 + React" src="https://img.shields.io/badge/Tauri%202-React%2019-1a1512" />
  <a href="LICENSE"><img alt="Lisans: MIT" src="https://img.shields.io/badge/lisans-MIT-1a1512" /></a>
  <a href="README.en.md"><img alt="English" src="https://img.shields.io/badge/lang-English-1a1512" /></a>
</p>

<p align="center">
  <img src="docs/screenshots/ana-sayfa.png" alt="Köprü ana sayfası: bağlı telefon canlı ekranı, pil ve boş alanıyla" width="880" />
</p>

## Neler yapar?

| | |
|---|---|
| **Ana sayfa** | Bağlı telefonlar canlı ekranları, pil ve boş alanlarıyla yan yana durur. Ekran, Dosyalar, Galeri ve Gönder tek tıkla; bir telefonun üstüne dosya bırakınca ona gider. |
| **Telefon ekranı bilgisayarda** | Android ekranını canlı gör; fareyle dokun, kaydır, klavyeyle yaz (Türkçe karakterler dahil). Geri, ana ekran, son uygulamalar, ses, güç ve döndürme tuşları. Tam ekran için F11. |
| **Ayrı pencere** | Telefon ekranını kendi küçük penceresinde aç, istersen hep üstte tut. |
| **Telefon kamerası** | Telefonun ön ya da arka kamerasını bilgisayarda gör; fotoğraf çek, kaydet, yakınlaştır, flaşı aç (Android 12 ve üzeri). |
| **Telefonun sesi** | Telefonda çalan video ve müziğin sesi bilgisayardan gelir (Android 11 ve üzeri). |
| **Ekran görüntüsü ve kayıt** | Tek tıkla ekran görüntüsü (Resimler > Köprü) ve sesli ekran kaydı (Videolar > Köprü). |
| **Dosyalar** | Telefonun klasörlerinde gez, dosya ve klasörleri iki yönde kopyala, yeniden adlandır, sil. Telefon ekranına dosya bırakınca İndirilenler'e gider; APK bırakırsan yüklenir. Dosyaları ve fotoğrafları Köprü'den masaüstüne ya da Gezgin'e sürükleyebilirsin. |
| **Galeri** | Kamera, Ekran görüntüleri, İndirilenler, WhatsApp ve Telegram'daki tüm fotoğraf ve videolar, en yeniden eskiye, albüm filtresiyle. Önizle, toplu seç, indir. |
| **Uygulamalar** | Yüklü uygulamalar gerçek adlarıyla: aç, durdur, APK olarak yedekle (İndirilenler > Köprü > APK), kaldır ya da bilgisayardan APK yükle. |
| **Bildirimler** | Telefona gelen bildirimler Köprü'de listelenir ve Windows bildirimi olarak da çıkar. Birine tıklayınca uygulaması telefonda açılır. |
| **Pano senkronu** | Bilgisayarda kopyaladığını telefonda, telefonda kopyaladığını bilgisayarda yapıştır. |
| **Yazı ve link gönder** | Telefonda açık yazı alanına yapıştır, telefon panosuna koy ya da linki telefonun tarayıcısında aç. |
| **iPhone ve diğer telefonlar** | Wi-Fi paylaşım: QR kodu okut, bilgisayarda bir kez onayla, telefonun tarayıcısından fotoğraf, video, dosya ve yazı gönder ve al. Telefon sayfası ana ekrana eklenince uygulama gibi açılır. |

<p align="center">
  <img src="docs/screenshots/ekran.png" alt="Telefon ekranı ve dosyalar" width="430" />
  <img src="docs/screenshots/kamera.png" alt="Telefon kamerası ve galeri" width="430" />
  <img src="docs/screenshots/uygulamalar.png" alt="Uygulama yöneticisi" width="430" />
  <img src="docs/screenshots/paylasim.png" alt="Wi-Fi paylaşım" width="430" />
</p>

## İndir

[**Kopru_x64-setup.exe**](https://github.com/cankaragoz11/kopru/releases/latest/download/Kopru_x64-setup.exe) (Windows 10/11, 64 bit). Kurulum yönetici izni istemez.

> Kurulum dosyası imzasız olduğu için Windows **"Bilgisayarınız Windows tarafından korundu"** diyebilir. **Ek bilgi > Yine de çalıştır**'a tıkla. Dosyanın doğru olduğunu sürüm sayfasındaki `.sha256` dosyasıyla kontrol edebilirsin.

## Telefonu bağla

### Android, USB kablo ile (en hızlısı)

1. Telefonda **Ayarlar > Telefon hakkında** bölümünde **Yapım numarası**'na 7 kez dokun. Geliştirici seçenekleri açılır.
2. **Ayarlar > Sistem > Geliştirici seçenekleri** içinde **USB hata ayıklama**'yı aç.
3. Telefonu kabloyla tak, telefonda çıkan soruda **Bu bilgisayara her zaman izin ver**'i işaretleyip **İzin ver**'e dokun.

Bu adımları yalnızca ilk seferde yaparsın. Sonra telefon her takışta Köprü'de görünür.

> Xiaomi, Redmi ve POCO'da ekranı kontrol etmek için Geliştirici seçeneklerinde **USB hata ayıklama (Güvenlik ayarları)** da açık olmalı.

### Android, kablosuz

- **Wi-Fi'ye geç:** Telefon USB ile bağlıyken telefon sayfasındaki **Wi-Fi'ye geç** düğmesine bas, sonra kabloyu çıkar. Her Android sürümünde çalışır.
- **QR ile (Android 11+):** Köprü'de **Telefon bağla > Kablosuz**'u aç. Telefonda **Geliştirici seçenekleri > Kablosuz hata ayıklama > QR kodu ile cihaz eşle**'ye dokun ve ekrandaki kodu okut.

### iPhone ya da herhangi bir telefon (tarayıcıdan)

Köprü'de **Wi-Fi paylaşım** sayfasını aç, telefonun kamerasıyla QR kodu okut ve bilgisayarda çıkan isteğe **İzin ver** de. QR okutamıyorsan adresi telefonun tarayıcısına yaz ve QR kodun altındaki 6 karakterlik kodu gir. İki cihaz aynı Wi-Fi ağında olmalı.

Telefondaki sayfanın üç sekmesi var: **Gönder** (seçtiğin fotoğraf ve dosyalar ilerleme halkalarıyla gider), **Gelenler** (bilgisayardan paylaştıkların) ve **Yazılar**. Safari'de **Paylaş > Ana Ekrana Ekle** ile sayfayı uygulama gibi açabilirsin; ilk açılışta bilgisayardaki kodu bir kez yazarsın.

> iPhone'da ekran kontrolü yoktur; Apple buna izin vermiyor. Dosya, fotoğraf, video ve yazı aktarımı çalışır.

<p align="center">
  <img src="docs/screenshots/telefon.png" alt="Telefon sayfası: gönderilen fotoğraflar" width="260" />
  <img src="docs/screenshots/telefon-yazilar.png" alt="Telefon sayfası: yazılar" width="260" />
</p>

## Kısayollar

| Telefon ekranındayken | |
|---|---|
| Sol tık / sürükle | Dokun / kaydır |
| Sağ tık | Geri |
| Orta tık | Ana ekran |
| Fare tekerleği | Kaydır |
| Ctrl+V | Bilgisayar panosunu telefona yapıştır |
| Ctrl+C / Ctrl+X | Telefonda seçileni kopyala / kes |
| F11 | Tam ekran |

## Sorun giderme

- **Telefon görünmüyor:** Başka bir kablo dene (bazı kablolar sadece şarj eder), telefonda USB modu olarak **Dosya aktarımı** seç, telefon ekranındaki izin sorusunu onayla. Olmazsa **Ayarlar > adb'yi yeniden başlat**.
- **Dokunmalar çalışmıyor:** Xiaomi/Redmi/POCO için yukarıdaki güvenlik ayarını aç. Oppo/Realme/OnePlus'ta **İzin izlemeyi devre dışı bırak** seçeneği yardımcı olur.
- **Telefon Wi-Fi paylaşım sayfasını açamıyor:** Windows güvenlik duvarı sorduğunda Köprü'ye izin ver; telefonun ve bilgisayarın aynı ağda olduğundan emin ol.
- **Ses gelmiyor:** Telefon sesi Android 11 ve üzerinde çalışır. Android 11 ve 12'de ekranı açarken telefonun kilidi açık olmalı.
- **Telefondan gelen bir program açılmıyor:** Köprü güvenlik için .exe, .bat, .lnk gibi dosyaları çalıştırmaz, klasöründe gösterir. Gerçekten güveniyorsan oradan açabilirsin.

## Gizlilik ve güvenlik

- Her şey senin bilgisayarında ve yerel ağında olur; Köprü internete veri göndermez, hesap istemez.
- Android bağlantısı, telefonda onayladığın adb yetkisiyle çalışır.
- Wi-Fi paylaşımında yalnızca yerel ağdaki cihazlar, QR'daki kodla ve senin onayınla bağlanabilir; bilgisayar yalnızca senin paylaştığın dosyaları sunar. Bağlantı yerel ağda şifresizdir (HTTP), bu yüzden ev ve okul gibi güvendiğin ağlarda kullan.
- Telefondan gelen dosyalar Windows'ta "internetten indirildi" olarak işaretlenir; Köprü program dosyalarını (.exe, .bat, .lnk gibi) açmaz, klasöründe gösterir. Ayrıntılar: [SECURITY.md](SECURITY.md).

## Geliştirme

<details>
<summary><b>Yazılımcılar için:</b> derleme ve testler</summary>

Gereken: Node.js 22, Rust (stable), Visual Studio C++ derleme araçları, WebView2.

```bash
npm install
npm run tauri dev        # geliştirme sürümü
npm test                 # arayüz testleri (protokol, H.264, klavye, çeviriler)
cd src-tauri && cargo test               # Rust testleri
KOPRU_TEST_SERIAL=emulator-5554 cargo test -- --ignored --test-threads=1   # gerçek telefon/emülatör testleri
npm run tauri build      # kurulum dosyası
```

`scripts/fetch-tools.mjs`, adb ve scrcpy-server'ı resmi scrcpy sürümünden SHA-256 doğrulamasıyla indirir. Tasarım sistemi [DESIGN.md](DESIGN.md)'de, kod notları [CLAUDE.md](CLAUDE.md)'de.

</details>

## Teşekkürler

Ekran yansıtma, Genymobile'ın açık kaynak [scrcpy](https://github.com/Genymobile/scrcpy) projesinin telefon tarafı sunucusunu (Apache-2.0) kullanır; bilgisayar tarafı Köprü'nün kendi kodudur. Ayrıntılar: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Lisans

[MIT](LICENSE) © 2026 cankaragoz11
