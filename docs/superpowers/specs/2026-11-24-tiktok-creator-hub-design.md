# Design Doc: TikTok Creator Hub — V1

**Tanggal:** 2026-11-24  
**Status:** Siap Direview Pemilik (Arsitektur Akun Perorangan + Isolasi Lintas Akun + Mode Bantuan Admin)  
**Target Biaya V1:** **Rp0 / bulan** — **100% tanpa kartu debit/kredit**  
**Workspace:** `d:\HBB\videogenerator`

---

## 1. Tujuan & Alasan (*Intent & Why*)

Membangun aplikasi **berbasis akun perorangan (*individual creator accounts / multi-tenant*)** untuk membantu setiap kreator TikTok memproduksi dan menjadwalkan konten harian secara konsisten — mulai dari ide/voice note hingga video vertikal `9:16` dan antrean publish — tanpa harus mahir prompt engineering, tanpa mengedit manual dari nol, dan dengan infrastruktur V1 **Rp0 / 0 kartu debit/kredit**.

Aplikasi **tidak di-hardcode untuk pengguna tertentu**. Setiap kreator mendaftar sebagai akun mandiri (di V1 dijaga *invite-only* agar kuota gratis aman), mengatur **Creator DNA** sendiri saat onboarding, menghubungkan Telegram & akun Buffer Free masing-masing, dan memilih mode produksi yang sesuai gaya kontennya:

1. **Mode `product_promo` (Kuliner / Produk / UMKM — *mis. untuk konten masakan Ibu*):** Mengubah foto/klip asli produk dan voice note singkat menjadi video promosi vertikal `9:16` tanpa mengubah bentuk asli produk (*Product-Lock*), dengan pilihan audio per video (default tanpa suara / suara asli klip agar siap ditempeli *Sound Trending*, plus opsi Voiceover AI `Edge TTS` atau suara asli voice note kreator) serta checklist *Sound Trending* dan *Keranjang Kuning*.
2. **Mode `vlog_affiliate` (Affiliate & Vlog — *mis. untuk konten vlog Kakak*):** Fleksibel 2 jalur setelah script disetujui:
   - **Jalur Cepat (`script_ready`):** Langsung mengambil paket **Script/Talking Points + Caption + Hashtag + Checklist Sound & Keranjang Kuning** untuk rekam & edit langsung di aplikasi TikTok.
   - **Jalur Video (`awaiting_footage`):** Merekam **1 video vlog utuh** (dibantu layar Teleprompter di PWA), lalu mengunggahnya agar sistem otomatis memotong jeda hening ringan (*auto-trim*), menormalisasi suara, reframe `9:16`, dan memasang karaoke subtitle per kata.
3. **Mode `faceless_ai` (Faceless AI — *mis. untuk channel faceless Mahdi*):** Mengubah ide/referensi menjadi script, storyboard per scene, visual `9:16` (HTML-to-MP4 Motion Cards / gambar AI free tier), voiceover Bahasa Indonesia (`Edge TTS` bersih tanpa SFX di V1), dan karaoke subtitle per kata menjadi video vertikal `9:16` lengkap dengan penanda wajib AIGC.

**Definisi Sukses V1:**
- Setiap kreator baru dapat menyelesaikan onboarding (`Creator DNA` + hubungkan Telegram + hubungkan Buffer Free) secara mandiri dalam **< 10 menit**.
- Kreator non-teknis dapat menyelesaikan alur harian dari **ide/voice note → video siap tayang (atau paket script siap rekam) + caption** dari HP dalam **< 5 menit waktu aktif** tanpa mengetik prompt panjang.
- Setiap akun menerima **Daily Brief** rutin sesuai jadwal paginya (default `07:00 WIB`) via Telegram berisi 3 ide kontekstual sesuai *Creator DNA* masing-masing.
- Data, aset, konteks AI, notifikasi, dan akun publish antar pengguna terisolasi 100%, kecuali saat *Mode Bantuan Admin* diaktifkan eksplisit atas izin kreator.
- Total biaya operasional dan setup akun V1 = **Rp0** dan **nol kartu debit/kredit**.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals (Masuk V1)
- **Fondasi Akun Perorangan (*Multi-Tenant Individual Accounts*):**
  - Autentikasi perorangan via **Supabase Auth** (Email + Password, 50.000 MAU gratis tanpa kartu) + gerbang **Invite Code (`invite_codes`)** di V1 agar kuota gratis tidak dibanjiri pendaftaran acak.
  - **Self-Service Telegram Pairing (`/link <KODE>`):** Setiap kreator menghubungkan akun Telegram-nya sendiri dari halaman Settings PWA (tanpa hardcode ID di kode).
  - **Self-Service Buffer Free (BYOK terenkripsi `AES-256-GCM`):** Setiap kreator menautkan akun Buffer Free miliknya sendiri (Rp0, 0 kartu) agar notifikasi & kuota terpisah per orang.
  - **Mode Bantuan Admin (*Opt-In Admin Assist*):** Akun dengan `role = 'admin'` dapat membantu mengedit *Creator DNA* atau draft kreator lain **hanya jika** kreator mengaktifkan `allow_admin_assist = true`, dengan banner peringatan permanen, audit log lengkap, dan **tombol Publish diblokir** (publish tetap dilakukan oleh pemilik akun).
- **Onboarding Layer (`Creator DNA` + `Asset Library`):** Wizard onboarding mandiri (nama tampilan, niche, target audiens, mode default, contoh caption/script lama yang disuling menjadi `dna_markdown`, serta galeri aset ringan permanen `<= 5 MB` seperti foto produk, logo, dan referensi karakter/gaya yang disuling menjadi deskriptor teks oleh Gemini Vision).
- **Main Layer (`Prompt Generator` + `Daily Brief` + `Trend Notes` + `Automation Upload`):**
  - Input fleksibel: **Voice Note (STT)**, teks singkat, 1–5 foto/klip produk, atau **link video referensi TikTok** (dengan fallback input manual/rekaman layar bila server diblokir TikTok).
  - Pengelompokan pesan berurutan di Telegram lewat **Active Draft Collector** (foto album + voice note terkumpul rapi sebelum mulai proses).
  - Output 1 paket terstruktur: Hook 3 detik, Script Voiceover / Talking Points, Storyboard per scene, Prompt Visual, Draft Caption + Hashtag, serta panduan *Sound Trending* (berbasis mood/tempo atau *Catatan Tren Mingguan*, tanpa mengarang judul lagu fiktif) & catatan *Keranjang Kuning*.
  - **Humanizer Pass** (anti "bau AI" Bahasa Indonesia) + rumus hook + template copy e-commerce.
  - **Approval Gate wajib:** Gate 1 (Review Script/Storyboard + pilih `audio_mode` atau jalur `script_ready` untuk vlog) sebelum produksi media, dan Gate 2 (Preview Video `9:16` + editor koreksi teks subtitle visual di PWA) sebelum penjadwalan.
