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

  it('blocks authenticated self-escalation on creators.role and sensitive columns', () => {
    expect(sql).toMatch(
      /CREATE POLICY\s+creators_insert_own[\s\S]*WITH CHECK\s*\([\s\S]*role\s*=\s*'creator'/i,
    );
    expect(sql).toMatch(
      /CREATE POLICY\s+creators_update_own[\s\S]*WITH CHECK\s*\([\s\S]*role\s*=\s*\(\s*SELECT\s+c\.role\s+FROM\s+public\.creators\s+c\s+WHERE\s+c\.id\s*=\s*auth\.uid\(\)\s*\)/i,
    );
    expect(sql).toMatch(
      /CREATE TRIGGER\s+trg_creators_guard_sensitive_columns[\s\S]*BEFORE INSERT OR UPDATE ON public\.creators/i,
    );
    expect(sql).toMatch(/NEW\.role\s+IS DISTINCT FROM\s+OLD\.role/i);
  });

  it('defines atomic service-role-only consume_auth_rate_limit RPC', () => {
    expect(sql).toMatch(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.consume_auth_rate_limit\s*\(\s*p_key\s+text\s*,\s*p_max_attempts\s+integer\s*,\s*p_window_ms\s+bigint\s*,\s*p_now\s+timestamptz/i,
    );
    expect(sql).toMatch(/SECURITY\s+DEFINER/i);
    expect(sql).toMatch(
      /INSERT\s+INTO\s+public\.auth_rate_limits[\s\S]*ON\s+CONFLICT\s*\(\s*key\s*\)\s*DO\s+UPDATE[\s\S]*RETURNING/i,
    );
    expect(sql).toMatch(
      /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.consume_auth_rate_limit\s*\(\s*text\s*,\s*integer\s*,\s*bigint\s*,\s*timestamptz\s*\)\s+FROM\s+PUBLIC\s*,\s*anon\s*,\s*authenticated/i,
    );
    expect(sql).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.consume_auth_rate_limit\s*\(\s*text\s*,\s*integer\s*,\s*bigint\s*,\s*timestamptz\s*\)\s+TO\s+service_role/i,
    );
  });

  it('defines atomic service-role-only redeem_invite_code and release_invite_code RPCs', () => {
    expect(sql).toMatch(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.redeem_invite_code\s*\(\s*p_code_hash\s+text\s*,\s*p_now\s+timestamptz/i,
    );
    expect(sql).toMatch(
      /UPDATE\s+public\.invite_codes[\s\S]*SET\s+uses_count\s*=\s*(?:ic\.)?uses_count\s*\+\s*1[\s\S]*(?:ic\.)?uses_count\s*<\s*(?:ic\.)?max_uses[\s\S]*RETURNING/i,
    );
    expect(sql).toMatch(
      /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.redeem_invite_code\s*\(\s*text\s*,\s*timestamptz\s*\)\s+FROM\s+PUBLIC\s*,\s*anon\s*,\s*authenticated/i,
    );
    expect(sql).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.redeem_invite_code\s*\(\s*text\s*,\s*timestamptz\s*\)\s+TO\s+service_role/i,
    );
    expect(sql).toMatch(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.release_invite_code\s*\(\s*p_code_hash\s+text\s*\)/i,
    );
  });

  it('defines atomic service-role-only append_telegram_draft RPC for concurrent draft accumulation', () => {
    expect(sql).toMatch(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.append_telegram_draft\s*\(/i,
    );
    expect(sql).toMatch(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.append_telegram_draft[\s\S]*?(?:RETURNS\s+SETOF\s+public\.telegram_drafts|#variable_conflict\s+use_column)/i,
    );
    expect(sql).not.toMatch(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.append_telegram_draft[\s\S]*?RETURNS\s+TABLE\s*\([^)]*\bstatus\s+text\b/i,
    );
    expect(sql).toMatch(
      /INSERT\s+INTO\s+public\.telegram_drafts[\s\S]*ON\s+CONFLICT\s*\(\s*creator_id\s*\)\s*WHERE\s+status\s*=\s*'collecting'\s*DO\s+UPDATE[\s\S]*RETURNING/i,
    );
    expect(sql).toMatch(
      /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.append_telegram_draft\s*\(\s*uuid\s*,\s*text\s*,\s*text\s*,\s*text\s*,\s*jsonb\s*\)\s+FROM\s+PUBLIC\s*,\s*anon\s*,\s*authenticated/i,
    );
    expect(sql).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.append_telegram_draft\s*\(\s*uuid\s*,\s*text\s*,\s*text\s*,\s*text\s*,\s*jsonb\s*\)\s+TO\s+service_role/i,
    );
  });
});
