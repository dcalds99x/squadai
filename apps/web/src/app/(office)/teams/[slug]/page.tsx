import { getDb, getRequestOptions, getTeamBoard } from "@squadai/db";
import { Avatar } from "@squadai/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { deleteTeamAction } from "@/app/(office)/actions";
import { CollapsibleRoom, RoomFoldButton } from "@/components/collapsible-room";
import { ConfirmAction } from "@/components/confirm-action";
import { FlowDiagram, flowNodes } from "@/components/flow-diagram";
import { LiveRefresh } from "@/components/live-refresh";
import { RequestForm } from "@/components/request-form";
import { Room } from "@/components/room";
import { getContentText, localizeOptions } from "@/lib/content";
import { env } from "@/lib/env";
import { formatPercent, formatUsdMicros } from "@/lib/format";
import { requireOffice } from "@/lib/session";
import { Board } from "./board";
import { DeliveryPeek } from "./peek";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ view?: string; peek?: string }>;
};

const VIEWS = ["board", "flows", "members"] as const;
type View = (typeof VIEWS)[number];

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { workspace } = await requireOffice();
  const team = await getTeamBoard(getDb(), workspace.id, (await params).slug);
  if (!team) return { title: (await getTranslations("team"))("fallbackTitle") };
  return { title: (await getContentText()).c(team.name) };
}

/**
 * A team's workspace, laid out like a chat app: the team and its numbers on
 * top, its work on a board in the middle, the request box docked at the
 * bottom, and the room as a side panel that folds away.
 */
