import { NativeSelect } from '@/components/ui/native-select';
import { PaymentActions } from '@/components/payment-review';
import { PdfActions } from '@/components/pdf-actions';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  PageHeader,
  DataTable,
  Money,
  Status,
  SearchBox,
  ErrorState,
  useList,
} from '@/components/shared';
import { api } from '@/lib/api';
import { day } from '@/lib/utils';
import type { Page, Receipt } from '@aero-group/contracts';
export default function Payments() {
  const list = useList();
  const q = useQuery({
    queryKey: ['payments', list.search.toString()],
    queryFn: () => api<Page<Receipt>>('/receipts?' + list.search.toString()),
  });
  return (
    <>
      <PageHeader
        eyebrow="Payments"
        title="Receipt history"
        description="Trace payments, cheque status, reversals, and unallocated advances."
        actions={
          <>
            <PdfActions kind="payments" filters={Object.fromEntries(list.search)} />
            <Button asChild>
              <Link to="/payments/new">
                <Plus size={16} />
                Receive payment
              </Link>
            </Button>
          </>
        }
      />
      <div className="filterbar">
        <label className="field">
          <span>Payment status</span>
          <NativeSelect
            value={list.search.get('status') || ''}
            onChange={(e) => list.change('status', e.target.value)}
          >
            <option value="">All payments</option>
            <option value="pending">Pending confirmation</option>
            <option value="confirmed">Confirmed</option>
            <option value="rejected">Rejected</option>
          </NativeSelect>
        </label>
        <SearchBox
          value={list.q}
          onChange={(v) => list.change('q', v)}
          placeholder="Search customer or shop…"
        />
      </div>
      {q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <DataTable
          data={q.data}
          loading={q.isFetching}
          onPage={(p) => list.change('page', String(p))}
          columns={[
            {
              id: 'actions',
              header: 'Actions',
              cell: ({ row }) => (
                <PaymentActions receipt={row.original as unknown as Record<string, unknown>} />
              ),
            },
            {
              accessorKey: 'received_on',
              header: 'Received',
              cell: ({ row }) => day(row.original.received_on),
            },
            {
              accessorKey: 'customer',
              header: 'Customer',
              cell: ({ row }) => (
                <Link to={`/sales/${row.original.sale_id}?tab=receipts`} className="record-link">
                  {row.original.customer}
                  <div className="record-secondary">
                    Shop {row.original.shop_no} · Receipt #{row.original.id}
                  </div>
                </Link>
              ),
            },
            {
              accessorKey: 'amount',
              header: 'Amount',
              cell: ({ row }) => <Money value={row.original.amount} />,
              meta: { align: 'right' },
            },
            {
              accessorKey: 'mode',
              header: 'Method',
              cell: ({ row }) => (
                <span className="capitalize">
                  {row.original.mode === 'mom' ? 'MoM' : row.original.mode}
                </span>
              ),
            },
            {
              id: 'status',
              header: 'Status',
              cell: ({ row }) => (
                <Status
                  value={
                    row.original.is_reversed
                      ? 'reversed'
                      : row.original.confirmation_status
                        ? row.original.confirmation_status
                        : row.original.cheque_status === 'na'
                          ? 'received'
                          : row.original.cheque_status
                  }
                />
              ),
            },
            {
              accessorKey: 'unallocated',
              header: 'Advance',
              cell: ({ row }) => <Money value={row.original.unallocated} />,
              meta: { align: 'right' },
            },
          ]}
        />
      )}
    </>
  );
}
