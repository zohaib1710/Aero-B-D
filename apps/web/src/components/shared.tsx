import {
  useEffect,
  useState,
  useId,
  cloneElement,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertCircle,
  Search,
  LoaderCircle,
  Inbox,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Columns3,
} from 'lucide-react';
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import type { Page } from '@aero-group/contracts';
import { ApiError } from '@/lib/api';
import { cn, money } from '@/lib/utils';
export function Status({ value, days }: { value: string; days?: number }) {
  const label = value.replaceAll('_', ' ');
  return (
    <Badge
      variant="outline"
      className={cn(
        'status',
        `status-${value}`,
        value === 'overdue' && days && days > 60 ? 'status-severe' : '',
      )}
    >
      {label}
    </Badge>
  );
}
export function Money({ value, className }: { value: unknown; className?: string }) {
  return <span className={cn('money', className)}>{money(value)}</span>;
}
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} | Aero Group`;
  }, [title]);
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p className="muted mt-2 max-w-2xl">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const e = error as Error;
  return (
    <div className="error-state" role="alert">
      <AlertCircle size={22} />
      <div>
        <h3>
          {error instanceof ApiError && error.status >= 400 && error.status < 500
            ? 'Please check this'
            : 'Something went wrong'}
        </h3>
        <p>{e.message || 'Please try again.'}</p>
        {error instanceof ApiError && error.details?.length > 0 && (
          <ul className="mt-2 text-sm list-disc pl-4">
            {error.details.map((d, i) => (
              <li key={i}>{d.message}</li>
            ))}
          </ul>
        )}
        {error instanceof ApiError && error.requestId && error.status >= 500 && (
          <small>If this keeps happening, send support this code: {error.requestId}</small>
        )}
      </div>
      {retry && (
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}
export function Empty({
  title = 'Nothing here yet',
  description = 'Records will appear here when they are available.',
  action,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Inbox size={24} />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
export function Loading() {
  return (
    <div className="space-y-5" aria-label="Loading" role="status">
      <Skeleton className="h-8 w-48" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-32 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-80 rounded-xl" />
      <span className="sr-only">Loading information</span>
    </div>
  );
}
export function useAction<TVariables>(
  action: (variables: TVariables) => Promise<unknown>,
  message = 'Changes saved',
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: () => {
      toast.success(message);
      client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
    },
    onError: (e: Error) =>
      toast.error((e instanceof ApiError && e.details?.[0]?.message) || e.message),
  });
}
export function useList() {
  const [search, setSearch] = useSearchParams();
  const page = Number(search.get('page') || 1),
    pageSize = Number(search.get('pageSize') || 25);
  const change = (key: string, value: string) => {
    setSearch((p) => {
      if (value) p.set(key, value);
      else p.delete(key);
      if (key !== 'page') p.delete('page');
      return p;
    });
  };
  const sortBy = (column: string) =>
    setSearch((previous) => {
      const next = new URLSearchParams(previous);
      const direction =
        (previous.get('sort') || 'name') === column && previous.get('direction') !== 'desc'
          ? 'desc'
          : 'asc';
      next.set('sort', column);
      next.set('direction', direction);
      next.delete('page');
      return next;
    });
  return { search, page, pageSize, q: search.get('q') || '', change, sortBy };
}
export function SearchBox({
  id,
  label,
  value,
  onChange,
  placeholder = 'Search records…',
}: {
  id?: string;
  label?: string;
  value: string;
  onChange: (s: string) => void;
  placeholder?: string;
}) {
  const generatedId = useId();
  const controlId = id || generatedId;
  const visibleLabel = label ?? (id ? undefined : 'Search');
  const [input, setInput] = useState(value);
  useEffect(() => setInput(value), [value]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (input !== value) onChange(input);
    }, 300);
    return () => clearTimeout(t);
  }, [input, value, onChange]);
  return (
    <div className="field search-field">
      {visibleLabel && <label htmlFor={controlId}>{visibleLabel}</label>}
      <div className="searchbox">
        <Search size={17} />
        <Input
          id={controlId}
          placeholder={placeholder}
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
      </div>
    </div>
  );
}
export function DataTable<T>({
  data,
  columns,
  loading,
  sort,
  sortDirection = 'asc',
  onSort,
  onPage,
  empty,
  initialVisibility,
}: {
  data?: Page<T>;
  columns: ColumnDef<T, unknown>[];
  loading?: boolean;
  sort?: string;
  sortDirection?: 'asc' | 'desc';
  onSort?: (id: string) => void;
  onPage?: (page: number) => void;
  empty?: ReactNode;
  initialVisibility?: Record<string, boolean>;
}) {
  const table = useReactTable({
    data: data?.items || [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualSorting: true,
    initialState: { columnVisibility: initialVisibility },
  });
  return (
    <div className="data-panel">
      <div className="table-topline">
        <span>
          {data ? `${data.total.toLocaleString()} records` : 'Loading records'}
          {loading && <LoaderCircle size={14} className="animate-spin inline ml-2" />}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost">
              <Columns3 size={15} />
              Columns
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {table
              .getAllLeafColumns()
              .filter((c) => c.getCanHide())
              .map((c) => (
                <DropdownMenuCheckboxItem
                  key={c.id}
                  checked={c.getIsVisible()}
                  onCheckedChange={(v) => c.toggleVisibility(v)}
                >
                  {typeof c.columnDef.header === 'string' ? c.columnDef.header : c.id}
                </DropdownMenuCheckboxItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div
        className="table-scroll"
        tabIndex={0}
        role="region"
        aria-label="Scrollable table records"
      >
        <table>
          <thead>
            {table.getHeaderGroups().map((g) => (
              <tr key={g.id}>
                {g.headers.map((h) => (
                  <th
                    key={h.id}
                    className={
                      (h.column.columnDef.meta as { align?: string } | undefined)?.align === 'right'
                        ? 'align-money'
                        : undefined
                    }
                    aria-sort={
                      onSort && h.column.getCanSort()
                        ? sort === h.column.id
                          ? sortDirection === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                        : undefined
                    }
                    aria-label={h.column.columnDef.header === '' ? 'Actions' : undefined}
                  >
                    {onSort && h.column.getCanSort() ? (
                      <button className="sort-button" onClick={() => onSort(h.column.id)}>
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        {sort === h.column.id ? (
                          sortDirection === 'asc' ? (
                            <ArrowUp size={13} aria-hidden="true" />
                          ) : (
                            <ArrowDown size={13} aria-hidden="true" />
                          )
                        ) : (
                          <ArrowUpDown size={13} aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      flexRender(h.column.columnDef.header, h.getContext())
                    )}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((r) => (
              <tr key={r.id}>
                {r.getVisibleCells().map((c) => (
                  <td
                    key={c.id}
                    className={
                      (c.column.columnDef.meta as { align?: string } | undefined)?.align === 'right'
                        ? 'align-money'
                        : undefined
                    }
                  >
                    {flexRender(c.column.columnDef.cell, c.getContext())}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && !data.items.length && (empty || <Empty />)}
      {onPage && data && (
        <div className="table-pagination">
          <span>
            Page {data.page} of {Math.max(1, Math.ceil(data.total / data.pageSize))}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={data.page <= 1}
              onClick={() => onPage(data.page - 1)}
            >
              <ChevronLeft size={15} />
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={data.page * data.pageSize >= data.total}
              onClick={() => onPage(data.page + 1)}
            >
              Next
              <ChevronRight size={15} />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
export function ActionDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="action-dialog max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {description || 'Review the information below before saving.'}
          </DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function Field({
  label,
  error,
  children,
  hint,
}: {
  label: string;
  error?: string;
  children: ReactNode;
  hint?: string;
}) {
  const controlId = useId();
  const describedBy =
    [hint ? controlId + '-hint' : null, error ? controlId + '-error' : null]
      .filter(Boolean)
      .join(' ') || undefined;
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        id: controlId,
        'aria-describedby': describedBy,
      })
    : children;
  return (
    <div className="field">
      <label htmlFor={controlId}>{label}</label>
      {control}
      {hint && <small id={`${controlId}-hint`}>{hint}</small>}
      {error && (
        <span id={`${controlId}-error`} className="field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
export function Submit({
  pending,
  disabled,
  children = 'Save changes',
}: {
  pending?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <Button type="submit" disabled={pending || disabled}>
      {pending && <LoaderCircle size={16} className="animate-spin" />}
      {children}
    </Button>
  );
}
export const saleLink = (id: number, name?: string) => (
  <Link className="record-link" to={`/sales/${id}`}>
    {name || `Sale #${id}`}
  </Link>
);
