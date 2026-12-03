<p align="center">
  <img src="./docs/assets/hero-banner.svg" alt="TikTok Creator Hub — Zero-Cost Multi-Tenant AI Video Studio" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-15.5-18181B?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 15.5" />
  <img src="https://img.shields.io/badge/TypeScript-5.8-18181B?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.8" />
  <img src="https://img.shields.io/badge/Supabase-Postgres%20RLS-10B981?style=flat-square&logo=supabase&logoColor=white" alt="Supabase RLS" />
  <img src="https://img.shields.io/badge/Worker-FFmpeg%20%2B%20Playwright-E11D48?style=flat-square" alt="FFmpeg and Playwright Worker" />
  <img src="https://img.shields.io/badge/Cost-%240%2Fmonth%20(0%20Cards)-059669?style=flat-square" alt="Zero Cost" />
  <img src="https://img.shields.io/badge/License-MIT-57534E?style=flat-square" alt="MIT License" />
</p>

# TikTok Creator Hub

**A self-hosted, multi-tenant AI video production and scheduling studio for individual TikTok creators — combining a mobile-first PWA (`480px`) and a Telegram Bot on a 100% free-tier, zero-credit-card stack.**

> **Bahasa Indonesia:** Studio produksi & penjadwalan video TikTok vertikal `9:16` berbasis PWA mobile dan Bot Telegram untuk kreator perorangan. Berjalan **Rp0/bulan tanpa kartu debit/kredit**, dengan isolasi akun ketat (Postgres RLS), **Product-Lock** agar foto produk asli tidak pernah diubah AI, **Humanizer Indonesia** bebas klise AI, dan worker render FFmpeg stateless di GitHub Actions.

---

## Why This Exists

Most AI video tools either require paid credit cards, hallucinate distorted product packaging, or spit out stiff corporate Indonesian scripts. **TikTok Creator Hub** takes a stricter engineering approach:

- **Hard Cost Gate (`ENABLE_PAID_PROVIDERS=false`):** Paid providers are blocked at runtime by [src/lib/env.ts](./src/lib/env.ts). Every V1 component runs on zero-card free tiers (Vercel Hobby, Supabase Free, Gemini Flash Free, GitHub Actions, `edge-tts`, `faster-whisper`, Pollinations/HTML motion cards, Buffer Free BYOK).
- **Product-Lock Fidelity:** Real product photos and clips in `product_promo` are locked to scenes and never regenerated or mutated by image models.
- **Humanizer Indonesia Engine:** Script generation and deterministic cleanup strip Indonesian AI tells (cliché openings, nominalizations, English calques like *"yang mana"*, em-dashes, and fabricated first-hand product claims).
- **Strict Individual Multi-Tenancy:** Every creator owns isolated data via Supabase Auth + Postgres Row-Level Security (`creator_id = auth.uid()`), self-service Telegram `/link` pairing, and per-creator **AES-256-GCM** encrypted Buffer BYOK tokens.
- **Opt-In Non-Publishing Admin Assist:** Creators can optionally allow an admin to help prepare drafts for 30 minutes with a permanent warning banner, full `audit_logs`, and a server-side `403 Forbidden` lock on publishing and credential bindings.
- **Least-Privilege Render Worker:** GitHub Actions never holds `SUPABASE_SERVICE_ROLE_KEY`. It receives only a scoped HMAC `RENDER_CALLBACK_SECRET`, pulls a single-job manifest with expiring signed URLs, blocks Playwright external network calls, and runs FFmpeg with `shell: false`.

---

## Three Creator Production Modes

| Mode | Best For | Audio Strategy | Visual Pipeline | Approval Gates |
| --- | --- | --- | --- | --- |
| **`product_promo`** | UMKM, culinary, e-commerce sellers | Default `silent_or_native` (ready for TikTok Trending Sound), optional `edge_tts` or `creator_voice_note` | **Product-Lock** original photos + optional product clips + safe HTML promo cards | Gate 1 (Script + Audio Choice) -> Gate 2 (Scene Text/Motion) -> Gate 3 (9:16 Video + Subtitles + Publish) |
| **`vlog_affiliate`** | Creators appearing on camera / TikTok Shop affiliates | Native camera voice with FFmpeg `loudnorm` + auto-trim + `faster-whisper` karaoke `.ass` captions | 1 continuous vlog upload (`<= 50 MB` PWA / `<= 20 MB` Telegram) or quick script-only path | Gate 1 branches to **`script_ready`** (Teleprompter + 1-tap clean caption) OR **`awaiting_footage`** (Teleprompter + Upload -> Render) |
| **`faceless_ai`** | Educational, story, tip channels | `edge-tts` (`id-ID-GadisNeural` / `id-ID-ArdiNeural`) with word-level karaoke subtitles | Safe `9:16` HTML motion cards + free AI keyframes (`Pollinations` / optional Cloudflare FLUX) + mandatory `is_aigc = true` reminder | Gate 1 (Script) -> Gate 2 (Per-scene AI regenerate) -> Gate 3 (9:16 Video + AIGC Notice + Publish) |

