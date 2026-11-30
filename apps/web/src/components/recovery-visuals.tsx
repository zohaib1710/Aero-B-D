import { CalendarDays, CircleDollarSign, Clock3 } from 'lucide-react';
import type { Dashboard, RecoveryInsights } from '@aero-group/contracts';
import { money, day } from '@/lib/utils';
import { largestAmount, percentageOf, sumAmounts } from '@/lib/payment-visuals';

export function PrincipalPosition({ totals }: { totals: Dashboard['totals'] }) {
  const share = percentageOf(totals.received, sumAmounts([totals.received, totals.balance]));
  return (
    <div className="principal-position">
      <div className="position-heading">
        <strong>{share.toLocaleString('en-PK', { maximumFractionDigits: 2 })}% collected</strong>
        <span>Property payments</span>
      </div>
      <div
        className="position-track"
        role="progressbar"
        aria-label="Property payments collected"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share}
        aria-valuetext={`${share}% collected; ${money(totals.received)} received; ${money(totals.balance)} outstanding`}
      >
        <span style={{ width: `${share}%` }} />
      </div>
      <div className="position-legend">
        <span>
          Received <strong>{money(totals.received)}</strong>
        </span>
        <span>
          Still to collect <strong>{money(totals.balance)}</strong>
        </span>
      </div>
      <p>Property-payment figures exclude fees and unallocated advances.</p>
    </div>
  );
}

export function RecoveryVisuals({ data }: { data: RecoveryInsights }) {
  const monthlyMax = largestAmount(data.collections.map((row) => row.amount));
  const overdueTotal = sumAmounts(data.ageing.map((row) => row.amount));
  const weeklyMax = largestAmount(data.upcoming.map((row) => row.amount));
  const overdueLabels = [
    '1–30 days late',
    '31–60 days late',
    '61–90 days late',
    'Over 90 days late',
  ];
  return (
    <div className="recovery-visuals">
      <section className="recovery-plot" aria-labelledby="collections-heading">
        <div className="plot-heading">
          <div>
            <span className="visual-eyebrow">
              <CircleDollarSign size={15} />
              Money received
            </span>
            <h2 id="collections-heading">Property payments collected</h2>
            <p>Each month, over the last six months</p>
          </div>
        </div>
        <div className="visual-total">
          <strong>{money(sumAmounts(data.collections.map((row) => row.amount)))}</strong>
          <span>Total collected in this period</span>
        </div>
        {Number(monthlyMax) === 0 && (
          <p className="visual-empty">No property payments collected in this period.</p>
        )}
        <ul className="comparison-list">
          {data.collections.map((row) => (
            <li key={row.month}>
              <div className="comparison-label">
                <span>
                  {new Intl.DateTimeFormat('en-GB', {
                    month: 'short',
                    year: 'numeric',
                    timeZone: 'Asia/Karachi',
                  }).format(new Date(row.month + 'T00:00:00+05:00'))}
                </span>
                <strong>{money(row.amount)}</strong>
              </div>
              <div className="comparison-track" aria-hidden="true">
                <span style={{ width: `${percentageOf(row.amount, monthlyMax)}%` }} />
              </div>
            </li>
          ))}
        </ul>
        <p className="plot-note">
          Property payments only, by receipt date, for the matching sales. Excludes fees, advances
          and reversed or bounced payments.
        </p>
      </section>
      <section className="recovery-plot overdue-visual" aria-labelledby="overdue-heading">
        <div className="plot-heading">
          <div>
            <span className="visual-eyebrow">
              <Clock3 size={15} />
              Payments running late
            </span>
            <h2 id="overdue-heading">Overdue payments</h2>
            <p>Unpaid amounts, grouped by days overdue</p>
          </div>
        </div>
        <div className="visual-total">
          <strong>{money(overdueTotal)}</strong>
          <span>Total overdue property payments</span>
        </div>
        {Number(overdueTotal) === 0 && (
          <p className="visual-empty">No overdue property payments in this selection.</p>
        )}
        <ul className="comparison-list ageing-list">
          {data.ageing.map((row, index) => (
            <li key={row.label}>
              <div className="comparison-label">
                <span>{overdueLabels[index] || row.label}</span>
                <strong>{money(row.amount)}</strong>
              </div>
              <div className="comparison-track" aria-hidden="true">
                <span style={{ width: `${percentageOf(row.amount, overdueTotal)}%` }} />
              </div>
              <small>
                {row.installments} unpaid {row.installments === 1 ? 'installment' : 'installments'}
              </small>
            </li>
          ))}
        </ul>
        <p className="plot-note">
          Measured from the installment due date. Outstanding fees are shown separately above.
        </p>
      </section>
      <section className="recovery-plot payment-outlook" aria-labelledby="upcoming-heading">
        <div className="plot-heading">
          <div>
            <span className="visual-eyebrow">
              <CalendarDays size={15} />
              Plan ahead
            </span>
            <h2 id="upcoming-heading">Payments due next</h2>
            <p>Scheduled property payments over the next eight weeks, starting {day(data.as_of)}</p>
          </div>
        </div>
        {Number(weeklyMax) === 0 && (
          <p className="visual-empty">
            No unpaid property payments scheduled in the next eight weeks.
          </p>
        )}
        <ol className="weekly-payments">
          {data.upcoming.map((row, index) => (
            <li key={row.starts_on}>
              <span className="week-label">
                {index === 0 ? 'Next 7 days' : `Week ${index + 1}`}
              </span>
              <span className="week-dates">
                {day(row.starts_on)} – {day(row.ends_on)}
              </span>
              <strong>{money(row.amount)}</strong>
              <small>
                {row.installments} {row.installments === 1 ? 'installment' : 'installments'} due
              </small>
              <div className="comparison-track" aria-hidden="true">
                <span style={{ width: `${percentageOf(row.amount, weeklyMax)}%` }} />
              </div>
            </li>
          ))}
        </ol>
        <p className="plot-note">
          These are scheduled payments, not guaranteed collections. Overdue amounts and fees are
          excluded.
        </p>
      </section>
    </div>
  );
}
