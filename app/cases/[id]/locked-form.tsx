"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { SaSubmit } from "./sa-submit";

const Locked = createContext(true);

/**
 * The record is editable as it opens. Only fields that re-link the case to another record (wrapped in <Relink>)
 * stay disabled until unlocked; a disabled field is not submitted, so the save leaves it alone. The server drops
 * those fields unless the form carries `relink` (see dropLocked).
 */
export function LockedForm({ action, children }: { action: (formData: FormData) => void | Promise<void>; children: ReactNode }) {
  const [locked, setLocked] = useState(true);
  return (
    <form action={action} className="space-y-6">
      {!locked && <input type="hidden" name="relink" value="1" />}
      <div className="flex flex-wrap items-center gap-2">
        <SaSubmit label="Save" />
        <button type="button" onClick={() => setLocked((l) => !l)} aria-pressed={!locked} className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100">
          {locked ? "Unlock attorney / client" : "Lock attorney / client"}
        </button>
        {locked && <span className="text-sm text-slate-500">Attorney, client and inquiry are locked.</span>}
      </div>
      <Locked.Provider value={locked}>{children}</Locked.Provider>
    </form>
  );
}

export function Relink({ children }: { children: ReactNode }) {
  return <fieldset disabled={useContext(Locked)} className="min-w-0">{children}</fieldset>;
}
