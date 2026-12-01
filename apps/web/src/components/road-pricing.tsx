import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { DynamicForm } from './forms';
import { z } from 'zod';
import { Loading, ErrorState, useAction } from './shared';
export function RoadPricing() {
  const q = useQuery({
    queryKey: ['road-pricing'],
    queryFn: () =>
      api<{ road_facing_direction: string; road_facing_pct: string }>('/document-pricing-settings'),
  });
  const save = useAction(
    (body: unknown) => api('/document-pricing-settings', { method: 'PUT', body }),
    'Road-facing pricing updated',
  );
  return (
    <section className="panel mb-5 space-y-4">
      <h2>Road-facing pricing</h2>
      <p className="muted text-sm">
        Applies to subsequent sales only. Percentages round to the nearest 0.5%. Corner premiums
        remain independent.
      </p>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <DynamicForm
          schema={z.object({
            road_facing_direction: z.enum(['premium', 'discount']),
            road_facing_pct: z.coerce.number().min(0).max(100),
          })}
          fields={[
            {
              name: 'road_facing_direction',
              label: 'Adjustment',
              type: 'select',
              options: [
                { value: 'premium', label: 'Premium' },
                { value: 'discount', label: 'Discount' },
              ],
            },
            { name: 'road_facing_pct', label: 'Percentage', type: 'number', step: '0.5' },
          ]}
          defaults={q.data}
          onSubmit={(data) => save.mutateAsync(data)}
        />
      )}
    </section>
  );
}
