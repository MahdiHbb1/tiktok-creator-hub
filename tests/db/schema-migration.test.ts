import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const sql = readFileSync('supabase/migrations/0001_init_schema.sql', 'utf8');

describe('0001_init_schema.sql', () => {
  const requiredTables = [
    'creators',
    'invite_codes',
    'telegram_pairing_codes',
    'admin_assist_sessions',
    'audit_logs',
    'creator_assets',
    'trend_notes',
    'telegram_drafts',
    'content_jobs',
    'job_inputs',
    'job_scenes',
    'job_subtitles',
    'render_runs',
    'publish_schedules',
    'daily_briefs',
    'magic_link_nonces',
    'auth_rate_limits',
  ];

  const rlsTables = [
    'creators',
    'creator_assets',
    'trend_notes',
    'telegram_drafts',
    'content_jobs',
    'job_inputs',
    'job_scenes',
    'job_subtitles',
    'render_runs',
    'publish_schedules',
    'daily_briefs',
  ];

  it('creates all required tables without hardcoded user slugs', () => {
    for (const t of requiredTables) {
      expect(sql).toMatch(
        new RegExp(`CREATE TABLE\\s+(IF NOT EXISTS\\s+)?public\\.${t}\\b`, 'i'),
      );
    }
    expect(sql).not.toMatch(/'ibu'|'kakak'|'mahdi'/i);
  });

  it('enables Row-Level Security on all creator-owned tables', () => {
    for (const t of rlsTables) {
      expect(sql).toMatch(
        new RegExp(`ALTER TABLE\\s+public\\.${t}\\s+ENABLE ROW LEVEL SECURITY`, 'i'),
      );
    }
  });

  it('enforces single collecting telegram draft and daily brief uniqueness constraints', () => {
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX[\s\S]*ON\s+public\.telegram_drafts\s*\(\s*creator_id\s*\)\s*WHERE\s+status\s*=\s*'collecting'/i,
    );
    expect(sql).toMatch(/UNIQUE\s*\(\s*creator_id\s*,\s*brief_date\s*\)/i);
  });

  it('allows shared public trend_notes (creator_id IS NULL) and creator-owned trend_notes in RLS select policy', () => {
    expect(sql).toMatch(/creator_id\s+IS\s+NULL\s+OR\s+creator_id\s*=\s*auth\.uid\(\)/i);
  });
});
