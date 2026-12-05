"use client";

import { useEffect, useState } from "react";

import { STATUS_LINE_STEPS_MS } from "../../constants/config";
import { TEXT } from "../../constants/text";

const lines = TEXT.vi.chat.statusLine;

/**
 * "LaviAgent is thinking", in words: what it is doing, then a reassurance when the wait
 * grows. The dot pulses only without reduced motion; the text alone carries the state.
 */
export function StatusLine() {
  const [step, setStep] = useState(0);

  useEffect(() => {
    const timers = STATUS_LINE_STEPS_MS.map((delay, index) =>
      window.setTimeout(() => setStep(index + 1), delay),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);

  return (
    <span role="status" className="inline-flex items-center gap-2 py-0.5 text-charcoal/70">
      <span
        aria-hidden="true"
        className="size-2 shrink-0 rounded-full bg-emerald-brand motion-safe:animate-pulse"
      />
      <span>{lines[Math.min(step, lines.length - 1)]}</span>
    </span>
  );
}
