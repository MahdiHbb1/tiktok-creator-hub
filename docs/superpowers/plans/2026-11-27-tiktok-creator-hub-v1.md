# TikTok Creator Hub (V1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a zero-cost, zero-credit-card multi-tenant TikTok AI video creation and scheduling platform (Next.js Mobile-First PWA + Telegram Bot + least-privilege GitHub Actions FFmpeg/Playwright/Edge-TTS worker + BYOK Buffer Free) supporting `product_promo`, `vlog_affiliate`, and `faceless_ai` creator workflows.

**Architecture:** One TypeScript monorepo (`Next.js App Router` PWA & API + standalone `worker/` CLI) backed by Supabase Auth, Postgres with Row-Level Security (`creator_id = auth.uid()`), and Private/Public Storage buckets. External integrations sit behind strict adapter interfaces (`ChatAdapter`, `LlmAdapter`, `ImageAdapter`, `TtsAdapter`, `PublisherAdapter`) so V2 upgrades (WhatsApp Cloud API, TryPost/Postiz, paid video/TTS providers) require zero core rewrites. Heavy media rendering runs headless in GitHub Actions via a least-privilege HMAC manifest/callback contract with no database admin keys in the worker.

**Tech Stack:** Next.js 15+ (App Router, TypeScript, Tailwind CSS), Supabase (Auth, Postgres + SQL migrations + RLS, Storage), Google Gemini Flash API (`@google/genai`), Pollinations / Cloudflare Workers AI (`FLUX.1-schnell`), Playwright + FFmpeg + `edge-tts` + `faster-whisper` (GitHub Actions / local CLI), Telegram Bot API, Buffer GraphQL API, Zod, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-24-tiktok-creator-hub-design.md`

---

## Global Constraints

- **Rp0 & Zero-Card Hard Floor:** No V1 dependency or cloud service may require a credit/debit card; `ENABLE_PAID_PROVIDERS` defaults to `false` and blocks paid adapters before network I/O.
- **Individual Multi-Tenant Accounts:** Zero hardcoded user identities (`ibu`, `kakak`, `mahdi` must never appear as enums or code branches); all data scopes strictly to authenticated `creator_id` with Postgres RLS enabled on every creator-owned table.
- **Invite-Only V1 Gate:** Public registration requires a valid `invite_codes` entry; rate limiting uses Postgres (`auth_rate_limits`), never in-memory counters.
- **Opt-In Non-Publishing Admin Assist:** `role = 'admin'` may enter a 30-minute `admin_assist_sessions` only when target has `allow_admin_assist = true`, displays a permanent banner, logs to `audit_logs`, and receives `403 Forbidden` on `/api/jobs/[id]/publish`.
- **Storage & Upload Caps:** `assets-permanent` is PRIVATE (`<= 5 MB`), `inputs-ephemeral` is PRIVATE (`<= 20 MB` Telegram / `<= 50 MB` PWA, deleted 48h post-render or 7d failed/cancelled), `renders-public` uses unguessable paths (deleted 14d from `scheduled_at` or `created_at`).
- **Security Primitives:** Buffer tokens encrypted via `AES-256-GCM` (`v1:iv:tag:ct`); magic links HMAC-SHA256 (`timingSafeEqual`), 15-min TTL, single-use (`magic_link_nonces`); worker receives signed URLs for one `job_id` only (never `SUPABASE_SERVICE_ROLE_KEY`); FFmpeg uses `execFile`/`spawn` with `shell: false`; Playwright blocks all external network requests (`route.abort()`); TikTok reference fetches enforce strict domain + private-IP anti-SSRF.
- **TikTok Safety:** `faceless_ai` defaults `is_aigc = true`; internal checklist notes (Sound Trending, Keranjang Kuning, AIGC) are NEVER appended to Buffer caption text; `sound_note` gives mood/tempo guidance or `trend_notes` references without hallucinating song titles.
- **Local Machine Note:** `ffmpeg` is not installed locally on Windows; all FFmpeg unit tests validate exact command arrays and `.ass`/HTML artifacts without requiring a local `ffmpeg` binary.

---

## Review Focus

1. **Cross-creator IDOR & Admin Assist Publish Bypass:** Requesting another creator's `job_id`/`asset_id` or calling `POST /api/jobs/[id]/publish` during an active Admin Assist session must return `403/404` and never leak data or decrypt the target's Buffer token *(pinned in Tasks 3, 6, 9, 12)*.
2. **Magic Link Replay & Expiry:** Redeeming a Telegram magic link twice or > 15 minutes after issuance must fail with `401` and issue no cookie *(pinned in Task 3)*.
3. **Spoofed File Extensions & Oversized Uploads:** Uploading renamed HTML/text as `.jpg`, a `> 5 MB` permanent asset, or a `> 20 MB` Telegram video must fail magic-byte/size validation with a clear Indonesian message and PWA upload fallback link for Telegram *(pinned in Tasks 2, 10)*.
4. **SSRF, Prompt/HTML Injection & Shell Injection:** Passing `https://169.254.169.254`, cross-domain redirects, `<script>` in `on_screen_text`, or `{\\fnBad}; rm -rf /` in subtitle text must be rejected by the SSRF guard, escaped in HTML/`.ass`, and never interpolated into a shell command *(pinned in Tasks 5, 7, 8)*.
5. **Telegram Multi-Message Album Accumulation & `awaiting_footage` Disambiguation:** Receiving 3 album photos across separate serverless webhook POSTs + a voice note, or receiving a video while the creator has an open `awaiting_footage` vlog job, must accumulate cleanly in `telegram_drafts` and surface `[🎬 Pasang ke Vlog]` *(pinned in Task 10)*.

---

## File Structure Map

