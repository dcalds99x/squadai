"use client";

import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

const Fold = createContext<{ close(): void } | null>(null);

function PanelIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm11 0v14" />
    </svg>
  );
}

/**
 * The room as a panel you can fold away, like a chat app's side panel. Folded,
 * it stays mounted (live text keeps arriving) and a slim strip reopens it.
 * The choice is remembered per browser. Desktop only; phones keep it inline.
 */
export function CollapsibleRoom({
  children,
  openLabel,
}: {
  children: ReactNode;
  openLabel: string;
}) {
  const [open, setOpen] = useState(true);

  useEffect(() => {
    try {
      setOpen(localStorage.getItem("squadai.room.open") !== "0");
    } catch {}
  }, []);

  const toggle = (next: boolean) => {
    setOpen(next);
    try {
      localStorage.setItem("squadai.room.open", next ? "1" : "0");
    } catch {}
  };

  return (
    <Fold.Provider value={{ close: () => toggle(false) }}>
      {!open && (
        <button
          type="button"
          onClick={() => toggle(true)}
          aria-label={openLabel}
          title={openLabel}
          className="hidden w-12 flex-none flex-col items-center gap-3 border-line border-l bg-surface pt-5 text-subtle hover:text-ink lg:flex"
        >
          <PanelIcon />
          <span className="text-xs font-semibold [writing-mode:vertical-rl]">{openLabel}</span>
        </button>
      )}
      <div className={`contents ${open ? "" : "lg:[&>aside]:hidden"}`}>{children}</div>
    </Fold.Provider>
  );
}

/** The fold button in the room's header. */
export function RoomFoldButton({ label }: { label: string }) {
  const fold = useContext(Fold);
  if (!fold) return null;
  return (
    <button
      type="button"
      onClick={fold.close}
      aria-label={label}
      title={label}
      className="hidden size-9 place-items-center rounded-lg text-subtle hover:bg-canvas hover:text-ink lg:grid"
    >
      <PanelIcon />
    </button>
  );
}
