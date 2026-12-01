import { DataTable, Money, Status, saleLink } from './shared';
import { day } from '@/lib/utils';
import type { Page } from '@aero-group/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { PdfActions } from './pdf-actions';
export function HistoryTable({
  kind,
  data,
  loading,
  onPage,
  actions,
}: {
  kind: string;
  data?: Page<Record<string, unknown>>;
  loading?: boolean;
  onPage?: (p: number) => void;
  actions?: (row: Record<string, unknown>) => React.ReactNode;
}) {
  let columns: ColumnDef<Record<string, unknown>, unknown>[];
  if (kind === 'receipts')
    columns = [
      {
        accessorKey: 'received_on',
        header: 'Received',
        cell: ({ row }) => day(row.original.received_on),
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
            {row.original.mode === 'mom' ? 'MoM' : String(row.original.mode)}
            <div className="record-secondary">{String(row.original.cheque_no || '')}</div>
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        cell: ({ row }) => (
          <Status
            value={
              row.original.cheque_status === 'bounced'
                ? 'bounced'
                : row.original.is_reversed
                  ? 'reversed'
                  : String(
                      row.original.confirmation_status ||
                        (row.original.cheque_status === 'na'
                          ? 'received'
                          : row.original.cheque_status),
                    )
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
      {
        id: 'actions',
        header: 'Receipt / actions',
        cell: ({ row }) =>
          actions?.(row.original) ?? (
            <PdfActions kind="receipt" filters={{ receipt_id: row.original.id }} compact />
          ),
      },
    ];
  else if (kind === 'followups')
    columns = [
      {
        accessorKey: 'created_at',
        header: 'Logged',
        cell: ({ row }) => day(row.original.created_at),
      },
      { accessorKey: 'officer', header: 'Officer' },
      {
        accessorKey: 'outcome',
        header: 'Outcome',
        cell: ({ row }) => (
          <div className="min-w-40 max-w-sm whitespace-normal">
            {String(row.original.outcome)}
            <div className="record-secondary">{String(row.original.note || '')}</div>
          </div>
        ),
      },
      { accessorKey: 'channel', header: 'Channel' },
      {
        id: 'promise',
        header: 'Promise',
        cell: ({ row }) =>
          row.original.promise_date ? (
            <div>
              <Money value={row.original.promise_amount} />
              <div className="record-secondary">By {day(row.original.promise_date)}</div>
              <Status value={String(row.original.promise_status)} />
            </div>
          ) : (
            '—'
          ),
      },
    ];
  else
    columns = [
      {
        accessorKey: 'reminder_date',
        header: 'Date',
        cell: ({ row }) => day(row.original.reminder_date),
      },
      {
        accessorKey: 'channel',
        header: 'Channel',
        cell: ({ row }) => (
          <div className="capitalize">
            {String(row.original.channel)}
            {row.original.channel !== 'email' && (
              <div className="record-secondary">Demo channel</div>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => (
          <div>
            <Status value={String(row.original.status)} />
            {Boolean(row.original.error) && (
              <div className="record-secondary max-w-48">{String(row.original.error)}</div>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'message',
        header: 'Message',
        cell: ({ row }) => (
          <div className="whitespace-normal min-w-60 max-w-lg text-sm">
            {String(row.original.message)}
          </div>
        ),
      },
    ];
  if (data?.items.some((row) => !!row.shop_no))
    columns.unshift({
      id: 'sale',
      header: 'Shop / sale',
      cell: ({ row }) => saleLink(Number(row.original.sale_id), String(row.original.shop_no)),
    });
  return <DataTable data={data} columns={columns} loading={loading} onPage={onPage} />;
}
