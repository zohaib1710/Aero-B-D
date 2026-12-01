import { Button } from './ui/button';
import { params } from '@/lib/api';
import { useLocation } from 'react-router-dom';
export function PdfActions({
  kind,
  filters = {},
}: {
  kind: string;
  filters?: Record<string, unknown>;
  compact?: boolean;
}) {
  const query = params({ ...filters, page: undefined, pageSize: undefined });
  const href = `/api/v1/documents/${kind}?${query}`;
  return (
    <span className="inline-flex flex-wrap gap-2">
      <Button asChild size="sm" variant="outline">
        <a href={href} target="_blank" rel="noopener noreferrer">
          Preview / Print
        </a>
      </Button>
      <Button asChild size="sm" variant="ghost">
        <a href={href + '&download=true'}>
          {kind === 'receipt' ? 'Download receipt' : 'Download PDF'}
        </a>
      </Button>
    </span>
  );
}
export function PageExport() {
  const location = useLocation(),
    parts = location.pathname.split('/').filter(Boolean),
    filters: Record<string, unknown> = Object.fromEntries(new URLSearchParams(location.search));
  let kind: string | undefined;
  if (!parts.length) kind = 'dashboard';
  if (parts[0] === 'sales' && !parts[1]) kind = 'sales';
  if (parts[0] === 'customers' && !parts[1]) kind = 'customers';
  if (parts[0] === 'customers' && /^\d+$/.test(parts[1] || '')) {
    if (filters.tab === 'schedule') return null;
    kind = ['followups', 'reminders'].includes(String(filters.tab))
      ? String(filters.tab)
      : 'customer';
    filters.customer_id = parts[1];
  }
  if (parts[0] === 'sales' && /^\d+$/.test(parts[1] || '')) {
    const tab = String(filters.tab || 'schedule');
    if (['schedule', 'documents'].includes(tab)) return null;
    kind =
      tab === 'receipts'
        ? 'sale-receipts'
        : ['followups', 'reminders'].includes(tab)
          ? tab
          : 'schedule';
    filters.sale_id = parts[1];
  }
  if (parts[0] === 'administration' && filters.tab === 'reminders') {
    kind = 'reminders';
    filters.delivery_status = filters.status;
    delete filters.status;
  }
  if (
    parts[0] === 'administration' &&
    (!filters.tab || filters.tab === 'shops' || filters.tab === 'floors')
  )
    kind = 'inventory';
  delete filters.tab;
  return kind ? (
    <div className="flex items-center justify-end gap-3 flex-wrap mb-4">
      <span className="muted text-xs">Export matching permitted records</span>
      <PdfActions kind={kind} filters={filters} />
    </div>
  ) : null;
}
