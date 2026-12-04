import { Decimal } from 'decimal.js';
import type { StagedPlan } from '@aero-group/contracts';
import { Input } from './ui/input';
import { Field, Money } from './shared';

export const defaultStages: StagedPlan = {
  booking_amount: '',
  period_months: 30,
  due_day: 10,
  stages: {
    allocation: { percentage: 10 },
    confirmation: { percentage: 8 },
    work_start: { percentage: 8 },
    possession: { percentage: 3 },
  },
  recurring: { monthly: 36, quarterly: 25, semiannual: 0 },
};
const names = {
  allocation: 'Allocation',
  confirmation: 'Confirmation',
  work_start: 'Start of work',
  possession: 'Possession',
};
export function portion(net: string | undefined, percentage: string | number) {
  try {
    return new Decimal(net || 0)
      .mul(percentage || 0)
      .div(100)
      .toFixed(2);
  } catch {
    return '0.00';
  }
}
export function RecurringFields({
  value,
  onChange,
  disabled = false,
}: {
  value: Pick<StagedPlan, 'period_months' | 'due_day' | 'recurring'>;
  onChange: (v: Pick<StagedPlan, 'period_months' | 'due_day' | 'recurring'>) => void;
  disabled?: boolean;
}) {
  const set = (key: 'quarterly' | 'semiannual', enabled: boolean) => {
    const r = { ...value.recurring };
    if (enabled) {
      const other = key === 'quarterly' ? 'semiannual' : 'quarterly';
      if (r[other] > 0) {
        r[key] = r[other] / 2;
        r[other] /= 2;
      } else {
        const pool = r.monthly;
        r.monthly = (pool * 36) / 61;
        r[key] = (pool * 25) / 61;
      }
    } else {
      const freed = r[key];
      r[key] = 0;
      const other = key === 'quarterly' ? 'semiannual' : 'quarterly';
      if (r[other] > 0) r[other] += freed;
      else r.monthly += freed;
    }
    onChange({ ...value, recurring: r });
  };
  return (
    <div className="space-y-4">
      <div className="form-grid">
        <Field label="Period in months">
          <Input
            aria-label="Period in months"
            required
            type="number"
            min="1"
            max="240"
            step="1"
            disabled={disabled}
            value={value.period_months || ''}
            onChange={(e) => onChange({ ...value, period_months: Number(e.target.value) })}
          />
        </Field>
        <Field label="Recurring due day" hint="Dates clamp to month-end when needed.">
          <Input
            type="number"
            min="1"
            max="31"
            step="1"
            disabled={disabled}
            value={value.due_day || ''}
            onChange={(e) => onChange({ ...value, due_day: Number(e.target.value) })}
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <span>Monthly: included</span>
        {(['quarterly', 'semiannual'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2">
            <input
              type="checkbox"
              disabled={disabled}
              checked={value.recurring[k] > 0}
              onChange={(e) => set(k, e.target.checked)}
            />
            {k === 'quarterly' ? 'Quarterly' : 'Semiannual'}
          </label>
        ))}
      </div>
      {!disabled && (
        <p className="muted text-xs">
          One monthly payment plus separate selected payments every 3rd or 6th month. The selected
          period is never extended.
        </p>
      )}
    </div>
  );
}
export function BookingFields({
  amount,
  listPrice,
  bookingEntry,
  setBookingEntry,
}: {
  amount: string;
  listPrice?: string;
  bookingEntry: { mode: 'amount' | 'percentage'; value: string };
  setBookingEntry: (v: { mode: 'amount' | 'percentage'; value: string }) => void;
}) {
  return (
    <div className="form-grid">
      <Field
        label="Booking amount (PKR)"
        hint="Before discount. The customer pays this amount less the discount."
      >
        <Input
          aria-label="Booking amount (PKR)"
          required
          type="number"
          min="0.01"
          step="0.01"
          value={amount}
          onChange={(e) => setBookingEntry({ mode: 'amount', value: e.target.value })}
        />
      </Field>
      <Field label="Booking (%)" hint="Percentage of the shop price.">
        <Input
          type="number"
          min="0.01"
          max="100"
          step="any"
          value={
            bookingEntry.mode === 'percentage'
              ? bookingEntry.value
              : listPrice && Number(listPrice) > 0
                ? new Decimal(amount || 0).div(listPrice).mul(100).toDecimalPlaces(4).toString()
                : ''
          }
          onChange={(e) => setBookingEntry({ mode: 'percentage', value: e.target.value })}
        />
      </Field>
    </div>
  );
}
export function StagePlanEditor({
  value,
  onChange,
  net,
  received,
  listPrice,
  bookingEntry,
  setBookingEntry,
}: {
  value: StagedPlan;
  onChange: (v: StagedPlan) => void;
  net?: string;
  received: string;
  listPrice?: string;
  bookingEntry: { mode: 'amount' | 'percentage'; value: string };
  setBookingEntry: (v: { mode: 'amount' | 'percentage'; value: string }) => void;
}) {
  const full = !!net && Number(received) >= Number(net);
  const remaining = Decimal.max(
    0,
    new Decimal(net || 0)
      .minus(received || 0)
      .minus(
        Object.values(value.stages).reduce(
          (sum, stage) => sum.plus(portion(net, stage.percentage)),
          new Decimal(0),
        ),
      ),
  );
  const weights = Object.values(value.recurring).reduce((a, b) => a + b, 0);
  const percent = (k: keyof StagedPlan['recurring']) =>
    net && Number(net) > 0 && weights > 0
      ? new Decimal(remaining)
          .mul(value.recurring[k])
          .div(weights)
          .div(net)
          .mul(100)
          .toDecimalPlaces(4)
          .toString()
      : '0';
  const changeShare = (k: keyof StagedPlan['recurring'], raw: string) => {
    const pct = Number(raw);
    if (!Number.isFinite(pct) || pct < 0 || !net || remaining.lte(0)) return;
    const budget = remaining.div(net).mul(100).toNumber();
    const next = Math.min(pct, budget);
    const others = Object.keys(value.recurring).filter(
      (x) => x !== k && value.recurring[x as keyof typeof value.recurring] > 0,
    ) as (keyof typeof value.recurring)[];
    if (!others.length) return;
    const sum = others.reduce((n, x) => n + value.recurring[x], 0);
    const r = { ...value.recurring, [k]: next };
    others.forEach((x) => (r[x] = ((budget - next) * value.recurring[x]) / sum));
    onChange({ ...value, recurring: r });
  };
  return (
    <div className="space-y-5">
      <BookingFields
        amount={value.booking_amount}
        listPrice={listPrice}
        bookingEntry={bookingEntry}
        setBookingEntry={setBookingEntry}
      />
      <div className="stage-grid" role="group" aria-label="Payment stages">
        {(Object.keys(names) as (keyof typeof names)[]).map((k) => (
          <div key={k} className="stage-row">
            <strong>{names[k]}</strong>
            <Field label={`${names[k]} (%)`}>
              <Input
                type="number"
                min="0"
                max="100"
                step="any"
                disabled={full}
                value={full ? 0 : value.stages[k].percentage}
                onChange={(e) =>
                  onChange({
                    ...value,
                    stages: {
                      ...value.stages,
                      [k]: { ...value.stages[k], percentage: Number(e.target.value) },
                    },
                  })
                }
              />
            </Field>
            <div>
              <small className="muted">Scheduled amount</small>
              <div>
                <Money value={full ? '0' : portion(net, value.stages[k].percentage)} />
              </div>
            </div>
            {k === 'work_start' ? (
              <p className="muted text-xs">
                Due when an admin records work started for this floor or shop.
              </p>
            ) : (
              <Field label={`${names[k]} due date`}>
                <Input
                  type="date"
                  required={!full && value.stages[k].percentage > 0}
                  disabled={full || value.stages[k].percentage === 0}
                  value={value.stages[k].due_date || ''}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      stages: {
                        ...value.stages,
                        [k]: { ...value.stages[k], due_date: e.target.value || undefined },
                      },
                    })
                  }
                />
              </Field>
            )}
          </div>
        ))}
      </div>
      <RecurringFields
        value={value}
        onChange={(v) => onChange({ ...value, ...v })}
        disabled={full}
      />
      {!full && (
        <div className="form-grid">
          {(['monthly', 'quarterly', 'semiannual'] as const)
            .filter((k) => k === 'monthly' || value.recurring[k] > 0)
            .map((k) => (
              <Field
                key={k}
                label={`${k[0].toUpperCase() + k.slice(1)} share of price (%)`}
                hint={`${Math.floor(value.period_months / (k === 'quarterly' ? 3 : k === 'semiannual' ? 6 : 1))} payments. Other enabled shares rebalance.`}
              >
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  value={percent(k)}
                  onChange={(e) => changeShare(k, e.target.value)}
                />
              </Field>
            ))}
        </div>
      )}
      <p className="notice notice-text">
        {full ? (
          'Full-price booking: no further payments are scheduled.'
        ) : (
          <>
            Recurring balance: <Money value={new Decimal(remaining).toFixed(2)} /> · All stages and
            recurring payments reconcile to the final price in the preview.
          </>
        )}
      </p>
      {!net && (
        <p className="muted text-sm">
          Choose a customer and shop to calculate the payment amounts.
        </p>
      )}
    </div>
  );
}

