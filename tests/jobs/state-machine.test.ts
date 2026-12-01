import { describe, it, expect } from 'vitest';
import {
  assertValidJobTransition,
  buildFailurePatch,
  canTransitionJob,
  InvalidJobTransitionError,
  JOB_STATUSES,
  resolveRetryTargetStatus,
} from '@/lib/jobs/state-machine';

describe('job state machine', () => {
  it('defines the exact 12 statuses from Spec 6.3', () => {
    expect(JOB_STATUSES).toEqual([
      'idea_received',
      'awaiting_script_approval',
      'script_ready',
      'awaiting_footage',
      'generating_visuals',
      'awaiting_visual_approval',
      'rendering_video',
      'awaiting_video_approval',
      'scheduled',
      'published',
      'archived',
      'failed',
    ]);
  });

  it('allows vlog_affiliate to branch from awaiting_script_approval to script_ready or awaiting_footage', () => {
    expect(() =>
      assertValidJobTransition(
        'awaiting_script_approval',
        'script_ready',
        'vlog_affiliate',
      ),
    ).not.toThrow();
    expect(() =>
      assertValidJobTransition(
        'awaiting_script_approval',
        'awaiting_footage',
        'vlog_affiliate',
      ),
    ).not.toThrow();
    expect(() =>
      assertValidJobTransition(
        'awaiting_footage',
        'rendering_video',
        'vlog_affiliate',
      ),
    ).not.toThrow();
    expect(() =>
      assertValidJobTransition(
        'script_ready',
        'published',
        'vlog_affiliate',
      ),
    ).not.toThrow();
    expect(() =>
      assertValidJobTransition(
        'script_ready',
        'archived',
        'vlog_affiliate',
      ),
    ).not.toThrow();
  });

  it('rejects skipping Gate 1 directly to scheduled and rejects script_ready for faceless_ai & product_promo', () => {
    expect(() =>
      assertValidJobTransition('idea_received', 'scheduled', 'product_promo'),
    ).toThrow(InvalidJobTransitionError);
    expect(() =>
      assertValidJobTransition(
        'awaiting_script_approval',
        'script_ready',
        'faceless_ai',
      ),
    ).toThrow(InvalidJobTransitionError);
    expect(() =>
      assertValidJobTransition(
        'awaiting_script_approval',
        'awaiting_footage',
        'product_promo',
      ),
    ).toThrow(InvalidJobTransitionError);
    expect(() =>
      assertValidJobTransition(
        'awaiting_script_approval',
        'generating_visuals',
        'vlog_affiliate',
      ),
    ).toThrow(InvalidJobTransitionError);
  });

  it('supports full product_promo & faceless_ai pipeline including subtitle_only re-render and scene regeneration', () => {
    for (const mode of ['product_promo', 'faceless_ai'] as const) {
      expect(canTransitionJob('idea_received', 'awaiting_script_approval', mode)).toBe(true);
      expect(canTransitionJob('awaiting_script_approval', 'generating_visuals', mode)).toBe(true);
      expect(canTransitionJob('generating_visuals', 'awaiting_visual_approval', mode)).toBe(true);
      expect(canTransitionJob('awaiting_visual_approval', 'generating_visuals', mode)).toBe(true);
      expect(canTransitionJob('awaiting_visual_approval', 'rendering_video', mode)).toBe(true);
      expect(canTransitionJob('rendering_video', 'awaiting_video_approval', mode)).toBe(true);
      expect(canTransitionJob('awaiting_video_approval', 'rendering_video', mode)).toBe(true);
      expect(canTransitionJob('awaiting_video_approval', 'scheduled', mode)).toBe(true);
      expect(canTransitionJob('scheduled', 'published', mode)).toBe(true);
      expect(canTransitionJob('published', 'archived', mode)).toBe(true);
      expect(canTransitionJob('archived', 'idea_received', mode)).toBe(false);
    }
  });

  it('handles failure recording and resumes failed jobs cleanly from last_failed_stage', () => {
    const failurePatch = buildFailurePatch(
      'rendering_video',
      'faceless_ai',
      'FFmpeg exit 1',
    );
    expect(failurePatch).toEqual({
      status: 'failed',
      last_failed_stage: 'rendering_video',
      error_message: 'FFmpeg exit 1',
    });

    expect(
      resolveRetryTargetStatus('failed', 'faceless_ai', 'rendering_video', true),
    ).toBe('rendering_video');
    expect(
      resolveRetryTargetStatus('failed', 'vlog_affiliate', 'awaiting_footage', true),
    ).toBe('awaiting_footage');

    expect(() =>
      resolveRetryTargetStatus('rendering_video', 'faceless_ai', 'rendering_video'),
    ).toThrow(InvalidJobTransitionError);
    expect(() =>
      resolveRetryTargetStatus('failed', 'faceless_ai', 'script_ready'),
    ).toThrow(InvalidJobTransitionError);
  });
});
