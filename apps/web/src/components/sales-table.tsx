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
  sortDirection,
  empty,
  onRevise,
  customerProfile = false,
}: {
  data?: Page<Sale>;
  loading?: boolean;
  onPage?: (p: number) => void;
  onSort?: (id: string) => void;
  onPreview?: (id: number) => void;
  sort?: string;
  sortDirection?: 'asc' | 'desc';
  empty?: ReactNode;
  onRevise?: (id: number) => void;
  customerProfile?: boolean;
}) {
  return (
    <DataTable
      data={data}
      loading={loading}
      onPage={onPage}
      onSort={onSort}
      sort={sort}
      sortDirection={sortDirection}
      empty={empty}
      initialVisibility={customerProfile ? { customer: false, officer: false } : undefined}
      columns={[
        {
          accessorKey: 'customer',
          header: 'Customer',
          cell: ({ row }) => (
            <div className="sale-customer-identity">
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
            <div className={customerProfile ? 'profile-sale-identity' : undefined}>
              <Link className="record-link" to={`/sales/${row.original.sale_id}`}>
                {row.original.shop_no}
              </Link>
              <div className="record-secondary">
                {row.original.floor} · #{row.original.sale_id}
              </div>
              {onRevise && (
                <Button
                  className="profile-sale-change"
                  size="sm"
                  variant="link"
                  aria-label={`Change discount / payment plan for ${row.original.shop_no}`}
                  onClick={() => onRevise(row.original.sale_id)}
                >
                  Change discount / payment plan
                </Button>
              )}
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
          meta: { align: 'right' },
        },
        {
          accessorKey: 'due_this_month',
          header: 'Due this month',
          enableSorting: false,
          meta: { align: 'right' },
          cell: ({ row }) => (
            <div>
              <Money value={row.original.due_this_month ?? '0'} />
              <div className="record-secondary">
                Earlier: <Money value={row.original.earlier_unpaid ?? '0'} />
              </div>
            </div>
          ),
        },
        {
          accessorKey: 'overdue_amount',
          header: 'Overdue',
          enableSorting: false,
          cell: ({ row }) => <Money value={row.original.overdue_amount} />,
          meta: { align: 'right' },
        },
        {
          accessorKey: 'next_due',
          header: 'Next due',
          cell: ({ row }) => (
            <div className="sale-next-due">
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
          cell: ({ row }) => (
            <div className="row-actions">
              {onPreview ? (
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
              )}
            </div>
          ),
        },
      ]}
    />
  );
}
