import { describe, expect, it } from 'vitest';
import { classifySentiment } from '../src/modules/feedback/sentiment.js';

describe('classifySentiment', () => {
  it('marks complaints as BAD', () => {
    expect(classifySentiment('The bathroom was missed')).toBe('BAD');
    expect(classifySentiment('Staff arrived late')).toBe('BAD');
    expect(classifySentiment('room is still dirty, not cleaned properly')).toBe('BAD');
    expect(classifySentiment('कमरा साफ नहीं हुआ')).toBe('BAD');
  });
  it('marks praise as GOOD', () => {
    expect(classifySentiment('Cleaned well')).toBe('GOOD');
    expect(classifySentiment('Thanks, quick work today.')).toBe('GOOD');
  });
  it('a complaint outweighs a thank-you', () => {
    expect(classifySentiment('Thanks but you missed the balcony')).toBe('BAD');
  });
  it('reads whole words, not parts of them', () => {
    for (const m of ['Bahut badhiya kaam', 'Please come later, thank you', 'Poora saaf kiya, thanks']) expect(classifySentiment(m), m).toBe('GOOD');
    expect(classifySentiment('Room is unclean')).toBe('BAD');
    expect(classifySentiment('The plates are on the table')).toBeNull();
  });
  it('understands a complaint word turned around', () => {
    for (const m of ['Not bad, thanks', 'No smell now, very good', 'Not bad at all']) expect(classifySentiment(m), m).toBe('GOOD');
    expect(classifySentiment('Not bad, but the balcony was missed')).toBe('BAD');
  });
  it('still catches complaints with other endings, spellings and scripts', () => {
    for (const m of ['It smells', 'Very disappointed', 'They didn’t clean it', 'Kamra saaf nahi hai', 'बहुत देरी हुई', 'அறை சுத்தமாக இல்லை']) expect(classifySentiment(m), m).toBe('BAD');
    expect(classifySentiment('बहुत बढ़िया काम')).toBe('GOOD');
    expect(classifySentiment('மிக்க நன்றி')).toBe('GOOD');
  });
  it('returns null for neutral text', () => {
    expect(classifySentiment('Can you come at 4?')).toBeNull();
  });
});
