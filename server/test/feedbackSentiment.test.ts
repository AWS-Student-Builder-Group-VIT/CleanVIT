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
  it('returns null for neutral text', () => {
    expect(classifySentiment('Can you come at 4?')).toBeNull();
  });
});
