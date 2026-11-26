"use client";

import Link from "next/link";
import { Radar } from "lucide-react";
import type { ReactNode } from "react";

/** Centered card used by the small account pages (forgot / reset password). */
export default function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-16">
      <div className="w-full max-w-sm">
        <Link href="/" className="mb-8 flex items-center gap-2">
          <Radar size={18} className="text-accent" />
          <span className="font-display text-sm font-semibold text-text">FLUX SIGNAL RADAR</span>
        </Link>
        <h1 className="font-display text-2xl font-semibold text-text">{title}</h1>
        <p className="mt-1 font-body text-sm text-text-muted">{subtitle}</p>
        <div className="mt-8">{children}</div>
      </div>
    </main>
  );
}
