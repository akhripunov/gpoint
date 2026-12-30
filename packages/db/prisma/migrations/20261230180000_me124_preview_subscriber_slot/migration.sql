-- Keep A/B isolation and allow the separate ME-124 preview subscriber.
ALTER TABLE "CodexTestSubscriber" DROP CONSTRAINT "CodexTestSubscriber_slot_check";
ALTER TABLE "CodexTestSubscriber" ADD CONSTRAINT "CodexTestSubscriber_slot_check"
  CHECK ("slot" IN ('A', 'B', 'ME124_CONTENT_AWARENESS'));
