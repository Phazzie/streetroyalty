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
  return text.slice(0, 220);
}

export function filterByTerms<T>(items: readonly T[], terms: readonly string[], textOf: (item: T) => string): T[] {
  if (terms.length === 0) return [...items];
  return items.filter((item) => {
    const text = textOf(item).toLowerCase();
    return terms.some((term) => text.includes(term));
  });
}