export function RevisionShares({
  value,
  onChange,
  net,
  remaining,
}: {
  value: Pick<StagedPlan, 'period_months' | 'recurring'>;
  onChange: (recurring: StagedPlan['recurring']) => void;
  net?: string;
  remaining?: string;
}) {
  const budget =
    net && Number(net) > 0 ? new Decimal(remaining || 0).div(net).mul(100).toNumber() : 0;
  const total = Object.values(value.recurring).reduce((a, b) => a + b, 0);
  return (
    <div className="form-grid">
      {(['monthly', 'quarterly', 'semiannual'] as const)
        .filter((k) => k === 'monthly' || value.recurring[k] > 0)
        .map((k) => (
          <Field
            key={k}
            label={`${k[0].toUpperCase() + k.slice(1)} share of revised price (%)`}
            hint="Only remaining principal is redistributed; other enabled shares rebalance."
          >
            <Input
              type="number"
              min="0"
              max="100"
              step="any"
              disabled={!net || budget <= 0}
              value={
                total > 0
                  ? new Decimal(budget)
                      .mul(value.recurring[k])
                      .div(total)
                      .toDecimalPlaces(4)
                      .toString()
                  : '0'
              }
              onChange={(e) => {
                const next = Number(e.target.value);
                if (!Number.isFinite(next) || next < 0 || next > budget) return;
                const others = (
                  Object.keys(value.recurring) as (keyof StagedPlan['recurring'])[]
                ).filter((x) => x !== k && value.recurring[x] > 0);
                if (!others.length) return;
                const sum = others.reduce((a, x) => a + value.recurring[x], 0),
                  r = { ...value.recurring, [k]: next };
                others.forEach((x) => (r[x] = ((budget - next) * value.recurring[x]) / sum));
                onChange(r);
              }}
            />
          </Field>
        ))}
    </div>
  );
}
