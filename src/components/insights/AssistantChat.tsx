"use client";

import { useState } from "react";

interface Turn {
  question: string;
  answer?: string;
  mode?: "ai" | "rules";
  notice?: string;
  error?: string;
}

const EXAMPLES = [
  "Why was revenue lower this week?",
  "Which products are losing sales?",
  "What were my busiest hours?",
  "Which coupons performed best?",
];

export function AssistantChat({ aiEnabled }: { aiEnabled: boolean }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  async function ask(question: string) {
    const q = question.trim();
    if (q.length < 2 || busy) return;
    setInput("");
    setBusy(true);
    setTurns((t) => [...t, { question: q }]);
    try {
      const res = await fetch("/api/ai/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      const body = await res.json().catch(() => ({}));
      setTurns((t) => {
        const copy = [...t];
        copy[copy.length - 1] = res.ok
          ? { question: q, answer: body.data.answer, mode: body.data.mode, notice: body.data.notice }
          : { question: q, error: body?.error?.message ?? "Something went wrong" };
        return copy;
      });
    } catch {
      setTurns((t) => {
        const copy = [...t];
        copy[copy.length - 1] = { question: q, error: "Could not reach the server" };
        return copy;
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Ask about your restaurant" className="mb-8 rounded-lg border border-line bg-white p-4 font-sans">
      <h2 className="font-display text-lg text-ink">Ask about your restaurant</h2>
      <p className="mb-3 text-xs text-slate">
        Answers come from your real data.{" "}
        {aiEnabled
          ? "A language model writes the answer using read-only data lookups."
          : "AI answers are off (no API key set), so replies use built-in rules on the same data."}{" "}
        It can read and analyse, but it can&rsquo;t change anything.
      </p>
      <div className="mb-3 flex flex-wrap gap-2">
        {EXAMPLES.map((e) => (
          <button
            key={e}
            onClick={() => ask(e)}
            disabled={busy}
            className="rounded-full border border-line px-3 py-1 text-xs text-slate hover:border-accent disabled:opacity-50"
          >
            {e}
          </button>
        ))}
      </div>
      <div className="space-y-3" aria-live="polite">
        {turns.map((t, i) => (
          <div key={i} className="text-sm">
            <p className="font-medium text-ink">{t.question}</p>
            {t.error ? (
              <p role="alert" className="text-danger">{t.error}</p>
            ) : t.answer === undefined ? (
              <p className="text-slate-light">Looking at your data…</p>
            ) : (
              <>
                <p className="whitespace-pre-wrap text-ink">{t.answer}</p>
                {t.notice && <p className="text-xs text-slate-light">{t.notice}</p>}
              </>
            )}
          </div>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask(input);
        }}
        className="mt-3 flex gap-2"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={500}
          aria-label="Your question"
          placeholder="e.g. What is my average order value?"
          className="flex-1 rounded-md border border-line px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-ink px-4 py-2 text-sm text-paper hover:bg-accent-deep disabled:opacity-50"
        >
          Ask
        </button>
      </form>
    </section>
  );
}
