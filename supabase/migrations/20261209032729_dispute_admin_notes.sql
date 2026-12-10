SET local check_function_bodies = off;

REVOKE ALL ON TABLE "public"."disputes" FROM "authenticated";

CREATE OR REPLACE FUNCTION public.fn_get_dispute_admin_notes (
  p_dispute_id uuid
)
  RETURNS text
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_notes text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;

  SELECT d.admin_notes INTO v_notes
  FROM public.disputes d
  WHERE d.id = p_dispute_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DISPUTE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_notes;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."fn_get_dispute_admin_notes"(uuid) FROM PUBLIC, "anon";

COMMENT ON FUNCTION "public"."fn_get_dispute_admin_notes"(uuid) IS 'Returns a dispute''s admin_notes to an active admin. The notes are internal admin text, so client roles have no SELECT on that column and admins read it only through this function. NULL means the dispute has no notes; a missing dispute raises DISPUTE_NOT_FOUND.';

GRANT EXECUTE ON FUNCTION "public"."fn_get_dispute_admin_notes"(uuid) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."fn_get_dispute_admin_notes"(uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_get_dispute_admin_notes"(uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_get_dispute_admin_notes"(uuid) TO "service_role";

REVOKE ALL ("buyer_evidence") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("buyer_evidence") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("buyer_id") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("buyer_id") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("created_at") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("created_at") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("description") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("description") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("id") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("id") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("locked_at") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("locked_at") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("locked_by") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("locked_by") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("order_id") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("order_id") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("reason") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("reason") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("resolution_type") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("resolution_type") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("resolved_by") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("resolved_by") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("return_delivered_at") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("return_delivered_at") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("return_label_url") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("return_label_url") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("return_last_tracked_at") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("return_last_tracked_at") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("return_payout_id") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("return_payout_id") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("return_payout_status") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("return_payout_status") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("return_tracking_number") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("return_tracking_number") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("seller_evidence") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("seller_evidence") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("seller_id") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("seller_id") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("shipment_id") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("shipment_id") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("status") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("status") ON TABLE "public"."disputes" TO "authenticated";

REVOKE ALL ("updated_at") ON TABLE "public"."disputes" FROM "authenticated";

GRANT SELECT ("updated_at") ON TABLE "public"."disputes" TO "authenticated";
