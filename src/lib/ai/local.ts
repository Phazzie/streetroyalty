export function localLines(seed: string): string[] {
  const word = seed.replace(/[^\p{L}\p{N} ]/gu, "").trim().slice(0, 18) || "NIGHT";
  return [word.toUpperCase(), "CROWN ON", "NO CURFEW"];
}

export function parseLines(raw: string): string[] {
  return raw
    .split("\n")
    .map((line) => line.replace(/^[-*\d.)\s]+/, "").replace(/^["']|["']$/g, "").trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((line) => line.slice(0, 32));
}

export function searchTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2)
    .slice(0, 6);
}

export function parseTerms(raw: string): string[] {
  return searchTerms(raw.replaceAll(",", " "));
}

export function localPrintNote(placement: string, product: string): string {
  const place = placement.toLowerCase();
  const name = product.trim() || "piece";
  if (place.includes("back")) {
    return `A back print on the ${name} is a secret for the people walking behind you. One strong line is enough.`;
  }
  if (place.includes("sleeve")) {
    return `Sleeve type on a ${name} has to be short. One word beats a sentence.`;
  }
  return `A front print on the ${name} is the poster. Big type, one idea.`;
}

export function parsePrintNote(raw: string): string | null {
  const text = raw.trim().replace(/^["']|["']$/g, "");
  if (text.length < 8) return null;
  if (text.length <= 220) return text;
  // End on the last full sentence that fits, if it says enough; a full stop inside 3.5 is no ending.
  for (let index = 219; index >= 60; index -= 1) {
    if (".!?".includes(text[index] ?? "") && /\s/.test(text[index + 1] ?? "")) return text.slice(0, index + 1);
  }
  // Otherwise stop at a space and say there was more. Only one huge word is ever cut.
  for (let index = 219; index > 0; index -= 1) {
    if (/\s/.test(text[index] ?? "")) return `${text.slice(0, index).trimEnd()}…`;
  }
  return `${text.slice(0, 219)}…`;
}

export function filterByTerms<T>(items: readonly T[], terms: readonly string[], textOf: (item: T) => string): T[] {
  if (terms.length === 0) return [...items];
  return items.filter((item) => {
    const text = textOf(item).toLowerCase();
    return terms.some((term) => text.includes(term));
  });
}
