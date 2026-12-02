/**
 * Integration tests against a real Postgres. They run when DATABASE_URL is set
 * (CI starts a Postgres service; locally run `pnpm db:up && pnpm db:migrate`).
 */
import { randomUUID } from "node:crypto";
import { getTeamTemplate } from "@squadai/catalog";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import {
  createDb,
  createWorkspaceForUser,
  getOfficeMetrics,
  getPrimaryWorkspace,
  getSidebar,
  getTeamBoard,
  getTeamStats,
  getTeamsWithAgents,
  hireTeam,
} from "../src/index.ts";
import {
  agent,
  agentToolPolicy,
  approval,
  delivery,
  message,
  request,
  room,
  user,
  workspace,
} from "../src/schema/index.ts";

const url = process.env.DATABASE_URL;

describe.skipIf(!url)("office (Postgres)", () => {
  const db = createDb(url as string, { max: 2 });
  const userId = `test-${randomUUID()}`;

  afterAll(async () => {
    const ws = await getPrimaryWorkspace(db, userId);
    if (ws) await db.delete(workspace).where(eq(workspace.id, ws.id));
    await db.delete(user).where(eq(user.id, userId));
    await db.close();
  });

  it("gives a new person an office with the starter team", async () => {
    await db.insert(user).values({ id: userId, name: "Ana Souza", email: `${userId}@example.com` });
    const { workspaceId } = await createWorkspaceForUser(db, {
      userId,
      userName: "Ana Souza",
      locale: "pt-BR",
    });

    const ws = await getPrimaryWorkspace(db, userId);
    expect(ws?.name).toBe("Escritório de Ana");
    expect(ws?.role).toBe("owner");

    const sidebar = await getSidebar(db, workspaceId);
    expect(sidebar.map((d) => d.name)).toEqual(["Marketing"]);
    expect(sidebar[0]?.teams[0]?.name).toBe("Conteúdo & SEO");

    const teams = await getTeamsWithAgents(db, workspaceId);
    expect(teams[0]?.agents.map((a) => a.name)).toEqual(["Lia", "Téo", "Bia"]);
  });

  it("hires a second team into its own department, with permissions", async () => {
    const ws = await getPrimaryWorkspace(db, userId);
    const { teamId } = await hireTeam(db, {
      workspaceId: ws?.id as string,
      template: getTeamTemplate("code-review"),
    });

    const rui = await db.select().from(agent).where(eq(agent.teamId, teamId));
    const policies = await db
      .select()
      .from(agentToolPolicy)
      .where(eq(agentToolPolicy.agentId, rui.find((a) => a.key === "rui")?.id as string));
    expect(policies.find((p) => p.tool === "github_merge")?.policy).toBe("deny");

    const sidebar = await getSidebar(db, ws?.id as string);
    expect(sidebar.map((d) => d.name)).toEqual(["Marketing", "Desenvolvimento"]);
  });

  it("reports honest metrics for a brand-new office", async () => {
    const ws = await getPrimaryWorkspace(db, userId);
    const metrics = await getOfficeMetrics(db, ws?.id as string);
    expect(metrics.deliveredThisWeek).toBe(0);
    expect(metrics.firstPassRate).toBeNull();
    expect(metrics.waitingOnYou).toBe(0);
    expect(metrics.budgetCents).toBe(10_000);
  });

  it("reads a team's board, and counts what waits on the person", async () => {
    const ws = await getPrimaryWorkspace(db, userId);
    const workspaceId = ws?.id as string;
    const [first] = await getTeamsWithAgents(db, workspaceId);
    const slug = first?.slug as string;

    const empty = await getTeamBoard(db, workspaceId, slug);
    expect(empty?.deliveries).toEqual([]);
    expect(empty?.metrics).toEqual({
      deliveredWeek: 0,
      firstPassRate: null,
      waiting: 0,
      spendMicros: 0,
    });

    const teamId = empty?.id as string;
    const add = async (
      status: "in_progress" | "awaiting_approval" | "delivered" | "cancelled",
      more: Partial<typeof delivery.$inferInsert> = {},
      requestStatus: typeof request.$inferInsert.status = "running",
    ) => {
      const [req] = await db
        .insert(request)
        .values({
          workspaceId,
          teamId,
          prompt: "A test request",
          status: requestStatus,
          requestedBy: userId,
        })
        .returning({ id: request.id });
      const [row] = await db
        .insert(delivery)
        .values({
          teamId,
          requestId: req?.id as string,
          title: status,
          kind: "Test",
          status,
          ...more,
        })
        .returning({ id: delivery.id });
      return row?.id as string;
    };
    await add("delivered", { deliveredAt: new Date() });
    await add("delivered", {
      deliveredAt: new Date(Date.now() - 30 * 86_400_000),
      adjustmentCount: 1,
    });
    await add("awaiting_approval");
    await add("in_progress", {}, "failed");
    await add("in_progress");
    await add("cancelled", {}, "failed");
    const paused = await add("in_progress");
    await db.insert(approval).values({
      workspaceId,
      deliveryId: paused,
      kind: "checkpoint",
      question: "Go on?",
      status: "pending",
    });

    const board = await getTeamBoard(db, workspaceId, slug);
    expect(board?.metrics).toMatchObject({ deliveredWeek: 1, firstPassRate: 0.5, waiting: 3 });
    expect(board?.deliveries.find((d) => d.id === paused)?.pendingKind).toBe("checkpoint");

    // The sidebar and Home count the same work as the team's header.
    const sidebarTeam = (await getSidebar(db, workspaceId))
      .flatMap((d) => d.teams)
      .find((t) => t.id === teamId);
    expect(sidebarTeam?.waiting).toBe(3);
    expect((await getTeamStats(db, workspaceId)).get(teamId)?.waiting).toBe(3);

    // Old work that still waits stays on the board, however much was finished since.
    const old = new Date(Date.now() - 90 * 86_400_000);
    const stale = await add("awaiting_approval", { createdAt: old });
    for (let i = 0; i < 65; i++) await add("delivered", { deliveredAt: new Date() });
    const busy = await getTeamBoard(db, workspaceId, slug);
    expect(busy?.deliveries.some((d) => d.id === stale)).toBe(true);
    const finished = busy?.deliveries.filter(
      (d) => d.status === "delivered" || d.status === "cancelled",
    );
    expect(finished).toHaveLength(60);
    expect(busy?.metrics.waiting).toBe(4);
  });
});

