-- Stock module: catalog fingerprint. Read-only; one sorted line per fact.
--
-- psql -X -qAt -v scope=stock -f supabase/module/checks/catalog.sql
--   scope=stock  Stock-owned objects only (tables and views named stock_* or
--                product_stock, private.stock_*, functions named *stock* or
--                *rack*): used to prove that the standalone baseline equals the
--                Rhino migration history (tests/standalone/equivalence.sh) and
--                to detect schema drift on an installation.
--   scope=all    every object in public and private: used to prove that two
--                clean rebuilds are identical.
-- Column positions are ranks among live columns, so a dropped column (Rhino's
-- product_stock.confirmacion) does not shift them. Function bodies appear as
-- md5 of their source.

WITH rel AS (
  SELECT c.oid, n.nspname, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.relacl,
    format('%I.%I', n.nspname, c.relname) AS name
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('public', 'private') AND c.relkind IN ('r', 'v', 'm', 'p', 'S')
    AND (:'scope' = 'all'
      OR (n.nspname = 'public' AND (c.relname ~ '^stock_' OR c.relname = 'product_stock'))
      OR (n.nspname = 'private' AND c.relname ~ '^stock_'))
), fn AS (
  SELECT p.oid AS fid, p.oid::regprocedure::text AS name, p.prosrc, p.prolang, p.prosecdef, p.provolatile,
    p.proconfig, p.proacl, p.proowner
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'private')
    AND (:'scope' = 'all' OR p.proname ~ '(stock|rack)')
), api_roles(role) AS (VALUES ('anon'), ('authenticated'), ('service_role'), ('PUBLIC'))
SELECT line FROM (
  SELECT format('relation %s kind=%s rls=%s force=%s', name, relkind, relrowsecurity, relforcerowsecurity) AS line
  FROM rel
  UNION ALL
  SELECT format('column %s #%s %s %s default=%s identity=%s', r.name,
    row_number() OVER (PARTITION BY r.oid ORDER BY a.attnum), a.attname,
    pg_catalog.format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END,
    coalesce(pg_catalog.pg_get_expr(d.adbin, d.adrelid), '-'), coalesce(nullif(a.attidentity, ''), '-'))
  FROM rel r JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE r.relkind <> 'S'
  UNION ALL
  SELECT format('constraint %s %s %s', r.name, k.conname, pg_catalog.pg_get_constraintdef(k.oid))
  FROM rel r JOIN pg_catalog.pg_constraint k ON k.conrelid = r.oid
  UNION ALL
  SELECT format('index %s %s', r.name, pg_catalog.pg_get_indexdef(i.indexrelid))
  FROM rel r JOIN pg_catalog.pg_index i ON i.indrelid = r.oid
  UNION ALL
  SELECT format('trigger %s', pg_catalog.pg_get_triggerdef(t.oid))
  FROM rel r JOIN pg_catalog.pg_trigger t ON t.tgrelid = r.oid AND NOT t.tgisinternal
  UNION ALL
  SELECT format('policy %s %s cmd=%s permissive=%s roles=%s using=%s check=%s', r.name, p.polname, p.polcmd,
    p.polpermissive, (SELECT string_agg(coalesce(ro.rolname, 'PUBLIC'), ',' ORDER BY 1)
                      FROM unnest(p.polroles) pr LEFT JOIN pg_catalog.pg_roles ro ON ro.oid = pr),
    coalesce(pg_catalog.pg_get_expr(p.polqual, p.polrelid), '-'),
    coalesce(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), '-'))
  FROM rel r JOIN pg_catalog.pg_policy p ON p.polrelid = r.oid
  UNION ALL
  SELECT format('view %s options=%s %s', r.name, coalesce(array_to_string(c.reloptions, ','), '-'),
    regexp_replace(pg_catalog.pg_get_viewdef(r.oid), '\s+', ' ', 'g'))
  FROM rel r JOIN pg_catalog.pg_class c ON c.oid = r.oid WHERE r.relkind IN ('v', 'm')
  UNION ALL
  SELECT format('grant %s %s %s', r.name, coalesce(g.rolname, 'PUBLIC'),
    string_agg(x.privilege_type, ',' ORDER BY x.privilege_type))
  FROM rel r, LATERAL aclexplode(r.relacl) x LEFT JOIN pg_catalog.pg_roles g ON g.oid = x.grantee
  WHERE coalesce(g.rolname, 'PUBLIC') IN (SELECT role FROM api_roles)
  GROUP BY r.name, g.rolname
  UNION ALL
  SELECT format('grant %s(%s) %s %s', r.name, a.attname, coalesce(g.rolname, 'PUBLIC'),
    string_agg(x.privilege_type, ',' ORDER BY x.privilege_type))
  FROM rel r JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND a.attacl IS NOT NULL,
    LATERAL aclexplode(a.attacl) x LEFT JOIN pg_catalog.pg_roles g ON g.oid = x.grantee
  WHERE coalesce(g.rolname, 'PUBLIC') IN (SELECT role FROM api_roles)
  GROUP BY r.name, a.attname, g.rolname
  UNION ALL
  SELECT format('function %s returns=%s lang=%s secdef=%s volatile=%s config=%s body_md5=%s', f.name,
    pg_catalog.pg_get_function_result(f.fid), l.lanname, f.prosecdef, f.provolatile,
    coalesce(array_to_string(f.proconfig, ','), '-'), md5(f.prosrc))
  FROM fn f JOIN pg_catalog.pg_language l ON l.oid = f.prolang
  UNION ALL
  SELECT format('execute %s %s', f.name, coalesce(g.rolname, 'PUBLIC'))
  FROM fn f, LATERAL aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) x
  LEFT JOIN pg_catalog.pg_roles g ON g.oid = x.grantee
  WHERE coalesce(g.rolname, 'PUBLIC') IN (SELECT role FROM api_roles)
) facts
ORDER BY line COLLATE "C";