- **Generator Layer (`Media Pipeline`):**
  - 3 mode produksi (`product_promo` dengan *Product-Lock*, `vlog_affiliate` dengan auto-trim jeda hening + subtitle, dan `faceless_ai` dengan HTML-to-MP4 Motion Cards / gambar AI `9:16`).
  - Voiceover Bahasa Indonesia gratis (`Edge TTS` + fallback adapter) & karaoke subtitle per kata (`.ass` via FFmpeg).
  - **Cost Gate:** Terkunci ke `Rp0` secara default (`ENABLE_PAID_PROVIDERS=false`).
- **Dual Interface (Hybrid):**
  - **Telegram Bot (`ChatAdapter` V1):** Pairing `/link`, Daily Brief pagi, Active Draft Collector, deteksi otomatis video untuk job `awaiting_footage`, tombol inline *Approve* / *Edit di App*, pengingat jadwal tayang dengan checklist bersih, dan tombol `[✅ Sudah Tayang]`.
  - **Mobile-First PWA (Next.js):** Bisa di-*Add to Home Screen* di Android/iOS; onboarding mandiri, dashboard akun pribadi, editor Creator DNA, Asset Library, Trend Notes, Teleprompter Vlog, edit storyboard/subtitle visual, preview video, *1-tap Copy Caption*, dan *Web Share API* fallback.
- **Publishing (`PublisherAdapter` V1 — Buffer Free per Akun):**
  - Mode `notify_me` (default untuk `product_promo` & `vlog_affiliate`) agar kreator bisa menambahkan *Sound Trending* native + *Keranjang Kuning* di TikTok.
  - Mode `auto_publish` atau `notify_me` untuk `faceless_ai` dengan penanda wajib `is_aigc = true`.

### Non-Goals / Ditunda ke V2 (Out of Scope V1)
- **Registrasi Publik Terbuka & Billing/Langganan (Stripe/Midtrans/RevenueCat):** V1 bersifat *invite-only* gratis non-komersial.
- **WhatsApp Cloud API:** Disiapkan lewat `ChatAdapter`, implementasi `WhatsAppCloudAdapter` di V2.
- **Aplikasi Mobile Native Android/iOS (Expo/React Native):** Ditunda hingga tahap komersial/App Store.
- **AI Video Generatif Berbayar (Veo, Kling, Runway, Sora) & ElevenLabs Berbayar:** Slot adapter disiapkan, tidak diaktifkan di V1.
- **SFX / Musik Latar Royalty-Free Bundled di Repo:** Tidak dimasukkan di V1.
- **Local GPU Voice Cloning (`VoiceStudio` / `Qwen3-TTS`) & Export CapCut Draft JSON:** Ditunda ke V2.
- **Self-Hosted Scheduler (`TryPost` / `Postiz`) & TikTok Direct Post API Audit:** Ditunda ke V2.
- **Customer Service FAQ Bot (`.md`), Meta Ads MCP, LangChain/LangFlow/LangExtract/Vector RAG:** Tidak termasuk dalam proyek ini.
- **Feedback Loop Otomatis dari Metrik Views TikTok ke Creator DNA:** Di V1 umpan balik dicatat eksplisit via tombol 1-klik *"Simpan ke Contoh Gaya"*.

### Anti-Goals (Kegagalan Meski Sistem Jalan Secara Teknis)
- **Kebocoran lintas akun:** Kreator A dapat melihat draft, aset, gaya, atau memposting ke akun TikTok Kreator B → gagal fatal.
- **Admin tidak sengaja memposting atas nama kreator:** Tombol Publish aktif saat *Mode Bantuan Admin* sehingga video tayang tanpa persetujuan pemilik akun → gagal.
- **Hardcode pengguna tertentu:** Kode/skema mengunci nama atau jumlah user tertentu sehingga tidak bisa dipakai perorangan lain → gagal.
- **UX terlalu teknis:** Kreator non-teknis harus memahami istilah prompt engineering, JSON, atau setting model AI → gagal.
- **Distorsi produk:** Foto makanan/produk asli berubah bentuk karena diregenerasi AI → gagal.
- **Pelanggaran/Shadowban TikTok:** Konten faceless AI dipublikasikan tanpa pengingat/label AIGC, atau konten affiliate dipaksa auto-publish tanpa Keranjang Kuning → gagal.
- **Jebakan kartu kredit atau biaya tersembunyi:** Ada satu saja komponen V1 yang memaksa input kartu debit/kredit → gagal.
- **Bahasa robot & halusinasi tren:** Script Indonesia penuh klise AI atau AI mengarang judul lagu viral palsu → gagal.

---

## 3. Batasan Teknis, Zero-Card Stack & Keamanan

### 3.1 Stack V1 Terverifikasi (Rp0 & 0 Kartu Kredit/Debit)

