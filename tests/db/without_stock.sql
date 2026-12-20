-- Takes Stock back out of the production copy, to where it was before this
-- repo's first migration (20261212000001), so that run.sh can apply every
-- migration in order. Only the local test database ever runs this.
--
-- Stock's own objects all have "stock" or "rack" in their names. Beyond them,
-- the migrations change only product_stock's policies, trigger and grants and
-- the Stock permissions, which go back to what the copy had before Stock
-- (rhino-product-code-description 16d7cce~1). A migration that changes some
-- other shared table must add its undo here, or run.sh stops on it.
DROP TABLE IF EXISTS private.stock_put_down_requests CASCADE;

DO $$
DECLARE o record;
BEGIN
  FOR o IN
    SELECT c.oid::regclass AS name, c.relkind
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('v', 'r') AND c.relname ~ '^stock_'
    ORDER BY c.relkind DESC
  LOOP
    EXECUTE format('DROP %s IF EXISTS %s CASCADE', CASE o.relkind WHEN 'v' THEN 'VIEW' ELSE 'TABLE' END, o.name);
  END LOOP;

  FOR o IN
    SELECT p.oid::regprocedure AS name
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'private') AND p.proname ~ '(stock|rack)'
  LOOP
    EXECUTE format('DROP FUNCTION %s CASCADE', o.name);
  END LOOP;

  FOR o IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'product_stock' LOOP
    EXECUTE format('DROP POLICY %I ON public.product_stock', o.policyname);
  END LOOP;
END $$;

CREATE POLICY "Users with a role can access stock" ON public.product_stock TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10)
  WITH CHECK ((SELECT public.current_user_hierarchy_level()) >= 10);
GRANT ALL ON TABLE public.product_stock TO authenticated;

-- Stock had view, adjust_inventory, create and delete on inventory.
DELETE FROM public.role_permissions WHERE permission_id IN (
  SELECT id FROM public.permissions
  WHERE app = 'stock' AND NOT (resource = 'inventory' AND action IN ('view', 'adjust_inventory', 'create', 'delete')));
DELETE FROM public.permissions
WHERE app = 'stock' AND NOT (resource = 'inventory' AND action IN ('view', 'adjust_inventory', 'create', 'delete'));