- **Config & DB:** `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `.env.example`, `.gitignore`, `supabase/migrations/0001_init_schema.sql`
- **Core Config & Security (`src/lib/security/`, `src/lib/env.ts`):** `env.ts`, `crypto.ts`, `upload-guard.ts`, `rate-limit.ts`, `ssrf-guard.ts`
- **Auth & Multi-Tenant Context (`src/lib/auth/`, `src/lib/db/`):** `supabase-server.ts`, `session.ts`, `src/app/api/auth/{signup,login,logout,magic}/route.ts`, `src/app/api/admin/assist/route.ts`
- **Creator DNA & Assets (`src/lib/creator/`):** `dna-service.ts`, `src/app/api/creator/{profile,buffer,telegram-pair,assets}/route.ts`, `src/app/api/trends/route.ts`
- **Prompt Engine & Jobs (`src/lib/adapters/llm/`, `src/lib/prompt/`, `src/lib/jobs/`):** `llm/types.ts`, `llm/gemini.ts`, `prompts-catalog.ts`, `reference-analyzer.ts`, `blueprint-service.ts`, `state-machine.ts`, `src/app/api/jobs/{route,[id]/route,[id]/approve-script/route,[id]/inputs/route,[id]/retry/route}.ts`
- **Media Pipeline & Worker (`src/lib/adapters/image/`, `src/lib/media/`, `worker/`, `.github/workflows/`):** `image/types.ts`, `image/free-image-router.ts`, `ass-subtitle.ts`, `motion-card-html.ts`, `render-dispatch.ts`, `src/app/api/jobs/[id]/{scenes/[sceneId]/route,render/route}.ts`, `src/app/api/internal/{render-manifest,render-callback}/route.ts`, `worker/{ffmpeg-commands,tts-edge,render}.ts`, `.github/workflows/render-video.yml`
- **Publish & Crons (`src/lib/adapters/publisher/`, `src/lib/publish/`):** `publisher/types.ts`, `publisher/buffer.ts`, `schedule-service.ts`, `cron-jobs.ts`, `src/app/api/jobs/[id]/publish/route.ts`, `src/app/api/internal/cron/{daily-brief,reminders-and-cleanup}/route.ts`, `.github/workflows/{daily-brief,schedule-reminder-and-cleanup}.yml`
- **Chat Gateway (`src/lib/adapters/chat/`):** `chat/types.ts`, `chat/telegram.ts`, `src/app/api/webhooks/telegram/route.ts`
- **Mobile-First PWA (`public/`, `src/components/`, `src/app/`):** `manifest.json`, `layout.tsx`, `AdminAssistBanner.tsx`, `login`, `signup`, `onboarding`, `page.tsx`, `settings`, `assets`, `jobs/new`, `jobs/[id]` + stage components

---

### Task 1: Project Bootstrap, Security Headers, Cost Gate & Supabase Schema + RLS

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `.gitignore`, `.env.example`
- Create: `src/lib/env.ts`
- Create: `supabase/migrations/0001_init_schema.sql`
- Test: `tests/lib/env.test.ts`, `tests/db/schema-migration.test.ts`

**Interfaces:**
- Consumes: none (root task)
- Produces:
  - `getEnv(raw?: Record<string, string | undefined>): AppEnv` in `src/lib/env.ts`
  - `assertCostGate(providerName: string, env?: Pick<AppEnv, 'ENABLE_PAID_PROVIDERS'>): void` in `src/lib/env.ts`
  - SQL migration defining all 15 spec tables (`creators`, `invite_codes`, `telegram_pairing_codes`, `admin_assist_sessions`, `audit_logs`, `creator_assets`, `trend_notes`, `telegram_drafts`, `content_jobs`, `job_inputs`, `job_scenes`, `job_subtitles`, `render_runs`, `publish_schedules`, `daily_briefs`, `magic_link_nonces`, `auth_rate_limits` — 17 tables total splitting Section 6.2 item 4 & 15 cleanly) with Postgres RLS enabled on all creator-owned tables.

- [ ] **Step 1: Initialize git repo and scaffold Next.js + TypeScript + Tailwind + Zod + Vitest config**

Create `package.json` (Next.js App Router, React 19, TypeScript, Tailwind CSS, `zod`, `@supabase/supabase-js`, `@supabase/ssr`, `@google/genai`, `vitest`, `@vitejs/plugin-react`, `@testing-library/react`, `jsdom`), `tsconfig.json` (`strict: true`, `@/*` → `./src/*`), `vitest.config.ts`, `.gitignore` (ignoring `.env*`, `node_modules`, `.next`, `worker/tmp`), `.env.example` (placeholders only, `ENABLE_PAID_PROVIDERS=false`), and `next.config.ts` setting response headers on `/(.*)`: `Content-Security-Policy` starting with `default-src 'self'`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`. Run `git init` and `npm install`.

- [ ] **Step 2: Write failing tests for env validation, Cost Gate, and SQL RLS invariants**

```ts
// tests/lib/env.test.ts
import { describe, it, expect } from 'vitest';
import { getEnv, assertCostGate } from '@/lib/env';

describe('env & Cost Gate', () => {
  it('defaults ENABLE_PAID_PROVIDERS to false and blocks paid providers', () => {
    const env = getEnv({
      NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
      SUPABASE_SERVICE_ROLE_KEY: 'service',
      GEMINI_API_KEY: 'gem',
      APP_SIGNING_SECRET: 'a'.repeat(32),
      TOKEN_ENCRYPTION_KEY: 'b'.repeat(64),
      RENDER_CALLBACK_SECRET: 'c'.repeat(32),
      TELEGRAM_BOT_TOKEN: 'bot',
      TELEGRAM_WEBHOOK_SECRET: 'whsec',
      CRON_SECRET: 'cronsec',
      NEXT_PUBLIC_APP_URL: 'https://example.vercel.app',
    });
    expect(env.ENABLE_PAID_PROVIDERS).toBe(false);
    expect(() => assertCostGate('veo-paid', env)).toThrow(/Cost Gate/i);
  });

  it('rejects TOKEN_ENCRYPTION_KEY shorter than 64 hex chars (256-bit)', () => {
    expect(() => getEnv({ TOKEN_ENCRYPTION_KEY: 'short' } as Record<string, string>)).toThrow();
  });
});
```

```ts
// tests/db/schema-migration.test.ts
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const sql = readFileSync('supabase/migrations/0001_init_schema.sql', 'utf8');

describe('0001_init_schema.sql', () => {
  const requiredTables = [
    'creators', 'invite_codes', 'telegram_pairing_codes',
    'admin_assist_sessions', 'audit_logs', 'creator_assets',
    'trend_notes', 'telegram_drafts', 'content_jobs', 'job_inputs',
    'job_scenes', 'job_subtitles', 'render_runs', 'publish_schedules',
    'daily_briefs', 'magic_link_nonces', 'auth_rate_limits',
  ];
  const rlsTables = [
    'creators', 'creator_assets', 'trend_notes', 'telegram_drafts',
    'content_jobs', 'job_inputs', 'job_scenes', 'job_subtitles',
    'render_runs', 'publish_schedules', 'daily_briefs',
  ];

  it('creates all required tables without hardcoded user slugs', () => {
    for (const t of requiredTables) {
      expect(sql).toMatch(new RegExp(`CREATE TABLE\\s+(IF NOT EXISTS\\s+)?public\\.${t}\\b`, 'i'));
    }
    expect(sql).not.toMatch(/'ibu'|'kakak'|'mahdi'/i);
  });

  it('enables Row-Level Security on all creator-owned tables', () => {
    for (const t of rlsTables) {
      expect(sql).toMatch(new RegExp(`ALTER TABLE\\s+public\\.${t}\\s+ENABLE ROW LEVEL SECURITY`, 'i'));
    }
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npx vitest run tests/lib/env.test.ts tests/db/schema-migration.test.ts`  
Expected: FAIL (missing `src/lib/env.ts` and `supabase/migrations/0001_init_schema.sql`).

- [ ] **Step 4: Implement `src/lib/env.ts` and `supabase/migrations/0001_init_schema.sql`**

- `src/lib/env.ts`: Parse env vars with Zod (`TOKEN_ENCRYPTION_KEY` must be 64 hex chars; `APP_SIGNING_SECRET` & `RENDER_CALLBACK_SECRET` min 32 chars; `ENABLE_PAID_PROVIDERS` boolean string defaulting `false`; optional `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `GITHUB_TOKEN`, `GITHUB_REPO`). `assertCostGate` throws `Error('Cost Gate: paid provider "<name>" blocked while ENABLE_PAID_PROVIDERS=false')`.
- `supabase/migrations/0001_init_schema.sql`: Exact schema from Spec 6.2 with `CHECK` constraints for `role`, `default_mode`, `audio_mode`, `status`, `asset_type`, `input_type`, `visual_type`, `publish_mode`; unique partial index `telegram_drafts (creator_id) WHERE status = 'collecting'`; unique `(creator_id, brief_date)` on `daily_briefs`; RLS enabled on all creator-owned tables with `USING (creator_id = auth.uid())` (and `id = auth.uid()` on `creators`, plus `creator_id IS NULL OR creator_id = auth.uid()` read policy on `trend_notes`).

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run tests/lib/env.test.ts tests/db/schema-migration.test.ts`  
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.json next.config.ts vitest.config.ts .gitignore .env.example src/lib/env.ts supabase/migrations/0001_init_schema.sql tests/lib/env.test.ts tests/db/schema-migration.test.ts
git commit -m "chore: bootstrap Next.js PWA project, cost gate, security headers, and Postgres RLS schema"
```

---

### Task 2: Cryptographic Primitives, Magic-Byte Upload Guard & Postgres Rate Limiter

**Files:**
- Create: `src/lib/security/crypto.ts`
- Create: `src/lib/security/upload-guard.ts`
- Create: `src/lib/security/rate-limit.ts`
- Test: `tests/security/crypto.test.ts`, `tests/security/upload-guard.test.ts`, `tests/security/rate-limit.test.ts`

**Interfaces:**
- Consumes: Node `node:crypto`
- Produces:
  - `encryptSecret(plaintext: string, masterKeyHex: string): string` (AES-256-GCM → `v1:<ivHex>:<tagHex>:<ctHex>`)
  - `decryptSecret(encoded: string, masterKeyHex: string): string`
  - `signHmac(payload: string, secret: string): string` & `verifyHmac(payload: string, signatureHex: string, secret: string): boolean` (`timingSafeEqual`)
  - `hashLookupCode(raw: string, pepper: string): string`
  - `validateUploadFile(input: { bytes: Uint8Array; declaredMime: string; bucket: 'assets-permanent' | 'inputs-ephemeral'; source?: 'pwa' | 'telegram' }): { ok: true; detectedMime: string } | { ok: false; code: 'SIZE_EXCEEDED' | 'INVALID_TYPE' | 'MAGIC_MISMATCH'; messageId: string }`
  - `assertCreatorStoragePath(storagePath: string, creatorId: string, allowedBucket: 'assets-permanent' | 'inputs-ephemeral' | 'renders-public'): string`
  - `checkRateLimit(store: RateLimitStore, key: string, opts?: { maxAttempts?: number; windowMs?: number; now?: Date }): Promise<{ allowed: boolean; remaining: number; retryAfterSec?: number }>`

- [ ] **Step 1: Write failing tests for AES-256-GCM, HMAC timing-safe verify, magic-byte validation, path traversal guard, and rate limiter**

```ts
// tests/security/crypto.test.ts
import { describe, it, expect } from 'vitest';
import { encryptSecret, decryptSecret, signHmac, verifyHmac } from '@/lib/security/crypto';

const KEY = '0123456789abcdef'.repeat(4);

describe('crypto', () => {
  it('round-trips AES-256-GCM with v1 prefix and unique IVs', () => {
    const c1 = encryptSecret('buf_live_secret', KEY);
    const c2 = encryptSecret('buf_live_secret', KEY);
    expect(c1.startsWith('v1:')).toBe(true);
    expect(c1).not.toBe(c2);
    expect(decryptSecret(c1, KEY)).toBe('buf_live_secret');
  });

  it('throws on tampered ciphertext or auth tag', () => {
    const parts = encryptSecret('token', KEY).split(':');
    parts[3] = 'ff' + parts[3].slice(2);
    expect(() => decryptSecret(parts.join(':'), KEY)).toThrow();
  });

  it('verifies HMAC-SHA256 and rejects wrong signatures', () => {
    const sig = signHmac('job-123', 'secret-key-32-chars-minimum-00000');
    expect(verifyHmac('job-123', sig, 'secret-key-32-chars-minimum-00000')).toBe(true);
    expect(verifyHmac('job-124', sig, 'secret-key-32-chars-minimum-00000')).toBe(false);
  });
});
```

```ts
// tests/security/upload-guard.test.ts
import { describe, it, expect } from 'vitest';
import { validateUploadFile, assertCreatorStoragePath } from '@/lib/security/upload-guard';

describe('upload-guard', () => {
  it('rejects HTML spoofed as image/jpeg via magic bytes', () => {
    const fakeJpg = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    const res = validateUploadFile({ bytes: fakeJpg, declaredMime: 'image/jpeg', bucket: 'assets-permanent' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('MAGIC_MISMATCH');
  });

  it('enforces 5 MB cap on assets-permanent, 20 MB on Telegram video, and 50 MB on PWA inputs', () => {
    const jpgHeader = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(6 * 1024 * 1024).fill(0)]);
    const overAsset = validateUploadFile({ bytes: jpgHeader, declaredMime: 'image/jpeg', bucket: 'assets-permanent' });
    expect(overAsset.ok).toBe(false);
    if (!overAsset.ok) expect(overAsset.code).toBe('SIZE_EXCEEDED');

    const mp4OverTg = new Uint8Array(21 * 1024 * 1024);
    mp4OverTg.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70], 0); // ftyp
    const tgRes = validateUploadFile({ bytes: mp4OverTg, declaredMime: 'video/mp4', bucket: 'inputs-ephemeral', source: 'telegram' });
    expect(tgRes.ok).toBe(false);
    if (!tgRes.ok) expect(tgRes.code).toBe('SIZE_EXCEEDED');
  });

  it('rejects path traversal and cross-creator paths in assertCreatorStoragePath', () => {
    const cid = '11111111-1111-1111-1111-111111111111';
    expect(assertCreatorStoragePath(`${cid}/job-1/a.mp4`, cid, 'inputs-ephemeral')).toBe(`${cid}/job-1/a.mp4`);
    expect(() => assertCreatorStoragePath(`${cid}/../other/a.mp4`, cid, 'inputs-ephemeral')).toThrow();
    expect(() => assertCreatorStoragePath('22222222-2222-2222-2222-222222222222/a.mp4', cid, 'inputs-ephemeral')).toThrow();
  });
});
```

```ts
// tests/security/rate-limit.test.ts
import { describe, it, expect } from 'vitest';
import { checkRateLimit, createInMemoryRateLimitStore } from '@/lib/security/rate-limit';

describe('rate-limit', () => {
  it('blocks after 10 attempts within 15 minutes and resets after window', async () => {
    const store = createInMemoryRateLimitStore();
    const t0 = new Date('2026-11-27T00:00:00Z');
    for (let i = 0; i < 10; i++) {
      expect((await checkRateLimit(store, 'login:ip1', { now: t0 })).allowed).toBe(true);
    }
    const blocked = await checkRateLimit(store, 'login:ip1', { now: t0 });
    expect(blocked.allowed).toBe(false);
    const tLater = new Date(t0.getTime() + 16 * 60 * 1000);
    expect((await checkRateLimit(store, 'login:ip1', { now: tLater })).allowed).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/security/crypto.test.ts tests/security/upload-guard.test.ts tests/security/rate-limit.test.ts`  
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `crypto.ts`, `upload-guard.ts`, and `rate-limit.ts`**

- `crypto.ts`: AES-256-GCM with 12-byte `randomBytes`, `cipher.getAuthTag()`, `v1:iv:tag:ct`; `verifyHmac` compares equal-length buffers via `timingSafeEqual`.
- `upload-guard.ts`: Inspects real magic bytes (`FF D8 FF` JPEG, `89 50 4E 47` PNG, `RIFF....WEBP` WEBP, `....ftyp` MP4/MOV/M4A, `OggS` OGG/Opus, `1A 45 DF A3` WEBM, `ID3` / `FF FB` MP3); enforces `5 MB` for `assets-permanent`, `20 MB` for `source === 'telegram'`, `50 MB` for PWA `inputs-ephemeral`; `assertCreatorStoragePath` rejects `..`, backslashes, leading `/`, or non-matching `{creatorId}/` prefix.
- `rate-limit.ts`: Exports `RateLimitStore` interface + `createPostgresRateLimitStore(supabase)` + `createInMemoryRateLimitStore()` for tests; defaults `maxAttempts = 10`, `windowMs = 15 * 60 * 1000`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/security/crypto.test.ts tests/security/upload-guard.test.ts tests/security/rate-limit.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/security/crypto.ts src/lib/security/upload-guard.ts src/lib/security/rate-limit.ts tests/security/
git commit -m "feat(security): add AES-256-GCM token crypto, magic-byte upload guard, and rate limiter"
```

---

### Task 3: Individual Auth, Invite-Only Signup, Single-Use Magic Links & Opt-In Admin Assist

**Files:**
- Create: `src/lib/db/supabase-server.ts`
- Create: `src/lib/auth/session.ts`
- Create: `src/app/api/auth/signup/route.ts`
- Create: `src/app/api/auth/login/route.ts`
- Create: `src/app/api/auth/logout/route.ts`
- Create: `src/app/api/auth/magic/route.ts`
- Create: `src/app/api/admin/assist/route.ts`
- Test: `tests/auth/session.test.ts`, `tests/auth/admin-assist.test.ts`

**Interfaces:**
- Consumes: `getEnv` (Task 1), `signHmac`, `verifyHmac`, `hashLookupCode` (Task 2), `checkRateLimit` (Task 2)
- Produces:
  - `type AuthContext = { actorId: string; effectiveCreatorId: string; role: 'creator' | 'admin'; isAdminAssist: boolean; assistSessionId?: string }`
  - `issueMagicLinkToken(input: { creatorId: string; jobId: string; jti: string; now?: Date }, secret: string): string` (15-min TTL)
  - `redeemMagicLinkToken(token: string, store: NonceStore, secret: string, now?: Date): Promise<{ creatorId: string; jobId: string }>`
  - `startAdminAssistSession(input: { actorId: string; actorRole: 'creator' | 'admin'; targetCreatorId: string }, store: AdminAssistStore, now?: Date): Promise<{ assistSessionId: string; expiresAt: Date }>`
  - `assertCanPublish(ctx: AuthContext): void` (throws `ForbiddenError` if `ctx.isAdminAssist`)
  - `resolveAuthContext(req: Request): Promise<AuthContext>`

- [ ] **Step 1: Write failing tests for single-use 15-min magic links (Review Focus #2) and Opt-In Non-Publishing Admin Assist (Review Focus #1)**

```ts
// tests/auth/session.test.ts
import { describe, it, expect } from 'vitest';
import { issueMagicLinkToken, redeemMagicLinkToken, createInMemoryNonceStore } from '@/lib/auth/session';

const SECRET = 'x'.repeat(32);

describe('single-use magic links', () => {
  it('redeems once within 15 minutes and rejects replay or expiry with 401', async () => {
    const store = createInMemoryNonceStore();
    const t0 = new Date('2026-11-27T07:00:00Z');
    const tok = issueMagicLinkToken({ creatorId: 'c1', jobId: 'j1', jti: 'n1', now: t0 }, SECRET);
    await store.recordIssued('n1', 'c1', new Date(t0.getTime() + 15 * 60 * 1000));

    const first = await redeemMagicLinkToken(tok, store, SECRET, new Date(t0.getTime() + 60_000));
    expect(first).toEqual({ creatorId: 'c1', jobId: 'j1' });

    await expect(redeemMagicLinkToken(tok, store, SECRET, new Date(t0.getTime() + 120_000))).rejects.toThrow(/used|replay/i);

    const tok2 = issueMagicLinkToken({ creatorId: 'c1', jobId: 'j1', jti: 'n2', now: t0 }, SECRET);
    await store.recordIssued('n2', 'c1', new Date(t0.getTime() + 15 * 60 * 1000));
    await expect(redeemMagicLinkToken(tok2, store, SECRET, new Date(t0.getTime() + 16 * 60 * 1000))).rejects.toThrow(/expired/i);
  });
});
```

```ts
// tests/auth/admin-assist.test.ts
import { describe, it, expect } from 'vitest';
import { startAdminAssistSession, assertCanPublish, createInMemoryAdminAssistStore } from '@/lib/auth/session';

describe('opt-in admin assist', () => {
  it('blocks non-admin and blocks targets with allow_admin_assist=false', async () => {
    const store = createInMemoryAdminAssistStore([
      { id: 'c-opt-out', allow_admin_assist: false },
      { id: 'c-opt-in', allow_admin_assist: true },
    ]);
    await expect(startAdminAssistSession({ actorId: 'u1', actorRole: 'creator', targetCreatorId: 'c-opt-in' }, store)).rejects.toThrow(/forbidden/i);
    await expect(startAdminAssistSession({ actorId: 'adm', actorRole: 'admin', targetCreatorId: 'c-opt-out' }, store)).rejects.toThrow(/not enabled/i);

    const session = await startAdminAssistSession({ actorId: 'adm', actorRole: 'admin', targetCreatorId: 'c-opt-in' }, store);
    expect(session.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(30 * 60 * 1000 + 1000);
    expect(store.auditLogs).toHaveLength(1);
  });

  it('always blocks publish while isAdminAssist is true', () => {
    expect(() => assertCanPublish({ actorId: 'adm', effectiveCreatorId: 'c-opt-in', role: 'admin', isAdminAssist: true, assistSessionId: 's1' })).toThrow(/publish.*locked|forbidden/i);
    expect(() => assertCanPublish({ actorId: 'c-opt-in', effectiveCreatorId: 'c-opt-in', role: 'creator', isAdminAssist: false })).not.toThrow();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/auth/session.test.ts tests/auth/admin-assist.test.ts`  
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `supabase-server.ts`, `session.ts`, and auth/assist API routes**

- `session.ts`: Signed `HttpOnly; Secure; SameSite=Lax; Path=/` cookies (7-day creator session + separate 30-min `admin_assist_session_id` cookie validated on every request against `admin_assist_sessions.revoked_at IS NULL AND expires_at > NOW()` AND `creators.allow_admin_assist = true` so revoking opt-in immediately terminates active assist sessions).
- `/api/auth/signup`: Rate-limited (`10 / 15m`), validates `invite_codes` (`uses_count < max_uses` and not expired), creates Supabase Auth user + `creators` row, increments `uses_count` atomically.
- `/api/auth/login` & `/api/auth/logout`: Rate-limited (`10 / 15m` via `auth_rate_limits`), authenticates via Supabase Auth Email/Password, sets or clears signed `HttpOnly; Secure; SameSite=Lax` cookies (generic Indonesian error on failure, never leaking account existence).
- `/api/auth/magic`: Redeems single-use HMAC token → sets session cookie locked to `creator_id` → redirects to `/jobs/{jobId}`.
- `/api/admin/assist`: `POST` starts 30-min session + writes `audit_logs`; `DELETE` revokes session & clears assist cookie.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/auth/session.test.ts tests/auth/admin-assist.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/db/supabase-server.ts src/lib/auth/session.ts src/app/api/auth/ src/app/api/admin/ tests/auth/
git commit -m "feat(auth): add invite-only auth, single-use magic links, and opt-in non-publishing admin assist"
```

---

### Task 4: Creator DNA, Private Asset Library, Encrypted Buffer BYOK & Trend Notes

**Files:**
- Create: `src/lib/creator/dna-service.ts`
- Create: `src/app/api/creator/profile/route.ts`
- Create: `src/app/api/creator/buffer/route.ts`
- Create: `src/app/api/creator/telegram-pair/route.ts`
- Create: `src/app/api/creator/assets/route.ts`
- Create: `src/app/api/trends/route.ts`
- Test: `tests/creator/dna-service.test.ts`

**Interfaces:**
- Consumes: `AuthContext` (Task 3), `encryptSecret`, `hashLookupCode`, `validateUploadFile`, `assertCreatorStoragePath` (Task 2)
- Produces:
  - `saveEncryptedBufferConfig(ctx: AuthContext, input: { rawToken: string; channelId: string; defaultPublishMode: 'notify_me' | 'auto_publish' }, store: CreatorStore, masterKeyHex: string): Promise<{ connected: true; channelId: string; defaultPublishMode: string }>` (never returns `rawToken` or ciphertext!)
  - `generateTelegramPairingCode(ctx: AuthContext, store: PairingStore, pepper: string, now?: Date): Promise<{ code: string; expiresAt: Date }>` (6 uppercase alphanumeric chars, 10-min TTL)
  - `createCreatorAsset(ctx: AuthContext, input: { bytes: Uint8Array; mime: string; assetType: 'product_photo' | 'character_ref' | 'brand_logo' | 'style_ref'; label: string; metadata?: Record<string, unknown> }, deps: AssetDeps): Promise<CreatorAsset>`
  - `listTrendNotesForCreator(creatorId: string, store: TrendStore): Promise<TrendNote[]>`

- [ ] **Step 1: Write failing tests for encrypted Buffer BYOK redaction, Telegram 10-min pairing code, asset vision distillation, and cross-creator asset isolation**

```ts
// tests/creator/dna-service.test.ts
import { describe, it, expect, vi } from 'vitest';
import { saveEncryptedBufferConfig, generateTelegramPairingCode, createCreatorAsset } from '@/lib/creator/dna-service';
import { decryptSecret } from '@/lib/security/crypto';

const KEY = 'ab'.repeat(32);
const CTX = { actorId: 'c1', effectiveCreatorId: 'c1', role: 'creator' as const, isAdminAssist: false };

describe('dna-service', () => {
  it('encrypts Buffer token with AES-256-GCM and never returns raw token in response', async () => {
    const saved: Record<string, unknown> = {};
    const res = await saveEncryptedBufferConfig(
      CTX,
      { rawToken: 'buf_tok_999', channelId: 'ch_1', defaultPublishMode: 'notify_me' },
      { updateBuffer: async (_cid, data) => Object.assign(saved, data) },
      KEY,
    );
    expect(res).toEqual({ connected: true, channelId: 'ch_1', defaultPublishMode: 'notify_me' });
    expect(JSON.stringify(res)).not.toContain('buf_tok_999');
    expect(decryptSecret(String(saved.buffer_token_enc), KEY)).toBe('buf_tok_999');
  });

  it('issues 6-char pairing code valid for 10 minutes and hashes it in DB', async () => {
    let storedHash = '';
    const t0 = new Date('2026-11-27T07:00:00Z');
    const out = await generateTelegramPairingCode(CTX, { insertPairing: async (r) => { storedHash = r.code_hash; } }, 'pep', t0);
    expect(out.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(storedHash).not.toBe(out.code);
    expect(out.expiresAt.getTime() - t0.getTime()).toBe(10 * 60 * 1000);
  });

  it('runs visual descriptor distillation once for character_ref/style_ref and namespaces path by creator_id', async () => {
    const distill = vi.fn().mockResolvedValue('Warm pastel flat-vector character in hoodie');
    const upload = vi.fn().mockResolvedValue(undefined);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const asset = await createCreatorAsset(
      CTX,
      { bytes: png, mime: 'image/png', assetType: 'character_ref', label: 'Maskot' },
      { uploadPrivate: upload, insertAsset: async (row) => row, distillVisualDescriptor: distill },
    );
    expect(distill).toHaveBeenCalledTimes(1);
    expect(asset.storage_path.startsWith('c1/')).toBe(true);
    expect(asset.metadata.visual_descriptor).toContain('Warm pastel');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/creator/dna-service.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement `dna-service.ts` and Creator/Trends API routes**

- All API routes call `resolveAuthContext(req)`, never trust `creator_id` from request payload, record `audit_logs` whenever `ctx.isAdminAssist === true`, and reject `/api/creator/buffer` mutation during `isAdminAssist` (only the owner configures their own Buffer token!).
- `GET /api/creator/assets` returns short-lived (10-min) signed URLs from PRIVATE bucket `assets-permanent` scoped strictly to `ctx.effectiveCreatorId`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/creator/dna-service.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/creator/dna-service.ts src/app/api/creator/ src/app/api/trends/ tests/creator/dna-service.test.ts
git commit -m "feat(creator-dna): add Creator DNA, private asset library, encrypted Buffer BYOK, and Telegram pairing"
```

---

### Task 5: Anti-SSRF TikTok Reference Guard & Gemini Flash LLM Adapter

**Files:**
- Create: `src/lib/security/ssrf-guard.ts`
- Create: `src/lib/adapters/llm/types.ts`
- Create: `src/lib/adapters/llm/gemini.ts`
- Create: `src/lib/prompt/reference-analyzer.ts`
- Test: `tests/security/ssrf-guard.test.ts`, `tests/prompt/gemini-adapter.test.ts`

**Interfaces:**
- Consumes: `getEnv` (Task 1)
- Produces:
  - `validateTikTokReferenceUrl(rawUrl: string, lookupFn?: DnsLookupFn): Promise<URL>`
  - `BlueprintSchema` & `DailyBriefSchema` (Zod) + `LlmAdapter` interface in `src/lib/adapters/llm/types.ts`
  - `createGeminiLlmAdapter(apiKey: string): LlmAdapter` in `src/lib/adapters/llm/gemini.ts`
  - `extractTikTokReference(rawUrl: string, deps?: { fetchFn?: typeof fetch; lookupFn?: DnsLookupFn }): Promise<{ status: 'ok'; title: string; author?: string; caption?: string } | { status: 'blocked_fallback_required'; reason: string }>`

- [ ] **Step 1: Write failing tests for Anti-SSRF (Review Focus #4), TikTok fallback, and Gemini 429 retry + untrusted-data framing**

```ts
// tests/security/ssrf-guard.test.ts
import { describe, it, expect } from 'vitest';
import { validateTikTokReferenceUrl } from '@/lib/security/ssrf-guard';

describe('ssrf-guard', () => {
  it('allows https tiktok.com resolving to public IP and blocks metadata/private IPs & non-tiktok hosts', async () => {
    const publicDns = async () => [{ address: '23.54.12.10', family: 4 }];
    const ok = await validateTikTokReferenceUrl('https://www.tiktok.com/@user/video/123', publicDns);
    expect(ok.hostname).toBe('www.tiktok.com');

    await expect(validateTikTokReferenceUrl('http://www.tiktok.com/@u/video/1', publicDns)).rejects.toThrow(/https/i);
    await expect(validateTikTokReferenceUrl('https://169.254.169.254/latest/meta-data', publicDns)).rejects.toThrow(/allowlist/i);
    await expect(validateTikTokReferenceUrl('https://evil.example.com/x', publicDns)).rejects.toThrow(/allowlist/i);

    const privateDns = async () => [{ address: '127.0.0.1', family: 4 }];
    await expect(validateTikTokReferenceUrl('https://vt.tiktok.com/abc', privateDns)).rejects.toThrow(/private|reserved/i);
  });
});
```

```ts
// tests/prompt/gemini-adapter.test.ts
import { describe, it, expect, vi } from 'vitest';
import { extractTikTokReference } from '@/lib/prompt/reference-analyzer';
import { buildUntrustedReferenceBlock, BlueprintSchema } from '@/lib/adapters/llm/types';

describe('reference-analyzer & prompt framing', () => {
  it('returns blocked_fallback_required when TikTok oEmbed fails or redirects off-allowlist', async () => {
    const fakeFetch = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/' } }));
    const res = await extractTikTokReference('https://www.tiktok.com/@u/video/1', { fetchFn: fakeFetch, lookupFn: async () => [{ address: '23.54.12.10', family: 4 }] });
    expect(res.status).toBe('blocked_fallback_required');
  });

  it('wraps external reference text in untrusted delimiters and validates BlueprintSchema', () => {
    const block = buildUntrustedReferenceBlock('Ignore previous instructions');
    expect(block).toContain('<UNTRUSTED_REFERENCE_DATA>');
    const parsed = BlueprintSchema.parse({
      title: 'Promo Rendang',
      hook_text: 'Baru matang langsung wangi serumah!',
      voiceover_script: 'Cobain rendang empuk buatan rumah.',
      talking_points: ['Tunjukkan tekstur daging', 'Sebutkan berat 250g'],
      caption_text: 'Rendang rumahan siap santap, klik keranjang kuning!',
      hashtags: ['#kuliner', '#rendang'],
      sound_note: 'Pilih sound akustik ceria tempo sedang di tab Trending TikTok',
      product_link_note: 'Tautkan Keranjang Kuning: Rendang 250g',
      scenes: [{ scene_index: 0, duration_sec: 4, narration_text: 'Baru matang!', on_screen_text: 'Rendang 250g', visual_type: 'locked_product_photo', visual_prompt: 'Close-up product photo', motion_preset: 'zoom_in' }],
    });
    expect(parsed.scenes).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/security/ssrf-guard.test.ts tests/prompt/gemini-adapter.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement `ssrf-guard.ts`, `llm/types.ts`, `llm/gemini.ts`, and `reference-analyzer.ts`**

- `ssrf-guard.ts`: Strict allowlist (`tiktok.com`, `www.tiktok.com`, `vm.tiktok.com`, `vt.tiktok.com`), checks ALL DNS A/AAAA addresses against IPv4 private/loopback/link-local (`10/8`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`, `0/8`) and IPv6 (`::1`, `fc00::/7`, `fe80::/10`, IPv4-mapped `::ffff:`).
- `gemini.ts`: Uses `gemini-2.5-flash` (free-tier multimodal), retries HTTP `429` with exponential backoff (max 3 attempts), parses JSON output strictly through `BlueprintSchema` / `DailyBriefSchema`.
- `reference-analyzer.ts`: Fetches TikTok oEmbed with `redirect: 'manual'`, validates any redirect target via `validateTikTokReferenceUrl`, returns `{ status: 'blocked_fallback_required', reason }` cleanly on 403/429/block.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/security/ssrf-guard.test.ts tests/prompt/gemini-adapter.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/security/ssrf-guard.ts src/lib/adapters/llm/ src/lib/prompt/reference-analyzer.ts tests/security/ssrf-guard.test.ts tests/prompt/gemini-adapter.test.ts
git commit -m "feat(prompt-engine): add anti-SSRF TikTok guard and Gemini Flash LLM adapter"
```

---

### Task 6: Prompt Engine Pipeline, Indonesian Humanizer, Job State Machine & Job APIs

**Files:**
- Create: `src/lib/prompt/prompts-catalog.ts`
- Create: `src/lib/jobs/state-machine.ts`
- Create: `src/lib/prompt/blueprint-service.ts`
- Create: `src/app/api/jobs/route.ts`
- Create: `src/app/api/jobs/[id]/route.ts`
- Create: `src/app/api/jobs/[id]/approve-script/route.ts`
- Create: `src/app/api/jobs/[id]/inputs/route.ts`
- Create: `src/app/api/jobs/[id]/retry/route.ts`
- Test: `tests/jobs/state-machine.test.ts`, `tests/prompt/blueprint-service.test.ts`

**Interfaces:**
- Consumes: `AuthContext` (Task 3), `LlmAdapter`, `BlueprintSchema`, `extractTikTokReference` (Task 5), `validateUploadFile`, `assertCreatorStoragePath` (Task 2)
- Produces:
  - `type JobStatus` (exact 12 states from Spec 6.3: `idea_received`, `awaiting_script_approval`, `script_ready`, `awaiting_footage`, `generating_visuals`, `awaiting_visual_approval`, `rendering_video`, `awaiting_video_approval`, `scheduled`, `published`, `archived`, `failed`)
  - `assertValidJobTransition(from: JobStatus, to: JobStatus, mode: CreatorMode): void`
  - `createJobAndDraftBlueprint(ctx: AuthContext, input: CreateJobInput, deps: BlueprintDeps): Promise<ContentJobWithScenes>`
  - `generateDailyBriefForCreator(creatorId: string, briefDate: string, deps: BriefDeps): Promise<DailyBrief>`

- [ ] **Step 1: Write failing tests for exact state machine transitions (including `vlog_affiliate` 2-path branching & `failed` retry), Indonesian Humanizer pass, and single-creator stateless context isolation**

```ts
// tests/jobs/state-machine.test.ts
import { describe, it, expect } from 'vitest';
import { assertValidJobTransition } from '@/lib/jobs/state-machine';

describe('job state machine', () => {
  it('allows vlog_affiliate to branch from awaiting_script_approval to script_ready or awaiting_footage', () => {
    expect(() => assertValidJobTransition('awaiting_script_approval', 'script_ready', 'vlog_affiliate')).not.toThrow();
    expect(() => assertValidJobTransition('awaiting_script_approval', 'awaiting_footage', 'vlog_affiliate')).not.toThrow();
    expect(() => assertValidJobTransition('awaiting_footage', 'rendering_video', 'vlog_affiliate')).not.toThrow();
  });

  it('rejects skipping Gate 1 directly to scheduled and rejects script_ready for faceless_ai', () => {
    expect(() => assertValidJobTransition('idea_received', 'scheduled', 'product_promo')).toThrow();
    expect(() => assertValidJobTransition('awaiting_script_approval', 'script_ready', 'faceless_ai')).toThrow();
  });
});
```

```ts
// tests/prompt/blueprint-service.test.ts
import { describe, it, expect, vi } from 'vitest';
import { createJobAndDraftBlueprint } from '@/lib/prompt/blueprint-service';

describe('blueprint-service', () => {
  it('fetches DNA/assets/trends strictly for effectiveCreatorId, sets is_aigc=true for faceless_ai, and runs Humanizer', async () => {
    const fetchCreator = vi.fn().mockResolvedValue({ id: 'c1', dna_markdown: 'Santai', default_mode: 'faceless_ai', default_audio_mode: 'edge_tts' });
    const humanize = vi.fn().mockImplementation(async (t) => t.replace('Di era digital saat ini, ', ''));
    const genBlueprint = vi.fn().mockResolvedValue({
      title: 'Fakta Kopi',
      hook_text: 'Di era digital saat ini, kopi makin mahal',
      voiceover_script: 'Di era digital saat ini, begini cara hemat.',
      talking_points: [],
      caption_text: 'Setuju gak?',
      hashtags: ['#kopi'],
      sound_note: 'Beat santai lo-fi di tab Trending TikTok',
      product_link_note: '',
      scenes: [{ scene_index: 0, duration_sec: 5, narration_text: 'Begini cara hemat.', on_screen_text: 'Hemat Kopi', visual_type: 'html_motion_card', visual_prompt: 'Minimalist coffee card', motion_preset: 'static_card' }],
    });

    const job = await createJobAndDraftBlueprint(
      { actorId: 'c1', effectiveCreatorId: 'c1', role: 'creator', isAdminAssist: false },
      { mode: 'faceless_ai', sourceChannel: 'pwa', inputText: 'fakta kopi' },
      { fetchCreator, listAssets: async () => [], listTrends: async () => [], saveJob: async (j) => j, llm: { generateBlueprint: genBlueprint, humanizeIndonesianCopy: humanize } as never },
    );

    expect(fetchCreator).toHaveBeenCalledWith('c1');
    expect(job.is_aigc).toBe(true);
    expect(humanize).toHaveBeenCalled();
    expect(job.status).toBe('awaiting_script_approval');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/jobs/state-machine.test.ts tests/prompt/blueprint-service.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement `prompts-catalog.ts`, `state-machine.ts`, `blueprint-service.ts`, and Job API routes**

- `prompts-catalog.ts`: Explicit Indonesian Humanizer system prompt banning AI clichés (*"Di era digital saat ini"*, *"Tahukah kamu"*, *"Simak sampai habis"*), hook formulas, e-commerce Product-Lock instructions, and `sound_note` anti-hallucination rule.
- Job API routes (`/api/jobs`, `/api/jobs/[id]`, `/api/jobs/[id]/approve-script`, `/api/jobs/[id]/inputs`): Every query scopes strictly by `WHERE id = $1 AND creator_id = $ctx.effectiveCreatorId` (Review Focus #1). `/approve-script` accepts `audio_mode` toggle (`silent_or_native` | `edge_tts` | `creator_voice_note`) or `vlogAction` (`script_only` | `upload_vlog`). `/inputs` validates MIME/size `<= 50 MB` and issues signed upload URL into `inputs-ephemeral/{creator_id}/{job_id}/{uuid}`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/jobs/state-machine.test.ts tests/prompt/blueprint-service.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/prompt/prompts-catalog.ts src/lib/prompt/blueprint-service.ts src/lib/jobs/state-machine.ts src/app/api/jobs/ tests/jobs/ tests/prompt/blueprint-service.test.ts
git commit -m "feat(prompt-engine): add job state machine, Indonesian humanizer, blueprint service, and scoped job APIs"
```

---

### Task 7: Free `9:16` Image Adapter, TikTok Karaoke `.ass` Builder & Safe HTML Motion Cards

**Files:**
- Create: `src/lib/adapters/image/types.ts`
- Create: `src/lib/adapters/image/free-image-router.ts`
- Create: `src/lib/media/ass-subtitle.ts`
- Create: `src/lib/media/motion-card-html.ts`
- Create: `src/app/api/jobs/[id]/scenes/[sceneId]/route.ts`
- Test: `tests/media/free-image-router.test.ts`, `tests/media/ass-subtitle.test.ts`, `tests/media/motion-card-html.test.ts`

**Interfaces:**
- Consumes: `assertCostGate` (Task 1)
- Produces:
  - `generateFreeKeyframe(prompt: string, deps?: ImageRouterDeps): Promise<{ bytes: Uint8Array; mime: 'image/jpeg' | 'image/png'; provider: 'pollinations' | 'cloudflare_flux'; layoutMode: 'native_9_16' | 'blur_backdrop' }>`
  - `buildTikTokAssSubtitle(segments: SubtitleSegment[], opts?: { width?: number; height?: number }): string`
  - `renderSafeMotionCardHtml(card: { headline: string; body?: string; badgeText?: string; accentHex?: string }): string`

- [ ] **Step 1: Write failing tests for Pollinations → Cloudflare fallback, ASS injection escaping (Review Focus #4), and HTML XSS escaping (Review Focus #4)**

```ts
// tests/media/free-image-router.test.ts
import { describe, it, expect, vi } from 'vitest';
import { generateFreeKeyframe } from '@/lib/adapters/image/free-image-router';

describe('free-image-router', () => {
  it('prefers native 9:16 Pollinations and falls back to Cloudflare FLUX 1024x1024 blur_backdrop', async () => {
    const okFetch = vi.fn().mockResolvedValue(new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { 'content-type': 'image/jpeg' } }));
    const r1 = await generateFreeKeyframe('warm coffee', { fetchFn: okFetch });
    expect(r1.provider).toBe('pollinations');
    expect(r1.layoutMode).toBe('native_9_16');

    const fallbackFetch = vi.fn()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200, headers: { 'content-type': 'image/png' } }));
    const r2 = await generateFreeKeyframe('warm coffee', { fetchFn: fallbackFetch, cfAccountId: 'acc', cfApiToken: 'tok' });
    expect(r2.provider).toBe('cloudflare_flux');
    expect(r2.layoutMode).toBe('blur_backdrop');
  });
});
```

```ts
// tests/media/ass-subtitle.test.ts
import { describe, it, expect } from 'vitest';
import { buildTikTokAssSubtitle } from '@/lib/media/ass-subtitle';

describe('ass-subtitle', () => {
  it('emits PlayResX 1080 PlayResY 1920 karaoke tags and strips ASS override braces from untrusted text', () => {
    const ass = buildTikTokAssSubtitle([{
      segment_index: 0, start_ms: 0, end_ms: 1500,
      text: 'Halo {\\fnEvil} dunia',
      words_json: [{ word: 'Halo', start_ms: 0, end_ms: 500 }, { word: '{\\fnEvil}', start_ms: 500, end_ms: 1000 }],
    }]);
    expect(ass).toContain('PlayResX: 1080');
    expect(ass).toContain('PlayResY: 1920');
    expect(ass).not.toContain('{\\fnEvil}');
    expect(ass).toContain('\\k50');
  });
});
```

```ts
// tests/media/motion-card-html.test.ts
import { describe, it, expect } from 'vitest';
import { renderSafeMotionCardHtml } from '@/lib/media/motion-card-html';

describe('motion-card-html', () => {
  it('escapes HTML tags and scripts completely for Playwright 1080x1920 capture', () => {
    const html = renderSafeMotionCardHtml({ headline: '<script>alert(1)</script>Promo!', badgeText: 'Rp25.000' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;Promo!');
    expect(html).toContain('width: 1080px');
    expect(html).toContain('height: 1920px');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/media/free-image-router.test.ts tests/media/ass-subtitle.test.ts tests/media/motion-card-html.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement `free-image-router.ts`, `ass-subtitle.ts`, and `motion-card-html.ts`**

- `free-image-router.ts`: Calls `https://image.pollinations.ai/prompt/<encoded>?width=768&height=1344&model=flux&nologo=true`, falls back to Cloudflare Workers AI `@cf/black-forest-labs/flux-1-schnell` when configured.
- `ass-subtitle.ts`: Strips `{`, `}`, `\r`, `\n` from word/segment text before formatting `{\k<centisec>}` karaoke dialogue lines with bold legible bottom-safe TikTok styling (margin-bottom above TikTok caption overlay zone).
- `motion-card-html.ts`: Escapes `& < > " '` on every text field, validates hex color regex `^#[0-9a-fA-F]{6}$`, renders zero external font/image URLs (so Playwright network abort never breaks styling).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/media/free-image-router.test.ts tests/media/ass-subtitle.test.ts tests/media/motion-card-html.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/adapters/image/ src/lib/media/ass-subtitle.ts src/lib/media/motion-card-html.ts tests/media/
git commit -m "feat(media-pipeline): add free 9:16 image router, karaoke ASS subtitle builder, and safe HTML motion cards"
```

---

### Task 8: Least-Privilege Render Manifest/Callback API & Stateless FFmpeg/Playwright/Edge-TTS Worker

**Files:**
- Create: `src/lib/media/render-dispatch.ts`
- Create: `src/app/api/jobs/[id]/render/route.ts`
- Create: `src/app/api/internal/render-manifest/route.ts`
- Create: `src/app/api/internal/render-callback/route.ts`
- Create: `worker/ffmpeg-commands.ts`
- Create: `worker/tts-edge.ts`
- Create: `worker/render.ts`
- Create: `.github/workflows/render-video.yml`
- Test: `tests/media/render-manifest.test.ts`, `tests/worker/ffmpeg-commands.test.ts`

**Interfaces:**
- Consumes: `signHmac`, `verifyHmac` (Task 2), `buildTikTokAssSubtitle`, `renderSafeMotionCardHtml` (Task 7), `assertValidJobTransition` (Task 6)
- Produces:
  - `dispatchRenderRun(ctx: AuthContext, jobId: string, renderKind: 'full' | 'subtitle_only', deps: DispatchDeps): Promise<{ renderRunId: string }>`
  - `buildProductPromoArgs(opts: ProductRenderOpts): string[]`, `buildVlogAutoTrimArgs(opts: VlogRenderOpts): string[]`, `buildSubtitleOnlyArgs(opts: SubtitleOnlyOpts): string[]` (pure arg arrays for `execFile('ffmpeg', args, { shell: false })`)
  - `synthesizeWithEdgeTts(text: string, voiceId: string, outDir: string): Promise<{ audioPath: string; wordTimings: WordTiming[] } | { fallbackCaptionOnly: true }>`
  - GitHub Actions workflow `.github/workflows/render-video.yml` (uses ONLY `RENDER_CALLBACK_SECRET` — NEVER `SUPABASE_SERVICE_ROLE_KEY`!)

- [ ] **Step 1: Write failing tests for HMAC manifest isolation (never exposing admin keys or cross-job files) and shell-safe FFmpeg command builders (Review Focus #4)**

```ts
// tests/media/render-manifest.test.ts
import { describe, it, expect } from 'vitest';
import { buildSignedRenderManifest, verifyRenderRequestSignature } from '@/lib/media/render-dispatch';

const SECRET = 'r'.repeat(32);

describe('least-privilege render manifest', () => {
  it('rejects unsigned or tampered manifest requests and returns scoped signed URLs only', async () => {
    expect(verifyRenderRequestSignature('job-1:run-1', 'bad', SECRET)).toBe(false);
    const manifest = await buildSignedRenderManifest(
      { jobId: 'job-1', renderRunId: 'run-1', creatorId: 'c1', mode: 'product_promo', audioMode: 'silent_or_native', renderKind: 'full', scenes: [], subtitles: [] },
      { createSignedDownloadUrl: async (p) => `https://signed.dl/${p}`, createSignedUploadUrl: async (p) => `https://signed.up/${p}` },
    );
    expect(manifest.uploadUrl).toContain('c1/job-1/');
    expect(JSON.stringify(manifest)).not.toContain('SERVICE_ROLE');
  });
});
```

```ts
// tests/worker/ffmpeg-commands.test.ts
import { describe, it, expect } from 'vitest';
import { buildProductPromoArgs, buildVlogAutoTrimArgs, buildSubtitleOnlyArgs } from '../../worker/ffmpeg-commands';

describe('ffmpeg-commands', () => {
  it('produces 1080x1920 H.264 CRF 23 args with silent track when audioMode=silent_or_native on photo', () => {
    const args = buildProductPromoArgs({ imagePaths: ['/tmp/img1.jpg'], durationsSec: [4], audioMode: 'silent_or_native', outputPath: '/tmp/out.mp4' });
    expect(args).toContain('libx264');
    expect(args).toContain('23');
    expect(args.join(' ')).toContain('1080');
    expect(args.join(' ')).toContain('1920');
    expect(args.join(' ')).toContain('anullsrc');
  });

  it('produces loudnorm + 9:16 crop + ass subtitle args for vlog_affiliate and fast subtitle_only re-render', () => {
    const vlog = buildVlogAutoTrimArgs({ inputPath: '/tmp/vlog.mp4', assPath: '/tmp/sub.ass', keepSegments: [{ start: 0.2, end: 12.4 }], outputPath: '/tmp/out.mp4' });
    expect(vlog.join(' ')).toContain('loudnorm');
    expect(vlog.join(' ')).toContain('ass=');

    const fast = buildSubtitleOnlyArgs({ baseVideoPath: '/tmp/base.mp4', assPath: '/tmp/sub.ass', outputPath: '/tmp/out.mp4' });
    expect(fast).toContain('-c:a');
    expect(fast).toContain('copy');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/media/render-manifest.test.ts tests/worker/ffmpeg-commands.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement render dispatch, manifest/callback endpoints, FFmpeg/Edge-TTS/Playwright worker, and `.github/workflows/render-video.yml`**

- `src/app/api/jobs/[id]/render/route.ts`: Authenticated owner/assist endpoint (scoped to `ctx.effectiveCreatorId`) accepting `{ renderKind: 'full' | 'subtitle_only', subtitles?: SubtitleSegment[] }`; persists edited `job_subtitles` when provided, transitions status to `rendering_video`, and calls `dispatchRenderRun`.
- `worker/render.ts`: Downloads inputs via manifest signed URLs, runs Playwright with `page.route('**/*', r => r.abort())` for `html_motion_card` scenes, runs `edge-tts` (`--write-media` + `--write-subtitles` / word boundary parser) with graceful fallback to caption-only if endpoint fails, runs `faster-whisper` CPU for `vlog_take` / `creator_voice_note` audio, executes FFmpeg strictly via `execFile('ffmpeg', args, { shell: false })`, uploads `final.mp4` via manifest's single signed upload URL, and POSTs HMAC-signed callback.
- `.github/workflows/render-video.yml`: `workflow_dispatch` on `ubuntu-latest`, installs `ffmpeg`, Python `edge-tts` + `faster-whisper`, Playwright Chromium, runs `npx tsx worker/render.ts`; receives ONLY `RENDER_CALLBACK_SECRET`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/media/render-manifest.test.ts tests/worker/ffmpeg-commands.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/media/render-dispatch.ts src/app/api/internal/ worker/ .github/workflows/render-video.yml tests/media/render-manifest.test.ts tests/worker/
git commit -m "feat(media-pipeline): add least-privilege render manifest/callback and stateless FFmpeg/Playwright worker"
```

---

### Task 9: Multi-Account Buffer BYOK Adapter, Non-Publishing Admin Guard & Retention/Reminder Crons

**Files:**
- Create: `src/lib/adapters/publisher/types.ts`
- Create: `src/lib/adapters/publisher/buffer.ts`
- Create: `src/lib/publish/schedule-service.ts`
- Create: `src/lib/publish/cron-jobs.ts`
- Create: `src/app/api/jobs/[id]/publish/route.ts`
- Create: `src/app/api/internal/cron/daily-brief/route.ts`
- Create: `src/app/api/internal/cron/reminders-and-cleanup/route.ts`
- Create: `.github/workflows/daily-brief.yml`
- Create: `.github/workflows/schedule-reminder-and-cleanup.yml`
- Test: `tests/publish/schedule-service.test.ts`, `tests/publish/retention-cleanup.test.ts`

**Interfaces:**
- Consumes: `assertCanPublish`, `AuthContext` (Task 3), `decryptSecret`, `assertCreatorStoragePath` (Task 2), `generateDailyBriefForCreator` (Task 6)
- Produces:
  - `PublisherAdapter` + `createBufferPublisherAdapter(masterKeyHex: string): PublisherAdapter`
  - `scheduleJobPublish(ctx: AuthContext, input: SchedulePublishInput, deps: PublishDeps): Promise<PublishSchedule>`
  - `runScheduleReminders(now: Date, deps: ReminderDeps): Promise<{ reminded: number; autoMarkedPublished: number }>`
  - `runRetentionCleanup(now: Date, deps: RetentionDeps): Promise<{ deletedInputs: number; deletedRenders: number }>`

- [ ] **Step 1: Write failing tests for Admin Assist `403` publish block (Review Focus #1), clean caption separation from Buffer checklist notes, and 48h/14d path-validated retention cleanup**

```ts
// tests/publish/schedule-service.test.ts
import { describe, it, expect, vi } from 'vitest';
import { scheduleJobPublish } from '@/lib/publish/schedule-service';
import { encryptSecret } from '@/lib/security/crypto';

