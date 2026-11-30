import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DataTable, Money, Status } from './shared';
import { day } from '@/lib/utils';
import type { Sale, Page } from '@aero-group/contracts';
export function SalesTable({
  data,
  loading,
  onPage,
  onSort,
  onPreview,
  sort,
  empty,
}: {
  data?: Page<Sale>;
  loading?: boolean;
  onPage?: (p: number) => void;
  onSort?: (id: string) => void;
  onPreview?: (id: number) => void;
  sort?: string;
  empty?: ReactNode;
}) {
  return (
    <DataTable
      data={data}
      loading={loading}
      onPage={onPage}
      onSort={onSort}
      sort={sort}
      empty={empty}
      columns={[
        {
          accessorKey: 'customer',
          header: 'Customer',
          cell: ({ row }) => (
            <div>
              <Link className="record-link" to={`/customers/${row.original.customer_id}`}>
                {row.original.customer}
              </Link>
              <div className="record-secondary">{row.original.customer_type}</div>
            </div>
          ),
        },
        {
          accessorKey: 'shop_no',
          header: 'Shop / sale',
          cell: ({ row }) => (
            <div>
              <Link className="record-link" to={`/sales/${row.original.sale_id}`}>
                {row.original.shop_no}
              </Link>
              <div className="record-secondary">
                {row.original.floor} · #{row.original.sale_id}
              </div>
            </div>
          ),
        },
        {
          accessorKey: 'status',
          header: 'Status',
          enableSorting: false,
          cell: ({ row }) => (
            <Status value={row.original.status} days={row.original.max_days_late} />
          ),
        },
        {
          accessorKey: 'balance',
          header: 'Principal balance',
          cell: ({ row }) => <Money value={row.original.balance} />,
        },
        {
          accessorKey: 'overdue_amount',
          header: 'Overdue',
          enableSorting: false,
          cell: ({ row }) => <Money value={row.original.overdue_amount} />,
        },
        {
          accessorKey: 'next_due',
          header: 'Next due',
          cell: ({ row }) => (
            <div>
              {day(row.original.next_due)}
              {row.original.max_days_late > 0 && (
                <div className="record-secondary">{row.original.max_days_late} days late</div>
              )}
            </div>
          ),
        },
        { accessorKey: 'officer', header: 'Officer', enableSorting: false },
        {
          id: 'actions',
          header: '',
          enableHiding: false,
          enableSorting: false,
          cell: ({ row }) =>
            onPreview ? (
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Preview sale ${row.original.shop_no}`}
                onClick={() => onPreview(row.original.sale_id)}
              >
                <Eye size={17} />
              </Button>
            ) : (
              <Button size="sm" variant="ghost" asChild>
                <Link to={`/sales/${row.original.sale_id}`}>View sale</Link>
              </Button>
            ),
        },
      ]}
    />
  );
}
