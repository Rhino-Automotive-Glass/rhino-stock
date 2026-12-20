-- SYNTHETIC stand-in for Rhino Code's public.product_codes, for customer A of
-- the Phase 1B tests only: an installation that runs Rhino Code next to Stock
-- and uses the Rhino-compatible product source. It has only the columns the
-- Stock adapter reads, with Rhino Code's types and status values; it is not
-- Rhino Code's schema or migration history, and holds no product until a
-- fixture adds one. Never load it into a real installation.
DO $$
BEGIN
  IF to_regclass('public.product_codes') IS NOT NULL THEN
    RAISE EXCEPTION 'public.product_codes already exists';
  END IF;
END $$;

CREATE TABLE public.product_codes (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  product_code_data jsonb NOT NULL,
  description_data jsonb NOT NULL,
  status text DEFAULT 'active' CHECK (status IN ('active', 'archived', 'draft')),
  verified boolean DEFAULT false NOT NULL
);
ALTER TABLE public.product_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.product_codes FROM PUBLIC, anon, authenticated, service_role;
