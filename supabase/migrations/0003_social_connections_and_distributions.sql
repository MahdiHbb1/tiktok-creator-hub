-- 0003_social_connections_and_distributions.sql
-- Fase B: 5-Platform 1-Click OAuth (TikTok, Instagram, Facebook, Threads, X) & Auto-Publish Tracking

-- 1. social_connections (encrypted OAuth tokens; service_role only, NO client RLS read/write policies)
CREATE TABLE public.social_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('tiktok', 'instagram', 'facebook', 'threads', 'x')),
  platform_user_id text NOT NULL,
  platform_username text,
  platform_display_name text,
  page_id text,
  scopes text[] NOT NULL DEFAULT '{}',
  access_token_enc text NOT NULL,
  refresh_token_enc text,
  token_expires_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (creator_id, platform)
);

CREATE INDEX idx_social_connections_creator ON public.social_connections (creator_id);

CREATE TRIGGER trg_social_connections_updated_at
  BEFORE UPDATE ON public.social_connections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.social_connections ENABLE ROW LEVEL SECURITY;

-- 2. job_distributions (per-job, per-platform publish state; read-only for owner via RLS)
CREATE TABLE public.job_distributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.content_jobs(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('tiktok', 'instagram', 'facebook', 'threads', 'x')),
  media_kind text NOT NULL DEFAULT 'video' CHECK (media_kind IN ('video', 'carousel')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'publishing', 'published', 'failed')),
  external_post_id text,
  external_post_url text,
  caption_used text,
  error_message text,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, platform)
);

CREATE INDEX idx_job_distributions_creator_created ON public.job_distributions (creator_id, created_at DESC);
CREATE INDEX idx_job_distributions_job ON public.job_distributions (job_id);

CREATE TRIGGER trg_job_distributions_updated_at
  BEFORE UPDATE ON public.job_distributions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.job_distributions ENABLE ROW LEVEL SECURITY;

CREATE POLICY job_distributions_select_own ON public.job_distributions
  FOR SELECT USING (creator_id = auth.uid());
