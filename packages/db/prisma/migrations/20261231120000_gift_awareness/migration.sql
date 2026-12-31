-- Existing orders stay NULL and are never sent for generation.
ALTER TABLE "GiftOrder" ADD COLUMN "reactionStatus" TEXT,
  ADD COLUMN "reactionText" TEXT, ADD COLUMN "reactionAt" TIMESTAMP(3);
CREATE OR REPLACE FUNCTION "gift_order_snapshot_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['deliveryStatus','deliveredAt','invoiceUrl','reactionStatus','reactionText','reactionAt']) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['deliveryStatus','deliveredAt','invoiceUrl','reactionStatus','reactionText','reactionAt']) THEN
    RAISE EXCEPTION 'Gift order snapshot is immutable';
  END IF;
  RETURN NEW;
END;
$$;
