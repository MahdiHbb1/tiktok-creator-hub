-- 0002_billing_and_byok.sql
-- Fase 2: Midtrans Billing (Pro Monthly & Pay-per-Video) + Credit Ledger + Encrypted BYO API Keys

-- 1. creator_api_keys (encrypted BYOK secrets; service_role only, NO client RLS read/write policies)
CREATE TABLE public.creator_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('gemini', 'elevenlabs', 'fish_audio', 'openai', 'fal', 'replicate')),
  key_enc text NOT NULL,
  key_hint text NOT NULL DEFAULT '',
  preferred_model text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (creator_id, provider)
);

CREATE INDEX idx_creator_api_keys_creator ON public.creator_api_keys (creator_id);

CREATE TRIGGER trg_creator_api_keys_updated_at
  BEFORE UPDATE ON public.creator_api_keys
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.creator_api_keys ENABLE ROW LEVEL SECURITY;

-- 2. creator_wallets (1-to-1 with creators, read-only for owner via RLS)
CREATE TABLE public.creator_wallets (
  creator_id uuid PRIMARY KEY REFERENCES public.creators(id) ON DELETE CASCADE,
  plan_tier text NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro_monthly')),
  monthly_credits_remaining integer NOT NULL DEFAULT 0 CHECK (monthly_credits_remaining >= 0),
  monthly_expires_at timestamptz,
  payg_credits_remaining integer NOT NULL DEFAULT 0 CHECK (payg_credits_remaining >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_creator_wallets_updated_at
  BEFORE UPDATE ON public.creator_wallets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.creator_wallets ENABLE ROW LEVEL SECURITY;

CREATE POLICY creator_wallets_select_own ON public.creator_wallets
  FOR SELECT USING (creator_id = auth.uid());

-- 3. billing_orders (Midtrans Snap & Sandbox checkout records)
CREATE TABLE public.billing_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id text NOT NULL UNIQUE,
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  product_type text NOT NULL CHECK (product_type IN ('pro_monthly', 'pay_per_video')),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1 AND quantity <= 50),
  credits_granted integer NOT NULL CHECK (credits_granted >= 1),
  amount_idr integer NOT NULL CHECK (amount_idr > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'awaiting_verification', 'paid', 'failed', 'expired', 'cancelled')),
  payment_provider text NOT NULL DEFAULT 'midtrans' CHECK (payment_provider IN ('midtrans', 'qris_manual', 'sandbox_mock')),
  snap_token text,
  snap_redirect_url text,
  payer_note text,
  midtrans_transaction_id text,
  payment_type text,
  raw_notification jsonb,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_billing_orders_creator_created ON public.billing_orders (creator_id, created_at DESC);

CREATE TRIGGER trg_billing_orders_updated_at
  BEFORE UPDATE ON public.billing_orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.billing_orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY billing_orders_select_own ON public.billing_orders
  FOR SELECT USING (creator_id = auth.uid());

-- 4. credit_ledger (immutable idempotent credit audit trail)
CREATE TABLE public.credit_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES public.creators(id) ON DELETE CASCADE,
  delta integer NOT NULL,
  bucket text NOT NULL CHECK (bucket IN ('monthly', 'payg')),
  reason text NOT NULL,
  ref_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (creator_id, reason, ref_id)
);

CREATE INDEX idx_credit_ledger_creator_created ON public.credit_ledger (creator_id, created_at DESC);

ALTER TABLE public.credit_ledger ENABLE ROW LEVEL SECURITY;

CREATE POLICY credit_ledger_select_own ON public.credit_ledger
  FOR SELECT USING (creator_id = auth.uid());