| Lapisan | Layanan V1 | Kuota Gratis & Batas Penting | Mitigasi Risiko Free Tier |
|---|---|---|---|
| **Web PWA & API** | Vercel Hobby + GitHub (Private Repo) | 100 GB bandwidth/bln, serverless timeout max 5 menit, personal/non-komersial (*pindah ke Pro/VPS jika nanti dikomersialkan*); cron Hobby harian | Proses render berat dipindah ke GitHub Actions worker; pengingat jadwal sub-harian (tiap 30 menit) dijalankan lewat **GitHub Actions Cron** |
| **Auth, DB & Storage** | Supabase Free | 50.000 MAU Auth, 500 MB Postgres + **RLS**, 1 GB Storage, **maks 50 MB/file**, 5 GB egress/bln; auto-pause jika idle 7 hari | Cron Daily Brief pagi menjaga DB aktif setiap hari; `job_inputs` dihapus otomatis **48 jam** setelah render sukses; `final.mp4` dihapus **14 hari** setelah `scheduled_at` / `created_at` |
| **Worker Render & Cron** | GitHub Actions Free (+ opsi CLI lokal) | 2.000 menit/bln pada private repo (±300–500 render pendek + cron ringan) | Menjalankan FFmpeg, `edge-tts`, `faster-whisper` CPU, dan Playwright HTML-to-MP4 secara headless; bisa juga dijalankan lokal via `npm run worker:render` |
| **LLM + STT + Vision** | Google AI Studio (Gemini Flash Free Tier) | Rp0, mendukung teks, audio voice note (STT), dan gambar; rate-limited RPM/RPD | Prompt tidak memuat data pribadi/finansial sensitif (kebijakan free tier Google); implementasi retry + backoff pada HTTP `429` |
| **Image Gen (Faceless)** | HTML-to-MP4 Motion Cards → `Pollinations.ai` (`9:16` native) → Cloudflare Workers AI (`FLUX.1-schnell` `1024×1024`) | Semua Rp0 & 0 kartu | Prioritas native `9:16` mencegah pemotongan 44% bingkai; fallback Cloudflare `1024×1024` dirender di atas kanvas vertikal buram (*blurred backdrop*) |
| **Voiceover TTS** | `edge-tts` (`id-ID-GadisNeural`, `id-ID-ArdiNeural`) + fallback adapter | Rp0, suara Bahasa Indonesia natural + metadata `WordBoundary` per kata | Dibungkus di `TtsProvider` agar dapat fallback ke mode teks/caption atau ditukar provider tanpa memecah pipeline |
| **Chat Bot** | Telegram Bot API | Rp0, resmi; **batas unduh Bot API `<= 20 MB`** | Video reguler Telegram otomatis terkompres (`~5–15 MB`); jika `> 20 MB`, bot kirim direct link unggah PWA (batas hingga `50 MB`) |
| **Publish / Schedule** | **Buffer Free per Akun Kreator (BYOK)** | Rp0 & 0 kartu per orang; 3 channel, 10 jadwal aktif, 3.000 API req/bln **masing-masing akun** | Setiap kreator menautkan token & channel Buffer Free sendiri; notifikasi `Notify Me` terisolasi ke HP masing-masing; fallback permanen: **Download / Web Share + 1-Tap Copy Caption** |

### 3.2 Batas Ukuran File & Kebijakan Penyimpanan (*Storage Policy*)
- **Aset Permanen (`creator_assets`, bucket `assets-permanent` — PRIVATE):** Khusus foto produk, logo, dan gambar referensi karakter/gaya — batas **`<= 5 MB` per file**.
- **Input Sementara (`job_inputs`, bucket `inputs-ephemeral` — PRIVATE):** Khusus video mentah produk, 1 video vlog utuh, rekaman layar referensi TikTok, dan audio voice note — batas **`<= 20 MB` via Telegram** atau **`<= 50 MB` via direct signed upload di PWA** (tanpa transcoding berat di Safari iOS). Dihapus otomatis oleh Retention Cron **48 jam setelah render sukses** (atau **7 hari** jika job dibatalkan/gagal).
- **Hasil Render (`final.mp4`, bucket `renders-public`):** Kompresi H.264 CRF 23 (`~5–15 MB` per video 30 detik), path acak 128-bit non-listable agar dapat ditarik Buffer (`PULL_FROM_URL`). Dihapus otomatis **14 hari sejak `scheduled_at`** (atau **14 hari sejak `created_at`** jika tidak pernah dijadwalkan).

### 3.3 Keamanan, Isolasi Lintas Akun & Mode Bantuan Admin (Hardened)

#### A. 5 Lapis Anti-Bocor Lintas Akun (*Multi-Tenant Isolation*)
1. **Autentikasi Perorangan & Self-Service Pairing:**
   - **Supabase Auth (Email + Password):** Setiap pengguna punya akun login mandiri dengan hashing password standar industri (`bcrypt`) dan cookie sesi `HttpOnly; Secure; SameSite=Lax` yang dikelola server. Registrasi di V1 memerlukan **Invite Code valid (`invite_codes`)** yang sekali pakai / dibatasi kuotanya agar akun publik asing tidak dapat menghabiskan kuota gratis.
   - **Rate Limiting Auth Berbasis Postgres (`auth_rate_limits`):** Maks 10 percobaan gagal per 15 menit per IP/akun pada endpoint login, pairing Telegram, dan validasi invite code (bukan in-memory counter karena Vercel stateless).
   - **Self-Service Telegram Pairing (`/link <KODE>`):** Di PWA Settings, kreator membuat kode pairing acak 6 karakter berumur **10 menit** (`telegram_pairing_codes`). Mengirim `/link <KODE>` ke bot Telegram mengikat `telegram_user_id` secara 1-ke-1 ke `creators.id` tersebut. Pesan dari `telegram_user_id` yang belum ter-pair selain `/start` dan `/link` langsung diabaikan.
   - **Single-Use Signed Magic Link (dari Telegram):** Link `[✏️ Edit di App]` / `[🎬 Preview Video]` memakai token bertanda tangan **HMAC-SHA256** (`crypto.timingSafeEqual`) berisi `{ creator_id, job_id, jti, exp }` dengan masa berlaku **15 menit** dan **1× pakai** (`magic_link_nonces.jti`). Jika link ter-forward di grup setelah dipakai atau lewat 15 menit, otomatis mati.
2. **Otorisasi Berlapis: Postgres RLS + Server-Side Anti-IDOR (OWASP A01):**
   - **Postgres Row-Level Security (RLS) aktif pada seluruh tabel data kreator:** Kebijakan `USING (creator_id = auth.uid())` melindungi data langsung di level mesin database.
   - **Server-Side Ownership Check:** Endpoint API Next.js **tidak pernah** mempercayai `creator_id` dari body/query client. Seluruh query selalu mengambil `effective_creator_id` dari konteks sesi terverifikasi di server dan menyertakan `WHERE id = $1 AND creator_id = $effective_creator_id` (mengembalikan `403/404` bila milik akun lain).
