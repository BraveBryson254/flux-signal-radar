import LegalPage, { company } from "@/components/LegalPage";

export const metadata = { title: 'Refund Policy' };

export default function Page() {
  return (
    <LegalPage
      title="Refund Policy"
      intro={`How cancellations and refunds work for paid plans on ${company}.`}
      sections={[
        { heading: "Free trial", body: [`Every new account gets a 7-day trial with no card, so you can try the product before paying.`] },
        { heading: "Cancelling", body: [`Cancel any time from your profile under Manage billing. You keep access until the end of the period you already paid for, and you will not be charged again.`] },
        { heading: "Refunds", body: [`Because you can try the service first, payments are generally non-refundable once a billing period has started. If you were charged in error, charged twice, or could not use the service because of a fault on our side, contact support within 14 days and we will review it and refund where appropriate.`] },
        { heading: "How to ask", body: [`Open a ticket on the Support page with your account email and the date of the charge. Approved refunds go back to the original payment method.`] },
      ]}
    />
  );
}