-- 5. Atomic fulfillment RPC for Midtrans / Sandbox checkout (service_role only)
CREATE OR REPLACE FUNCTION public.fulfill_billing_order(
  p_order_id text,
  p_transaction_id text DEFAULT NULL,
  p_payment_type text DEFAULT NULL,
  p_raw jsonb DEFAULT NULL,
  p_now timestamptz DEFAULT now()
)
RETURNS TABLE (
  fulfilled boolean,
  already_paid boolean,
  creator_id uuid,
  plan_tier text,
  monthly_remaining integer,
  monthly_expires_at timestamptz,
  payg_remaining integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := COALESCE(p_now, now());
  v_order public.billing_orders%ROWTYPE;
  v_wallet public.creator_wallets%ROWTYPE;
  v_next_monthly integer;
  v_next_expires timestamptz;
  v_next_payg integer;
  v_next_tier text;
BEGIN
  IF p_order_id IS NULL OR trim(p_order_id) = '' THEN
    RAISE EXCEPTION 'p_order_id must not be empty';
  END IF;

  SELECT *
    INTO v_order
    FROM public.billing_orders bo
   WHERE bo.order_id = p_order_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Billing order not found: %', p_order_id;
  END IF;

  INSERT INTO public.creator_wallets (creator_id)
  VALUES (v_order.creator_id)
  ON CONFLICT (creator_id) DO NOTHING;

  SELECT *
    INTO v_wallet
    FROM public.creator_wallets cw
   WHERE cw.creator_id = v_order.creator_id
     FOR UPDATE;

  IF v_order.status = 'paid' THEN
    RETURN QUERY
    SELECT
      false,
      true,
      v_wallet.creator_id,
      v_wallet.plan_tier,
      v_wallet.monthly_credits_remaining,
      v_wallet.monthly_expires_at,
      v_wallet.payg_credits_remaining;
    RETURN;
  END IF;

  IF v_order.status NOT IN ('pending', 'awaiting_verification') THEN
    RAISE EXCEPTION 'Billing order % is in non-pending status: %', p_order_id, v_order.status;
  END IF;

  UPDATE public.billing_orders
     SET status = 'paid',
         midtrans_transaction_id = COALESCE(NULLIF(trim(p_transaction_id), ''), midtrans_transaction_id),
         payment_type = COALESCE(NULLIF(trim(p_payment_type), ''), payment_type),
         raw_notification = COALESCE(p_raw, raw_notification),
         paid_at = v_now
   WHERE id = v_order.id;

  IF v_order.product_type = 'pro_monthly' THEN
    v_next_tier := 'pro_monthly';
    IF v_wallet.monthly_expires_at IS NOT NULL AND v_wallet.monthly_expires_at > v_now THEN
      v_next_monthly := v_wallet.monthly_credits_remaining + v_order.credits_granted;
      v_next_expires := v_wallet.monthly_expires_at + interval '30 days';
    ELSE
      v_next_monthly := v_order.credits_granted;
      v_next_expires := v_now + interval '30 days';
    END IF;
    v_next_payg := v_wallet.payg_credits_remaining;
  ELSE
    v_next_tier := v_wallet.plan_tier;
    v_next_monthly := v_wallet.monthly_credits_remaining;
    v_next_expires := v_wallet.monthly_expires_at;
    v_next_payg := v_wallet.payg_credits_remaining + v_order.credits_granted;
  END IF;

  UPDATE public.creator_wallets
     SET plan_tier = v_next_tier,
         monthly_credits_remaining = v_next_monthly,
         monthly_expires_at = v_next_expires,
         payg_credits_remaining = v_next_payg
   WHERE creator_id = v_order.creator_id;

  INSERT INTO public.credit_ledger (creator_id, delta, bucket, reason, ref_id)
  VALUES (
    v_order.creator_id,
    v_order.credits_granted,
    CASE WHEN v_order.product_type = 'pro_monthly' THEN 'monthly' ELSE 'payg' END,
    'order_fulfill',
    v_order.order_id
  )
  ON CONFLICT (creator_id, reason, ref_id) DO NOTHING;

  RETURN QUERY
  SELECT
    true,
    false,
    v_order.creator_id,
    v_next_tier,
    v_next_monthly,
    v_next_expires,
    v_next_payg;
END;
$$;

REVOKE ALL ON FUNCTION public.fulfill_billing_order(text, text, text, jsonb, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfill_billing_order(text, text, text, jsonb, timestamptz)
  TO service_role;

-- 6. Atomic credit consumption RPC for premium AI renders (service_role only)
CREATE OR REPLACE FUNCTION public.consume_video_credit(
  p_creator_id uuid,
  p_ref_id text,
  p_now timestamptz DEFAULT now()
)
RETURNS TABLE (
  consumed boolean,
  bucket text,
  monthly_remaining integer,
  payg_remaining integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := COALESCE(p_now, now());
  v_wallet public.creator_wallets%ROWTYPE;
  v_eff_monthly integer;
  v_eff_tier text;
  v_eff_expires timestamptz;
BEGIN
  IF p_creator_id IS NULL OR p_ref_id IS NULL OR trim(p_ref_id) = '' THEN
    RAISE EXCEPTION 'p_creator_id and p_ref_id are required';
  END IF;

  INSERT INTO public.creator_wallets (creator_id)
  VALUES (p_creator_id)
  ON CONFLICT (creator_id) DO NOTHING;

  SELECT *
    INTO v_wallet
    FROM public.creator_wallets cw
   WHERE cw.creator_id = p_creator_id
     FOR UPDATE;

  IF v_wallet.monthly_expires_at IS NOT NULL AND v_wallet.monthly_expires_at <= v_now THEN
    v_eff_monthly := 0;
    v_eff_tier := 'free';
    v_eff_expires := NULL;
  ELSE
    v_eff_monthly := v_wallet.monthly_credits_remaining;
    v_eff_tier := v_wallet.plan_tier;
    v_eff_expires := v_wallet.monthly_expires_at;
  END IF;

  IF v_eff_monthly > 0 THEN
    v_eff_monthly := v_eff_monthly - 1;
    UPDATE public.creator_wallets
       SET plan_tier = v_eff_tier,
           monthly_credits_remaining = v_eff_monthly,
           monthly_expires_at = v_eff_expires
     WHERE creator_id = p_creator_id;

    INSERT INTO public.credit_ledger (creator_id, delta, bucket, reason, ref_id)
    VALUES (p_creator_id, -1, 'monthly', 'render_consume', p_ref_id)
    ON CONFLICT (creator_id, reason, ref_id) DO NOTHING;

    RETURN QUERY SELECT true, 'monthly'::text, v_eff_monthly, v_wallet.payg_credits_remaining;
    RETURN;
  END IF;

  IF v_wallet.payg_credits_remaining > 0 THEN
    UPDATE public.creator_wallets
       SET plan_tier = v_eff_tier,
           monthly_credits_remaining = v_eff_monthly,
           monthly_expires_at = v_eff_expires,
           payg_credits_remaining = v_wallet.payg_credits_remaining - 1
     WHERE creator_id = p_creator_id;

    INSERT INTO public.credit_ledger (creator_id, delta, bucket, reason, ref_id)
    VALUES (p_creator_id, -1, 'payg', 'render_consume', p_ref_id)
    ON CONFLICT (creator_id, reason, ref_id) DO NOTHING;

    RETURN QUERY SELECT true, 'payg'::text, v_eff_monthly, v_wallet.payg_credits_remaining - 1;
    RETURN;
  END IF;

  IF v_eff_monthly IS DISTINCT FROM v_wallet.monthly_credits_remaining OR v_eff_tier IS DISTINCT FROM v_wallet.plan_tier THEN
    UPDATE public.creator_wallets
       SET plan_tier = v_eff_tier,
           monthly_credits_remaining = v_eff_monthly,
           monthly_expires_at = v_eff_expires
     WHERE creator_id = p_creator_id;
  END IF;

  RETURN QUERY SELECT false, NULL::text, v_eff_monthly, v_wallet.payg_credits_remaining;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_video_credit(uuid, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_video_credit(uuid, text, timestamptz)
  TO service_role;

-- 7. Atomic idempotent credit refund RPC for failed render dispatches (service_role only)
CREATE OR REPLACE FUNCTION public.refund_video_credit(
  p_creator_id uuid,
  p_bucket text,
  p_ref_id text
)
RETURNS TABLE (
  refunded boolean,
  monthly_remaining integer,
  payg_remaining integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_wallet public.creator_wallets%ROWTYPE;
  v_inserted_id uuid;
BEGIN
  IF p_creator_id IS NULL OR p_ref_id IS NULL OR trim(p_ref_id) = '' THEN
    RAISE EXCEPTION 'p_creator_id and p_ref_id are required';
  END IF;
  IF p_bucket NOT IN ('monthly', 'payg') THEN
    RAISE EXCEPTION 'Invalid credit bucket: %', p_bucket;
  END IF;

  INSERT INTO public.creator_wallets (creator_id)
  VALUES (p_creator_id)
  ON CONFLICT (creator_id) DO NOTHING;

  SELECT *
    INTO v_wallet
    FROM public.creator_wallets cw
   WHERE cw.creator_id = p_creator_id
     FOR UPDATE;

  INSERT INTO public.credit_ledger (creator_id, delta, bucket, reason, ref_id)
  VALUES (p_creator_id, 1, p_bucket, 'render_refund', p_ref_id)
  ON CONFLICT (creator_id, reason, ref_id) DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NULL THEN
    RETURN QUERY SELECT false, v_wallet.monthly_credits_remaining, v_wallet.payg_credits_remaining;
    RETURN;
  END IF;

  IF p_bucket = 'monthly' THEN
    UPDATE public.creator_wallets
       SET monthly_credits_remaining = v_wallet.monthly_credits_remaining + 1
     WHERE creator_id = p_creator_id;
    RETURN QUERY SELECT true, v_wallet.monthly_credits_remaining + 1, v_wallet.payg_credits_remaining;
    RETURN;
  END IF;

  UPDATE public.creator_wallets
     SET payg_credits_remaining = v_wallet.payg_credits_remaining + 1
   WHERE creator_id = p_creator_id;
  RETURN QUERY SELECT true, v_wallet.monthly_credits_remaining, v_wallet.payg_credits_remaining + 1;
END;
$$;

REVOKE ALL ON FUNCTION public.refund_video_credit(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_video_credit(uuid, text, text)
  TO service_role;