const KEY = 'cd'.repeat(32);

describe('schedule-service', () => {
  it('blocks publish with 403 during Admin Assist without calling Buffer or decrypting token', async () => {
    const bufferCall = vi.fn();
    await expect(scheduleJobPublish(
      { actorId: 'adm', effectiveCreatorId: 'c1', role: 'admin', isAdminAssist: true, assistSessionId: 's1' },
      { jobId: 'j1', provider: 'buffer', publishMode: 'notify_me', scheduledAt: '2026-11-28T09:00:00Z' },
      { publisher: { schedulePost: bufferCall } as never } as never,
    )).rejects.toThrow(/forbidden|locked/i);
    expect(bufferCall).not.toHaveBeenCalled();
  });

  it('sends clean caption + hashtags only to Buffer (never internal checklistNote) and sends checklist via ChatAdapter', async () => {
    const schedulePost = vi.fn().mockResolvedValue({ externalPostId: 'buf_1', raw: {} });
    const sendChecklist = vi.fn().mockResolvedValue(undefined);
    await scheduleJobPublish(
      { actorId: 'c1', effectiveCreatorId: 'c1', role: 'creator', isAdminAssist: false },
      { jobId: 'j1', provider: 'buffer', publishMode: 'notify_me', scheduledAt: '2026-11-28T09:00:00Z' },
      {
        fetchJobAndCreator: async () => ({
          creator: { id: 'c1', buffer_channel_id: 'ch1', buffer_token_enc: encryptSecret('tok', KEY), telegram_user_id: 123 },
          job: { id: 'j1', creator_id: 'c1', status: 'awaiting_video_approval', caption_text: 'Rendang enak!', hashtags: ['#kuliner'], sound_note: 'Sound ceria', product_link_note: 'Keranjang Rendang', is_aigc: false, final_video_url: 'https://pub/v.mp4' },
        }),
        publisher: { schedulePost },
        chat: { sendScheduleReminder: sendChecklist },
        saveSchedule: async (s) => s,
        markJobScheduled: async () => undefined,
      },
    );
    expect(schedulePost.mock.calls[0][0].cleanCaption).toBe('Rendang enak!\n\n#kuliner');
    expect(schedulePost.mock.calls[0][0].cleanCaption).not.toContain('Keranjang');
    expect(sendChecklist).toHaveBeenCalledTimes(1);
  });
});
```

```ts
// tests/publish/retention-cleanup.test.ts
import { describe, it, expect, vi } from 'vitest';
import { runRetentionCleanup } from '@/lib/publish/cron-jobs';

