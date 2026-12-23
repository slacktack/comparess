// Sums run in whole paise so floats never drift.
export const paise = rupees => {
  if (typeof rupees !== 'number' || !Number.isFinite(rupees)) throw new TypeError(`Not an amount: ${rupees}`);
  return Math.sign(rupees) * Math.round(Number((Math.abs(rupees) * 100).toFixed(4)));
};
export const round = rupees => paise(rupees) / 100;
export const percent = (rupees, rate) => round(rupees * rate / 100);

// lines: [{ label, amount, note? }]; discounts are negative amounts
export function bill(lines) {
  const rounded = lines.map(l => ({ ...l, amount: round(l.amount) }));
  return { lines: rounded, total: rounded.reduce((sum, l) => sum + paise(l.amount), 0) / 100 };
}
