"use client";

import { useState } from "react";
import { Bug, Lightbulb, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Segmented, SegmentedItem } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import type { Messages } from "@/lib/i18n/messages";

type Kind = "feature" | "feedback" | "bug";

export function FeedbackModal({
  open,
  onClose,
  messages,
}: {
  open: boolean;
  onClose: () => void;
  messages: Messages;
}) {
  const [kind, setKind] = useState<Kind>("feature");
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setStatus("");
    const res = await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind,
        message: message.trim(),
        email: email.trim() || null,
      }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setStatus(messages.feedbackFailed);
      return;
    }
    setStatus(messages.feedbackSent);
    setMessage("");
    setEmail("");
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="overscroll-contain sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{messages.feedbackTitle}</DialogTitle>
          <DialogDescription>{messages.feedbackDescription}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit}>
          <FieldGroup className="gap-5">
            <Field>
              <FieldLabel>{messages.feedbackTypeLabel}</FieldLabel>
              <Segmented value={kind} onValueChange={(v) => setKind(v as Kind)} className="w-full">
                <SegmentedItem value="feature">
                  <Lightbulb data-icon="inline-start" />
                  {messages.feedbackKindFeature}
                </SegmentedItem>
                <SegmentedItem value="feedback">
                  <MessageSquare data-icon="inline-start" />
                  {messages.feedbackKindFeedback}
                </SegmentedItem>
                <SegmentedItem value="bug">
                  <Bug data-icon="inline-start" />
                  {messages.feedbackKindBug}
                </SegmentedItem>
              </Segmented>
            </Field>
            <Field>
              <FieldLabel htmlFor="feedback-message">{messages.feedbackMessageLabel}</FieldLabel>
              <Textarea
                id="feedback-message"
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={messages.feedbackMessagePlaceholder}
                className="min-h-[120px]"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="feedback-email">{messages.feedbackEmailLabel}</FieldLabel>
              <Input
                id="feedback-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                autoComplete="email"
                spellCheck={false}
              />
            </Field>
            {status ? (
              <p className="text-sm" aria-live="polite">
                {status}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {messages.close}
              </Button>
              <Button type="submit" disabled={busy || message.trim().length < 3} aria-busy={busy}>
                {messages.feedbackSend}
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}
