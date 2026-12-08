DROP VIEW "public"."admin_user_directory_view";

CREATE VIEW "public"."admin_user_directory_view" WITH (security_invoker=true) AS  SELECT p.id,
    p.username,
    pp.email,
    p.avatar_url,
    pp.role,
    pp.status,
    p.is_verified_seller,
    p.created_at,
        CASE
            WHEN ( SELECT public.is_admin() AS is_admin) THEN COALESCE(sts.sold_count, (0)::bigint)
            ELSE NULL::bigint
        END AS sold_count,
        CASE
            WHEN ( SELECT public.is_admin() AS is_admin) THEN COALESCE(sts.verified_count, (0)::bigint)
            ELSE NULL::bigint
        END AS verified_count,
        CASE
            WHEN ( SELECT public.is_admin() AS is_admin) THEN COALESCE(sts.processed_count, (0)::bigint)
            ELSE NULL::bigint
        END AS processed_count
   FROM ((public.profiles p
     LEFT JOIN public.profiles_private pp ON ((p.id = pp.id)))
     LEFT JOIN public.seller_trust_stats sts ON ((sts.seller_id = p.id)));

REVOKE ALL ON TABLE "public"."admin_user_directory_view" FROM "anon";

REVOKE ALL ON TABLE "public"."admin_user_directory_view" FROM "authenticated";

GRANT SELECT ON TABLE "public"."admin_user_directory_view" TO "authenticated";

REVOKE ALL ON TABLE "public"."admin_user_directory_view" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."admin_user_directory_view" TO "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."admin_user_directory_view" TO "service_role";