---

## Architecture

```mermaid
flowchart LR
  subgraph Client["Hybrid Creator Interface"]
    PWA["Mobile-First Next.js PWA<br/>480px · Bahasa Indonesia"]
    TG["Telegram Bot<br/>/link · Active Draft Collector"]
  end

  subgraph App["Next.js 15 App Router - Vercel Hobby"]
    API["Scoped API Routes<br/>Auth · RLS · Anti-SSRF · Rate Limit"]
    LLM["Gemini 2.5 Flash Adapter<br/>Blueprint · Humanizer ID · Daily Brief"]
    PUB["Publisher Adapter<br/>Buffer Free BYOK AES-256-GCM · Notify Me"]
  end

  subgraph Data["Supabase Free"]
    DB[("Postgres 17 Tables<br/>Strict RLS · Audit Logs")]
    ST["Storage Buckets<br/>assets-permanent · inputs-ephemeral · renders-public"]
  end

  subgraph Worker["GitHub Actions - Least Privilege"]
    W["Stateless Render Worker<br/>Playwright · edge-tts · faster-whisper · FFmpeg 9:16"]
    CRON["Scheduled Crons<br/>Daily Brief · Reminders · Cleanup"]
  end

  PWA --> API
  TG --> API
  API --> DB
  API --> ST
  API --> LLM
  API --> PUB
  API -->|workflow_dispatch signed URLs| W
  W -->|HMAC callback| API
  CRON -->|Bearer CRON_SECRET| API
```

---

## Zero-Cost Stack ($0 / Month · Zero Credit Card)

| Layer | Technology | Cost / Guardrail |
| --- | --- | --- |
| **Web PWA & API** | Next.js 15.5 (App Router), React 19, TypeScript 5.8, Tailwind CSS v4 | Vercel Hobby (`$0`) |
| **Database & Storage** | Supabase Postgres (17 tables + RLS) & Storage | Supabase Free (`$0`) + automatic 48h/7d retention cleanup |
| **AI Copy & Vision** | Google AI Studio (`gemini-2.5-flash`) | Free Tier (`$0`) with 429 exponential backoff |
| **TTS & STT** | `edge-tts` (`id-ID-GadisNeural`, `id-ID-ArdiNeural`) & `faster-whisper` | Open-source (`$0`) inside GitHub Actions |
| **Video Rendering** | FFmpeg (`zoompan`, `loudnorm`, `.ass` burn-in) + Playwright Chromium | GitHub Actions `ubuntu-latest` (`$0`) |
| **Chat & Scheduling** | Telegram Bot API + Buffer Free (BYOK) / Manual Share | `$0` (strictly blocked from paid APIs via `ENABLE_PAID_PROVIDERS=false`) |

---

## Security Highlights

- **Row-Level Security & Role Guard:** Every table enforces `creator_id = auth.uid()`; Postgres trigger `trg_creators_guard_sensitive_columns` blocks authenticated PostgREST self-escalation on `creators.role`.
- **Encrypted BYOK Secrets:** Creator Buffer tokens are encrypted at rest with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`) and never returned to the client.
- **Upload & SSRF Hardening:** Magic-byte validation + size caps (`5 MB` assets, `20 MB` Telegram video, `50 MB` PWA inputs), storage path traversal checks, and DNS-resolving SSRF guard on TikTok reference URLs with `<UNTRUSTED_REFERENCE_DATA>` prompt isolation.
- **Atomic Rate Limits & Drafts:** Postgres `SECURITY DEFINER` RPCs (`consume_auth_rate_limit`, `redeem_invite_code`, `append_telegram_draft`) prevent brute-force races and concurrent Telegram album lost updates.

See [SECURITY.md](./SECURITY.md) for the full security model and reporting instructions.

---

## Quick Start & Free Deployment (15 Minutes)

### 1. Local Development

```bash
git clone https://github.com/MahdiHbb1/tiktok-creator-hub.git
cd tiktok-creator-hub
npm install
cp .env.example .env.local
```

Fill in `.env.local` using the template in [.env.example](./.env.example), then run:

```bash
npm run dev
```

### 2. Supabase Free Setup

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** and run the full schema migration: [`supabase/migrations/0001_init_schema.sql`](./supabase/migrations/0001_init_schema.sql).
3. Open **Storage** and create these 3 buckets:
   - `assets-permanent` — **Private**
   - `inputs-ephemeral` — **Private**
   - `renders-public` — **Public** (used for expiring 7-day rendered MP4 delivery to Buffer/PWA)
4. Insert your first invite code so you can register on `/signup` (`code_hash` uses HMAC-SHA256 keyed with your `APP_SIGNING_SECRET`, matching `hashLookupCode` in [`src/lib/security/crypto.ts`](./src/lib/security/crypto.ts)):

```sql
insert into public.invite_codes (code_hash, max_uses, expires_at)
values (
  encode(hmac('CREATOR2026', '<YOUR_APP_SIGNING_SECRET>', 'sha256'), 'hex'),
  5,
  now() + interval '30 days'
);
```

### 3. Deploy Web PWA to Vercel Hobby

1. Import this repository into [vercel.com](https://vercel.com) (Hobby plan, zero card).
2. Add all environment variables from [.env.example](./.env.example):
   - Generate 32+ char random secrets for `APP_SIGNING_SECRET`, `RENDER_CALLBACK_SECRET`, `CRON_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, and a 64-char hex string for `TOKEN_ENCRYPTION_KEY`.
   - Add `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com).
   - Add `TELEGRAM_BOT_TOKEN` from `@BotFather`.
   - Add a fine-grained `GITHUB_TOKEN` (Actions: Read & Write on this repo only) and `GITHUB_REPO=MahdiHbb1/tiktok-creator-hub`.
   - Keep `ENABLE_PAID_PROVIDERS=false`.
3. Set `NEXT_PUBLIC_APP_URL` to your deployed `https://<your-app>.vercel.app` URL and redeploy.

