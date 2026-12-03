const cad = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  currencyDisplay: "narrowSymbol",
});

// 1234 cents is "$12.34"; every amount in cents shown goes through this
export const formatCents = (cents: number) => cad.format(cents / 100);

const cadPerLitre = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  currencyDisplay: "narrowSymbol",
  minimumFractionDigits: 2,
  maximumFractionDigits: 3,
});

// A price per litre in dollars: 1.5 is "$1.50" and 1.459 is "$1.459"
export const formatPricePerLitre = (dollars: number) =>
  cadPerLitre.format(dollars);

// "12", "12.3", ".5" or "$12.34" as whole cents; null for anything else,
// including a negative amount or more than two decimals
export const parseDollars = (text: string): number | null => {
  const match = text.trim().match(/^\$?(?=\.?\d)(\d*)(?:\.(\d{0,2}))?$/);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
};
