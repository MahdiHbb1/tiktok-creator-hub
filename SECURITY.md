# Security Policy

## Security Architecture Summary

TikTok Creator Hub is designed for multi-tenant individual creator isolation on zero-cost infrastructure:

- **Tenant Isolation:** Every creator-owned table enforces Postgres Row-Level Security (`creator_id = auth.uid()`), backed by `trg_creators_guard_sensitive_columns` to prevent authenticated role self-escalation.
- **Encrypted BYOK Credentials:** Per-creator Buffer tokens are encrypted using AES-256-GCM (`TOKEN_ENCRYPTION_KEY`) before database storage and are never returned in API responses.
- **Opt-In Non-Publishing Admin Assist:** Admin assistance requires explicit creator opt-in (`allow_admin_assist = true`), expires automatically after 30 minutes, writes to `audit_logs`, and hard-locks publishing and credential endpoints with `403 Forbidden`.
- **Least-Privilege Render Worker:** The GitHub Actions render worker receives only `RENDER_CALLBACK_SECRET` (never `SUPABASE_SERVICE_ROLE_KEY`), fetches a single-job HMAC-verified manifest with expiring signed URLs, blocks Playwright external network requests, and invokes FFmpeg with `execFile(..., { shell: false })`.
- **Input & SSRF Controls:** Uploaded media is checked by magic bytes and strict size limits; external TikTok URL fetches pass DNS-checked SSRF validation and untrusted reference text is wrapped inside `<UNTRUSTED_REFERENCE_DATA>` boundaries.
- **Hard Cost Gate:** `ENABLE_PAID_PROVIDERS=false` prevents accidental paid-provider invocation.

## Supported Versions

| Version | Supported |
| --- | --- |
| `main` (V1.x) | Yes |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities, credential leaks, or tenant-isolation bypasses.

Instead, report vulnerabilities privately via GitHub **Security Advisories** ("Report a vulnerability" in the repository's **Security** tab) with:

1. Affected endpoint, table, or worker component.
2. Minimal reproduction steps or failing test case.
3. Expected vs. actual isolation or security behavior.

We aim to acknowledge reports within 72 hours and ship a tested fix before public disclosure.
