import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { useEffect, type ReactNode } from 'react';
import { useForm, useWatch, type FieldValues } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { ZodType } from 'zod';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Field, Submit } from './shared';
import { ApiError } from '@/lib/api';
export type FormField = {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'email' | 'textarea' | 'select' | 'checkbox';
  options?: { value: string | number; label: string }[];
  hint?: string;
  placeholder?: string;
  optional?: boolean;
  nullable?: boolean;
  numeric?: boolean;
  wide?: boolean;
  min?: number;
  step?: string;
};
export type FormSchema = ZodType<FieldValues, FieldValues>;
export function DynamicForm({
  schema,
  fields,
  defaults = {},
  onSubmit,
  submit = 'Save changes',
  onValues,
  onCancel,
  submitDisabled = false,
  children,
}: {
  schema: FormSchema;
  fields: FormField[];
  defaults?: FieldValues;
  onSubmit: (data: FieldValues) => Promise<unknown>;
  submit?: string;
  onValues?: (data: FieldValues) => void;
  onCancel?: () => void;
  submitDisabled?: boolean;
  children?: ReactNode;
}) {
  const form = useForm({ resolver: zodResolver(schema), defaultValues: defaults });
  const values = useWatch({ control: form.control });
  const serialized = JSON.stringify(values);
  useEffect(() => {
    onValues?.(values);
  }, [serialized]);
  return (
    <form
      onSubmit={form.handleSubmit(async (data) => {
        form.clearErrors('root');
        try {
          await onSubmit(data);
        } catch (error) {
          if (error instanceof ApiError) {
            error.details?.forEach((detail) =>
              form.setError(detail.field, { message: detail.message }),
            );
          }
          form.setError('root', { message: (error as Error).message });
        }
      })}
      noValidate
    >
      <div className="form-grid">
        {fields.map((f) => {
          const register = form.register(f.name, {
            setValueAs:
              f.type === 'checkbox'
                ? undefined
                : (value: unknown) => {
                    if (value === '' || value === null || value === undefined)
                      return f.nullable ? null : f.optional ? undefined : '';
                    return f.numeric ? Number(value) : value;
                  },
          });
          const error = form.formState.errors[f.name]?.message?.toString();
          return (
            <div key={f.name} className={f.wide ? 'wide' : ''}>
              <Field label={f.label} error={error} hint={f.hint}>
                {f.type === 'select' ? (
                  <NativeSelect {...register} aria-invalid={!!error}>
                    {f.optional && <option value="">Choose…</option>}
                    {f.options?.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </NativeSelect>
                ) : f.type === 'textarea' ? (
                  <Textarea {...register} rows={3} aria-invalid={!!error} />
                ) : f.type === 'checkbox' ? (
                  <input {...register} type="checkbox" className="size-5 accent-[#005288]" />
                ) : (
                  <Input
                    {...register}
                    type={f.type || 'text'}
                    min={f.min}
                    step={f.step || 'any'}
                    placeholder={f.placeholder}
                    aria-invalid={!!error}
                  />
                )}
              </Field>
            </div>
          );
        })}
      </div>
      {children && <div className="mt-6">{children}</div>}
      {form.formState.errors.root && (
        <p className="field-error mt-4" role="alert">
          {form.formState.errors.root.message}
        </p>
      )}
      <div className="form-actions">
        {onCancel && (
          <Button variant="outline" type="button" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Submit pending={form.formState.isSubmitting} disabled={submitDisabled}>
          {submit}
        </Submit>
      </div>
    </form>
  );
}