3. **Mode Bantuan Admin (*Opt-In, Audited, Non-Publishing*):**
   - Hanya akun dengan `creators.role = 'admin'` yang dapat membuka *Mode Bantuan* untuk akun kreator lain, **dengan 4 pagar keras**:
     1. **Opt-In Pemilik:** Kreator target harus menyalakan toggle `allow_admin_assist = true` di pengaturan akunnya (bisa dimatikan kapan saja, langsung memutus sesi bantuan aktif).
     2. **Sesi Terbatas Waktu:** Sesi bantuan (`admin_assist_sessions`) berlaku maksimal **30 menit** dan tersimpan di cookie terpisah/server session; **tidak pernah** mengubah kepemilikan data.
     3. **Banner Visual Permanen & Audit Log:** Selama *Mode Bantuan* aktif, PWA menampilkan banner kuning/merah permanen di bagian atas (*"MODE BANTUAN ADMIN — Mengedit draft milik [Nama] • Tombol Publish Dikunci"*). Setiap perubahan dicatat di `audit_logs` (`actor_id`, `target_creator_id`, `action`, `resource_id`, `created_at`).
     4. **Publish Terkunci:** Saat *Mode Bantuan* aktif, **endpoint `/api/publish` menolak eksekusi (`403 Forbidden`)** — admin hanya boleh membantu merapikan *Creator DNA*, *Asset Library*, script, storyboard, dan subtitle, sedangkan keputusan final penjadwalan/publish ke TikTok **tetap di tangan pemilik akun**.
4. **Isolasi Konteks AI (OWASP LLM01, LLM02, LLM05):**
   - Setiap panggilan Gemini **100% stateless** dan hanya mem-fetch `dna_markdown`, `creator_assets`, dan riwayat milik 1 `creator_id` terkait (nol *shared memory* antar akun). `trend_notes` dipisah eksplisit antara publik-bersama (`creator_id IS NULL`) dan privat-akun (`creator_id = X`).
   - Output LLM diperlakukan sebagai **untrusted input**: divalidasi dengan Zod, di-escape penuh sebelum masuk HTML Playwright (tanpa `innerHTML`), dan **tidak pernah** masuk string perintah shell (`execFile` / `spawn` dengan array argumen + `shell: false`).
   - Teks dari link TikTok eksternal dibungkus delimiter data terpisah untuk mencegah *prompt injection*.
5. **Isolasi Storage, Enkripsi Token Buffer & *Least-Privilege* Worker:**
   - Semua objek storage wajib ber-prefix `{creator_id}/`; bucket `assets-permanent` & `inputs-ephemeral` diset **100% PRIVATE** (hanya diakses via *short-lived Signed URL* 5–15 menit setelah verifikasi kepemilikan).
   - **GitHub Actions Worker TIDAK memegang `SUPABASE_SERVICE_ROLE_KEY`:** Worker hanya memegang `RENDER_CALLBACK_SECRET` untuk meminta **1 manifest khusus 1 `job_id`** dari Next.js API (berisi *short-lived signed download URLs* milik job itu saja + *1 signed upload URL* untuk `final.mp4`). Secara teknis, worker tidak dapat mengakses data akun lain.
   - **Enkripsi Token Buffer Per-Akun (`AES-256-GCM`):** Token API Buffer milik setiap kreator dienkripsi di server menggunakan **AES-256-GCM** (`iv` acak 96-bit + `auth_tag` 128-bit) dengan `TOKEN_ENCRYPTION_KEY` (256-bit di Vercel Env) sebelum disimpan di `creators.buffer_token_enc`. Nilai token tidak pernah dikirim ulang ke browser, tidak pernah muncul di log, dan hanya didekripsi sesaat di memori server saat pemilik akun sendiri memanggil `/api/publish` (ditambah assertion `job.creator_id === session.creator_id` + isolasi otorisasi API Buffer per akun).

#### B. Pertahanan Web, Upload, SSRF & Operasional
- **Anti-SSRF (Input Link TikTok):** URL referensi wajib melewati allowlist skema & host ketat (`https:` + `tiktok.com`, `www.tiktok.com`, `vm.tiktok.com`, `vt.tiktok.com`), menolak seluruh IP privat/loopback/link-local (`169.254.169.254`, `127.0.0.1`, RFC1918, IPv6 ULA), dan melarang redirect ke host di luar allowlist.
- **Keamanan Upload:** Validasi allowlist MIME type, batas ukuran (`<= 5 MB` aset permanen, `<= 50 MB` input sementara), dan inspeksi **magic bytes** file.
- **Playwright Sandbox & Security Headers:** Saat merender HTML-to-MP4 Motion Cards, Playwright memblokir semua request jaringan eksternal (`route.abort`). Seluruh respons web menyertakan `CSP (default-src 'self')`, `HSTS`, `X-Frame-Options: DENY`, dan `X-Content-Type-Options: nosniff`; error ke UI selalu generik (tanpa stack trace).
- **Integritas Webhook & Rahasia:** Verifikasi `X-Telegram-Bot-Api-Secret-Token` (Telegram) dan `X-Render-Signature` HMAC-SHA256 (GitHub Actions). Semua secret hanya di Vercel Env & GitHub Secrets (`.env*` di `.gitignore`).
- **Path Safety saat Cleanup:** Retention Cron hanya menghapus `storage_path` dari record DB terverifikasi yang berada di bawah prefix `{creator_id}/` dan bucket yang diizinkan.
- **Cost Gate:** `ENABLE_PAID_PROVIDERS` default `false`; panggilan ke adapter berbayar ditolak sebelum keluar jaringan.
- **Privasi Data Google AI Studio Free Tier:** Onboarding & UI wajib menampilkan pengingat jelas: **hanya kirim materi konten publik TikTok** (jangan mengirim data sensitif seperti KTP, rekening, atau alamat rumah).

### 3.4 Keamanan Akun TikTok & Legalitas Referensi
- **Label AIGC Wajib:** Mode `faceless_ai` selalu menandai `is_aigc = true`, meneruskannya ke payload publish bila didukung, dan menampilkan pengingat mencolok di checklist Telegram/PWA agar toggle *"AI-generated content"* di TikTok dinyalakan.
- **Checklist Bersih Terpisah dari Caption:** Catatan internal (panduan Sound Trending, tautan Keranjang Kuning, pengingat AIGC) **tidak pernah** digabung ke field caption Buffer — dikirim lewat pesan Telegram terpisah saat jadwal dibuat dan diulang mendekati `scheduled_at`.
- **Resilience Input Link TikTok:** (1) fetch metadata oEmbed/halaman publik TikTok, (2) jika dijalankan lokal gunakan `yt-dlp` + analisis multimodal, (3) **fallback mulus:** jika diblokir di cloud, bot/PWA meminta kreator menempelkan caption referensi atau mengirim rekaman layar `<= 20 MB` (Telegram) / `<= 50 MB` (PWA).

---

## 4. Pendekatan yang Dipertimbangkan & Keputusan Arsitektur

