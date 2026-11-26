import Header from "@/components/Header";
import Footer from "@/components/Footer";

export interface LegalSection {
  heading: string;
  body: string[];
}

const company = process.env.NEXT_PUBLIC_COMPANY_NAME || "Flux Signal Radar";
const supportEmail = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@fluxsignalradar.com";
export const LEGAL_UPDATED = "26 November 2026";

export default function LegalPage({ title, intro, sections }: { title: string; intro: string; sections: LegalSection[] }) {
  return (
    <main>
      <Header />
      <article className="mx-auto max-w-3xl px-6 pt-28 pb-20">
        <p className="font-mono text-xs tracking-widest text-accent">LEGAL</p>
        <h1 className="mt-2 font-display text-3xl font-semibold text-text">{title}</h1>
        <p className="mt-1 font-mono text-xs text-text-faint">Last updated {LEGAL_UPDATED}</p>
        <p className="mt-6 font-body text-sm leading-relaxed text-text-muted">{intro}</p>
        {sections.map((s) => (
          <section key={s.heading} className="mt-8">
            <h2 className="font-display text-lg font-semibold text-text">{s.heading}</h2>
            {s.body.map((p, i) => (
              <p key={i} className="mt-2 font-body text-sm leading-relaxed text-text-muted">
                {p}
              </p>
            ))}
          </section>
        ))}
        <p className="mt-10 border-t border-border pt-6 font-body text-sm text-text-muted">
          Questions about this page? Contact {company} at{" "}
          <a href={`mailto:${supportEmail}`} className="text-accent hover:underline">
            {supportEmail}
          </a>
          .
        </p>
      </article>
      <Footer />
    </main>
  );
}

export { company, supportEmail };
