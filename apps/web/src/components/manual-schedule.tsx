import { Decimal } from 'decimal.js';
import type { SpecialPayment } from '@aero-group/contracts';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Field, Money } from './shared';

const toDecimal = (value: string) => {
  try {
    return new Decimal(value || 0);
  } catch {
    return new Decimal(0);
  }
};
export const paymentsComplete = (rows: SpecialPayment[]) =>
  rows.every((row) => row.due_date && toDecimal(row.amount).gt(0));

export function ManualSchedule({
  value,
  onChange,
  balance,
  minDate,
}: {
  value: SpecialPayment[];
  onChange: (rows: SpecialPayment[]) => void;
  balance?: string;
  minDate: string;
}) {
  const entered = value.reduce((sum, row) => sum.plus(toDecimal(row.amount)), new Decimal(0));
  const left = toDecimal(balance || '0').minus(entered);
  const set = (index: number, change: Partial<SpecialPayment>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...change } : row)));
  return (
    <div className="space-y-4" role="group" aria-label="Hand-entered payments">
      {value.map((row, i) => (
        <div key={i} className="form-grid items-end">
          <Field label={`Payment ${i + 1} due date`}>
            <Input
              type="date"
              required
              min={minDate}
              value={row.due_date}
              onChange={(e) => set(i, { due_date: e.target.value })}
            />
          </Field>
          <Field label={`Payment ${i + 1} amount (PKR)`}>
            <Input
              type="number"
              required
              min="0.01"
              step="0.01"
              value={row.amount}
              onChange={(e) => set(i, { amount: e.target.value })}
            />
          </Field>
          <Button
            type="button"
            variant="outline"
            aria-label={`Remove payment ${i + 1}`}
            onClick={() => onChange(value.filter((_, x) => x !== i))}
          >
            Remove
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={value.length >= 240}
        onClick={() => onChange([...value, { due_date: '', amount: '' }])}
      >
        Add payment
      </Button>
      {balance !== undefined && (
        <p className="notice notice-text">
          Entered: <Money value={entered.toFixed(2)} /> ·{' '}
          {left.isNegative() ? (
            <>
              Over the balance by <Money value={left.abs().toFixed(2)} />
            </>
          ) : (
            <>
              Without schedule: <Money value={left.toFixed(2)} />
            </>
          )}
        </p>
      )}
      {!paymentsComplete(value) && (
        <p className="muted text-sm">Give every payment a due date and amount, or remove it.</p>
      )}
    </div>
  );
}
