-- For the database tests: act as a role, and compare. Gone when the session ends.
CREATE FUNCTION pg_temp.act_as(who text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE claims text;
BEGIN
  PERFORM set_config('role', 'none', true);
  SELECT json_build_object('sub', id, 'email', email, 'role', 'authenticated')::text
  INTO claims FROM auth.users WHERE email = who || '@example.test';
  PERFORM set_config('request.jwt.claims', coalesce(claims, '{"role": "anon"}'), true);
  PERFORM set_config('role', CASE WHEN claims IS NULL THEN 'anon' ELSE 'authenticated' END, true);
END $$;

CREATE FUNCTION pg_temp.owner() RETURNS void LANGUAGE sql AS $$ SELECT set_config('role', 'none', true); $$;

CREATE FUNCTION pg_temp.eq(label text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN
    RAISE EXCEPTION 'FAIL %: got %, want %', label, got, want;
  END IF;
END $$;

CREATE FUNCTION pg_temp.fails(label text, statement text, want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> want THEN
      RAISE EXCEPTION 'FAIL %: got % (%), want %', label, SQLSTATE, SQLERRM, want;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: succeeded, want %', label, want;
END $$;
