import { sql } from "drizzle-orm";
import { approval, delivery, request } from "../schema/index.ts";

/**
 * A delivery waiting on a person: to review, stuck, or paused at a checkpoint
 * or a tool to allow. The same rule everywhere a team's waiting work is counted
 * (header, sidebar, Home). Needs `delivery` joined to its `request`.
 */
export const waitsOnPerson = sql`(${delivery.status} = 'awaiting_approval'
  or (${delivery.status} = 'in_progress' and (${request.status} = 'failed' or exists (
    select 1 from ${approval}
    where ${approval.deliveryId} = ${delivery.id} and ${approval.status} = 'pending'
      and ${approval.kind} in ('checkpoint', 'tool')))))`;
