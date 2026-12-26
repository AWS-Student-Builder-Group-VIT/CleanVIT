export type Sentiment = 'GOOD' | 'BAD';

/** Phrases that read as a complaint. Checked first: a complaint outweighs a stray "thanks". */
const BAD = [
  'not clean', 'not cleaned', 'not good', 'not happy', 'not satisfied', 'not done', 'never came', 'did not come', "didn't come", "didn't clean", "wasn't clean", "isn't clean",
  'dirty', 'bad', 'worst', 'poor', 'terrible', 'awful', 'horrible', 'disappoint', 'missed', 'skipped', 'ignored', 'late', 'delay', 'rude', 'complain', 'unhygienic', 'smell', 'stink', 'leftover', 'left out', 'still dirty', 'needs better', 'not up to', 'careless', 'lazy',
  'gande', 'ganda', 'gandi', 'saaf nahi', 'saf nahi', 'nahi aaya', 'nahi aya', 'nahi kiya', 'bekar', 'kharab', 'der se', 'गंदा', 'गंदी', 'साफ नहीं', 'नहीं आया', 'खराब', 'बेकार', 'देर',
  'அழுக்கு', 'சுத்தமாக இல்ல', 'சுத்தம் இல்ல', 'வரவில்லை', 'மோசம்', 'தாமதம்',
];

const GOOD = [
  'cleaned well', 'clean', 'thank', 'thanks', 'good', 'great', 'excellent', 'nice', 'perfect', 'happy', 'satisfied', 'quick', 'on time', 'well done', 'amazing', 'awesome', 'spotless', 'tidy', 'polite', 'helpful',
  'accha', 'acha', 'badhiya', 'shukriya', 'dhanyavaad', 'अच्छा', 'बढ़िया', 'धन्यवाद', 'शुक्रिया', 'साफ',
  'நன்றி', 'நல்ல', 'சுத்தமாக', 'அருமை',
];

/**
 * Decides, from the wording alone, whether a student's message is a good or a bad review of the
 * cleaning. Returns null for a message that is neither (a question, a plain note). Only the
 * supervisor side ever sees the result.
 */
export function classifySentiment(message: string): Sentiment | null {
  const text = message.toLowerCase();
  if (BAD.some((w) => text.includes(w))) return 'BAD';
  if (GOOD.some((w) => text.includes(w))) return 'GOOD';
  return null;
}
