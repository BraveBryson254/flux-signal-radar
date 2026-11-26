import LegalPage, { company } from "@/components/LegalPage";

export const metadata = { title: 'Risk Disclosure' };

export default function Page() {
  return (
    <LegalPage
      title="Risk Disclosure"
      intro={`Trading leveraged products carries a high level of risk. Read this before acting on anything you see on ${company}.`}
      sections={[
        { heading: "You can lose money", body: [`Forex, metals, indices and crypto CFDs are leveraged and volatile. You can lose more than you expected, including your entire deposit, and sometimes more than your deposit depending on your broker.`] },
        { heading: "Signals are not advice", body: [`Signals are automated analysis, not personal investment advice, and do not consider your finances or goals. Do not trade money you cannot afford to lose.`] },
        { heading: "No guarantee", body: [`Past and simulated performance is not a reliable indicator of future results. Statistics shown are from closed signals and can change. Slippage, spreads and execution differences mean your results will differ from any signal.`] },
        { heading: "Prop firm accounts", body: [`Funded-account rules (drawdown, consistency, news restrictions) are set by the firm. A signal that fits one rule set may break another. You are responsible for your own risk limits.`] },
        { heading: "Seek advice", body: [`If you are unsure whether trading is suitable for you, speak to an independent licensed financial adviser.`] },
      ]}
    />
  );
}