export default async function TeamPage({ params, searchParams }: Props) {
  const { user, workspace } = await requireOffice();
  const [t, locale] = await Promise.all([getTranslations("team"), getLocale()]);
  const db = getDb();
  const { slug } = await params;
  const { view: rawView, peek } = await searchParams;
  const view: View = VIEWS.find((v) => v === rawView) ?? "board";
  const [raw, rawOptions, text] = await Promise.all([
    getTeamBoard(db, workspace.id, slug),
    getRequestOptions(db, workspace.id),
    getContentText(),
  ]);
  if (!raw) notFound();
  const team = {
    ...raw,
    name: text.c(raw.name),
    department: text.c(raw.department),
    description: text.c(raw.description),
    agents: raw.agents.map((a) => ({ ...a, role: text.c(a.role), bio: text.c(a.bio) })),
    playbooks: raw.playbooks.map((p) => ({
      ...p,
      name: text.c(p.name),
      description: text.c(p.description),
    })),
    deliveries: raw.deliveries.map((d) => ({ ...d, kind: text.c(d.kind) })),
  };
  const teamOptions = localizeOptions(rawOptions, text).filter((o) => o.id === team.id);
  const tz = env().SQUADAI_TIMEZONE;
  const agentByKey = new Map(team.agents.map((a) => [a.key, a]));
  const nameOf = (key: string) => agentByKey.get(key)?.name ?? key;
  const lead = agentByKey.get(team.leadKey ?? "") ?? team.agents[0];
  const working = team.agents.filter((a) => team.presence.has(a.id)).map((a) => a.name);

  const base = `/teams/${team.slug}`;
  const hrefFor = (next: { view?: View; peek?: string | null }) => {
    const q = new URLSearchParams();
    const v = next.view ?? view;
    if (v !== "board") q.set("view", v);
    const p = next.peek === undefined ? peek : next.peek;
    if (p) q.set("peek", p);
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };

  const metrics = [
    { label: t("metrics.deliveredWeek"), value: String(team.metrics.deliveredWeek) },
    {
      label: t("metrics.firstPass"),
      value:
        team.metrics.firstPassRate === null
          ? "—"
          : formatPercent(team.metrics.firstPassRate, locale),
    },
    {
      label: t("metrics.waiting"),
      value: String(team.metrics.waiting),
      warn: team.metrics.waiting > 0,
    },
    { label: t("metrics.spend"), value: formatUsdMicros(team.metrics.spendMicros, locale) },
  ];

  return (
    <div className="flex min-h-screen flex-wrap items-stretch lg:min-h-0 lg:flex-1 lg:flex-nowrap lg:overflow-hidden">
      <main className="flex min-w-0 flex-[999_1_560px] flex-col lg:min-h-0">
        <div className="min-h-0 flex-1 lg:overflow-y-auto">
          <div className="page">
            <header className="page-header">
              <div className="page-heading">
                <span className="page-eyebrow">{team.department}</span>
                <div className="flex flex-wrap items-center gap-3">
                  <h1 className="page-title">{team.name}</h1>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                      working.length > 0 ? "bg-ok-soft text-ok" : "bg-canvas text-subtle"
                    }`}
                  >
                    <span
                      className={`size-1.5 rounded-full ${working.length > 0 ? "animate-pulse bg-ok" : "bg-subtle"}`}
                    />
                    {working.length > 0
                      ? t("status.working", { count: working.length })
                      : t("status.idle")}
                  </span>
                </div>
                <p className="page-intro">{team.description}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <ul aria-label={t("people")} className="flex items-center">
                  {team.agents.map((a, i) => (
                    <li key={a.id} className={i > 0 ? "-ml-2" : ""}>
                      <Link
                        href={`/agents/${a.id}`}
                        title={`${a.name} · ${a.role}`}
                        className="block rounded-full ring-2 ring-surface transition hover:z-10 hover:-translate-y-0.5"
                      >
                        <Avatar
                          spec={a.avatar}
                          name={a.name}
                          size={36}
                          presence={team.presence.has(a.id) ? "working" : "free"}
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
                <LiveRefresh teamId={team.id} />
                {workspace.role !== "member" && (
                  <ConfirmAction
                    danger
                    label={t("remove.label")}
                    question={t("remove.question", { team: team.name })}
                    detail={t("remove.detail")}
                    confirmLabel={t("remove.confirm")}
                    keepLabel={t("remove.keep")}
                    pendingLabel={t("remove.working")}
                    run={deleteTeamAction.bind(null, team.id)}
                  />
                )}
              </div>
            </header>

            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {metrics.map((m) => (
                <div
                  key={m.label}
                  className="flex flex-col gap-0.5 rounded-2xl border border-line bg-surface px-4 py-3"
                >
                  <dt className="text-xs text-subtle">{m.label}</dt>
                  <dd
                    className={`font-display text-xl font-bold ${m.warn ? "text-warn" : "text-ink"}`}
                  >
                    {m.value}
                  </dd>
                </div>
              ))}
            </dl>

            <nav aria-label={t("tabs.label")} className="-mb-2 flex gap-1 border-line border-b">
              {VIEWS.map((v) => (
                <Link
                  key={v}
                  href={hrefFor({ view: v, peek: null })}
                  scroll={false}
                  aria-current={view === v ? "page" : undefined}
                  className={`-mb-px border-b-2 px-3 py-2.5 text-sm ${
                    view === v
                      ? "border-brand font-semibold text-ink"
                      : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  {t(`tabs.${v}`)}
                </Link>
              ))}
            </nav>

            {view === "board" && (
              <Board items={team.deliveries} peekHref={(id) => hrefFor({ peek: id })} />
            )}

            {view === "flows" && (
              <section
                aria-label={t("howWeWork")}
                className="grid grid-cols-1 gap-3 md:grid-cols-2"
              >
                <div className="flex flex-col gap-2.5 rounded-2xl border border-brand/40 bg-surface p-4">
                  <strong className="text-[15px]">{t("openRequest")}</strong>
                  <span className="text-[13px] leading-snug text-muted">
                    {t("openRequestHint", { lead: lead?.name ?? "" })}
                  </span>
                  <FlowDiagram
                    label={t("openRequest")}
                    nodes={flowNodes({ mode: "adaptive", lead: lead?.name ?? "" }, nameOf)}
                    approval
                  />
                </div>
                {team.playbooks.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-col gap-2.5 rounded-2xl border border-line bg-surface p-4"
                  >
                    <strong className="text-[15px]">{p.name}</strong>
                    <span className="text-[13px] leading-snug text-muted">{p.description}</span>
                    <FlowDiagram
                      label={p.name}
                      nodes={flowNodes(p, nameOf)}
                      approval={p.requiresApproval}
                    />
                  </div>
                ))}
              </section>
            )}

            {view === "members" && (
              <ul
                aria-label={t("people")}
                className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3"
              >
                {team.agents.map((a) => {
                  const doing = team.presence.get(a.id);
                  return (
                    <li key={a.id}>
                      <Link
                        href={`/agents/${a.id}`}
                        className="flex h-full gap-3 rounded-2xl border border-line bg-surface p-4 hover:border-brand"
                      >
                        <Avatar
                          spec={a.avatar}
                          name={a.name}
                          size={44}
                          presence={doing ? "working" : "free"}
                          decorative
                        />
                        <span className="flex min-w-0 flex-col gap-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <strong>{a.name}</strong>
                            {a.key === lead?.key && (
                              <span className="rounded-full bg-brand-wash px-2 py-0.5 text-[11px] font-bold text-brand-strong">
                                {t("lead")}
                              </span>
                            )}
                          </span>
                          <span className="text-xs text-subtle">
                            {doing ? text.c(doing.task) : a.role}
                          </span>
                          <span className="line-clamp-2 text-[13px] text-muted">{a.bio}</span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* The request box, docked like a chat app's. */}
        <div className="border-line border-t bg-canvas/90 px-5 py-3 backdrop-blur sm:px-8">
          <div className="mx-auto w-full max-w-[760px] rounded-[18px] border border-line-strong bg-surface px-4 py-3 shadow-[0_10px_30px_rgba(27,29,42,0.08)] focus-within:border-brand">
            <RequestForm
              teams={teamOptions}
              defaultTeamId={team.id}
              stay
              docked
              placeholder={t("placeholder", { team: team.name })}
            />
          </div>
        </div>
      </main>

      <CollapsibleRoom openLabel={t("roomOpen")}>
        <Room
          teamId={team.id}
          messages={team.messages}
          people={team.agents.length}
          working={working}
          timeZone={tz}
          agents={team.agents.map((a) => ({ name: a.name, avatar: a.avatar }))}
          activity={team.agents.flatMap((a) => {
            const doing = team.presence.get(a.id);
            return doing ? [{ name: a.name, avatar: a.avatar, task: text.c(doing.task) }] : [];
          })}
          userName={user.name}
          headerAction={<RoomFoldButton label={t("roomFold")} />}
        />
      </CollapsibleRoom>

      {/* Only this team's deliveries: anything else in the URL is ignored. */}
      {peek && team.deliveries.some((d) => d.id === peek) && (
        <DeliveryPeek
          workspaceId={workspace.id}
          deliveryId={peek}
          closeHref={hrefFor({ peek: null })}
        />
      )}
    </div>
  );
}
