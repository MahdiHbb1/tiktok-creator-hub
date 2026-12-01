-- 0001_init_schema.sql
-- TikTok Creator Hub (V1) — Multi-Tenant Postgres Schema + Row-Level Security

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. creators (1-to-1 with auth.users.id)
CREATE TABLE public.creators (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'creator' CHECK (role IN ('creator', 'admin')),
  allow_admin_assist boolean NOT NULL DEFAULT false,
  onboarding_completed boolean NOT NULL DEFAULT false,
  default_mode text NOT NULL DEFAULT 'product_promo' CHECK (default_mode IN ('product_promo', 'vlog_affiliate', 'faceless_ai')),
  default_audio_mode text NOT NULL DEFAULT 'edge_tts' CHECK (default_audio_mode IN ('silent_or_native', 'edge_tts', 'creator_voice_note')),
  telegram_user_id bigint UNIQUE,
  buffer_channel_id text,
  buffer_token_enc text,
  default_publish_mode text NOT NULL DEFAULT 'notify_me' CHECK (default_publish_mode IN ('notify_me', 'auto_publish')),
  daily_brief_time time NOT NULL DEFAULT '07:00',
  timezone text NOT NULL DEFAULT 'Asia/Jakarta',
  dna_markdown text NOT NULL DEFAULT '',
  voice_id text NOT NULL DEFAULT 'id-ID-GadisNeural',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. invite_codes (invite-only V1 registration gate)
CREATE TABLE public.invite_codes (
  code_hash text PRIMARY KEY,
  created_by uuid REFERENCES public.creators(id) ON DELETE SET NULL,
  max_uses integer NOT NULL DEFAULT 1 CHECK (max_uses > 0),
  uses_count integer NOT NULL DEFAULT 0 CHECK (uses_count >= 0),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3. telegram_pairing_codes (/link <CODE>, 10-min TTL)
CREATE TABLE public.telegram_pairing_codes (
  code_hash text PRIMARY KEY,
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 4. admin_assist_sessions (opt-in, max 30-min, non-publishing)
CREATE TABLE public.admin_assist_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  target_creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 5. audit_logs
CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  target_creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 6. creator_assets (permanent assets <= 5 MB, PRIVATE bucket)
CREATE TABLE public.creator_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  asset_type text NOT NULL CHECK (asset_type IN ('product_photo', 'character_ref', 'brand_logo', 'style_ref')),
  label text NOT NULL,
  storage_path text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 7. trend_notes (public shared when creator_id IS NULL, private when creator_id is set)
CREATE TABLE public.trend_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid REFERENCES public.creators(id) ON DELETE CASCADE,
  note_text text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days')
);

-- 8. telegram_drafts (active draft collector — max 1 collecting per creator)
CREATE TABLE public.telegram_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  status_message_id bigint,
  text_notes text[] NOT NULL DEFAULT '{}',
  reference_urls text[] NOT NULL DEFAULT '{}',
  voice_file_ids text[] NOT NULL DEFAULT '{}',
  media_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'collecting' CHECK (status IN ('collecting', 'submitted', 'discarded')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX telegram_drafts_one_collecting_per_creator
  ON public.telegram_drafts (creator_id)
  WHERE status = 'collecting';

-- 9. content_jobs
CREATE TABLE public.content_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('product_promo', 'vlog_affiliate', 'faceless_ai')),
  audio_mode text NOT NULL CHECK (audio_mode IN ('silent_or_native', 'edge_tts', 'creator_voice_note')),
  source_channel text NOT NULL DEFAULT 'pwa' CHECK (source_channel IN ('telegram', 'pwa', 'daily_brief')),
  status text NOT NULL DEFAULT 'idea_received' CHECK (status IN (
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
    'failed'
  )),
  input_text text NOT NULL DEFAULT '',
  input_reference_url text,
  selected_asset_ids uuid[] NOT NULL DEFAULT '{}',
  title text,
  hook_text text,
  voiceover_script text,
  talking_points_json jsonb,
  caption_text text,
  hashtags text[] NOT NULL DEFAULT '{}',
  sound_note text,
  product_link_note text,
  is_aigc boolean NOT NULL DEFAULT false,
  final_video_path text,
  final_video_url text,
  duration_sec numeric,
  error_message text,
  last_failed_stage text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 10. job_inputs (ephemeral inputs <= 50 MB, PRIVATE bucket, deleted 48h post-render)
CREATE TABLE public.job_inputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.content_jobs(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  input_type text NOT NULL CHECK (input_type IN ('product_clip', 'vlog_take', 'voice_note_audio', 'ref_screen_recording')),
  storage_path text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 11. job_scenes
CREATE TABLE public.job_scenes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.content_jobs(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  scene_index integer NOT NULL CHECK (scene_index >= 0),
  duration_sec numeric NOT NULL CHECK (duration_sec > 0),
  narration_text text NOT NULL DEFAULT '',
  on_screen_text text NOT NULL DEFAULT '',
  visual_type text NOT NULL CHECK (visual_type IN ('locked_product_photo', 'user_clip', 'ai_image', 'html_motion_card')),
  visual_prompt text NOT NULL DEFAULT '',
  asset_id uuid REFERENCES public.creator_assets(id) ON DELETE SET NULL,
  job_input_id uuid REFERENCES public.job_inputs(id) ON DELETE SET NULL,
  generated_media_path text,
  motion_preset text NOT NULL DEFAULT 'zoom_in' CHECK (motion_preset IN ('zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'static_card')),
  approved boolean NOT NULL DEFAULT false
);

-- 12. job_subtitles
CREATE TABLE public.job_subtitles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.content_jobs(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  segment_index integer NOT NULL CHECK (segment_index >= 0),
  start_ms integer NOT NULL CHECK (start_ms >= 0),
  end_ms integer NOT NULL CHECK (end_ms >= start_ms),
  text text NOT NULL,
  words_json jsonb NOT NULL DEFAULT '[]'::jsonb
);

-- 13. render_runs
CREATE TABLE public.render_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.content_jobs(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  runner text NOT NULL CHECK (runner IN ('github_actions', 'local_cli')),
  render_kind text NOT NULL DEFAULT 'full' CHECK (render_kind IN ('full', 'subtitle_only')),
  external_run_id text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  estimated_cost_idr integer NOT NULL DEFAULT 0,
  logs_excerpt text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 14. publish_schedules
CREATE TABLE public.publish_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.content_jobs(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('buffer', 'manual_share')),
  publish_mode text NOT NULL CHECK (publish_mode IN ('notify_me', 'auto_publish')),
  scheduled_at timestamptz NOT NULL,
  reminder_sent_at timestamptz,
  external_post_id text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'notified', 'published', 'failed')),
  response_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 15. daily_briefs
CREATE TABLE public.daily_briefs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  brief_date date NOT NULL,
  ideas_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  selected_index integer,
  created_job_id uuid REFERENCES public.content_jobs(id) ON DELETE SET NULL,
  sent_at timestamptz,
  UNIQUE (creator_id, brief_date)
);

-- 16. magic_link_nonces (15-min TTL, single-use)
CREATE TABLE public.magic_link_nonces (
  jti uuid PRIMARY KEY,
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

-- 17. auth_rate_limits (Postgres-backed serverless rate limit)
CREATE TABLE public.auth_rate_limits (
  key text PRIMARY KEY,
  attempts integer NOT NULL DEFAULT 0,
  window_start timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz
);

-- Supporting indexes
CREATE INDEX idx_creator_assets_creator ON public.creator_assets (creator_id);
CREATE INDEX idx_trend_notes_active_expires ON public.trend_notes (active, expires_at);
CREATE INDEX idx_content_jobs_creator_status ON public.content_jobs (creator_id, status);
CREATE INDEX idx_job_inputs_job_deleted ON public.job_inputs (job_id, deleted_at);
CREATE INDEX idx_job_scenes_job_order ON public.job_scenes (job_id, scene_index);
CREATE INDEX idx_job_subtitles_job_order ON public.job_subtitles (job_id, segment_index);
CREATE INDEX idx_render_runs_job ON public.render_runs (job_id);
CREATE INDEX idx_publish_schedules_due ON public.publish_schedules (status, scheduled_at);

-- updated_at trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_creators_updated_at
  BEFORE UPDATE ON public.creators
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Prevent authenticated/anon self-escalation on creators.role and direct mutation of sensitive server-managed columns
CREATE OR REPLACE FUNCTION public.guard_creators_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.role IS DISTINCT FROM 'creator' THEN
        RAISE EXCEPTION 'Forbidden: cannot set creators.role directly';
      END IF;
      IF NEW.telegram_user_id IS NOT NULL OR NEW.buffer_token_enc IS NOT NULL THEN
        RAISE EXCEPTION 'Forbidden: cannot set sensitive creator columns directly';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.role IS DISTINCT FROM OLD.role THEN
        RAISE EXCEPTION 'Forbidden: cannot modify creators.role';
      END IF;
      IF NEW.telegram_user_id IS DISTINCT FROM OLD.telegram_user_id
         OR NEW.buffer_token_enc IS DISTINCT FROM OLD.buffer_token_enc THEN
        RAISE EXCEPTION 'Forbidden: cannot modify sensitive creator columns directly';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_creators_guard_sensitive_columns
  BEFORE INSERT OR UPDATE ON public.creators
  FOR EACH ROW EXECUTE FUNCTION public.guard_creators_sensitive_columns();

CREATE TRIGGER trg_telegram_drafts_updated_at
  BEFORE UPDATE ON public.telegram_drafts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_content_jobs_updated_at
  BEFORE UPDATE ON public.content_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Enable Row-Level Security (RLS) on all creator-owned and internal tables
ALTER TABLE public.creators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invite_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_pairing_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_assist_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creator_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trend_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_inputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_scenes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_subtitles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.render_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.publish_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_briefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.magic_link_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_rate_limits ENABLE ROW LEVEL SECURITY;

-- RLS Policies: creators (id = auth.uid(), immutable role & server-managed sensitive columns for authenticated users)
CREATE POLICY creators_select_own ON public.creators
  FOR SELECT USING (id = auth.uid());
CREATE POLICY creators_insert_own ON public.creators
  FOR INSERT WITH CHECK (
    id = auth.uid()
    AND role = 'creator'
    AND telegram_user_id IS NULL
    AND buffer_token_enc IS NULL
  );
CREATE POLICY creators_update_own ON public.creators
  FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (
    id = auth.uid()
    AND role = (SELECT c.role FROM public.creators c WHERE c.id = auth.uid())
    AND telegram_user_id IS NOT DISTINCT FROM (SELECT c.telegram_user_id FROM public.creators c WHERE c.id = auth.uid())
    AND buffer_token_enc IS NOT DISTINCT FROM (SELECT c.buffer_token_enc FROM public.creators c WHERE c.id = auth.uid())
  );

-- RLS Policies: creator_assets
CREATE POLICY creator_assets_own ON public.creator_assets
  FOR ALL USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());

-- RLS Policies: trend_notes (shared public read when creator_id IS NULL, private CRUD per creator)
CREATE POLICY trend_notes_select_public_or_own ON public.trend_notes
  FOR SELECT USING (creator_id IS NULL OR creator_id = auth.uid());
CREATE POLICY trend_notes_insert_own ON public.trend_notes
  FOR INSERT WITH CHECK (creator_id = auth.uid());
CREATE POLICY trend_notes_update_own ON public.trend_notes
  FOR UPDATE USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());
CREATE POLICY trend_notes_delete_own ON public.trend_notes
  FOR DELETE USING (creator_id = auth.uid());

-- RLS Policies: telegram_drafts
CREATE POLICY telegram_drafts_own ON public.telegram_drafts
  FOR ALL USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());

-- RLS Policies: content_jobs
CREATE POLICY content_jobs_own ON public.content_jobs
  FOR ALL USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());

