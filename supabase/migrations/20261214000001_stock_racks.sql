-- Racks and the areas they are in. NOT APPLIED in production yet: run it by hand
-- in the Supabase SQL editor, right before the app version with the Racks page.
--
-- Until now a rack was any word typed while scanning. From here on a piece can
-- only be in a rack from the list, and the database itself keeps that true:
-- stock_pieces.ubicacion references the name of the rack. Changing the name
-- carries its pieces along, and a rack that has pieces cannot be deleted.
--
--   permission          who                  allows
--   stock.manage.racks  super_admin, admin   add, change and delete areas and racks

BEGIN;

CREATE TABLE public.stock_areas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 40),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE TABLE public.stock_racks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- What is written on the rack, so no two share it, whatever their area.
  name text NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 40),
  area_id bigint NOT NULL REFERENCES public.stock_areas (id),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE INDEX stock_racks_area_idx ON public.stock_racks (area_id);

-- "a  14" -> "A 14", the same as scan_stock_piece_in(), and who changed it.
CREATE FUNCTION private.sign_stock_place() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.name := upper(btrim(regexp_replace(NEW.name, '\s+', ' ', 'g')));
  NEW.updated_by := coalesce(auth.jwt() ->> 'email', 'Rhino Stock');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER sign_stock_area BEFORE INSERT OR UPDATE ON public.stock_areas
  FOR EACH ROW EXECUTE FUNCTION private.sign_stock_place();
CREATE TRIGGER sign_stock_rack BEFORE INSERT OR UPDATE ON public.stock_racks
  FOR EACH ROW EXECUTE FUNCTION private.sign_stock_place();

-- The manual count types its racks by hand, so no key can carry the new name
-- there. SECURITY DEFINER: it is the same glass in the same place, not a new
-- count, so who counted it does not change.
CREATE FUNCTION private.rename_counted_rack() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.product_stock SET ubicacion = NEW.name
  WHERE upper(btrim(regexp_replace(ubicacion, '\s+', ' ', 'g'))) = OLD.name;
  RETURN NULL;
END;
$$;

CREATE TRIGGER rename_counted_rack AFTER UPDATE ON public.stock_racks
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION private.rename_counted_rack();

REVOKE ALL ON FUNCTION private.sign_stock_place(), private.rename_counted_rack()
  FROM PUBLIC, anon, authenticated, service_role;

-- The racks in use today, in areas named after their first letters: A12 -> A.
WITH in_use AS (
  SELECT ubicacion AS name FROM public.stock_pieces WHERE ubicacion IS NOT NULL
  UNION
  SELECT upper(btrim(regexp_replace(ubicacion, '\s+', ' ', 'g'))) FROM public.product_stock
), racks AS (
  SELECT name, coalesce(substring(name FROM '^[[:alpha:]]+'), 'SIN ÁREA') AS area
  FROM in_use
  WHERE length(name) BETWEEN 1 AND 40
), areas AS (
  INSERT INTO public.stock_areas (name)
  SELECT DISTINCT area FROM racks ORDER BY area
  RETURNING id, name
)
INSERT INTO public.stock_racks (name, area_id)
SELECT racks.name, areas.id FROM racks JOIN areas ON areas.name = racks.area ORDER BY racks.name;

CREATE INDEX stock_pieces_rack_idx ON public.stock_pieces (ubicacion);
ALTER TABLE public.stock_pieces
  ADD CONSTRAINT stock_pieces_rack_fkey FOREIGN KEY (ubicacion)
  REFERENCES public.stock_racks (name) ON UPDATE CASCADE;

ALTER TABLE public.stock_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_racks ENABLE ROW LEVEL SECURITY;

-- Scanning needs the list, also for a person who has the permission but no role.
CREATE POLICY "Users with a role or who scan can view areas"
  ON public.stock_areas FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10
    OR (SELECT public.user_has_permission('stock', 'scan', 'inventory')));

CREATE POLICY "Users with a role or who scan can view racks"
  ON public.stock_racks FOR SELECT TO authenticated
  USING ((SELECT public.current_user_hierarchy_level()) >= 10
    OR (SELECT public.user_has_permission('stock', 'scan', 'inventory')));

CREATE POLICY "Rack permission can change areas"
  ON public.stock_areas FOR ALL TO authenticated
  USING ((SELECT public.user_has_permission('stock', 'manage', 'racks')))
  WITH CHECK ((SELECT public.user_has_permission('stock', 'manage', 'racks')));

CREATE POLICY "Rack permission can change racks"
  ON public.stock_racks FOR ALL TO authenticated
  USING ((SELECT public.user_has_permission('stock', 'manage', 'racks')))
  WITH CHECK ((SELECT public.user_has_permission('stock', 'manage', 'racks')));

-- Only these columns: the trigger above writes who and when.
REVOKE ALL ON public.stock_areas, public.stock_racks FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE, INSERT (name), UPDATE (name) ON public.stock_areas TO authenticated;
GRANT SELECT, DELETE, INSERT (name, area_id), UPDATE (name, area_id) ON public.stock_racks TO authenticated;
REVOKE ALL ON SEQUENCE public.stock_areas_id_seq, public.stock_racks_id_seq FROM PUBLIC, anon, authenticated;

-- Permissions live in the tables Rhino Access owns.
INSERT INTO public.permissions (app, action, resource, display_name, description)
VALUES ('stock', 'manage', 'racks', 'Manage Racks', 'Add, change and delete warehouse areas and racks')
ON CONFLICT (app, action, resource) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
JOIN public.permissions p ON p.app = 'stock' AND p.action = 'manage' AND p.resource = 'racks'
WHERE r.name IN ('super_admin', 'admin')
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Abort, and undo everything above, if the grants are not exactly those.
DO $$
DECLARE
  v_grants text;
BEGIN
  SELECT string_agg(r.name, ' ' ORDER BY r.name COLLATE "C")
  INTO v_grants
  FROM public.role_permissions rp
  JOIN public.roles r ON r.id = rp.role_id
  JOIN public.permissions p ON p.id = rp.permission_id
  WHERE p.app = 'stock' AND p.action = 'manage' AND p.resource = 'racks';

  IF v_grants IS DISTINCT FROM 'admin super_admin' THEN
    RAISE EXCEPTION 'Unexpected rack grants: %', v_grants;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Rollback. Pieces keep their rack; the areas are lost. Go back to the previous
-- app version first:
-- BEGIN;
-- ALTER TABLE public.stock_pieces DROP CONSTRAINT stock_pieces_rack_fkey;
-- DROP INDEX public.stock_pieces_rack_idx;
-- DROP TABLE public.stock_racks;
-- DROP TABLE public.stock_areas;
-- DROP FUNCTION private.rename_counted_rack();
-- DROP FUNCTION private.sign_stock_place();
-- DELETE FROM public.permissions WHERE app = 'stock' AND action = 'manage' AND resource = 'racks';
-- COMMIT;
