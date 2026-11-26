import LegalPage, { company } from "@/components/LegalPage";

export const metadata = { title: 'Privacy Policy' };

export default function Page() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro={`This policy explains what personal data ${company} collects, why, and the choices you have.`}
      sections={[
        { heading: "What we collect", body: [`Account data (email, display name), activity you create (journal entries, game scores, community posts, support tickets, lesson progress), referral codes, and technical data needed to run the service. Payments are processed by Stripe; we receive your plan status and a customer reference, never your full card number.`] },
        { heading: "How we use it", body: [`To run your account and plan, deliver signals and notifications, show leaderboards and community content you choose to post, prevent abuse, answer support requests and improve the product.`] },
        { heading: "Who sees it", body: [`Your display name and scores appear on leaderboards and in community posts. Your journal, notes and tickets are private to you (and support staff for tickets). We do not sell personal data.`] },
        { heading: "Service providers", body: [`We use Supabase (database and authentication), Vercel (hosting), Stripe (payments) and, when enabled, Anthropic (AI coach messages are sent to generate a reply). These providers process data on our behalf.`] },
        { heading: "Retention", body: [`We keep account data while your account is active. You can ask us to delete your account and associated data at any time.`] },
        { heading: "Your rights", body: [`Depending on where you live you may have the right to access, correct, export or delete your data and to object to some processing. Contact us and we will respond within a reasonable time.`] },
        { heading: "Security", body: [`Data is encrypted in transit and access is controlled with row-level security. No system is perfectly secure; tell us at once if you suspect a problem.`] },
        { heading: "Children", body: [`The service is not for people under 18 and we do not knowingly collect their data.`] },
      ]}
    />
  );
}