-- RLS Policies: job_inputs
CREATE POLICY job_inputs_own ON public.job_inputs
  FOR ALL USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());

-- RLS Policies: job_scenes
CREATE POLICY job_scenes_own ON public.job_scenes
  FOR ALL USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());

-- RLS Policies: job_subtitles
CREATE POLICY job_subtitles_own ON public.job_subtitles
  FOR ALL USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());

-- RLS Policies: render_runs
CREATE POLICY render_runs_own ON public.render_runs
  FOR ALL USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());

-- RLS Policies: publish_schedules
CREATE POLICY publish_schedules_own ON public.publish_schedules
  FOR ALL USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());

-- RLS Policies: daily_briefs
CREATE POLICY daily_briefs_own ON public.daily_briefs
  FOR ALL USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());

-- Atomic rate-limit counter + lockout RPC (service_role only)
CREATE OR REPLACE FUNCTION public.consume_auth_rate_limit(
  p_key text,
  p_max_attempts integer,
  p_window_ms bigint,
  p_now timestamptz DEFAULT now()
)
RETURNS TABLE (
  allowed boolean,
  remaining integer,
  retry_after_sec integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := COALESCE(p_now, now());
  v_window interval := p_window_ms * interval '1 millisecond';
BEGIN
  IF p_key IS NULL OR p_key = '' THEN
    RAISE EXCEPTION 'p_key must not be empty';
  END IF;
  IF p_max_attempts <= 0 OR p_window_ms <= 0 THEN
    RAISE EXCEPTION 'p_max_attempts and p_window_ms must be positive';
  END IF;

  RETURN QUERY
  INSERT INTO public.auth_rate_limits AS arl (
    key,
    attempts,
    window_start,
    locked_until
  )
  VALUES (
    p_key,
    1,
    v_now,
    NULL
  )
  ON CONFLICT (key) DO UPDATE
  SET
    attempts = CASE
      WHEN arl.locked_until IS NOT NULL AND v_now < arl.locked_until THEN arl.attempts
      WHEN v_now >= arl.window_start + v_window
        OR (arl.locked_until IS NOT NULL AND v_now >= arl.locked_until) THEN 1
      WHEN arl.attempts >= p_max_attempts THEN arl.attempts
      ELSE arl.attempts + 1
    END,
    window_start = CASE
      WHEN arl.locked_until IS NOT NULL AND v_now < arl.locked_until THEN arl.window_start
      WHEN v_now >= arl.window_start + v_window
        OR (arl.locked_until IS NOT NULL AND v_now >= arl.locked_until) THEN v_now
      ELSE arl.window_start
    END,
    locked_until = CASE
      WHEN arl.locked_until IS NOT NULL AND v_now < arl.locked_until THEN arl.locked_until
      WHEN v_now >= arl.window_start + v_window
        OR (arl.locked_until IS NOT NULL AND v_now >= arl.locked_until) THEN NULL
      WHEN arl.attempts >= p_max_attempts THEN arl.window_start + v_window
      ELSE NULL
    END
  RETURNING
    (arl.locked_until IS NULL) AS allowed,
    CASE
      WHEN arl.locked_until IS NULL THEN GREATEST(0, p_max_attempts - arl.attempts)
      ELSE 0
    END AS remaining,
    CASE
      WHEN arl.locked_until IS NOT NULL
        THEN GREATEST(1, CEIL(EXTRACT(EPOCH FROM (arl.locked_until - v_now)))::integer)
      ELSE NULL
    END AS retry_after_sec;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_auth_rate_limit(text, integer, bigint, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_auth_rate_limit(text, integer, bigint, timestamptz)
  TO service_role;

-- Atomic invite-code redemption & rollback helpers (service_role only)
CREATE OR REPLACE FUNCTION public.redeem_invite_code(
  p_code_hash text,
  p_now timestamptz DEFAULT now()
)
RETURNS TABLE (
  code_hash text,
  max_uses integer,
  uses_count integer,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := COALESCE(p_now, now());
BEGIN
  IF p_code_hash IS NULL OR p_code_hash = '' THEN
    RAISE EXCEPTION 'p_code_hash must not be empty';
  END IF;

  RETURN QUERY
  UPDATE public.invite_codes AS ic
  SET uses_count = ic.uses_count + 1
  WHERE ic.code_hash = p_code_hash
    AND ic.uses_count < ic.max_uses
    AND ic.expires_at > v_now
  RETURNING ic.code_hash, ic.max_uses, ic.uses_count, ic.expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_invite_code(text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_invite_code(text, timestamptz)
  TO service_role;

CREATE OR REPLACE FUNCTION public.release_invite_code(
  p_code_hash text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_code_hash IS NULL OR p_code_hash = '' THEN
    RETURN;
  END IF;

  UPDATE public.invite_codes
  SET uses_count = GREATEST(0, uses_count - 1)
  WHERE code_hash = p_code_hash
    AND uses_count > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.release_invite_code(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_invite_code(text)
  TO service_role;

-- Atomic Telegram active draft accumulator (service_role only)
CREATE OR REPLACE FUNCTION public.append_telegram_draft(
  p_creator_id uuid,
  p_text_note text DEFAULT NULL,
  p_reference_url text DEFAULT NULL,
  p_voice_file_id text DEFAULT NULL,
  p_media_item jsonb DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  creator_id uuid,
  status_message_id bigint,
  text_notes text[],
  reference_urls text[],
  voice_file_ids text[],
  media_items jsonb,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_creator_id IS NULL THEN
    RAISE EXCEPTION 'p_creator_id must not be null';
  END IF;

  RETURN QUERY
  INSERT INTO public.telegram_drafts AS td (
    creator_id,
    text_notes,
    reference_urls,
    voice_file_ids,
    media_items,
    status
  )
  VALUES (
    p_creator_id,
    CASE WHEN p_text_note IS NOT NULL AND p_text_note <> '' THEN ARRAY[p_text_note] ELSE '{}'::text[] END,
    CASE WHEN p_reference_url IS NOT NULL AND p_reference_url <> '' THEN ARRAY[p_reference_url] ELSE '{}'::text[] END,
    CASE WHEN p_voice_file_id IS NOT NULL AND p_voice_file_id <> '' THEN ARRAY[p_voice_file_id] ELSE '{}'::text[] END,
    CASE WHEN p_media_item IS NOT NULL THEN jsonb_build_array(p_media_item) ELSE '[]'::jsonb END,
    'collecting'
  )
  ON CONFLICT (creator_id) WHERE status = 'collecting' DO UPDATE
  SET
    text_notes = CASE
      WHEN p_text_note IS NOT NULL AND p_text_note <> ''
        THEN td.text_notes || ARRAY[p_text_note]
      ELSE td.text_notes
    END,
    reference_urls = CASE
      WHEN p_reference_url IS NOT NULL AND p_reference_url <> '' AND NOT (p_reference_url = ANY(td.reference_urls))
        THEN td.reference_urls || ARRAY[p_reference_url]
      ELSE td.reference_urls
    END,
    voice_file_ids = CASE
      WHEN p_voice_file_id IS NOT NULL AND p_voice_file_id <> '' AND NOT (p_voice_file_id = ANY(td.voice_file_ids))
        THEN td.voice_file_ids || ARRAY[p_voice_file_id]
      ELSE td.voice_file_ids
    END,
    media_items = CASE
      WHEN p_media_item IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(td.media_items) AS elem
        WHERE elem->>'fileId' = p_media_item->>'fileId'
      )
        THEN td.media_items || jsonb_build_array(p_media_item)
      ELSE td.media_items
    END,
    updated_at = now()
  RETURNING
    td.id,
    td.creator_id,
    td.status_message_id,
    td.text_notes,
    td.reference_urls,
    td.voice_file_ids,
    td.media_items,
    td.status;
END;
$$;

REVOKE ALL ON FUNCTION public.append_telegram_draft(uuid, text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_telegram_draft(uuid, text, text, text, jsonb)
  TO service_role;
