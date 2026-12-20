-- OPTIONAL development and test fixture (npm run db:seed:test). Never part of
-- a customer installation. Loads the same starting state as the Rhino test
-- database (tests/db/seed.sql after the racks migration), so the existing
-- database, API and browser suites run unchanged on a module installation:
--   * one Auth user per role, plus "norole", as <name>@example.test, with
--     the local-only password of tests/db/seed.sql and the same fixed ids
--   * products RQ00003GT, RQ00009GT (inactive/archived), RS00170GT, plus the
--     codes the product search tests use (numeric, leading zeros, wildcards)
--   * areas A and B with racks A14, "A 14", B35, "B 35"
--   * one manual count row (RS00170GT in b35)
-- Products go to the configured product source: public.stock_products
-- (standalone) or the synthetic public.product_codes (rhino).
DO $$
BEGIN
  IF (SELECT count(*) FROM public.stock_pieces) > 0 OR (SELECT count(*) FROM public.stock_racks) > 0 THEN
    RAISE EXCEPTION 'The fixture loads only into an installation without inventory';
  END IF;
END $$;

DO $$
DECLARE
  names constant text[] := ARRAY['super_admin', 'admin', 'editor', 'quality_assurance', 'approver', 'viewer', 'norole'];
  uid uuid;
BEGIN
  DELETE FROM auth.users WHERE email LIKE '%@example.test';
  FOR i IN 1 .. cardinality(names) LOOP
    uid := ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid;
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) VALUES (
      '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
      names[i] || '@example.test', extensions.crypt('local-only-pw', extensions.gen_salt('bf')),
      now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
    );
    INSERT INTO auth.identities (
      id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), uid, uid::text, 'email',
      jsonb_build_object('sub', uid::text, 'email', names[i] || '@example.test', 'email_verified', true),
      now(), now(), now()
    );
    INSERT INTO public.user_roles (user_id, role_id)
    SELECT uid, r.id FROM public.roles r WHERE r.name = names[i];
  END LOOP;
END $$;

DO $$
DECLARE
  p record;
  v_source constant text := (SELECT product_source FROM private.stock_module_state);
BEGIN
  FOR p IN
    SELECT * FROM (VALUES
      ('10000000-0000-4000-8000-000000000001'::uuid, 'RQ00003GT', 'Quemacocos de prueba', true, NULL),
      ('10000000-0000-4000-8000-000000000002'::uuid, 'RQ00009GT', 'Producto archivado', false, NULL),
      ('10000000-0000-4000-8000-000000000003'::uuid, 'RS00170GT', 'Parabrisas de prueba', true, NULL),
      ('10000000-0000-4000-8000-000000000004'::uuid, '000123', 'Código numérico con ceros', true, '7501234567890'),
      ('10000000-0000-4000-8000-000000000005'::uuid, '123', 'Código numérico sin ceros', true, NULL),
      ('10000000-0000-4000-8000-000000000006'::uuid, 'ABC-100', 'Código alfanumérico', true, NULL),
      ('10000000-0000-4000-8000-000000000007'::uuid, 'OLD-1', 'Producto inactivo', false, NULL),
      ('10000000-0000-4000-8000-000000000008'::uuid, 'PCT%1', 'Código con porcentaje', true, NULL),
      ('10000000-0000-4000-8000-000000000009'::uuid, 'UND_1', 'Código con guion bajo', true, NULL)
    ) AS products(id, sku, name, active, barcode)
  LOOP
    IF v_source = 'standalone' THEN
      PERFORM private.stock_put_product(p.sku, p.name, p.active, p.barcode,
        jsonb_build_object('verified', p.id IN ('10000000-0000-4000-8000-000000000001',
                                                '10000000-0000-4000-8000-000000000003')), p.id);
    ELSE
      EXECUTE 'INSERT INTO public.product_codes (id, product_code_data, description_data, status, verified)
               VALUES ($1, jsonb_build_object(''generated'', $2), jsonb_build_object(''generated'', $3), $4, $5)'
      USING p.id, p.sku, p.name, CASE WHEN p.active THEN 'active' ELSE 'archived' END,
        p.id IN ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003');
    END IF;
  END LOOP;
END $$;

INSERT INTO public.stock_areas (name) VALUES ('A'), ('B');
INSERT INTO public.stock_racks (name, area_id)
SELECT rack, id FROM public.stock_areas, unnest(ARRAY[name || '14', name || ' 14', name || '35', name || ' 35']) rack
WHERE rack IN ('A14', 'A 14', 'B35', 'B 35');

INSERT INTO public.product_stock (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por)
VALUES ('RS00170GT', 'b35', 5, 'admin@example.test', 'admin@example.test', 'admin@example.test');
