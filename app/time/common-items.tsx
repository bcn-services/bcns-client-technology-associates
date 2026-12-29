"use client";

import { appendItem } from "@/lib/time/append";

/**
 * "Common items" select under a free-text box: choosing one adds it to the box, then the select resets.
 * `targetId` writes into an uncontrolled field; `onPick` serves a controlled one. No `name`, so it is never posted.
 */
export function CommonItems({ id, items, targetId, onPick }: {
  id: string;
  items: string[];
  targetId?: string;
  onPick?: (item: string) => void;
}) {
  if (!items.length) return null;
  return (
    <span className="flex items-center gap-2 text-sm">
      {/* The label must not wrap the select: its option texts would become part of the label. */}
      <label htmlFor={id}>Common items</label>
      <select id={id} value="" className="min-w-0 max-w-xs rounded border border-slate-300 px-2 py-1"
        onChange={(e) => {
          const item = e.target.value;
          if (!item) return;
          const box = targetId ? (document.getElementById(targetId) as HTMLTextAreaElement | null) : null;
          if (box) box.value = appendItem(box.value, item);
          onPick?.(item);
        }}>
        <option value="">Choose…</option>
        {items.map((i) => <option key={i} value={i}>{i}</option>)}
      </select>
    </span>
  );
}
