"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type Snippet = { label: string; code: string };

const frame = "overflow-hidden rounded-xl border border-stone-200 bg-stone-50";
const toolbar = "flex min-h-12 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-stone-200 px-3 py-1.5";

function Source({ code, title }: { code: string; title: string }) {
  return (
    <pre tabIndex={0} aria-label={title} className="overflow-x-auto px-4 py-4 font-mono text-xs leading-6 text-stone-800">
      <code>{code}</code>
    </pre>
  );
}

export function CodeExample({ title, snippets }: { title: string; snippets: Snippet[] }) {
  const first = snippets[0]!;
  const [language, setLanguage] = useState(first.label);
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const snippet = snippets.find(({ label }) => label === language) ?? first;

  async function copy() {
    try {
      await navigator.clipboard.writeText(snippet.code);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  const copyButton = (
    <button type="button" onClick={copy} aria-label={`Copy ${title}`}
      className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-stone-600 hover:bg-stone-200/70">
      {status === "copied" ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      <span aria-live="polite">{status === "copied" ? "Copied" : status === "failed" ? "Try again" : "Copy"}</span>
    </button>
  );

  if (snippets.length === 1) {
    return (
      <div className={frame}>
        <div className={toolbar}>
          <span className="px-1 text-xs font-medium text-stone-600">{title}</span>
          {copyButton}
        </div>
        <Source code={first.code} title={title} />
      </div>
    );
  }

  return (
    <Tabs value={language} onValueChange={(value) => { setLanguage(value); setStatus("idle"); }} className={`gap-0 ${frame}`}>
      <div className={toolbar}>
        <TabsList aria-label={title}>
          {snippets.map(({ label }) => <TabsTrigger key={label} value={label}>{label}</TabsTrigger>)}
        </TabsList>
        {copyButton}
      </div>
      {snippets.map(({ label, code }) => (
        <TabsContent key={label} value={label} className="min-w-0">
          <Source code={code} title={title} />
        </TabsContent>
      ))}
    </Tabs>
  );
}
