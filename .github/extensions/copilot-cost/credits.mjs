const decimal = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const formatCredits = value => decimal.format(value);
export const money = value => `$${decimal.format(value)}`;

// Copilot applies model pricing before reporting nano-AIU. One AIC is $0.01.
export function amount({ totalNanoAiu, aiCreditsStatus }) {
  if (aiCreditsStatus === "unavailable" || !Number.isSafeInteger(totalNanoAiu) || totalNanoAiu < 0) {
    return { status: "unavailable", credits: null, usd: null };
  }
  return { status: aiCreditsStatus ?? "complete", credits: totalNanoAiu / 1e9, usd: totalNanoAiu / 1e11 };
}
