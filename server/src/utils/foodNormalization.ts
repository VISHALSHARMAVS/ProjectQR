const CULINARY_PHONETIC_RULES: Array<[RegExp, string]> = [
  [/\b(panneer|panir|paneer)\b/g, 'paneer'],
  [/\b(dosai|dhosa|dhosai|dose)\b/g, 'dosa'],
  [/\b(idly|iddli|idli)\b/g, 'idli'],
  [/\b(wada|vade|vadai|vada)\b/g, 'vada'],
  [/\b(biriyani|briyani|biriani|biryani)\b/g, 'biryani'],
  [/\b(daal|dahl|dal)\b/g, 'dal'],
  [/\b(parotta|porotta|prantha|parota|paratha)\b/g, 'paratha'],
  [/\b(bhajji|bhaaji|bhaji)\b/g, 'bhaji'],
  [/\b(chay|chai|tea)\b/g, 'chai'],
  [/\b(chapati|chapathi|rotli|roti)\b/g, 'roti'],
  [/\b(nan|naan)\b/g, 'naan'],
  [/\b(pulav|pilaf|pulao)\b/g, 'pulao'],
  [/\b(sabzi|sabji|subzi|subji)\b/g, 'sabzi'],
  [/\b(makhni|makhani|makhanwala)\b/g, 'makhani'],
  [/\b(veg|vegetarian)\b/g, 'veg'],
  [/\b(spl|special)\b/g, 'special'],
  [/\b(chkn|chk|chicken)\b/g, 'chicken'],
  [/\b(tomatoes)\b/g, 'tomato'],
  [/\b(onions)\b/g, 'onion'],
  [/\b(potatoes)\b/g, 'potato'],
  [/\b(chillies|chilis|chilli|chili)\b/g, 'chilli']
];

const DISTINCT_DISH_MODIFIERS = new Set([
  'masala', 'curry', 'gravy', 'biryani', 'pulao', 'rice', 'noodles',
  'roll', 'wrap', 'sandwich', 'burger', 'pizza', 'soup', 'salad',
  'tikka', 'fry', 'fried', 'tandoori', 'chilli', 'manchurian',
  'butter', 'makhani', 'kadai', 'korma', 'vindaloo', 'bhurji',
  'paratha', 'naan', 'roti', 'dosa', 'idli', 'vada', 'chaat',
  'half', 'full', 'combo', 'thali', 'meal'
]);

/**
 * Normalizes food/ingredient names for canonical comparison without altering stored display names.
 */
export function normalizeFoodName(raw: string): string {
  let value = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const [pattern, replacement] of CULINARY_PHONETIC_RULES) {
    value = value.replace(pattern, replacement);
  }

  // Basic English plural singularization for trailing 's' on words >= 4 chars
  value = value
    .split(' ')
    .map((token) => (token.length >= 4 && token.endsWith('s') && !token.endsWith('ss') ? token.slice(0, -1) : token))
    .join(' ');

  return value.replace(/\s+/g, ' ').trim();
}

export function tokenizeFoodName(normalized: string): string[] {
  return normalized.split(' ').filter(Boolean);
}

export type DuplicateMatchKind = 'EXACT_NORMALIZED' | 'ALIAS_MATCH' | 'AMBIGUOUS_CANDIDATE' | 'DISTINCT';

export interface DuplicateComparisonResult {
  kind: DuplicateMatchKind;
  similarityScore: number;
  requiresHumanReview: boolean;
  reason: string;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    let curr = i + 1;
    for (let j = 0; j < b.length; j++) {
      const cost = a[i] === b[j] ? 0 : 1;
      const next = Math.min(curr + 1, (prev[j + 1] ?? 0) + 1, (prev[j] ?? 0) + cost);
      prev[j] = curr;
      curr = next;
    }
    prev[b.length] = curr;
  }
  return prev[b.length] ?? 0;
}

/**
 * Compares a candidate food name against an existing canonical record & its aliases.
 * Never classifies distinct modifier variants (e.g. "Paneer Tikka" vs "Paneer Tikka Masala") as exact matches.
 */
export function compareFoodNames(
  candidateRaw: string,
  targetRaw: string,
  targetAliases: string[] = []
): DuplicateComparisonResult {
  const candNorm = normalizeFoodName(candidateRaw);
  const targetNorm = normalizeFoodName(targetRaw);

  if (!candNorm || !targetNorm) {
    return { kind: 'DISTINCT', similarityScore: 0, requiresHumanReview: false, reason: 'Empty name.' };
  }

  if (candNorm === targetNorm) {
    return {
      kind: 'EXACT_NORMALIZED',
      similarityScore: 1,
      requiresHumanReview: false,
      reason: 'Exact normalized name match.'
    };
  }

  const normalizedAliases = targetAliases.map((a) => normalizeFoodName(a)).filter(Boolean);
  if (normalizedAliases.includes(candNorm)) {
    return {
      kind: 'ALIAS_MATCH',
      similarityScore: 0.98,
      requiresHumanReview: false,
      reason: 'Exact normalized alias match.'
    };
  }

  const candTokens = new Set(tokenizeFoodName(candNorm));
  const targetTokens = new Set(tokenizeFoodName(targetNorm));
  const diffTokens: string[] = [];
  for (const t of candTokens) if (!targetTokens.has(t)) diffTokens.push(t);
  for (const t of targetTokens) if (!candTokens.has(t)) diffTokens.push(t);

  const hasDishModifierDiff = diffTokens.some((t) => DISTINCT_DISH_MODIFIERS.has(t));

  const intersection = [...candTokens].filter((t) => targetTokens.has(t)).length;
  const union = new Set([...candTokens, ...targetTokens]).size;
  const jaccard = union > 0 ? intersection / union : 0;

  const maxLen = Math.max(candNorm.length, targetNorm.length);
  const editSim = maxLen > 0 ? 1 - levenshtein(candNorm, targetNorm) / maxLen : 0;
  let score = Number(Math.max(jaccard, editSim).toFixed(3));

  // Guard: differing culinary modifiers (e.g. "Paneer Tikka" vs "Paneer Tikka Masala")
  // must stay below auto-merge threshold and be sent to human review if similar.
  if (hasDishModifierDiff) {
    score = Math.min(score, 0.78);
    if (score >= 0.55) {
      return {
        kind: 'AMBIGUOUS_CANDIDATE',
        similarityScore: score,
        requiresHumanReview: true,
        reason: `Modifier difference detected (${diffTokens.join(', ')}); requires human review.`
      };
    }
    return {
      kind: 'DISTINCT',
      similarityScore: score,
      requiresHumanReview: false,
      reason: `Distinct dish modifiers (${diffTokens.join(', ')}).`
    };
  }

  if (score >= 0.72) {
    return {
      kind: 'AMBIGUOUS_CANDIDATE',
      similarityScore: score,
      requiresHumanReview: true,
      reason: 'High lexical similarity; flagged for human review.'
    };
  }

  return {
    kind: 'DISTINCT',
    similarityScore: score,
    requiresHumanReview: false,
    reason: 'Distinct food names.'
  };
}
