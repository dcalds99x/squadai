import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ToolDecision } from "@/components/tool-decision";
import { RetryButton } from "./retry-button";

export interface BoardItem {
  id: string;
  title: string;
  kind: string;
  status: "in_progress" | "awaiting_approval" | "delivered" | "cancelled";
  requestId: string;
  requestStatus: string;
  error: string | null;
  versions: number;
  adjustmentCount: number;
  pendingKind: "checkpoint" | "tool" | null;
  pendingId: string | null;
  stepsDone: number;
  stepsPlanned: number | null;
  currentAgent: string | null;
  currentKind: string | null;
}

type Column = "queued" | "working" | "needsYou" | "done";

/** Where a delivery sits on the board. */
export function columnOf(d: BoardItem): Column | null {
  if (d.status === "cancelled") return null;
  if (d.status === "delivered") return "done";
  if (d.status === "awaiting_approval" || d.requestStatus === "failed" || d.pendingKind)
    return "needsYou";
  if (d.requestStatus === "queued" && d.stepsDone === 0 && !d.currentAgent) return "queued";
  return "working";
}

const DONE_SHOWN = 6;

/**
 * The team's work as a board: what is queued, being worked on (with live
 * progress), waiting on you (with the action right on the card) and done.
 * Cards open in the side peek, so you never leave the team.
 */
export async function Board({
  items,
  peekHref,
}: {
  items: BoardItem[];
  peekHref: (id: string) => string;
}) {
  const t = await getTranslations("team.board");
  const tk = await getTranslations("team.stepKinds");
  const columns: { key: Column; tone: string }[] = [
    { key: "queued", tone: "text-ink-2" },
    { key: "working", tone: "text-brand-strong" },
    { key: "needsYou", tone: "text-warn" },
    { key: "done", tone: "text-ok" },
  ];
  const grouped = new Map<Column, BoardItem[]>(columns.map((c) => [c.key, []]));
  for (const d of items) {
    const c = columnOf(d);
    if (c) grouped.get(c)?.push(d);
  }
  const kindLabel = (kind: string | null) =>
    kind &&
    [
      "research",
      "draft",
      "review",
      "discussion",
      "summary",
      "contribution",
      "synthesis",
      "triage",
      "plan",
      "checkpoint",
    ].includes(kind)
      ? tk(kind as "draft")
      : "";

  return (
    <section
      aria-label={t("label")}
      className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:grid-cols-4"
    >
      {columns.map(({ key, tone }) => {
        const all = grouped.get(key) ?? [];
        const shown = key === "done" ? all.slice(0, DONE_SHOWN) : all;
        return (
          <div key={key} className="flex min-w-0 flex-col gap-2.5">
            <div className="flex items-center justify-between px-1">
              <strong className="text-[13px]">{t(`columns.${key}`)}</strong>
              <span className={`text-[13px] font-semibold ${all.length ? tone : "text-subtle"}`}>
                {all.length}
              </span>
            </div>
            {all.length === 0 && (
              <p className="rounded-[14px] border border-dashed border-line-strong px-3 py-4 text-[13px] text-muted">
                {t(`empty.${key}`)}
              </p>
            )}
            {shown.map((d) => {
              const failed = d.requestStatus === "failed";
              const planned = Math.max(d.stepsPlanned ?? 0, d.stepsDone + 1);
              const progress = Math.min(95, Math.round((d.stepsDone / planned) * 100));
              const highlight = key === "needsYou";
              return (
                <article
                  key={d.id}
                  className={`flex flex-col gap-2 rounded-[14px] bg-surface p-3 transition hover:shadow-[0_6px_18px_rgba(27,29,42,0.08)] ${
                    highlight ? "border-2 border-brand" : "border border-line"
                  } ${key === "done" ? "opacity-90" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate rounded-full bg-canvas px-2 py-0.5 text-[11px] font-semibold text-ink-2">
                      {d.kind}
                    </span>
                    {d.versions > 0 && (
                      <span className="shrink-0 text-[11px] text-subtle">
                        {t("versions", { count: d.versions })}
                      </span>
                    )}
                  </div>
                  <Link
                    href={peekHref(d.id)}
                    scroll={false}
                    className="text-[14px] leading-snug font-semibold text-ink hover:text-brand-strong"
                  >
                    {d.title}
                  </Link>

                  {key === "working" && (
                    <>
                      <span className="text-[12px] text-ink-2">
                        {d.currentAgent
                          ? t("now", { agent: d.currentAgent, step: kindLabel(d.currentKind) })
                          : t("starting")}
                      </span>
                      <span
                        role="progressbar"
                        aria-label={t("progress")}
                        aria-valuenow={progress}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="block h-1.5 overflow-hidden rounded-full bg-[#EEF0F6]"
                      >
                        <span
                          className="block h-full rounded-full bg-brand transition-[width] duration-500"
                          style={{ width: `${Math.max(6, progress)}%` }}
                        />
                      </span>
                    </>
                  )}

                  {key === "queued" && (
                    <span className="text-[12px] text-subtle">{t("queued")}</span>
                  )}

                  {key === "needsYou" &&
                    (failed ? (
                      <div className="flex flex-col gap-2 rounded-xl bg-[#FDECEC] p-2.5 text-[12px] text-danger">
                        <span>{d.error ?? t("stuck")}</span>
                        <RetryButton requestId={d.requestId} />
                      </div>
                    ) : d.pendingKind && d.pendingId ? (
                      <div className="flex flex-col gap-2">
                        <span className="text-[12px] font-medium text-warn">
                          {d.pendingKind === "checkpoint" ? t("checkpoint") : t("tool")}
                        </span>
                        <ToolDecision
                          compact
                          approvalId={d.pendingId}
                          checkpoint={d.pendingKind === "checkpoint"}
                        />
                      </div>
                    ) : (
                      <span className="text-[12px] font-medium text-warn">{t("review")}</span>
                    ))}

                  {key === "done" && (
                    <span className="text-[12px] text-ok">
                      {d.adjustmentCount === 0
                        ? t("firstPass")
                        : t("afterChanges", { count: d.adjustmentCount })}
                    </span>
                  )}
                </article>
              );
            })}
            {key === "done" && all.length > DONE_SHOWN && (
              <span className="px-1 text-[12px] text-subtle">
                {t("moreDone", { count: all.length - DONE_SHOWN })}
              </span>
            )}
          </div>
        );
      })}
    </section>
  );
}