describe.skipIf(!url)("an office in English (Postgres)", () => {
  const db = createDb(url as string, { max: 2 });
  const userId = `test-${randomUUID()}`;

  afterAll(async () => {
    const ws = await getPrimaryWorkspace(db, userId);
    if (ws) await db.delete(workspace).where(eq(workspace.id, ws.id));
    await db.delete(user).where(eq(user.id, userId));
    await db.close();
  });

  it("names the office, hires the team and greets in the workspace locale", async () => {
    await db.insert(user).values({ id: userId, name: "Sam Lee", email: `${userId}@example.com` });
    const { workspaceId } = await createWorkspaceForUser(db, {
      userId,
      userName: "Sam Lee",
      locale: "en",
    });

    const ws = await getPrimaryWorkspace(db, userId);
    expect(ws?.name).toBe("Sam's office");
    expect(ws?.settings.locale).toBe("en");

    const teams = await getTeamsWithAgents(db, workspaceId);
    expect(teams[0]?.name).toBe("Content & SEO");
    expect(teams[0]?.agents.map((a) => [a.name, a.role])).toEqual([
      ["Lia", "Researcher"],
      ["Téo", "Writer"],
      ["Bia", "Editor"],
    ]);

    await hireTeam(db, { workspaceId, template: getTeamTemplate("code-review") });
    const sidebar = await getSidebar(db, workspaceId);
    expect(sidebar.map((d) => d.name)).toEqual(["Marketing", "Engineering"]);

    const [welcome] = await db
      .select({ body: message.body })
      .from(message)
      .innerJoin(room, eq(room.id, message.roomId))
      .where(eq(room.teamId, teams[0]?.id as string));
    expect(welcome?.body).toBe(
      "Lia, Téo, and Bia just joined the office. Say hi or make your first request.",
    );
  });
});

describe.skipIf(!url)("hub read models (Postgres)", () => {
  it("run against a real database", async () => {
    const {
      createDb: open,
      getAttention,
      getRecentActivity,
      getTeamStats,
      getWeekSeries,
    } = await import("../src/index.ts");
    const db = open(url as string, { max: 1 });
    const someWorkspace = "00000000-0000-0000-0000-000000000000";
    try {
      expect(await getWeekSeries(db, someWorkspace)).toHaveLength(7);
      expect((await getTeamStats(db, someWorkspace)).size).toBe(0);
      expect((await getAttention(db, someWorkspace)).deliveryApprovals).toBe(0);
      expect(await getRecentActivity(db, someWorkspace)).toEqual([]);
    } finally {
      await db.close();
    }
  });
});
