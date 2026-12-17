# Öğrenci Takip Sistemi

Supabase tabanlı öğrenci not takip uygulaması. Saf HTML/CSS/JS — derleme gerekmez, GitHub Pages'te çalışır.

- E-posta/şifre ve **Google ile giriş** (Supabase Auth)
- **Dersler ve sınavlar**: öğretmen ders listesini yönetir; her ders için Vize, Final, Uygulama, Proje, Ödev… sınavları ve yüzdeleri (toplam %100) tanımlanır. Dönem ortalaması ağırlıklı olarak otomatik hesaplanır.
- **Öğretmen**: kayıtlı öğrenci hesaplarından birini ve dersi seçip o dersin tüm sınav notlarını girer/günceller, CSV olarak dışa aktarır (öğretmen öğrenci oluşturamaz)
- **Öğrenci**: kendisi kayıt olur; kendi notlarını açık, diğer öğrencileri maskeli görür (`C**** K****`) — maskeleme sunucuda yapılır
- Tüm veriler Supabase'de; `localStorage` kullanılmaz (oturum yalnızca sekmenin `sessionStorage`'ında durur)

## Kurulum

1. **Veritabanı** — Supabase Dashboard → *SQL Editor* → `supabase/schema.sql` içeriğini yapıştır → *Run*.
2. **Adresler** — *Authentication → URL Configuration*
   - Site URL: `https://ceyda10.github.io/ogrenci-takip-sistemi/`
   - Redirect URLs: `https://ceyda10.github.io/ogrenci-takip-sistemi/**` ve `http://localhost:8210/**`
3. **Google** — *Authentication → Providers → Google* açık olmalı (Client ID/Secret Google Cloud'dan; Google tarafındaki yetkili yönlendirme URI'si: `https://xwzaefzcpwgnffxhmyvh.supabase.co/auth/v1/callback`).
4. Bağlantı bilgileri `config.js` içinde.

## Yerelde çalıştırma

```
python -m http.server 8210
```

Ardından http://localhost:8210 adresini aç.