| Pendekatan | Ringkasan | Trade-Off | Keputusan |
|---|---|---|---|
| **1. Hybrid Next.js Mobile-First PWA + Telegram Bot + Buffer Free (Per Akun)** | 1 repo TypeScript multi-tenant + worker render terpisah (GitHub Actions / lokal), pola Adapter untuk Chat, AI, dan Publisher | Perlu membangun UI PWA & orkestrasi sendiri, namun bersih di GitHub, siap perorangan, Rp0 penuh, dan ramah HP | **DIPILIH** |
| **2. Visual Workflow (n8n + Mini Web)** | Orkestrasi drag-and-drop di n8n + halaman preview tipis | Lemah untuk multi-tenant auth, editor storyboard/subtitle interaktif, versioning GitHub, dan butuh hosting n8n 24/7 | Ditolak |
| **3. Native Mobile App (Expo React Native + Backend)** | Aplikasi iOS/Android asli via GitHub Actions/EAS | Butuh Apple Developer \$99/tahun untuk iOS, siklus update lambat di fase validasi V1 | Ditolak untuk V1 (jalur V2 bila dikomersialkan) |

**Daftar Keputusan Teknis Agen *(untuk ditinjau pemilik)*:**
1. **Stack Kode & DB:** Next.js (App Router, TypeScript, Tailwind CSS) untuk PWA + API, Supabase Auth + migrasi SQL polos + Postgres RLS di `supabase/migrations/`, dan worker CLI di `worker/` untuk GitHub Actions / lokal.
2. **Akun Perorangan + Invite-Only V1 + Self-Service Pairing:** Tanpa hardcode user; siapa pun yang punya invite code dapat membuat akun mandiri, menghubungkan Telegram lewat `/link <KODE>`, dan menyimpan token Buffer Free masing-masing terenkripsi **AES-256-GCM**.
3. **Mode Bantuan Admin Non-Publishing:** Admin hanya bisa membantu akun yang menyalakan `allow_admin_assist = true`, dibatasi sesi 30 menit dengan banner peringatan & `audit_logs`, dan tombol Publish tetap dikunci.
4. **Telegram Active Draft Collector (`telegram_drafts`):** Maksimal 1 draft aktif per kreator di Postgres agar album 1–5 foto + voice note terpisah terkumpul rapi tanpa in-memory timer di Vercel Serverless.
5. **Pemisahan `creator_assets` (Permanen `<= 5 MB`) vs `job_inputs` (Ephemeral `<= 50 MB`):** Video mentah & rekaman layar dihapus 48 jam setelah render sukses; `final.mp4` dihapus 14 hari dari `scheduled_at` / `created_at`.
6. **Pengingat Jadwal Sub-Harian via GitHub Actions Cron (tiap 30 menit):** Dipilih karena Vercel Hobby hanya menyediakan cron harian, sedangkan checklist Sound + Keranjang Kuning di Telegram perlu muncul mendekati `scheduled_at`.
7. **Penyulingan `character_ref` / `style_ref` ke Teks + Prioritas Framing `9:16` + Anti-Halusinasi Tren (`trend_notes`):** Gemini Vision menyuling referensi visual sekali menjadi `visual_descriptor`; `faceless_ai` memprioritaskan HTML-to-MP4 Motion Cards & Pollinations `9:16` sebelum fallback Cloudflare `FLUX.1-schnell`; `sound_note` memberi panduan mood/tempo + catatan tren `/trend` tanpa mengarang judul lagu.

---

## 5. Peta Modul (*Capability Map*)

| Module ID | Tanggung Jawab | Bergantung Pada |
|---|---|---|
| `creator-dna` | Skema DB inti + RLS, autentikasi akun perorangan (Supabase Auth + `invite_codes` + `auth_rate_limits`), *Mode Bantuan Admin* (`admin_assist_sessions`, `audit_logs`), wizard onboarding & penyulingan *Creator DNA*, *Asset Library* permanen (termasuk `visual_descriptor`), enkripsi token Buffer (`AES-256-GCM`), dan `trend_notes` | — |
| `prompt-engine` | Layer 2: STT Voice Note, pembacaan foto/referensi (dengan anti-SSRF & fallback link TikTok), penyusunan *Blueprint* (hook, script/talking points, storyboard, visual prompt, draft caption/hashtag, panduan mood sound & keranjang kuning), *Humanizer Pass*, dan generator *Daily Brief* | `creator-dna` |
| `media-pipeline` | Layer 3: *Cost Gate*, penanganan `job_inputs` ephemeral (dengan magic-byte check), *Product-Lock* kompositor (3 opsi `audio_mode`), pemrosesan 1 video vlog utuh (`loudnorm` + auto-trim jeda hening + `faster-whisper` word timestamps), generator visual `faceless_ai` (HTML-to-MP4 Playwright sandbox / Pollinations / Cloudflare Flux) + `edge-tts` `WordBoundary` karaoke `.ass`, serta *least-privilege* GitHub Actions / CLI worker + HMAC manifest & callback | `creator-dna`, `prompt-engine` |
| `publish-automation` | `PublisherAdapter` interface + `BufferAdapter` (dekripsi token per kreator secara runtime, mode `notify_me` & `auto_publish`, blokir publish di Mode Bantuan Admin, penanda `is_aigc`), cron pengingat jadwal 30 menitan, dan Retention Cleanup Cron (48 jam `job_inputs` + 14 hari `final.mp4`) | `creator-dna`, `media-pipeline` |
| `chat-gateway` | `ChatAdapter` interface + `TelegramAdapter` (pairing `/link`, webhook secret, Active Draft Collector `telegram_drafts`, routing otomatis `awaiting_footage`, kirim Daily Brief sesuai jam kreator, tombol inline approval & single-use HMAC magic link, `/trend`, pengingat checklist + tombol `[✅ Sudah Tayang]`) | `creator-dna`, `prompt-engine`, `media-pipeline`, `publish-automation` |
| `web-pwa` | Mobile-First PWA (login/signup invite-only + single-use magic link, onboarding mandiri, banner & switcher *Mode Bantuan Admin*, dashboard pribadi, editor Creator DNA, Asset Library, Trend Notes, Settings Telegram & Buffer BYOK, layar Gate 1 + toggle `audio_mode`, Teleprompter & upload vlog `<= 50 MB`, editor Subtitle Visual & Preview Video `9:16`, 1-tap Copy Caption + Web Share fallback, tombol penjadwalan Buffer) | `creator-dna`, `prompt-engine`, `media-pipeline`, `publish-automation` |

