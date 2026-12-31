"use client";

import { useState } from "react";
import { clockHours } from "@/lib/time/timer";

const input = "rounded border border-slate-300 px-2 py-1";

/** Optional start and stop times that fill the form's Hours box. No `name`s: only Hours is posted and saved. */
export function ClockTimes() {
  const [t, setT] = useState({ start: "", stop: "" });
  const bad = !!t.start && !!t.stop && clockHours(t.start, t.stop) === null;
  const change = (k: "start" | "stop", value: string) => {
    const next = { ...t, [k]: value };
    setT(next);
    const hours = next.start && next.stop ? clockHours(next.start, next.stop) : null;
    const box = document.getElementById("t-hours") as HTMLInputElement | null;
    if (hours && box) box.value = hours;
  };
  return (
    <div className="flex flex-wrap items-end gap-3 text-sm">
      <label htmlFor="t-start" className="grid gap-1">Start time
        <input id="t-start" type="time" value={t.start} onChange={(e) => change("start", e.target.value)} className={input} />
      </label>
      <label htmlFor="t-stop" className="grid gap-1">Stop time
        <input id="t-stop" type="time" value={t.stop} onChange={(e) => change("stop", e.target.value)} className={input} />
      </label>
      <span className="py-1 text-slate-500">Optional. Fills in Hours.</span>
      {bad && <p role="alert" className="w-full text-amber-800">Stop must be later than Start, so Hours was not changed. Check AM and PM.</p>}
    </div>
  );
}
