/**
 * Start/stop timer for /time — pure logic; app/time/timer.tsx owns localStorage and the DOM.
 * State lives in localStorage only (never the DB) under TIMER_KEY as JSON:
 *   { "caseId": "90001", "startedAt": 1757680000000, "description": "draft note", "stoppedAt"?: 1757682400000 }
 * startedAt/stoppedAt are epoch ms from the injected clock. stoppedAt present = stopped, form filled,
 * awaiting "Add entry" (key cleared on the ?added=1 render) or "Discard".
 */
import { firmToday } from "../cases/presets";

export const TIMER_KEY = "ta.timer";
export const NEED_CASE = "Enter a case number first";
export const ONE_TIMER = "Stop the running timer first";

export type TimerState = { caseId: string; startedAt: number; description: string; stoppedAt?: number };
export type Fill = { case: string; date: string; hours: string; description: string };

const HUNDREDTH_MS = 36_000; // 0.01 h

/** Elapsed ms → hours string rounded to the nearest 0.01, never below 0.01 (integer hundredths, no float drift). */
export function roundHours(ms: number): string {
  return String(Math.max(1, Math.round(ms / HUNDREDTH_MS)) / 100);
}

/** Two "HH:MM" clock times on one day → hours string; null unless the second is later. */
export function clockHours(start: string, stop: string): string | null {
  const ms = Date.parse(`1970-01-01T${stop}Z`) - Date.parse(`1970-01-01T${start}Z`);
  return ms > 0 ? roundHours(ms) : null;
}

/** Elapsed ms → "h:mm:ss". */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

/** Stored value → state; missing, unparseable or wrong-shaped → null (treated as no timer, so Start can recover). */
export function parseTimer(raw: string | null | undefined): TimerState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v.caseId !== "string" || !Number.isFinite(v.startedAt) || typeof v.description !== "string") return null;
    if (v.stoppedAt !== undefined && !Number.isFinite(v.stoppedAt)) return null;
    return v as TimerState;
  } catch {
    return null;
  }
}

/** Start: refused while any timer (running or stopped) is stored, or when the form's Case is empty. */
export function startTimer(raw: string | null, caseValue: string, description: string, now: number): { error: string } | { state: TimerState } {
  if (parseTimer(raw)) return { error: ONE_TIMER };
  const caseId = caseValue.trim();
  if (!caseId) return { error: NEED_CASE };
  return { state: { caseId, startedAt: now, description } };
}

export const elapsedMs = (s: TimerState, now: number) => (s.stoppedAt ?? now) - s.startedAt;

/** Same-tab signal: dispatched on window after every write/clear of TIMER_KEY (`storage` fires only in other tabs). */
export const TIMER_EVENT = "ta-timer-change";

/** Elapsed ms → "h:mm" (floored minutes, never negative). */
export function formatHm(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

/** Header indicator view of the stored value: null when absent or invalid, else the case and its label text. */
export function indicatorView(raw: string | null | undefined, now: number): { caseId: string; text: string; stopped: boolean } | null {
  const s = parseTimer(raw);
  if (!s) return null;
  const stopped = s.stoppedAt !== undefined;
  return { caseId: s.caseId, stopped, text: `⏱ Case ${s.caseId} · ${formatHm(elapsedMs(s, now))}${stopped ? " stopped" : ""}` };
}

/** Stop at `now`: the stored state gains stoppedAt; rounding happens here, client-side, only. */
export function stopTimer(s: TimerState, now: number): TimerState {
  return s.stoppedAt === undefined ? { ...s, stoppedAt: now } : s;
}

/** Values a stopped timer writes into the entry form. Date is the firm-local day of the stop. */
export function fillFor(s: TimerState): Fill {
  const stoppedAt = s.stoppedAt ?? s.startedAt;
  return { case: s.caseId, date: firmToday(new Date(stoppedAt)), hours: roundHours(stoppedAt - s.startedAt), description: s.description };
}
