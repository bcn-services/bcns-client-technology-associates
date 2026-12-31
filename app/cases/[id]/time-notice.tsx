"use client";

import { useEffect, useRef } from "react";

/** Shown after editing time from this page. Scrolls itself into view: Next 14 drops the #hash from an action's redirect. */
export function TimeNotice({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.scrollIntoView({ block: "center" }), []);
  return <p ref={ref} role="status" className="text-sm text-green-700">{text}</p>;
}