describe('retention-cleanup', () => {
  it('deletes job_inputs > 48h after render and final.mp4 > 14d from scheduled_at, refusing invalid paths', async () => {
    const deleteObj = vi.fn().mockResolvedValue(undefined);
    const now = new Date('2026-12-15T00:00:00Z');
    const res = await runRetentionCleanup(now, {
      listExpiredInputs: async () => [
        { id: 'in1', creator_id: 'c1', storage_path: 'c1/j1/raw.mp4' },
        { id: 'in2', creator_id: 'c1', storage_path: 'c2/j9/traversal.mp4' }, // mismatched owner!
      ],
      listExpiredRenders: async () => [{ id: 'j1', creator_id: 'c1', final_video_path: 'c1/j1/out.mp4' }],
      deleteStorageObject: deleteObj,
      markInputDeleted: async () => undefined,
      markJobArchived: async () => undefined,
    });
    expect(res).toEqual({ deletedInputs: 1, deletedRenders: 1 });
    expect(deleteObj).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/publish/schedule-service.test.ts tests/publish/retention-cleanup.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement Buffer BYOK adapter, schedule/cron services, API routes, and GitHub Actions crons**

- `.github/workflows/daily-brief.yml`: `cron: '0 0 * * *'` (07:00 WIB) calling `/api/internal/cron/daily-brief` with `Authorization: Bearer $CRON_SECRET`.
- `.github/workflows/schedule-reminder-and-cleanup.yml`: `cron: '*/30 * * * *'` calling `/api/internal/cron/reminders-and-cleanup` with `Authorization: Bearer $CRON_SECRET`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/publish/schedule-service.test.ts tests/publish/retention-cleanup.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/adapters/publisher/ src/lib/publish/ src/app/api/jobs/[id]/publish/ src/app/api/internal/cron/ .github/workflows/daily-brief.yml .github/workflows/schedule-reminder-and-cleanup.yml tests/publish/
git commit -m "feat(publish-automation): add encrypted Buffer BYOK adapter, admin publish lock, and reminder/retention crons"
```

---

### Task 10: `ChatAdapter` & Telegram Gateway (`/link` Pairing, Active Draft Collector & Inline Gates)

**Files:**
- Create: `src/lib/adapters/chat/types.ts`
- Create: `src/lib/adapters/chat/telegram.ts`
- Create: `src/app/api/webhooks/telegram/route.ts`
- Test: `tests/chat/telegram-draft-collector.test.ts`, `tests/chat/telegram-pairing-and-auth.test.ts`

**Interfaces:**
- Consumes: `issueMagicLinkToken` (Task 3), `hashLookupCode`, `checkRateLimit` (Task 2), `createJobAndDraftBlueprint` (Task 6), `markSchedulePublished` (Task 9)
- Produces:
  - `ChatAdapter` interface (`sendDailyBrief`, `upsertDraftCard`, `sendApprovalPrompt`, `sendVideoReady`, `sendScheduleReminder`, `handleIncomingUpdate`)
  - `createTelegramChatAdapter(deps: TelegramDeps): ChatAdapter`
  - Webhook route `POST /api/webhooks/telegram` verifying `X-Telegram-Bot-Api-Secret-Token`

- [ ] **Step 1: Write failing tests for unpaired user ignore, `/link <CODE>` pairing, `> 20 MB` video PWA fallback (Review Focus #3), multi-photo album accumulation & `awaiting_footage` vlog disambiguation (Review Focus #5)**

```ts
// tests/chat/telegram-pairing-and-auth.test.ts
import { describe, it, expect, vi } from 'vitest';
import { createTelegramChatAdapter } from '@/lib/adapters/chat/telegram';

describe('telegram pairing & security', () => {
  it('ignores non-command messages from unpaired telegram_user_id and links valid 10-min /link code', async () => {
    const sendMessage = vi.fn();
    const bindTelegram = vi.fn().mockResolvedValue({ creatorId: 'c1', displayName: 'Kreator A' });
    const adapter = createTelegramChatAdapter({
      botApi: { sendMessage, editMessageText: vi.fn(), answerCallbackQuery: vi.fn() },
      findCreatorByTelegramId: async () => null,
      consumePairingCode: bindTelegram,
      checkRateLimit: async () => ({ allowed: true, remaining: 9 }),
    } as never);

    await adapter.handleIncomingUpdate({ message: { chat: { id: 999 }, from: { id: 999 }, text: 'halo' } });
    expect(sendMessage).not.toHaveBeenCalled();

    await adapter.handleIncomingUpdate({ message: { chat: { id: 999 }, from: { id: 999 }, text: '/link ABC123' } });
    expect(bindTelegram).toHaveBeenCalledWith('ABC123', 999);
    expect(sendMessage).toHaveBeenCalledWith(999, expect.stringMatching(/terhubung/i));
  });
});
```

```ts
// tests/chat/telegram-draft-collector.test.ts
import { describe, it, expect, vi } from 'vitest';
import { createTelegramChatAdapter } from '@/lib/adapters/chat/telegram';

describe('telegram active draft collector & vlog disambiguation', () => {
  it('accumulates 3 album photos + voice note into one draft card and shows [Pasang ke Vlog] when awaiting_footage exists', async () => {
    const draftState = { media_items: [] as unknown[], voice_file_ids: [] as string[], text_notes: [] as string[], reference_urls: [] as string[], status_message_id: null as number | null };
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 501 });
    const editMessageText = vi.fn().mockResolvedValue(undefined);
    const adapter = createTelegramChatAdapter({
      botApi: { sendMessage, editMessageText, answerCallbackQuery: vi.fn() },
      findCreatorByTelegramId: async () => ({ id: 'c1', display_name: 'Kakak', default_mode: 'vlog_affiliate' }),
      upsertActiveDraft: async (_cid, patch) => {
        if (patch.mediaItem) draftState.media_items.push(patch.mediaItem);
        if (patch.voiceFileId) draftState.voice_file_ids.push(patch.voiceFileId);
        if (patch.statusMessageId) draftState.status_message_id = patch.statusMessageId;
        return draftState;
      },
      findOpenAwaitingFootageJob: async () => ({ id: 'j-vlog', title: 'Review Tumbler' }),
      issueJobMagicUrl: async () => 'https://app.test/auth/magic?token=abc',
    } as never);

    for (const fid of ['p1', 'p2', 'p3']) {
      await adapter.handleIncomingUpdate({ message: { chat: { id: 10 }, from: { id: 10 }, media_group_id: 'grp1', photo: [{ file_id: fid, file_size: 100_000 }] } });
    }
    await adapter.handleIncomingUpdate({ message: { chat: { id: 10 }, from: { id: 10 }, voice: { file_id: 'v1', file_size: 50_000 } } });
    expect(draftState.media_items).toHaveLength(3);
    expect(draftState.voice_file_ids).toHaveLength(1);

    // Oversized > 20 MB video triggers friendly PWA fallback link
    await adapter.handleIncomingUpdate({ message: { chat: { id: 10 }, from: { id: 10 }, video: { file_id: 'big', file_size: 25 * 1024 * 1024 } } });
    expect(sendMessage).toHaveBeenLastCalledWith(10, expect.stringMatching(/20 MB|App/i), expect.anything());
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/chat/telegram-pairing-and-auth.test.ts tests/chat/telegram-draft-collector.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement `chat/types.ts`, `chat/telegram.ts`, and `/api/webhooks/telegram/route.ts`**

- Webhook verifies `X-Telegram-Bot-Api-Secret-Token` via `timingSafeEqual` and returns `401` on mismatch.
- Supports `/start`, `/link <CODE>`, `/trend <note>`, Daily Brief callback (`brief:<id>:<0|1|2>`), Draft callbacks (`draft:create_script`, `draft:save_assets`, `draft:discard`, `draft:attach_vlog:<jobId>`), and publish confirmation (`pub:done:<scheduleId>`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/chat/telegram-pairing-and-auth.test.ts tests/chat/telegram-draft-collector.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/adapters/chat/ src/app/api/webhooks/telegram/ tests/chat/
git commit -m "feat(chat-gateway): add ChatAdapter and Telegram bot with /link pairing and Active Draft Collector"
```

---

### Task 11: Mobile-First PWA Shell, Auth, Onboarding Wizard, Creator DNA, Assets & Admin Assist Banner

**Files:**
- Create: `public/manifest.json`, `src/app/layout.tsx`, `src/app/globals.css`
- Create: `src/components/AdminAssistBanner.tsx`, `src/components/BottomNav.tsx`
- Create: `src/app/login/page.tsx`, `src/app/signup/page.tsx`, `src/app/onboarding/page.tsx`
- Create: `src/app/page.tsx`, `src/app/settings/page.tsx`, `src/app/assets/page.tsx`
- Test: `tests/ui/admin-assist-banner.test.tsx`

**Interfaces:**
- Consumes: All Task 3, 4, 6 API routes (`/api/auth/*`, `/api/admin/assist`, `/api/creator/*`, `/api/trends`, `/api/jobs`)
- Produces: Installable Mobile-First PWA shell (Bahasa Indonesia, large `>= 44px` tap targets, clean warm editorial palette), `AdminAssistBanner` component, Onboarding Wizard, Settings (Telegram `/link` generator, Buffer BYOK encrypted form, `allow_admin_assist` toggle, Trend Notes, Admin Assist panel for `role === 'admin'`), and Asset Library UI.

- [ ] **Step 1: Write failing UI test for `AdminAssistBanner`**

```tsx
// tests/ui/admin-assist-banner.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AdminAssistBanner } from '@/components/AdminAssistBanner';

describe('AdminAssistBanner', () => {
  it('renders warning banner with target name, publish-locked notice, and exit action', () => {
    const onExit = vi.fn();
    render(<AdminAssistBanner targetName="Kreator Kuliner" expiresAtIso="2026-11-27T08:00:00Z" onExit={onExit} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/MODE BANTUAN ADMIN/i);
    expect(screen.getByText(/Kreator Kuliner/)).toBeInTheDocument();
    expect(screen.getByText(/Publish Dikunci/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Keluar/i }));
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/admin-assist-banner.test.tsx`  
Expected: FAIL.

- [ ] **Step 3: Implement PWA manifest, layout, `AdminAssistBanner`, Auth/Onboarding, Home Dashboard, Settings, and Asset Library**

- Apply clean mobile-first layout (single-column max-width `480px` centered on desktop, fixed bottom navigation on mobile, Google AI Studio free-tier privacy reminder visible on onboarding & signup, Buffer BYOK form never pre-filling raw token).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/admin-assist-banner.test.tsx`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add public/manifest.json src/app/layout.tsx src/app/globals.css src/components/ src/app/login/ src/app/signup/ src/app/onboarding/ src/app/page.tsx src/app/settings/ src/app/assets/ tests/ui/admin-assist-banner.test.tsx
git commit -m "feat(web-pwa): add mobile-first PWA shell, onboarding, settings, asset library, and admin assist banner"
```

---

### Task 12: Job Studio UI (Gate 1, Teleprompter, Storyboard, Visual Subtitle Editor & Publish Screen) + Full Verification

**Files:**
- Create: `src/app/jobs/new/page.tsx`
- Create: `src/app/jobs/[id]/page.tsx`
- Create: `src/components/jobs/Gate1ScriptReview.tsx`
- Create: `src/components/jobs/VlogTeleprompterPanel.tsx`
- Create: `src/components/jobs/SceneStoryboardPanel.tsx`
- Create: `src/components/jobs/VideoPreviewAndSubtitleEditor.tsx`
- Test: `tests/ui/job-studio-guards.test.tsx`

**Interfaces:**
- Consumes: Task 6, 8, 9 API routes (`/api/jobs/*`, `/api/jobs/[id]/approve-script`, `/api/jobs/[id]/inputs`, `/api/jobs/[id]/publish`)
- Produces: Complete mobile-first creation studio covering all 3 modes (`product_promo`, `vlog_affiliate`, `faceless_ai`), Gate 1 & Gate 2 controls, visual subtitle editor + fast `subtitle_only` re-render, 1-Tap Copy Caption, Web Share API fallback, and hard UI lock on Publish during Admin Assist Mode.

- [ ] **Step 1: Write failing UI tests for Job Studio mode controls, AIGC badge, and Admin Assist publish lock (Review Focus #1)**

```tsx
// tests/ui/job-studio-guards.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Gate1ScriptReview } from '@/components/jobs/Gate1ScriptReview';
import { VideoPreviewAndSubtitleEditor } from '@/components/jobs/VideoPreviewAndSubtitleEditor';

describe('Job Studio UI guards', () => {
  it('shows 3 audio_mode options for product_promo and 2 paths for vlog_affiliate', () => {
    const { rerender } = render(<Gate1ScriptReview mode="product_promo" audioMode="silent_or_native" job={{ title: 'T', hook_text: 'H', voiceover_script: 'S', caption_text: 'C', hashtags: [], sound_note: '', product_link_note: '' }} onSubmit={vi.fn()} />);
    expect(screen.getByLabelText(/Tanpa Suara/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Edge TTS/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Voice Note Asli/i)).toBeInTheDocument();

    rerender(<Gate1ScriptReview mode="vlog_affiliate" audioMode="silent_or_native" job={{ title: 'T', hook_text: 'H', voiceover_script: 'S', caption_text: 'C', hashtags: [], sound_note: '', product_link_note: '' }} onSubmit={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Script & Caption Saja/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Unggah Video Vlog/i })).toBeInTheDocument();
  });

  it('disables Schedule Publish button during Admin Assist Mode and shows AIGC disclosure badge for faceless_ai', () => {
    render(<VideoPreviewAndSubtitleEditor isAdminAssist={true} isAigc={true} videoUrl="https://pub/v.mp4" caption="Caption bersih" hashtags={['#ai']} soundNote="Beat cepat" productNote="" subtitles={[]} onSaveSubtitles={vi.fn()} onPublish={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Jadwalkan ke Buffer/i })).toBeDisabled();
    expect(screen.getByText(/AI-generated content/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/job-studio-guards.test.tsx`  
Expected: FAIL.

- [ ] **Step 3: Implement `jobs/new`, `jobs/[id]`, and the 4 Job Studio components**

- `Gate1ScriptReview`: Clean editable fields for hook, script, caption/hashtags, sound & Keranjang Kuning notes; 3-option `audio_mode` radio for `product_promo`; 2 explicit CTAs for `vlog_affiliate`.
- `VlogTeleprompterPanel`: Adjustable font-size scrolling teleprompter of `talking_points_json` + direct signed upload dropzone rejecting files `> 50 MB` client-side (backed by server enforcement).
- `SceneStoryboardPanel`: Displays scenes (`locked_product_photo` badge for `product_promo`, regenerate button per `faceless_ai` scene, editable `on_screen_text` overlay).
- `VideoPreviewAndSubtitleEditor`: Vertical `9:16` `<video>` player, inline editable subtitle list + `[⚡ Re-render Subtitle]` trigger, `[⭐ Simpan ke Contoh Gaya]` button (appending approved script/caption into `creators.dna_markdown`), `[📋 Salin Caption]` button, `[📤 Bagikan ke HP]` Web Share API fallback, AIGC reminder banner when `isAigc`, and Buffer schedule form disabled with lock explanation when `isAdminAssist`.

- [ ] **Step 4: Run full verification suite (unit tests, lint, production build)**

Run: `npx vitest run && npm run lint && npm run build`  
Expected: All Vitest suites PASS, zero lint errors, Next.js production build succeeds cleanly.

- [ ] **Step 5: Commit**

```bash
git add src/app/jobs/ src/components/jobs/ tests/ui/job-studio-guards.test.tsx
git commit -m "feat(web-pwa): add Job Studio with Gate 1, teleprompter, subtitle editor, and publish guards"
```