**Urutan Pembangunan (*Build Order*):**
`creator-dna` → `prompt-engine` → `media-pipeline` → `publish-automation` → `chat-gateway`, `web-pwa`

---

## 6. Arsitektur End-to-End, Data Model & State Machine

### 6.1 Alur Sistem (Pemetaan 1-ke-1 dengan Whiteboard)

```text
[1. ONBOARDING LAYER]              [2. MAIN LAYER — TELEGRAM & PWA]                    [3. GENERATOR LAYER — GH ACTIONS]
┌────────────────────┐            ┌───────────────────────────────────┐               ┌────────────────────────────────┐
│ creator-dna        │───────────▶│ prompt-engine (+ Daily Brief/Tren)│               │ media-pipeline (Cost Gate Rp0) │
│ • Akun perorangan  │  style     │ • Fetch Creator DNA & Trend Notes │  GATE 1:      │ • Least-privilege HMAC manifest│
│   (Auth + RLS)     │  fetch     │ • Input: Draft Collector (Voice,  │  Approve      │ • Product-Lock + 3 Audio Mode  │
│ • Personalized DNA │            │   Foto, Link TikTok, Teks)        │  Script &     │ • 1 Vlog Utuh (AutoTrim +      │
│ • Niche & audience │            │ • Humanizer Pass + Hook Formulas  │  Audio Mode   │   Loudnorm + Whisper Sub)      │
│ • Asset Library    │            │ • Output: Script/Talking Points,  │──────┬───────▶│ • Faceless: HTML Motion / 9:16 │
│   (<=5MB PRIVATE)  │            │   Scenes, Draft Caption & Notes   │      │        │   + Edge TTS + .ass Karaoke    │
└─────────┬──────────┘            └───────────────────────────────────┘      │        │ • Signed Upload & HMAC Callback│
          │                                                                  │        └───────────────┬────────────────┘
          │ style fetch             (Jalur Cepat Vlog: "Script Saja" ────────┘                        │ GATE 2:
          │                          langsung ke script_ready + Copy)                                 │ Preview Video &
          │                       ┌───────────────────────────────────┐                               │ Edit Subtitle
          └──────────────────────▶│ publish-automation (Buffer BYOK)  │◀──────────────────────────────┘
                                  │ • Tanggal & jam tayang            │
                                  │ • Token AES-256-GCM milik kreator │
                                  │   (terkunci di Mode Bantuan Admin)│
                                  │ • Caption Bersih + Hashtag        │
                                  │ • Telegram Reminder (30m cron):   │
                                  │   Checklist Sound/Keranjang/AIGC  │
                                  │   + tombol [✅ Sudah Tayang]      │
                                  └───────────────────────────────────┘
```

### 6.2 Model Data Inti (Supabase Postgres + RLS)

1. **`creators`** *(1-ke-1 dengan `auth.users.id`)*
   - `id` (UUID PK, FK → `auth.users.id`), `display_name`, `role` (`'creator' | 'admin'`, default `'creator'`), `allow_admin_assist` (boolean, default `false`), `onboarding_completed` (boolean, default `false`), `default_mode` (`'product_promo' | 'vlog_affiliate' | 'faceless_ai'`), `default_audio_mode` (`'silent_or_native' | 'edge_tts' | 'creator_voice_note'`), `telegram_user_id` (bigint, unique, nullable), `buffer_channel_id` (text, nullable), `buffer_token_enc` (text, nullable — ciphertext `AES-256-GCM` format `v1:iv:tag:ct`), `default_publish_mode` (`'notify_me' | 'auto_publish'`), `daily_brief_time` (time, default `'07:00'`), `timezone` (text, default `'Asia/Jakarta'`), `dna_markdown` (text), `voice_id` (text, default `'id-ID-GadisNeural'`), `created_at`, `updated_at`.
2. **`invite_codes`** *(Gerbang registrasi V1 agar kuota Rp0 aman)*
   - `code_hash` (text PK), `created_by` (UUID FK → `creators`), `max_uses` (int, default `1`), `uses_count` (int, default `0`), `expires_at` (timestamptz), `created_at`.
3. **`telegram_pairing_codes`** *(Pairing mandiri `/link <KODE>` berumur 10 menit)*
   - `code_hash` (text PK), `creator_id` (UUID FK → `creators`), `expires_at` (timestamptz), `used_at` (timestamptz, nullable).
4. **`admin_assist_sessions`** & **`audit_logs`**
   - `admin_assist_sessions`: `id` (UUID PK), `admin_id` (FK → `creators`), `target_creator_id` (FK → `creators`), `expires_at` (timestamptz, max +30 menit), `revoked_at` (timestamptz, nullable), `created_at`.
   - `audit_logs`: `id` (UUID PK), `actor_id` (FK), `target_creator_id` (FK), `action` (text), `resource_type` (text), `resource_id` (UUID, nullable), `metadata` (jsonb), `created_at`.
5. **`creator_assets`** *(Aset ringan permanen `<= 5 MB`, bucket PRIVATE)*
   - `id` (UUID PK), `creator_id` (FK → `creators`), `asset_type` (`'product_photo' | 'character_ref' | 'brand_logo' | 'style_ref'`), `label` (text), `storage_path`, `metadata` (jsonb: `price`, `selling_points`, `keranjang_note`, `visual_descriptor` hasil Gemini Vision), `created_at`.
6. **`trend_notes`** *(Catatan tren & sound viral mingguan — anti-halusinasi)*
   - `id` (UUID PK), `creator_id` (FK nullable — `null` = tren bersama, non-null = privat kreator), `note_text` (text), `active` (boolean, default `true`), `created_at`, `expires_at` (timestamptz, default +7 hari).
7. **`telegram_drafts`** *(Pengumpul pesan berurutan per kreator di Telegram — maksimal 1 aktif)*
   - `id` (UUID PK), `creator_id` (FK, unique saat `status = 'collecting'`), `status_message_id` (bigint), `text_notes` (text[]), `reference_urls` (text[]), `voice_file_ids` (text[]), `media_items` (jsonb), `status` (`'collecting' | 'submitted' | 'discarded'`), `updated_at`.
