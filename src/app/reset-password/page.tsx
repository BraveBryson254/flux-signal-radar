"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import AuthShell from "@/components/AuthShell";
import { Input } from "@/components/ui/Input";
import { supabase } from "@/lib/supabaseClient";
import { useAuth } from "@/lib/mockAuth";

/**
 * Landing page of the emailed reset link. supabase-js reads the recovery
 * token from the URL and creates a temporary session; we then let the user
 * choose a new password.
 */
export default function ResetPasswordPage() {
  const { updatePassword } = useAuth();
  const router = useRouter();
  const [ready, setReady] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data }) => alive && setReady(!!data.session));
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || session) setReady(true);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password.length < 6) return setError("Password must be at least 6 characters.");
    if (password !== confirm) return setError("Passwords do not match.");
    setBusy(true);
    const { error: err } = await updatePassword(password);
    setBusy(false);
    if (err) return setError(err);
    router.push("/dashboard");
  };

  if (ready === false) {
    return (
      <AuthShell title="Link expired" subtitle="This reset link is invalid or has already been used.">
        <Link href="/forgot-password" className="font-body text-sm text-accent hover:underline">
          Request a new link
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password" subtitle="Use at least 6 characters.">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="New password" aria-label="New password" />
        <Input type="password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Repeat new password" aria-label="Repeat new password" />
        {error && <p className="font-mono text-xs text-bear">{error}</p>}
        <button
          type="submit"
          disabled={busy || ready === null}
          className="flex items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 font-body text-sm font-semibold text-bg disabled:opacity-70"
        >
          {busy && <Loader2 size={15} className="animate-spin" />}
          Update password
        </button>
      </form>
    </AuthShell>
  );
}
