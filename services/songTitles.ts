/** Deciding whether two titles name the same song. */

export function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A title without decorations that vary between catalogs:
 * "DOMINOS (feat. Talha Anjum)" → "dominos", "Song - Remastered 2011" →
 * "song", "Track [Live]" → "track".
 */
export function baseTitle(value: string): string {
  const stripped = normalizeName(
    value
      .replace(/\s*[([][^)\]]*[)\]]/g, ' ')
      .replace(/\s+-\s+.*$/, ' ')
      .replace(/\s+(feat\.?|ft\.?|featuring)\s+.*$/i, ' ')
  );
  return stripped || normalizeName(value);
}

/** Base title without spaces or doubled letters: "Khel Tamaasha" → "kheltamasha". */
function foldTitle(value: string): string {
  const folded = baseTitle(value).replace(/ /g, '').replace(/([a-z])\1+/g, '$1');
  // Titles in other scripts (Urdu, Hindi…) have no Latin letters to fold.
  return folded || value.trim().toLowerCase();
}

/** Edit distance, or `max + 1` as soon as it can't be within `max`. */
function distanceWithin(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    if (Math.min(...row) > max) return max + 1;
    prev = row;
  }
  return prev[b.length];
}

/**
 * Same song for a player looking at the options? Also catches spelling
 * variants, which are common in transliterated titles ("Nahin" / "Nahi").
 * Only for keeping look-alikes apart, never for choosing which clip to play:
 * wrongly merging two songs here just drops one option.
 */
export function looksLikeSameSong(a: string, b: string): boolean {
  const x = foldTitle(a);
  const y = foldTitle(b);
  if (x === y) return true;
  // "Part 1" and "Part 2" are different songs.
  if (x.replace(/\D/g, '') !== y.replace(/\D/g, '')) return false;
  const shortest = Math.min(x.length, y.length);
  const allowed = shortest >= 12 ? 2 : shortest >= 7 ? 1 : 0;
  return allowed > 0 && distanceWithin(x, y, allowed) <= allowed;
}
