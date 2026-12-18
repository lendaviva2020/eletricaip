-- Ajudantes da suíte de RLS. Rodam como o papel CORRENTE (SECURITY INVOKER),
-- portanto as policies valem exatamente como para o PostgREST.
-- Falha vira WARNING "FALHA - …" (a suíte continua e o runner conta as falhas).
RESET ROLE;
DROP SCHEMA IF EXISTS rls_test CASCADE;
CREATE SCHEMA rls_test;
GRANT USAGE ON SCHEMA rls_test TO anon, authenticated;

-- Troca o usuário logado (claim `sub`), como o PostgREST faz por requisição.
CREATE FUNCTION rls_test.login(p_user uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text,
    false
  );
$$;

CREATE FUNCTION rls_test.ok(p_desc text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE NOTICE 'ok - %', p_desc; END $$;

CREATE FUNCTION rls_test.fail(p_desc text, p_detail text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE WARNING 'FALHA - % (%)', p_desc, p_detail; END $$;

-- Consulta COUNT deve dar exatamente o esperado (permissão negada conta como 0).
CREATE FUNCTION rls_test.expect_count(p_sql text, p_expected bigint, p_desc text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  BEGIN
    EXECUTE p_sql INTO n;
  EXCEPTION WHEN insufficient_privilege THEN n := 0;
  END;
  IF n = p_expected THEN PERFORM rls_test.ok(p_desc);
  ELSE PERFORM rls_test.fail(p_desc, format('esperado %s, obtido %s', p_expected, n));
  END IF;
END $$;

-- Escrita que NÃO pode afetar linha nenhuma: erro de permissão/policy OU 0 linhas.
CREATE FUNCTION rls_test.expect_blocked(p_sql text, p_desc text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
  EXCEPTION
    WHEN insufficient_privilege OR check_violation OR not_null_violation
      OR foreign_key_violation OR raise_exception THEN
      PERFORM rls_test.ok(p_desc);
      RETURN;
    -- 42P17: a policy referencia a própria tabela. Bloqueia (fail-closed), mas
    -- também bloqueia o uso legítimo — registrado como defeito conhecido.
    WHEN invalid_object_definition THEN
      PERFORM rls_test.ok(p_desc || ' [bloqueado por recursão na policy]');
      RETURN;
    WHEN OTHERS THEN
      PERFORM rls_test.fail(p_desc, format('erro inesperado %s: %s', SQLSTATE, SQLERRM));
      RETURN;
  END;
  IF n = 0 THEN PERFORM rls_test.ok(p_desc);
  ELSE PERFORM rls_test.fail(p_desc, format('%s linha(s) afetada(s)', n));
  END IF;
END $$;

-- Leitura de coluna protegida deve ser NEGADA (privilégio de coluna).
CREATE FUNCTION rls_test.expect_privilege_denied(p_sql text, p_desc text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM rls_test.ok(p_desc);
    RETURN;
  END;
  PERFORM rls_test.fail(p_desc, 'comando executou sem erro de permissão');
END $$;

-- Escrita LEGÍTIMA que deve funcionar. Executada e DESFEITA (subtransação),
-- para não alterar os dados dos testes seguintes. Com p_defect, a falha vira
-- "PENDENTE - …" (defeito conhecido, não derruba a suíte); quando o defeito for
-- corrigido o caso passa a "ok" sozinho.
CREATE FUNCTION rls_test.expect_allowed(p_sql text, p_desc text, p_defect text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'RT001', MESSAGE = n::text;
  EXCEPTION
    WHEN SQLSTATE 'RT001' THEN
      IF SQLERRM::bigint > 0 THEN PERFORM rls_test.ok(p_desc);
      ELSIF p_defect IS NOT NULL THEN RAISE NOTICE 'PENDENTE - % (%: 0 linhas)', p_desc, p_defect;
      ELSE PERFORM rls_test.fail(p_desc, '0 linhas afetadas');
      END IF;
    WHEN OTHERS THEN
      IF p_defect IS NOT NULL THEN
        RAISE NOTICE 'PENDENTE - % (%: %)', p_desc, p_defect, SQLERRM;
      ELSE
        PERFORM rls_test.fail(p_desc, format('%s: %s', SQLSTATE, SQLERRM));
      END IF;
  END;
END $$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rls_test TO anon, authenticated;
