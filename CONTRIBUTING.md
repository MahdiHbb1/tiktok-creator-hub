# Contributing to TikTok Creator Hub

Contributions are welcome — especially around Indonesian copy quality, motion graphics templates, mobile PWA accessibility, and security hardening.

## Non-Negotiable Project Invariants

1. **Zero-Cost / Zero-Card Default:** Every default feature must work with `ENABLE_PAID_PROVIDERS=false`. Any optional paid adapter must remain strictly gated behind `assertCostGate(...)`.
2. **Multi-Tenant Isolation:** Never hardcode personal account names, roles, or single-tenant assumptions. Scope every database query and Storage path to `ctx.effectiveCreatorId` and keep Postgres RLS policies tight.
3. **Publish Safety:** Admin Assist must never be able to publish, schedule, or mutate owner-only bindings (Buffer token, Telegram link, `allow_admin_assist`, `default_publish_mode`).
4. **Least-Privilege Worker:** GitHub Actions workflows must never require `SUPABASE_SERVICE_ROLE_KEY`.
5. **Anti-Slop UI & Copy:** Keep the mobile PWA (`max-w-[480px]`) clean, accessible (`>= 44px` tap targets, `16px` touch inputs, zero decorative emojis in buttons/labels), and free of Indonesian AI clichés.

## Local Workflow

```bash
npm install
npm test
npx tsc --noEmit
npm run lint
npm run build
```

## Pull Request Checklist

- [ ] Write or update failing Vitest unit/route/UI tests first (TDD), then implement the minimal fix.
- [ ] All checks pass locally (`npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`).
- [ ] No `.env` files, real tokens, or personal data included in the diff.
- [ ] Explain what changed and how you verified it in the PR description.
