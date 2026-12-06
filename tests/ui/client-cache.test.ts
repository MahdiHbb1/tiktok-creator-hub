import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  enableClientCacheForTests,
  getCachedJson,
  invalidateClientCache,
  setCachedJson,
} from '@/lib/ui/client-cache';
import { notifyAssistStateChanged } from '@/lib/ui/creator-labels';

afterEach(() => {
  enableClientCacheForTests(false);
  vi.useRealTimers();
});

describe('client-cache', () => {
  it('stays isolated/bypassed in Vitest unless explicitly enabled', () => {
    setCachedJson('/api/jobs?limit=25', { jobs: [{ id: 'j1' }] });
    expect(getCachedJson('/api/jobs?limit=25')).toBeNull();
  });

  it('stores, expires by TTL, invalidates by prefix, and clears completely on notifyAssistStateChanged', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T10:00:00.000Z'));
    enableClientCacheForTests(true);

    setCachedJson('/api/creator/profile', { profile: { display_name: 'A' } });
    setCachedJson('/api/jobs?limit=25', { jobs: [{ id: 'j1' }] });
    setCachedJson('/api/trends', { trends: [] });

    expect(
      getCachedJson<{ profile: { display_name: string } }>('/api/creator/profile'),
    ).toEqual({ profile: { display_name: 'A' } });

    invalidateClientCache('/api/jobs');
    expect(getCachedJson('/api/jobs?limit=25')).toBeNull();
    expect(getCachedJson('/api/trends')).toEqual({ trends: [] });

    vi.advanceTimersByTime(31_000);
    expect(getCachedJson('/api/trends', 30_000)).toBeNull();
    expect(getCachedJson('/api/creator/profile', 60_000)).not.toBeNull();

    notifyAssistStateChanged();
    expect(getCachedJson('/api/creator/profile', 60_000)).toBeNull();
  });
});
