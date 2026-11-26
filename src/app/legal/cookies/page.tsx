import LegalPage, { company } from "@/components/LegalPage";

export const metadata = { title: 'Cookie Policy' };

export default function Page() {
  return (
    <LegalPage
      title="Cookie Policy"
      intro={`${company} uses a small amount of browser storage to keep the site working.`}
      sections={[
        { heading: "What we store", body: [`Your sign-in session (so you stay logged in), your chosen display currency, and a referral code if you arrived through a referral link.`] },
        { heading: "Why", body: [`These are strictly necessary or functional. They are not used for advertising or cross-site tracking.`] },
        { heading: "Controlling it", body: [`You can clear site data in your browser at any time. Signing out also clears your session. Blocking this storage will stop login from working.`] },
      ]}
    />
  );
}
