import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync('supabase/migrations/0002_billing_and_byok.sql', 'utf8');

describe('0002_billing_and_byok.sql', () => {
  const requiredTables = [
    'creator_api_keys',
    'creator_wallets',
    'billing_orders',
    'credit_ledger',
  ];

  it('creates all Fase 2 tables and enables Row-Level Security on each', () => {
    for (const table of requiredTables) {
      expect(sql).toMatch(
        new RegExp(`CREATE TABLE\\s+(?:IF NOT EXISTS\\s+)?public\\.${table}\\b`, 'i'),
      );
      expect(sql).toMatch(
        new RegExp(`ALTER TABLE\\s+public\\.${table}\\s+ENABLE ROW LEVEL SECURITY`, 'i'),
      );
    }
  });

  it('keeps creator_api_keys inaccessible to authenticated/anon client policies', () => {
    expect(sql).not.toMatch(/CREATE POLICY[\s\S]*ON\s+public\.creator_api_keys/i);
  });

  it('allows owner-only SELECT on creator_wallets, billing_orders, and credit_ledger', () => {
    expect(sql).toMatch(
      /CREATE POLICY\s+creator_wallets_select_own\s+ON\s+public\.creator_wallets\s+FOR SELECT USING\s*\(\s*creator_id\s*=\s*auth\.uid\(\)\s*\)/i,
    );
    expect(sql).toMatch(
      /CREATE POLICY\s+billing_orders_select_own\s+ON\s+public\.billing_orders\s+FOR SELECT USING\s*\(\s*creator_id\s*=\s*auth\.uid\(\)\s*\)/i,
    );
    expect(sql).toMatch(
      /CREATE POLICY\s+credit_ledger_select_own\s+ON\s+public\.credit_ledger\s+FOR SELECT USING\s*\(\s*creator_id\s*=\s*auth\.uid\(\)\s*\)/i,
    );
  });

  it('supports qris_manual and awaiting_verification in billing_orders and fulfill_billing_order', () => {
    expect(sql).toMatch(/'qris_manual'/i);
    expect(sql).toMatch(/'awaiting_verification'/i);
  });

  it('defines atomic service_role-only fulfill_billing_order, consume_video_credit, and refund_video_credit RPCs', () => {
    expect(sql).toMatch(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.fulfill_billing_order\s*\(/i,
    );
    expect(sql).toMatch(
      /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.fulfill_billing_order[\s\S]*FROM\s+PUBLIC\s*,\s*anon\s*,\s*authenticated/i,
    );
    expect(sql).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fulfill_billing_order[\s\S]*TO\s+service_role/i,
    );

    expect(sql).toMatch(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.consume_video_credit\s*\(/i,
    );
    expect(sql).toMatch(
      /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.consume_video_credit[\s\S]*FROM\s+PUBLIC\s*,\s*anon\s*,\s*authenticated/i,
    );
    expect(sql).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.consume_video_credit[\s\S]*TO\s+service_role/i,
    );

    expect(sql).toMatch(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.refund_video_credit\s*\(/i,
    );
    expect(sql).toMatch(
      /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.refund_video_credit[\s\S]*FROM\s+PUBLIC\s*,\s*anon\s*,\s*authenticated/i,
    );
    expect(sql).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.refund_video_credit[\s\S]*TO\s+service_role/i,
    );
  });
});
