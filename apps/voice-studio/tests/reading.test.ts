import { describe, expect, it } from 'vitest';
import { clock, captureLimit, readings } from '../src/reading';

describe('guided recording', () => {
  it('provides time to finish the extended passage at a natural pace', () => {
    expect(clock(65)).toBe('1:05');
    expect(clock(captureLimit)).toBe('2:00');
    for (const reading of Object.values(readings)) {
      const words = reading.paragraphs.join(' ').trim().split(/\s+/);
      expect(words.length).toBeGreaterThanOrEqual(150);
      expect((words.length / 100) * 60).toBeLessThanOrEqual(captureLimit);
    }
  });
});
