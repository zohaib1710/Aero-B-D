import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** Native selection behavior with the dashboard's shared field appearance. */
export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <select
      data-slot="native-select"
      className={cn('form-control form-select', className)}
      {...props}
    />
  );
}
