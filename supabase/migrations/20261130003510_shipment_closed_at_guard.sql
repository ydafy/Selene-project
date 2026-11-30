DROP TRIGGER "shipments_set_closed_at" ON "public"."shipments";

CREATE TRIGGER shipments_set_closed_at
  BEFORE INSERT OR UPDATE OF status, closed_at ON public.shipments
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_set_shipment_closed_at();

COMMENT ON COLUMN "public"."shipments"."closed_at" IS 'When the shipment entered completed, cancelled or refunded. Set by the shipments_set_closed_at trigger on every insert and every update of status or closed_at: kept while the shipment moves between those statuses, cleared if it leaves them, and never taken from the writer, so a direct write cannot backdate or forge it. NULL for shipments closed before #450 T4 (no backfill before go-live, odd/tasks/table-retention.md L16). The purge of shipment_tracking_events counts its 5 years from here.';
