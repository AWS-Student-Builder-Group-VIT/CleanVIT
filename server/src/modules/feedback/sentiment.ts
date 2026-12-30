export type Sentiment = 'GOOD' | 'BAD';

// Whole words only, so "badhiya" is not "bad" and "later" is not "late". A * allows any ending.
// Hindi and Tamil script always allow one, as endings are joined to the word.

/** A complaint word turned around. Taken out before looking for complaints. */
const NOT_BAD = ['not bad', 'not late', 'never late', 'not dirty', 'no smell*', 'no delay*', 'no complain*'];

/** Phrases that read as a complaint. Checked first: a complaint outweighs a stray "thanks". */
const BAD = [
  'not clean*', 'not good', 'not happy', 'not satisfied', 'not done', 'never came', 'did not come', "didn't come", 'did not clean*', "didn't clean*", "wasn't clean*", "isn't clean*", 'unclean', 'unhappy',
  'dirty', 'bad', 'badly', 'worst', 'poor', 'poorly', 'terrible', 'awful', 'horrible', 'disappoint*', 'missed', 'skipped', 'ignored', 'late', 'delay*', 'rude*', 'complain*', 'unhygienic', 'smell*', 'stink*', 'leftover*', 'left out', 'needs better', 'not up to', 'careless*', 'lazy',
  'gande', 'ganda', 'gandi', 'saaf nahi', 'saf nahi', 'nahi aaya', 'nahi aya', 'nahi kiya', 'bekar', 'kharab', 'der se', 'गंदा', 'गंदी', 'छूट', 'और अच्छी', 'விடுபட்ட', 'இன்னும் நன்றாக', 'தாமத', 'साफ नहीं', 'नहीं आया', 'खराब', 'बेकार', 'देर',
  'அழுக்கு', 'சுத்தமாக இல்ல', 'சுத்தம் இல்ல', 'வரவில்லை', 'மோசம்', 'தாமதம்',
];

const GOOD = [
  'clean*', 'thank*', 'good', 'great', 'excellent', 'nice*', 'perfect*', 'happy', 'satisfied', 'quick*', 'on time', 'well done', 'amazing', 'awesome', 'spotless', 'tidy', 'polite*', 'helpful',
  'accha', 'acha', 'badhiya', 'saaf', 'shukriya', 'dhanyavaad', 'अच्छा', 'अच्छी', 'बढ़िया', 'धन्यवाद', 'शुक्रिया', 'साफ',
  'நன்றி', 'நன்றாக', 'நல்ல', 'சுத்தமாக', 'அருமை',
];

const LETTER = '[\\p{L}\\p{M}\\p{N}]';
const anyOf = (words: string[]) => {
  const parts = words.map((w) => (w.endsWith('*') ? w.slice(0, -1) : /[a-z]$/.test(w) ? `${w}(?!${LETTER})` : w));
  return new RegExp(`(?:^|[^\\p{L}\\p{M}\\p{N}])(?:${parts.join('|')})`, 'gu');
};
const [notBad, bad, good] = [NOT_BAD, BAD, GOOD].map(anyOf) as [RegExp, RegExp, RegExp];

/**
 * Decides, from the wording alone, whether a student's message is a good or a bad review of the
 * cleaning. Returns null for a message that is neither (a question, a plain note). Only the
 * supervisor side ever sees the result.
 */
export function classifySentiment(message: string): Sentiment | null {
  const text = message.toLowerCase().normalize('NFC').replace(/’/g, "'").replace(/\s+/g, ' ');
  const rest = text.replace(notBad, ' ');
  if (rest.search(bad) >= 0) return 'BAD';
  if (rest !== text || rest.search(good) >= 0) return 'GOOD';
  return null;
}
