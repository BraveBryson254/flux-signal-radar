/** Static content for the coach page. Replies come from /api/coach. */

export const suggestedPrompts = [
  "Review my last XAUUSD trade",
  "Explain what a fair value gap is",
  "Why did the market sweep my stop?",
  "How should I size a trade on gold?",
  "What should I focus on to be consistent?",
];

export interface CoachMessage {
  id: string;
  role: "user" | "coach";
  text: string;
}


export const tradeReviewSample = {
  instrument: "XAUUSD",
  verdict: "Solid process",
  points: [
    { label: "Structure alignment", good: true, note: "Entry was with the H4 uptrend." },
    { label: "Risk fixed at 1%", good: true, note: "Sizing stayed disciplined." },
    { label: "Entry timing", good: false, note: "Entered slightly before London confirmed." },
  ],
};
