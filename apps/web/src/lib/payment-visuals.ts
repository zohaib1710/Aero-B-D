// API amounts remain decimal strings. Only bounded percentages become numbers.
export function cents(value: string): bigint {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole || '0') * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
}
export function percentageOf(value: string, total: string) {
  const denominator = cents(total);
  if (denominator <= 0n) return 0;
  const ratio = (cents(value) * 10000n) / denominator;
  return Math.max(0, Math.min(100, Number(ratio) / 100));
}
export function sumAmounts(values: string[]) {
  const total = values.reduce((sum, value) => sum + cents(value), 0n);
  return `${total / 100n}.${String(total % 100n).padStart(2, '0')}`;
}
export function largestAmount(values: string[]) {
  return values.reduce((max, value) => (cents(value) > cents(max) ? value : max), '0');
}
