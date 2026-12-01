import { getDb, getDeliveryPage } from "@squadai/db";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DecisionBar } from "@/components/decision-bar";
import { LiveDraft } from "@/components/live-draft";
import { Markdown } from "@/components/markdown";
import { StatusPill } from "@/components/status";
import { getContentText } from "@/lib/content";
import { PeekClose } from "./peek-close";

/**
 * A delivery opened from the board, in a panel over the team: the latest
 * version, the live draft while it's being written, and the decision. The full
 * page is one click away.
 */
export async function DeliveryPeek({
  workspaceId,
  deliveryId,
  closeHref,
}: {
  workspaceId: string;
  deliveryId: string;
  closeHref: string;
}) {
  const raw = await getDeliveryPage(getDb(), workspaceId, deliveryId);
  if (!raw) return null;
  const [t, text] = await Promise.all([getTranslations("team.peek"), getContentText()]);
  const latest = raw.versions.at(-1);
  const status =
    raw.requestStatus === "failed" && raw.status === "in_progress" ? "failed" : raw.status;

  return (
    <>
      <Link
        href={closeHref}
        scroll={false}
        aria-label={t("close")}
        className="fixed inset-0 z-30 bg-ink/20 backdrop-blur-[1px]"
      />
      <aside
        aria-label={raw.title}
        className="msg-in fixed inset-y-0 right-0 z-40 flex w-full max-w-[720px] flex-col border-line border-l bg-canvas shadow-[0_0_40px_rgba(27,29,42,0.18)]"
      >
        <header className="flex flex-wrap items-start gap-3 sm:flex-nowrap border-line border-b bg-surface px-6 py-4">
          <div className="order-last flex min-w-0 grow basis-full flex-col gap-1.5 sm:order-none sm:basis-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold">
                {text.c(raw.kind)}
              </span>
              <StatusPill status={status} />
            </div>
            <h2 className="font-display text-xl leading-tight font-bold">{raw.title}</h2>
          </div>
          <Link
            href={`/deliveries/${raw.id}`}
            className="ml-auto inline-flex h-10 shrink-0 items-center rounded-xl border border-line-strong bg-surface px-3 text-sm font-semibold hover:border-ink-2"
          >
            {t("open")}
          </Link>
          <PeekClose href={closeHref} label={t("close")} />
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
          {(raw.status === "in_progress" || raw.status === "awaiting_approval") && (
            <LiveDraft requestId={raw.requestId} versions={raw.versions.length} />
          )}
          {latest ? (
            <article className="rounded-[18px] border border-line bg-surface p-6">
              <span className="mb-3 block text-xs text-subtle">{text.version(latest.label)}</span>
              <Markdown>{latest.content}</Markdown>
            </article>
          ) : (
            <p className="rounded-2xl border border-dashed border-line-strong p-5 text-sm text-muted">
              {t("noVersion")}
            </p>
          )}
          {raw.status === "awaiting_approval" && (
            <DecisionBar
              deliveryId={raw.id}
              reviewerName={raw.credits.at(-1)?.agentName ?? t("team")}
            />
          )}
        </div>
      </aside>
    </>
  );
}
