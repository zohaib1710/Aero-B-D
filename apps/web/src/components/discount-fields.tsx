import { Decimal } from 'decimal.js';
import { Input } from './ui/input';
import { Field } from './shared';

export function DiscountFields({
  percentage,
  additional,
  onPercentage,
  onAdditional,
  fixed = false,
  applied,
  basis = 'booking',
}: {
  basis?: 'price' | 'booking';
  percentage: string;
  additional: string;
  onPercentage: (v: string) => void;
  onAdditional: (v: string) => void;
  fixed?: boolean;
  applied?: string;
}) {
  const appliedPercentage = applied === undefined ? undefined : new Decimal(applied).toString();
  return (
    <div className="form-grid">
      <Field
        label="Discount (%)"
        hint={
          fixed
            ? 'Fixed, preapproved Tanant floor percentage. An additional amount is permitted.'
            : `${basis === 'booking' ? 'Of the booking amount. ' : 'Of the shop price. '}Rounded to the nearest 0.5%.${appliedPercentage !== undefined ? ' Applied: ' + appliedPercentage + '%.' : ''}`
        }
      >
        <Input
          aria-label="Discount (%)"
          required
          type="number"
          min="0"
          max="100"
          step="any"
          readOnly={fixed}
          value={percentage}
          onChange={(e) => onPercentage(e.target.value)}
          onBlur={() => {
            if (!fixed && percentage.trim() && Number.isFinite(Number(percentage)))
              onPercentage(
                new Decimal(percentage)
                  .mul(2)
                  .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
                  .div(2)
                  .toString(),
              );
          }}
        />
      </Field>
      <Field
        label="Additional discount (PKR)"
        hint={
          basis === 'booking'
            ? 'Added to the percentage discount. Both together must be less than the booking amount.'
            : 'Added to the percentage discount. The amount stays exact.'
        }
      >
        <Input
          aria-label="Additional discount (PKR)"
          type="number"
          min="0"
          step="0.01"
          value={additional}
          onChange={(e) => onAdditional(e.target.value)}
          required
        />
      </Field>
    </div>
  );
}
