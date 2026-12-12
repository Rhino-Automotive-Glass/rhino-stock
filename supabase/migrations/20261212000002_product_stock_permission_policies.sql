-- STEP 2 of 2. Applied in production by hand on 2026-12-12, after
-- 20261212000001 and after the app version that checks permissions went live.
-- An older app version against these policies shows raw database errors and
-- reports a refused delete as successful.
--
-- Replaces the single FOR ALL policy, which let any role write, with one policy
-- per command:
--   SELECT  any role (hierarchy level >= 10), unchanged
--   INSERT  stock.create.inventory
--   UPDATE  stock.adjust_inventory.inventory or stock.approve.inventory
--   DELETE  stock.delete.inventory
--
-- Row level security cannot see which column changed, so a trigger adds:
--   * confirming needs approve; every other edit needs adjust_inventory
--   * once a row is confirmed, editing it needs approve as well
--   * the *_por columns only accept the caller's own email, and changing a
--     label, location or count records the caller as its author

BEGIN;

DO $$
BEGIN
  IF (SELECT count(*) FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'product_stock') <> 1
     OR NOT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'product_stock'
         AND policyname = 'Users with a role can access stock' AND cmd = 'ALL') THEN
    RAISE EXCEPTION 'product_stock policies differ from the recorded state; review them first';
  END IF;

  IF (SELECT count(*)
      FROM public.role_permissions rp
      JOIN public.roles r ON r.id = rp.role_id
      JOIN public.permissions p ON p.id = rp.permission_id
      WHERE r.name = 'super_admin' AND p.app = 'stock' AND p.resource = 'inventory'
        AND p.action IN ('create', 'adjust_inventory', 'approve', 'delete')) <> 4 THEN
    RAISE EXCEPTION 'Stock permissions are missing; run 20261212000001 first';
  END IF;
END $$;

DROP POLICY "Users with a role can access stock" ON public.product_stock;

CREATE POLICY "Users with a role can view stock"
  ON public.product_stock
  FOR SELECT
  TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10);

CREATE POLICY "Stock create permission can insert"
  ON public.product_stock
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT public.user_has_permission('stock', 'create', 'inventory')));

CREATE POLICY "Stock adjust or approve permission can update"
  ON public.product_stock
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.user_has_permission('stock', 'adjust_inventory', 'inventory'))
    OR (SELECT public.user_has_permission('stock', 'approve', 'inventory'))
  )
  WITH CHECK (
    (SELECT public.user_has_permission('stock', 'adjust_inventory', 'inventory'))
    OR (SELECT public.user_has_permission('stock', 'approve', 'inventory'))
  );

CREATE POLICY "Stock delete permission can delete"
  ON public.product_stock
  FOR DELETE
  TO authenticated
  USING ((SELECT public.user_has_permission('stock', 'delete', 'inventory')));

CREATE FUNCTION public.enforce_product_stock_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  -- From the signed token, not from user-editable metadata.
  caller_email constant text := auth.jwt() ->> 'email';
BEGIN
  -- The SQL editor and service_role are not app users.
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.unidades_2 IS NOT NULL
       OR NEW.contado_por_2 IS NOT NULL
       OR NEW.confirmado_por IS NOT NULL THEN
      RAISE EXCEPTION 'New stock rows cannot include a second count or a confirmation'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.etiquetado_por IS DISTINCT FROM caller_email
       OR NEW.ubicado_por IS DISTINCT FROM caller_email
       OR NEW.contado_por IS DISTINCT FROM caller_email THEN
      RAISE EXCEPTION 'Stock rows must be registered under your own email'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.confirmado_por IS DISTINCT FROM OLD.confirmado_por THEN
    IF NOT public.user_has_permission('stock', 'approve', 'inventory') THEN
      RAISE EXCEPTION 'Confirming stock requires the approve permission'
        USING ERRCODE = '42501';
    END IF;
    -- NULL removes the confirmation.
    IF NEW.confirmado_por IS NOT NULL
       AND NEW.confirmado_por IS DISTINCT FROM caller_email THEN
      RAISE EXCEPTION 'Stock can only be confirmed under your own email'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF (to_jsonb(NEW) - 'confirmado_por' - 'updated_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'confirmado_por' - 'updated_at') THEN
    IF NOT public.user_has_permission('stock', 'adjust_inventory', 'inventory') THEN
      RAISE EXCEPTION 'Editing stock requires the adjust_inventory permission'
        USING ERRCODE = '42501';
    END IF;
    IF OLD.confirmado_por IS NOT NULL
       AND NOT public.user_has_permission('stock', 'approve', 'inventory') THEN
      RAISE EXCEPTION 'Editing confirmed stock requires the approve permission'
        USING ERRCODE = '42501';
    END IF;
    IF ((NEW.etiquetado, NEW.etiquetado_por) IS DISTINCT FROM (OLD.etiquetado, OLD.etiquetado_por)
        AND NEW.etiquetado_por IS DISTINCT FROM caller_email)
       OR ((NEW.ubicacion, NEW.ubicado_por) IS DISTINCT FROM (OLD.ubicacion, OLD.ubicado_por)
        AND NEW.ubicado_por IS DISTINCT FROM caller_email)
       OR ((NEW.unidades, NEW.contado_por) IS DISTINCT FROM (OLD.unidades, OLD.contado_por)
        AND NEW.contado_por IS DISTINCT FROM caller_email)
       OR ((NEW.unidades_2, NEW.contado_por_2) IS DISTINCT FROM (OLD.unidades_2, OLD.contado_por_2)
        AND NEW.contado_por_2 IS DISTINCT FROM caller_email) THEN
      RAISE EXCEPTION 'Stock changes must be recorded under your own email'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_product_stock_permissions()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER enforce_product_stock_permissions
  BEFORE INSERT OR UPDATE ON public.product_stock
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_product_stock_permissions();

-- Row level security does not cover TRUNCATE, and the app never needs it.
REVOKE TRUNCATE ON public.product_stock FROM authenticated;

COMMIT;

-- Check afterwards: four policies, none of them ALL.
-- SELECT policyname, cmd, qual, with_check FROM pg_policies
-- WHERE schemaname = 'public' AND tablename = 'product_stock' ORDER BY cmd;

-- Rollback:
-- BEGIN;
-- DROP TRIGGER enforce_product_stock_permissions ON public.product_stock;
-- DROP FUNCTION public.enforce_product_stock_permissions();
-- DROP POLICY "Users with a role can view stock" ON public.product_stock;
-- DROP POLICY "Stock create permission can insert" ON public.product_stock;
-- DROP POLICY "Stock adjust or approve permission can update" ON public.product_stock;
-- DROP POLICY "Stock delete permission can delete" ON public.product_stock;
-- CREATE POLICY "Users with a role can access stock"
--   ON public.product_stock
--   FOR ALL
--   TO authenticated
--   USING ((SELECT public.current_user_hierarchy_level()) >= 10)
--   WITH CHECK ((SELECT public.current_user_hierarchy_level()) >= 10);
-- COMMIT;
