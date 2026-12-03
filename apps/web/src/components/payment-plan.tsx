import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import { DataTable, Money } from './shared';
import {
  paymentLabel,
  undatedLabel,
  type SimplePlan,
  type ScheduleLine,
} from '@aero-group/contracts';
import { day } from '@/lib/utils';

type PlanFields = Pick<SimplePlan, 'period_months' | 'larger_installments'>;
export function SimplePlanFields({
  value,
  onChange,
  disabled = false,
}: {
  value: PlanFields;
  onChange: (value: PlanFields) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-3">
      <div className="form-grid">
        <label className="field">
          <span>Period in months</span>
          <Input
            type="number"
            min="1"
            max="240"
            step="1"
            required
            disabled={disabled}
            value={value.period_months || ''}
            onChange={(e) => onChange({ ...value, period_months: Number(e.target.value) })}
          />
        </label>
        <label className="field">
          <span>Larger installments</span>
          <NativeSelect
            value={value.larger_installments}
            disabled={disabled}
            onChange={(e) =>
              onChange({
                ...value,
                larger_installments: e.target.value as PlanFields['larger_installments'],
              })
            }
          >
            <option value="none">None</option>
            <option value="quarterly">Quarterly</option>
            <option value="semiannual">Semiannual</option>
          </NativeSelect>
        </label>
      </div>
      <p className="muted text-sm">
        {disabled
          ? 'Full-price booking: no monthly installments are needed.'
          : value.larger_installments === 'none'
            ? 'The remaining balance is spread evenly across monthly installments.'
            : `One installment each month. Every ${value.larger_installments === 'quarterly' ? '3rd' : '6th'} month is double the ordinary amount.`}
      </p>
    </div>
  );
}
export function SchedulePreview({ rows }: { rows: ScheduleLine[] }) {
  return (
    <DataTable
      data={{ items: rows, total: rows.length, page: 1, pageSize: 1000 }}
      columns={[
        {
          accessorKey: 'kind',
          header: 'Payment',
          cell: ({ row }) => <span>{paymentLabel(row.original)}</span>,
        },
        {
          accessorKey: 'due_date',
          header: 'Due date',
          cell: ({ row }) =>
            row.original.due_date ? day(row.original.due_date) : undatedLabel(row.original.kind),
        },
        {
          accessorKey: 'amount',
          header: 'Amount',
          meta: { align: 'right' },
          cell: ({ row }) => <Money value={row.original.amount} />,
        },
      ]}
    />
  );
}
