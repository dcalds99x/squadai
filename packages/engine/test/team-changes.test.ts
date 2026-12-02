/**
 * Changing a team while it works. A request keeps the flow it started with:
 * edits only reach new requests. Skipped without DATABASE_URL.
 */
import { randomUUID } from "node:crypto";
import { createDb, createWorkspaceForUser, schema } from "@squadai/db";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  approveDelivery,
  archiveAgent,
  createRequest,
  decideToolApproval,
  deletePlaybook,
  loadModelContext,
  postUserMessage,
  requestChanges,
  runRequest,
} from "../src/index.ts";

const url = process.env.DATABASE_URL;

describe.skipIf(!url)("changing a team while it works (Postgres + demo model)", () => {
  const db = createDb(url as string, { max: 3 });
  const userId = `changes-${randomUUID()}`;
  let workspaceId = "";
  let teamId = "";
  const deps = {
    db,
    loadModels: (ws: string) => loadModelContext(db, ws, { masterKey: null }),
  };

  // A fresh office per test: each one changes the team.
  const userIds: string[] = [];
  beforeEach(async () => {
    const id = `${userId}-${userIds.length}`;
    userIds.push(id);
    await db.insert(schema.user).values({ id, name: "Rita", email: `${id}@example.test` });
    ({ workspaceId } = await createWorkspaceForUser(db, {
      userId: id,
      userName: "Rita",
      locale: "en",
    }));
    await db
      .update(schema.workspace)
      .set({ settings: { demoMode: true, locale: "en" } })
      .where(eq(schema.workspace.id, workspaceId));
    const [seo] = await db
      .select()
      .from(schema.team)
      .where(eq(schema.team.workspaceId, workspaceId));
    teamId = seo?.id as string;
  });

  afterAll(async () => {
    for (const id of userIds) {
      const [m] = await db.select().from(schema.membership).where(eq(schema.membership.userId, id));
      if (m) await db.delete(schema.workspace).where(eq(schema.workspace.id, m.workspaceId));
      await db.delete(schema.user).where(eq(schema.user.id, id));
    }
    await db.close();
  });

  const me = () => userIds.at(-1) as string;
  const typeOf = async (key: string) => {
    const [pb] = await db
      .select()
      .from(schema.playbook)
      .where(and(eq(schema.playbook.teamId, teamId), eq(schema.playbook.key, key)));
    if (!pb) throw new Error(`no playbook ${key}`);
    return pb;
  };
  const askFor = async (key: string | null, prompt: string) =>
    createRequest(db, {
      workspaceId,
      teamId,
      playbookId: key ? (await typeOf(key)).id : null,
      userId: me(),
      prompt,
    });
  const stepsOf = async (requestId: string) =>
    (
      await db
        .select({ input: schema.step.input })
        .from(schema.step)
        .innerJoin(schema.run, eq(schema.run.id, schema.step.runId))
        .where(eq(schema.run.requestId, requestId))
        .orderBy(asc(schema.run.createdAt), asc(schema.step.position))
    ).map((s) => `${s.input?.agentKey}:${s.input?.kind}`);
  const goOn = async (deliveryId: string) => {
    const [ask] = await db
      .select()
      .from(schema.approval)
      .where(
        and(eq(schema.approval.deliveryId, deliveryId), eq(schema.approval.status, "pending")),
      );
    return decideToolApproval(db, {
      workspaceId,
      approvalId: ask?.id as string,
      userId: me(),
      allow: true,
    });
  };
  const versionsOf = async (deliveryId: string) =>
    (
      await db
        .select()
        .from(schema.deliveryVersion)
        .where(eq(schema.deliveryVersion.deliveryId, deliveryId))
        .orderBy(asc(schema.deliveryVersion.number))
    ).map((v) => v.label);

  /** A case study's steps when nobody touches the team. */
  const caseStudy = async () => {
    const { requestId, deliveryId } = await askFor("estudo-caso", "A case study about a bakery");
    expect((await runRequest(deps, { requestId })).outcome).toBe("waiting");
    const resume = await goOn(deliveryId);
    expect((await runRequest(deps, resume)).outcome).toBe("awaiting_approval");
    return { steps: await stepsOf(requestId), versions: await versionsOf(deliveryId) };
  };

  it("finishes with the original flow when its steps are edited mid-run", async () => {
    const untouched = await caseStudy();
    const { requestId, deliveryId } = await askFor("estudo-caso", "A case study about a gym");
    expect((await runRequest(deps, { requestId })).outcome).toBe("waiting");
    await db
      .update(schema.playbook)
      .set({ steps: [{ agentKey: "bia", task: "Just write it.", kind: "draft" }] })
      .where(eq(schema.playbook.id, (await typeOf("estudo-caso")).id));
    const resume = await goOn(deliveryId);
    expect((await runRequest(deps, resume)).outcome).toBe("awaiting_approval");
    expect(await stepsOf(requestId)).toEqual(untouched.steps);
    expect(await versionsOf(deliveryId)).toEqual(untouched.versions);

    // The next request follows the new flow.
    const next = await askFor("estudo-caso", "A case study about a florist");
    expect((await runRequest(deps, { requestId: next.requestId })).outcome).toBe(
      "awaiting_approval",
    );
    expect(await stepsOf(next.requestId)).toEqual(["bia:draft"]);
  });

  it("finishes with the original flow when its delivery type is deleted mid-run", async () => {
    const untouched = await caseStudy();
    const { requestId, deliveryId } = await askFor("estudo-caso", "A case study about a gym");
    expect((await runRequest(deps, { requestId })).outcome).toBe("waiting");
    await deletePlaybook(db, {
      workspaceId,
      playbookId: (await typeOf("estudo-caso")).id,
      userId: me(),
    });
    const resume = await goOn(deliveryId);
    expect((await runRequest(deps, resume)).outcome).toBe("awaiting_approval");
    expect(await stepsOf(requestId)).toEqual(untouched.steps);
    expect(await versionsOf(deliveryId)).toEqual(untouched.versions);
  });

  it("revises with the original flow, and still asks for approval", async () => {
    const { requestId, deliveryId } = await askFor("newsletter", "A newsletter about tea");
    expect((await runRequest(deps, { requestId })).outcome).toBe("awaiting_approval");
    const before = await stepsOf(requestId);
    await db
      .update(schema.playbook)
      .set({
        steps: [{ agentKey: "lia", task: "Write it alone.", kind: "draft" }],
        requiresApproval: false,
      })
      .where(eq(schema.playbook.id, (await typeOf("newsletter")).id));
    const change = await requestChanges(db, {
      workspaceId,
      deliveryId,
      userId: me(),
      feedback: "Shorter, please",
    });
    expect((await runRequest(deps, change)).outcome).toBe("awaiting_approval");
    expect((await stepsOf(requestId)).slice(before.length)).toEqual(["teo:draft", "bia:review"]);
    await approveDelivery(db, { workspaceId, deliveryId, userId: me() });
  });

  it("saves the flow of a request made before flows were saved", async () => {
    const { requestId, deliveryId } = await askFor("estudo-caso", "A case study about a gym");
    await db.update(schema.request).set({ flow: null }).where(eq(schema.request.id, requestId));
    expect((await runRequest(deps, { requestId })).outcome).toBe("waiting");
    const steps = (await typeOf("estudo-caso")).steps;
    const [req] = await db.select().from(schema.request).where(eq(schema.request.id, requestId));
    expect(req?.flow).toMatchObject({ mode: "sequential", requiresApproval: true, steps });
    expect((await runRequest(deps, await goOn(deliveryId))).outcome).toBe("awaiting_approval");
  });

  const who = async (key: string) => {
    const [a] = await db
      .select()
      .from(schema.agent)
      .where(and(eq(schema.agent.teamId, teamId), eq(schema.agent.key, key)));
    return a?.id as string;
  };
  const addAgent = async (key: string, name: string) => {
    const [base] = await db
      .select()
      .from(schema.agent)
      .where(eq(schema.agent.id, await who("lia")));
    const { id: _, ...copy } = base as typeof schema.agent.$inferSelect;
    await db.insert(schema.agent).values({ ...copy, key, name, position: 9 });
    return who(key);
  };
  const archive = async (key: string) =>
    archiveAgent(db, { workspaceId, agentId: await who(key), userId: me() });

  it("keeps the lead's plan when people join or leave while it waits", async () => {
    // Lia's search asks first, so the run pauses after planning.
    await db
      .update(schema.agentToolPolicy)
      .set({ policy: "ask" })
      .where(eq(schema.agentToolPolicy.agentId, await who("lia")));
    const { requestId, deliveryId } = await askFor(null, "Write a launch email for our garden kit");
    expect((await runRequest(deps, { requestId })).outcome).toBe("waiting");
    const plan = async () =>
      (await db.select().from(schema.request).where(eq(schema.request.id, requestId)))[0]?.flow;
    const agreed = await plan();

    await addAgent("zoe", "Zoe");
    // Past the guard on purpose: even someone who already left finishes their part.
    await db
      .update(schema.agent)
      .set({ archivedAt: new Date() })
      .where(eq(schema.agent.id, await who("lia")));
    await db.update(schema.team).set({ leadKey: "zoe" }).where(eq(schema.team.id, teamId));

    let outcome = "waiting";
    for (let i = 0; i < 5 && outcome === "waiting"; i++) {
      outcome = (await runRequest(deps, await goOn(deliveryId))).outcome;
    }
    expect(outcome).toBe("awaiting_approval");
    expect(await plan()).toEqual(agreed);
    const steps = await stepsOf(requestId);
    expect(steps.slice(0, 3)).toEqual(["teo:triage", "lia:research", "teo:draft"]);
    expect(steps.some((s) => s.startsWith("zoe"))).toBe(false);
  });

  it("only lets an agent leave when nothing counts on them", async () => {
    await expect(archive("teo")).rejects.toThrow("agent_is_lead");
    await expect(archive("lia")).rejects.toThrow("agent_in_flow");

    const zoe = await addAgent("zoe", "Zoe");
    const [pb] = await db
      .update(schema.playbook)
      .set({ steps: [{ agentKey: "zoe", task: "Write it.", kind: "draft" }] })
      .where(eq(schema.playbook.id, (await typeOf("newsletter")).id))
      .returning();
    const { requestId, deliveryId } = await askFor("newsletter", "A newsletter about tea");
    // The delivery type moves on, but the open request still needs her.
    await db
      .update(schema.playbook)
      .set({ steps: [{ agentKey: "teo", task: "Write it.", kind: "draft" }] })
      .where(eq(schema.playbook.id, pb?.id as string));
    await expect(archive("zoe")).rejects.toThrow("agent_has_work");
    expect((await runRequest(deps, { requestId })).outcome).toBe("awaiting_approval");
    await expect(archive("zoe")).rejects.toThrow("agent_has_work");
    await approveDelivery(db, { workspaceId, deliveryId, userId: me() });
    await archive("zoe");
    await expect(archive("zoe")).rejects.toThrow("agent_not_found");

    // Her work keeps her name; new messages no longer reach her.
    const [version] = await db
      .select()
      .from(schema.deliveryVersion)
      .where(eq(schema.deliveryVersion.deliveryId, deliveryId));
    expect(version?.authorAgentId).toBe(zoe);
    const posted = await postUserMessage(db, {
      workspaceId,
      teamId,
      userId: me(),
      body: "@Zoe are you there?",
    });
    expect(posted.replyAgentNames).toEqual(["Téo"]);
    await expect(
      archiveAgent(db, { workspaceId: randomUUID(), agentId: await who("bia"), userId: me() }),
    ).rejects.toThrow("agent_not_found");
  });

  it("always leaves a team one delivery type", async () => {
    const types = await db.select().from(schema.playbook).where(eq(schema.playbook.teamId, teamId));
    const remove = (id: string, ws = workspaceId) =>
      deletePlaybook(db, { workspaceId: ws, playbookId: id, userId: me() });
    await expect(remove(types[0]?.id as string, randomUUID())).rejects.toThrow(
      "playbook_not_found",
    );
    const [first, second, third] = types.map((t) => t.id) as [string, string, string];
    await remove(first);

    // Someone else is deleting one of the last two: the other delete waits its turn.
    let late: Promise<string> = Promise.resolve("");
    await db.transaction(async (tx) => {
      await tx.select().from(schema.team).where(eq(schema.team.id, teamId)).for("update");
      await tx.delete(schema.playbook).where(eq(schema.playbook.id, second));
      late = remove(third).then(
        () => "deleted",
        (e: Error) => e.message,
      );
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(await late).toContain("last_playbook");
    expect(
      await db.select().from(schema.playbook).where(eq(schema.playbook.teamId, teamId)),
    ).toHaveLength(1);
  });
});