8. **`content_jobs`**
   - `id` (UUID PK), `creator_id` (FK), `mode` (`'product_promo' | 'vlog_affiliate' | 'faceless_ai'`), `audio_mode` (`'silent_or_native' | 'edge_tts' | 'creator_voice_note'`), `source_channel` (`'telegram' | 'pwa' | 'daily_brief'`), `status` (enum state machine di 6.3), `input_text` (text), `input_reference_url` (text, nullable), `selected_asset_ids` (UUID[]), `title`, `hook_text`, `voiceover_script`, `talking_points_json` (jsonb), `caption_text`, `hashtags` (text[]), `sound_note` (text), `product_link_note` (text), `is_aigc` (boolean, default `true` untuk `faceless_ai`), `final_video_path` (text), `final_video_url` (text), `duration_sec` (numeric), `error_message` (text), `last_failed_stage` (text), `created_at`, `updated_at`.
9. **`job_inputs`** *(Input video/audio sementara per job, bucket PRIVATE — dihapus 48 jam pasca render)*
   - `id` (UUID PK), `job_id` (FK → `content_jobs`, cascade), `creator_id` (FK → `creators`), `input_type` (`'product_clip' | 'vlog_take' | 'voice_note_audio' | 'ref_screen_recording'`), `storage_path`, `mime_type`, `file_size_bytes` (bigint), `deleted_at` (timestamptz, nullable), `created_at`.
10. **`job_scenes`** *(Untuk `product_promo` & `faceless_ai`; opsional untuk `vlog_affiliate`)*
    - `id` (UUID PK), `job_id` (FK, cascade), `creator_id` (FK), `scene_index` (int), `duration_sec` (numeric), `narration_text` (text), `on_screen_text` (text), `visual_type` (`'locked_product_photo' | 'user_clip' | 'ai_image' | 'html_motion_card'`), `visual_prompt` (text), `asset_id` (FK nullable → `creator_assets`), `job_input_id` (FK nullable → `job_inputs`), `generated_media_path` (text, nullable), `motion_preset` (`'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right' | 'static_card'`), `approved` (boolean).
11. **`job_subtitles`** *(Editable di PWA sebelum re-render cepat)*
    - `id` (UUID PK), `job_id` (FK, cascade), `creator_id` (FK), `segment_index` (int), `start_ms` (int), `end_ms` (int), `text` (text), `words_json` (jsonb).
12. **`render_runs`**
    - `id` (UUID PK), `job_id` (FK), `creator_id` (FK), `runner` (`'github_actions' | 'local_cli'`), `render_kind` (`'full' | 'subtitle_only'`), `external_run_id` (text), `status` (`'queued' | 'running' | 'succeeded' | 'failed'`), `estimated_cost_idr` (int, default `0`), `logs_excerpt` (text), `started_at`, `finished_at`.
13. **`publish_schedules`**
    - `id` (UUID PK), `job_id` (FK), `creator_id` (FK), `provider` (`'buffer' | 'manual_share'`), `publish_mode` (`'notify_me' | 'auto_publish'`), `scheduled_at` (timestamptz), `reminder_sent_at` (timestamptz, nullable), `external_post_id` (text), `status` (`'queued' | 'notified' | 'published' | 'failed'`), `response_payload` (jsonb), `created_at`.
14. **`daily_briefs`**
    - `id` (UUID PK), `creator_id` (FK), `brief_date` (date, unique per `(creator_id, brief_date)`), `ideas_json` (jsonb — 3 ide), `selected_index` (int, nullable), `created_job_id` (FK nullable), `sent_at` (timestamptz).
15. **`magic_link_nonces`** & **`auth_rate_limits`**
    - `magic_link_nonces`: `jti` (UUID PK), `creator_id` (FK), `expires_at` (timestamptz), `used_at` (timestamptz, nullable).
    - `auth_rate_limits`: `key` (text PK), `attempts` (int), `window_start` (timestamptz), `locked_until` (timestamptz, nullable).

### 6.3 State Machine `content_jobs.status`

```text
idea_received
   │ (Prompt Engine: STT + Reference + Blueprint + Humanizer)
   ▼
awaiting_script_approval  ◀─── (Revisi script / ubah audio_mode)
   │
   ├── [Khusus vlog_affiliate: pilih "Script & Caption Saja"] ──▶ script_ready (selesai, 1-tap copy & teleprompter)
   │
   ├── [Khusus vlog_affiliate: pilih "Unggah Video Vlog"] ──────▶ awaiting_footage ──(video utuh diunggah)──┐
   │                                                                                                         │
   └── [product_promo / faceless_ai: klik Approve]                                                           │
          │                                                                                                  │
          ▼                                                                                                  │
   generating_visuals  (faceless_ai: render keyframe/motion cards; product_promo: ikat foto/klip asli)       │
          │                                                                                                  │
          ▼                                                                                                  │
   awaiting_visual_approval ◀─── (Ganti gambar 1 scene / ubah overlay promo di PWA)                          │
          │ [Klik Render Video]                                                                              │
          ▼                                                                                                  ▼
   rendering_video  ◀────────────────────────────────────────────────────────────────────────────────────────┘
          │ (GitHub Actions: TTS/Audio + Auto-Trim Vlog + .ass Subtitle + FFmpeg 9:16 + HMAC Callback)
          ▼
   awaiting_video_approval ◀─── (Edit salah ketik subtitle di PWA → Re-render `subtitle_only` < 20 detik)
          │ [Pemilik akun klik Jadwalkan ke Buffer / Bagikan Manual — dikunci saat Mode Bantuan Admin]
          ▼
   scheduled ──(klik [✅ Sudah Tayang] atau auto +7 hari)──▶ published ──(+14 hari dari scheduled_at)──▶ archived (MP4 dihapus)

(Error di tahap mana pun masuk ke `failed` dengan menyimpan `last_failed_stage` & `error_message` agar 1-klik `Retry` melanjutkan dari tahap tersebut.)
```

---

## 7. Detail Perilaku 3 Mode Produksi

