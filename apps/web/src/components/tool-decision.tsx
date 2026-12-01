"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { decideToolAction } from "@/app/(office)/actions-tools";

/** Allow / don't allow a tool, or (for a checkpoint) go on / stop here. */
export function ToolDecision({
  approvalId,
  checkpoint = false,
  compact = false,
}: {
  approvalId: string;
  checkpoint?: boolean;
  /** Smaller buttons, for narrow cards on the board. */
  compact?: boolean;
}) {
  const t = useTranslations("waiting");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const decide = (allow: boolean) =>
    start(async () => {
      const result = await decideToolAction(approvalId, allow);
      setError(result.error ?? null);
    });
  const size = compact ? "h-9 px-3 text-[13px]" : "h-11 px-4 text-sm";
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => decide(false)}
          className={`${size} whitespace-nowrap rounded-xl border border-line-strong bg-surface font-semibold disabled:opacity-60`}
        >
          {checkpoint ? t("stop") : t("deny")}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => decide(true)}
          className={`${size} whitespace-nowrap rounded-xl bg-brand font-semibold text-white disabled:opacity-60`}
        >
          {pending ? "…" : checkpoint ? t("continue") : t("allow")}
        </button>
      </div>
      {error && (
        <span role="alert" className="text-xs text-warn">
          {error}
        </span>
      )}
    </div>
  );
}
