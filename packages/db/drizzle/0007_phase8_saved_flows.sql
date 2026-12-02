ALTER TABLE "agent" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
-- Requests keep their own copy of the flow from now on. Give it to the ones already
-- made with a delivery type, so editing a team never changes work under way.
UPDATE "request" SET "flow" = jsonb_build_object(
  'title', "playbook"."name",
  'steps', "playbook"."steps",
  'mode', "playbook"."mode",
  'requiresApproval', "playbook"."requires_approval"
)
FROM "playbook"
WHERE "request"."playbook_id" = "playbook"."id" AND "request"."flow" IS NULL;
