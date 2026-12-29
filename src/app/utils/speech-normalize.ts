const WORD_NUMBERS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  onnu: 1,
  rendu: 2,
  moonu: 3,
  naalu: 4,
  anju: 5,
  aaru: 6,
  ezhu: 7,
  ettu: 8,
  onbathu: 9,
  pathu: 10,
  iruvathu: 20,
  muppathu: 30,
  naapathu: 40,
  aimbathu: 50,
  ambathu: 50,
  aruvathu: 60,
  ezhuvathu: 70,
  enbathu: 80
};

const SCALE_WORDS: Record<string, number> = {
  hundred: 100,
  thousand: 1000,
  lakh: 100000,
  lac: 100000,
  nooru: 100,
  aayiram: 1000
};

function parseWordPhrase(phrase: string): number | null {
  const tokens = phrase
    .toLowerCase()
    .replace(/-/g, ' ')
    .split(/\s+/)
    .filter((t) => t && t !== 'and');
  if (tokens.length === 0) return null;

  let total = 0;
  let current = 0;
  let matched = false;

  for (const tok of tokens) {
    if (tok in WORD_NUMBERS) {
      current += WORD_NUMBERS[tok];
      matched = true;
    } else if (tok in SCALE_WORDS) {
      matched = true;
      const scale = SCALE_WORDS[tok];
      if (current === 0) current = 1;
      current *= scale;
      if (scale >= 1000) {
        total += current;
        current = 0;
      }
    } else {
      return null;
    }
  }

  if (!matched) return null;
  const val = total + current;
  return val > 0 ? val : null;
}

const WORD_NUM_TOKEN =
  '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakh|lac|onnu|rendu|moonu|naalu|anju|aaru|ezhu|ettu|onbathu|pathu|iruvathu|muppathu|naapathu|aimbathu|ambathu|aruvathu|ezhuvathu|enbathu|nooru|aayiram)';

const WORD_SEQ = `${WORD_NUM_TOKEN}(?:(?:\\s+(?:and\\s+)?|-)${WORD_NUM_TOKEN}){0,4}`;
const CURRENCY_WORD = '(?:rs\\.?|rupees?|inr|bucks|roobai|rooba|rubai|ruba|rupai|rupay)';
const NON_MONEY_UNITS =
  '(?:days?|weeks?|months?|years?|hrs?|hours?|mins?|minutes?|plates?|cups?|glasses?|bottles?|packs?|pieces?|pcs|eggs?|kg|grams?|gm|liters?|litres?|km|times?)';

/**
 * Normalizes speech-recognition artifacts such as "five rupee" -> "5 rs",
 * "rupees five" -> "5 rs", and "for five" -> "for 5" while leaving non-currency
 * quantities ("two plates") untouched.
 */
export function normalizeSpokenCurrencyAndNumbers(text: string): string {
  let out = String(text || '').trim();
  if (!out) return '';

  // Normalize "r s" / "r.s." -> "rs"
  out = out.replace(/\br\.?\s+s\.?\b/gi, 'rs');

  // "<word-number> <currency>" -> "<digits> rs" (e.g. "five rupee" -> "5 rs")
  out = out.replace(
    new RegExp(`\\b(${WORD_SEQ})\\s+${CURRENCY_WORD}\\b`, 'gi'),
    (full, phrase: string) => {
      const val = parseWordPhrase(phrase);
      return val !== null ? `${val} rs` : full;
    }
  );

  // "<currency> <word-number>" -> "<digits> rs" (e.g. "rupees five" -> "5 rs")
  out = out.replace(
    new RegExp(`\\b${CURRENCY_WORD}\\s+(${WORD_SEQ})\\b`, 'gi'),
    (full, phrase: string) => {
      const val = parseWordPhrase(phrase);
      return val !== null ? `${val} rs` : full;
    }
  );

  // "<digits> rupee/rupees" -> "<digits> rs"
  out = out.replace(
    new RegExp(`\\b(\\d+(?:[.,]\\d{1,2})?)\\s*${CURRENCY_WORD}\\b`, 'gi'),
    '$1 rs'
  );

  // "<verb> <word-number>" (not followed by a non-money unit) -> "<verb> <digits>"
  out = out.replace(
    new RegExp(
      `\\b(for|spent|spend|paid)\\s+(${WORD_SEQ})\\b(?!\\s*${NON_MONEY_UNITS}\\b)`,
      'gi'
    ),
    (full, verb: string, phrase: string) => {
      const val = parseWordPhrase(phrase);
      return val !== null ? `${verb} ${val}` : full;
    }
  );

  return out.replace(/\s+/g, ' ').trim();
}