| Aspek | Mode `product_promo` | Mode `vlog_affiliate` | Mode `faceless_ai` |
|---|---|---|---|
| **Input Utama** | 1–5 foto/klip produk + voice note (via Active Draft Telegram / PWA / Asset Library) | Ide/voice note/link produk → pilih **Script Saja** ATAU unggah **1 video vlog utuh** (`<= 20 MB` Telegram / `<= 50 MB` PWA) | Ide/topik / link TikTok referensi + voice note |
| **Perlindungan Visual** | **Product-Lock:** Foto asli produk tidak pernah diregenerasi AI; FFmpeg memberi gerak halus (*zoom/pan*) + kartu overlay harga/promo | Video vlog utuh asli hanya di-*reframe* `9:16`, auto-trim jeda hening ringan, & diberi subtitle | Prioritas: **HTML-to-MP4 Motion Cards (`9:16`)** & **Pollinations Flux (`9:16`)**; fallback Cloudflare `FLUX.1-schnell` + *blurred vertical canvas* |
| **Kebijakan Audio (`audio_mode`)** | **Pilih per video di Gate 1:** Default `'silent_or_native'` (hening untuk foto / suara asli klip); opsi `'edge_tts'` ATAU `'creator_voice_note'` (suara asli voice note kreator) | `'silent_or_native'` (suara asli kreator dari vlog utuh, dinormalisasi `loudnorm`) | `'edge_tts'` (`id-ID-ArdiNeural` / `GadisNeural`) bersih tanpa SFX bundled di V1 |
| **Subtitle** | `'silent_or_native'`: headline promo per scene. `'edge_tts'`: karaoke `WordBoundary`. `'creator_voice_note'`: karaoke via `faster-whisper` CPU | Karaoke word-level via `faster-whisper` CPU di GitHub Actions + editor koreksi visual di PWA | Karaoke word-level langsung dari `edge-tts` `WordBoundary` + editor koreksi visual di PWA |
| **Default Publish** | Buffer Free akun kreator (`notify_me`) + pengingat Telegram (Sound & Keranjang Kuning) | Buffer Free akun kreator (`notify_me`) + pengingat Telegram (atau `script_ready` langsung di TikTok) | Buffer Free akun kreator (`auto_publish` / `notify_me`) + wajib `is_aigc = true` |

---

## 8. Kontrak Adapter Inti (*Interface Boundaries*)

Semua integrasi eksternal dibungkus di `src/lib/adapters/` agar mudah ditukar di V2 tanpa menyentuh business logic:

- **`ChatAdapter`** (`telegram.ts` V1 → `whatsapp-cloud.ts` V2): `handlePairing()`, `sendDailyBrief()`, `upsertDraftCard()`, `sendApprovalPrompt()`, `sendVideoReady()`, `sendScheduleReminder()`, `parseWebhook()`.
- **`LlmAdapter`** (`gemini.ts` V1): `transcribeVoiceNote()`, `distillVisualDescriptor()`, `analyzeReference()`, `generateBlueprint()`, `humanizeIndonesianCopy()`, `generateDailyBrief()`.
- **`ImageAdapter`** (`pollinations.ts` + `cloudflare-flux.ts` V1; `fal-paid.ts` di-guard Cost Gate): `generateKeyframe(prompt, aspectRatio: '9:16')`.
- **`TtsAdapter`** (`edge-tts` di worker V1; `elevenlabs.ts` / `voicestudio.ts` V2): `synthesizeWithWordTimings(text, voiceId) -> { audioPath, wordTimings[] }`.
- **`PublisherAdapter`** (`buffer.ts` BYOK terenkripsi V1 → `trypost.ts` / `tiktok-inbox.ts` V2): `schedulePost({ encryptedToken, channelId, videoPublicUrl, cleanCaption, scheduledAt, mode, isAigc })`.
- **Render Dispatch Contract (*Least Privilege*):**
  - `Next.js API` → `POST https://api.github.com/repos/{owner}/{repo}/actions/workflows/render-video.yml/dispatches` dengan `{ job_id, render_run_id, manifest_url, callback_url }`.
  - `GitHub Actions Worker` **tidak memegang kunci admin Supabase**. Worker memanggil `GET manifest_url` bertanda tangan HMAC (`X-Render-Signature`) untuk mendapatkan hanya data milik `job_id` tersebut beserta *short-lived signed download URLs* dan *1 signed upload URL* untuk `final.mp4`, menjalankan `worker/render.ts`, mengunggah `final.mp4` ke signed upload URL tersebut, lalu mengirim `POST callback_url` bertanda tangan HMAC dengan `{ job_id, render_run_id, status, video_path, video_url, duration_sec, subtitles_json }`.

---

## 9. Yang Diserahkan ke Implementer (*Left to the Builder*)

- Desain visual detail, palet warna, tipografi, dan tata letak komponen PWA (memakai panduan skill `ui-ux-pro-max` & `design-taste-frontend` agar tombol besar, bersih, dan nyaman dipakai di layar HP).
- Parameter teknis FFmpeg (threshold `silencedetect` untuk auto-trim vlog, ukuran font `.ass`, warna highlight karaoke, kurva *Ken Burns*) dan template HTML/CSS motion cards Playwright.
- Pilihan test runner unit/integrasi (disarankan `Vitest`) serta rincian struktur folder di dalam `src/`.
- Detail konfigurasi file workflow YAML di `.github/workflows/` (`render-video.yml`, `daily-brief.yml`, `schedule-reminder-and-cleanup.yml`).

---

## 10. Daftar Risiko & Mitigasi Operasional

| Risiko | Dampak | Mitigasi V1 |
|---|---|---|
| Pendaftaran acak menghabiskan kuota gratis | Kuota Gemini / Supabase / GitHub Actions jebol | Gerbang registrasi `invite_codes` + rate limiting Postgres di V1 |
| Video HP mentah melebihi batas Telegram (`20 MB`) atau Supabase (`50 MB`) | Upload gagal | Telegram mengompres video reguler; jika > 20 MB bot mengarahkan ke upload PWA (`<= 50 MB`) |
| Kuota storage Supabase `1 GB` / egress `5 GB` penuh | Upload render gagal | Pemisahan `job_inputs` ephemeral (hapus 48 jam pasca render) + hapus `final.mp4` 14 hari dari `scheduled_at`/`created_at` + kompresi H.264 CRF 23 |
| Rate limit Gemini Free Tier | Generasi script sementara tertunda | Retry + exponential backoff + pesan ramah di Telegram |
| Endpoint tidak resmi `edge-tts` berubah/error | Render faceless gagal | Terisolasi di `TtsAdapter` dengan fallback mode teks/caption atau penggantian provider cepat |
| Link TikTok diblokir anti-bot di server cloud | Teardown link referensi gagal | Fallback mulus: tempel caption referensi atau kirim rekaman layar singkat (`<= 20 MB` Telegram / `<= 50 MB` PWA) |
| Kuota GitHub Actions `2.000 menit/bln` menipis | Render tertunda di akhir bulan | Mode re-render `subtitle_only` (< 20 detik), cron pengingat ringan (< 15 detik/run), plus opsi `npm run worker:render` lokal |