### 4. Configure GitHub Actions Secrets & Telegram Webhook

1. In GitHub **Settings -> Secrets and variables -> Actions**, add only these 3 secrets (never add `SUPABASE_SERVICE_ROLE_KEY`):
   - `RENDER_CALLBACK_SECRET` (same value as Vercel)
   - `APP_URL` (your Vercel URL, e.g., `https://your-app.vercel.app`)
   - `CRON_SECRET` (same value as Vercel)
2. Register your Telegram webhook once:

```bash
curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://<your-app>.vercel.app/api/webhooks/telegram","secret_token":"<TELEGRAM_WEBHOOK_SECRET>"}'
```

### 5. Install on Your Phone (PWA)

- **Android (Chrome):** Open `https://<your-app>.vercel.app` -> tap **⋮** -> **Install app / Tambahkan ke layar utama**.
- **iOS (Safari):** Open `https://<your-app>.vercel.app` -> tap **Share** -> **Add to Home Screen**.
- Sign up with your invite code, finish the 3-step Creator DNA onboarding, then pair Telegram in **Settings -> Buat Kode Pairing Telegram (`/link`)**.

---

## Testing & Quality Gates

The codebase ships with **197 automated tests across 29 test suites** (security, auth, RLS migration invariants, SSRF guard, Gemini adapter, Indonesian Humanizer, Affiliate Opportunity Scorer & TikTok Shop overclaim compliance, MIT kinetic motion cards, FFmpeg `xfade` command builders, Telegram draft collector, retention cleanup, and mobile PWA UI guards):

```bash
npm test              # Vitest (node + jsdom suites)
npx tsc --noEmit      # Strict TypeScript check
npm run lint          # ESLint (0 warnings)
npm run build         # Production Next.js build
```

---

## Roadmap

- **V1 (Shipped on `main`):** Multi-tenant RLS auth & invite gate, 3 creator modes (`product_promo`, `vlog_affiliate`, `faceless_ai`), Product-Lock, Humanizer Indonesia engine, least-privilege GitHub Actions FFmpeg/Playwright/`edge-tts`/`faster-whisper` worker, encrypted Buffer Free BYOK, Telegram Bot `/link` + Active Draft Collector, and anti-slop mobile-native PWA.
- **V1.5 (Implemented on `feat/v1.5-remocn-affiliate`):**
  - **MIT Kinetic Motion Graphics & FFmpeg `xfade` Transitions:** 4 deterministic pure-CSS `--p` motion card templates (`kinetic_hook`, `promo_price_drop`, `step_list_reveal`, `editorial_quote`) with zero `<script>` tags, multi-frame headless Playwright capture inside GitHub Actions, and `cut` / `fade` / `slideleft` / `wipeleft` scene transitions with synced `acrossfade` audio (still `$0/mo` & 100% MIT licensed).
  - **Affiliate Opportunity Scoring, Marketing Angles & Claim Basis Separation:** Deterministic `0-100` readiness scorer + `/api/creator/opportunity-score` with Indonesian TikTok Shop overclaim warnings, 6 marketing angle presets, and explicit separation of `research_and_specs` vs `first_hand_experience` claims inside the mobile PWA and prompt engine.
- **V2 (Planned):**
  - `WhatsAppCloudAdapter` plugged into the existing `ChatAdapter` interface.
  - Optional local GPU render mode (ComfyUI / FLUX) for creators with local hardware.

---

## Documentation & License

- [Design Specification](./docs/superpowers/specs/2026-11-24-tiktok-creator-hub-design.md)
- [V1 Implementation Plan](./docs/superpowers/plans/2026-11-27-tiktok-creator-hub-v1.md)
- [Security Policy](./SECURITY.md)
- [Contributing Guide](./CONTRIBUTING.md)
- Licensed under the [MIT License](./LICENSE).
