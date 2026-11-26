"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2, MailCheck } from "lucide-react";
import AuthShell from "@/components/AuthShell";
import { Input } from "@/components/ui/Input";
import { useAuth } from "@/lib/mockAuth";

export default function ForgotPasswordPage() {
  const { requestPasswordReset } = useAuth();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    const { error: err } = await requestPasswordReset(email.trim());
    setBusy(false);
    if (err) setError(err);
    else setSent(true);
  };

  if (sent) {
    return (
      <AuthShell title="Check your email" subtitle="If an account exists for that address, a reset link is on its way.">
        <MailCheck size={28} className="text-bull" />
        <p className="mt-3 font-body text-sm text-text-muted">
          The link opens a page where you choose a new password. It can take a minute to arrive; check spam too.
        </p>
        <Link href="/login" className="mt-6 inline-block font-body text-sm text-accent hover:underline">
          Back to log in
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Reset your password" subtitle="Enter your email and we will send you a reset link.">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" aria-label="Email" />
        {error && <p className="font-mono text-xs text-bear">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="flex items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 font-body text-sm font-semibold text-bg disabled:opacity-70"
        >
          {busy && <Loader2 size={15} className="animate-spin" />}
          Send reset link
        </button>
        <Link href="/login" className="font-body text-sm text-text-muted hover:text-text">
          Back to log in
        </Link>
      </form>
    </AuthShell>
  );
}
