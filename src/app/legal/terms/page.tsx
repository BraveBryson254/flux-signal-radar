import LegalPage, { company } from "@/components/LegalPage";

export const metadata = { title: 'Terms & Conditions' };

export default function Page() {
  return (
    <LegalPage
      title="Terms & Conditions"
      intro={`These terms govern your use of ${company}, including the website, the signal feed, the Academy and related features. By creating an account you agree to them.`}
      sections={[
        { heading: "The service", body: [`${company} provides trading education, market analysis tools and algorithmically generated trade ideas ("signals"). It is an information service. It is not a broker, does not hold client funds and does not execute trades for you.`] },
        { heading: "Your account", body: [`You must be at least 18 and provide accurate information. You are responsible for keeping your password safe and for everything done through your account. One person per account; do not share logins.`] },
        { heading: "Trials and subscriptions", body: [`New accounts receive a 7-day trial with no card. Paid plans renew monthly until cancelled. You can cancel at any time from your profile under Manage billing; access continues until the end of the paid period. Prices are shown in USD.`] },
        { heading: "Acceptable use", body: [`Do not copy, resell or redistribute signals, scrape the service, attempt to bypass plan limits, interfere with security, or post unlawful, abusive or misleading content in the community. We may suspend accounts that do.`] },
        { heading: "Signals and content", body: [`Signals, outlooks and educational material are provided as-is for information only. Past results do not guarantee future results. See the Risk Disclosure and Disclaimer.`] },
        { heading: "Rewards and games", body: [`XP, coins, ranks and competition placings are for recognition within the app. They have no cash value unless a competition's own rules state a prize.`] },
        { heading: "Liability", body: [`To the fullest extent permitted by law, ${company} is not liable for trading losses or indirect or consequential loss arising from use of the service. Nothing here limits liability that cannot be limited by law.`] },
        { heading: "Changes and termination", body: [`We may update these terms and will post the new date above. Continued use after a change means you accept it. You may close your account at any time by contacting support.`] },
        { heading: "Governing law", body: [`These terms are governed by the law of the jurisdiction in which the operator is established, unless mandatory consumer law in your country says otherwise.`] },
      ]}
    />
  );
}
