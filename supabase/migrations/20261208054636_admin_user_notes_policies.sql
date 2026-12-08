DROP POLICY "admin_user_notes_all" ON "public"."admin_user_notes";

CREATE POLICY "admin_user_notes_insert" ON "public"."admin_user_notes"
  FOR INSERT
  TO "authenticated"
  WITH CHECK ((( SELECT public.is_admin() AS is_admin) AND (admin_id = ( SELECT auth.uid() AS uid))));

CREATE POLICY "admin_user_notes_select" ON "public"."admin_user_notes"
  FOR SELECT
  TO "authenticated"
  USING (( SELECT public.is_admin() AS is_admin));
