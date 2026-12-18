export function formatCredits(value: number): string;
export function money(value: number): string;
export function amount(input: { totalNanoAiu: number | null; aiCreditsStatus?: unknown }): {
  status: "complete" | "partial" | "unavailable";
  credits: number | null;
  usd: number | null;
};
