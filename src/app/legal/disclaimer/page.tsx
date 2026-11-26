import LegalPage, { company } from "@/components/LegalPage";

export const metadata = { title: 'Disclaimer' };

export default function Page() {
  return (
    <LegalPage
      title="Disclaimer"
      intro={`Everything on ${company} is provided for education and information.`}
      sections={[
        { heading: "Not financial advice", body: [`Nothing on this site is a recommendation to buy or sell any instrument. We are not a licensed financial adviser, broker or fund manager.`] },
        { heading: "Accuracy", body: [`We work to keep content accurate and timely but do not warrant that it is complete, error-free or available without interruption. Prices and levels in signals may be delayed or differ from your broker.`] },
        { heading: "Your responsibility", body: [`You alone are responsible for your trading decisions and their outcomes. Always apply your own analysis and risk management.`] },
        { heading: "Third parties", body: [`Links and references to third-party sites, brokers or products are not endorsements.`] },
      ]}
    />
  );
}
