CREATE OR REPLACE FUNCTION public.fn_register_push_token (
  p_token    text,
  p_platform text,
  p_locale   text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_user_id AND deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ACCOUNT_CLOSED';
  END IF;

  IF p_token IS NULL
     OR char_length(p_token) > 255
     OR p_token !~ '^Expo(nent)?PushToken\[[^\]\s]+\]$' THEN
    RAISE EXCEPTION 'INVALID_PUSH_TOKEN';
  END IF;

  IF p_platform IS NULL OR p_platform NOT IN ('ios', 'android') THEN
    RAISE EXCEPTION 'INVALID_PUSH_PLATFORM';
  END IF;

  IF p_locale IS NULL OR p_locale NOT IN ('en', 'es') THEN
    RAISE EXCEPTION 'INVALID_PUSH_LOCALE';
  END IF;

  INSERT INTO public.push_tokens (user_id, token, platform, locale)
  VALUES (v_user_id, p_token, p_platform, p_locale)
  ON CONFLICT (token) DO UPDATE SET
    user_id = EXCLUDED.user_id,
    platform = EXCLUDED.platform,
    locale = EXCLUDED.locale,
    updated_at = now(),
    disabled_at = NULL,
    disabled_reason = NULL;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_register_push_token"(text, text, text) TO "authenticated";

GRANT EXECUTE ON FUNCTION "public"."fn_register_push_token"(text, text, text) TO "service_role";

COMMENT ON FUNCTION "public"."fn_register_push_token"(text, text, text) IS 'Client RPC (SECURITY DEFINER, authenticated only): registers the caller''s Expo push token with the device locale (en or es) that push notifications use. A token owned by another user moves to the caller; re-registering updates the locale and clears the disabled state. Idempotent.';

REVOKE ALL ON FUNCTION "public"."fn_register_push_token"(text, text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_register_push_token"(text, text, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_register_push_token"(text, text, text) FROM PUBLIC, "anon";
