-- Local test data only. One user per role, plus "norole", as <name>@example.test.
-- The password is not a secret: it exists only in the throwaway local database.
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

INSERT INTO public.product_codes (id, product_code_data, description_data, status, verified)
VALUES
  ('10000000-0000-4000-8000-000000000001', '{"generated": "RQ00003GT"}', '{"generated": "Quemacocos de prueba"}', 'active', true),
  ('10000000-0000-4000-8000-000000000002', '{"generated": "RQ00009GT"}', '{"generated": "Producto archivado"}', 'archived', false),
  ('10000000-0000-4000-8000-000000000003', '{"generated": "RS00170GT"}', '{"generated": "Parabrisas de prueba"}', 'active', true),
  -- For the product search tests: numeric codes, leading zeros, wildcards.
  ('10000000-0000-4000-8000-000000000004', '{"generated": "000123"}', '{"generated": "Código numérico con ceros"}', 'active', false),
  ('10000000-0000-4000-8000-000000000005', '{"generated": "123"}', '{"generated": "Código numérico sin ceros"}', 'active', false),
  ('10000000-0000-4000-8000-000000000006', '{"generated": "ABC-100"}', '{"generated": "Código alfanumérico"}', 'active', false),
  ('10000000-0000-4000-8000-000000000007', '{"generated": "OLD-1"}', '{"generated": "Producto inactivo"}', 'archived', false),
  ('10000000-0000-4000-8000-000000000008', '{"generated": "PCT%1"}', '{"generated": "Código con porcentaje"}', 'active', false),
  ('10000000-0000-4000-8000-000000000009', '{"generated": "UND_1"}', '{"generated": "Código con guion bajo"}', 'active', false);

INSERT INTO public.product_stock (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por)
VALUES ('RS00170GT', 'b35', 5, 'admin@example.test', 'admin@example.test', 'admin@example.test');
