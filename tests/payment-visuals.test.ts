import { expect, it } from 'vitest';
import { sumAmounts, percentageOf, largestAmount } from '../apps/web/src/lib/payment-visuals';
it('keeps decimal totals exact and makes bounded visual ratios without rounding money', () => {
  expect(sumAmounts(['999999999999.99', '0.01', '0.10'])).toBe('1000000000000.10');
  expect(sumAmounts([])).toBe('0.00');
  expect(percentageOf('0', '0')).toBe(0);
  expect(percentageOf('100', '50')).toBe(100);
  expect(percentageOf('1', '3')).toBe(33.33);
  expect(largestAmount(['0.10', '0.09', '999999999999.99'])).toBe('999999999999.99');
});
