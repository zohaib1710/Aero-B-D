import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Brand, ThemeSwitch } from '@/components/layout';
import { Field, Submit } from '@/components/shared';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
const schema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});
export default function AuthPage({ mode = 'login' }: { mode?: 'login' | 'forgot' | 'reset' }) {
  const { user, brand } = useSession();
  const client = useQueryClient(),
    navigate = useNavigate();
  const [error, setError] = useState(''),
    [done, setDone] = useState(false);
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(
      z.object({
        email: mode === 'reset' ? z.string() : z.string().email('Enter a valid email address'),
        password:
          mode === 'forgot'
            ? z.string()
            : z
                .string()
                .min(
                  mode === 'reset' ? 12 : 1,
                  mode === 'reset' ? 'Use at least 12 characters' : 'Enter your password',
                ),
      }),
    ),
    defaultValues: { email: '', password: '' },
  });
  if (user && mode === 'login') return <Navigate to="/" replace />;
  return (
    <div className="auth-layout">
      <section className="auth-brand">
        <Brand />
        <div className="auth-copy">
          <div className="eyebrow !text-[#d8c444]">Aero Group of Companies</div>
          <h1>
            A clearer view.
            <br />A stronger business.
          </h1>
          <p>
            Your workspace for property sales, customer relationships, and payment recovery. One
            place to keep every commitment in view.
          </p>
          <div className="mt-8 h-1 w-12 bg-[#c5aa02] rounded-full" />
        </div>
        <footer>
          {brand.address}
          <br />
          {brand.website.replace('https://', '').replace(/\/$/, '')}
        </footer>
      </section>
      <section className="auth-form-wrap">
        <div className="theme-control">
          <ThemeSwitch />
        </div>
        <div className="auth-form">
          <div className="metric-icon !bg-secondary !text-primary mb-6">
            <LockKeyhole size={20} />
          </div>
          <h2>
            {mode === 'login'
              ? 'Welcome back'
              : mode === 'forgot'
                ? 'Reset your password'
                : 'Choose a new password'}
          </h2>
          <p className="muted text-sm mt-3">
            {mode === 'login'
              ? 'Sign in to your Aero Group workspace.'
              : mode === 'forgot'
                ? 'We’ll send a secure link to your staff email address.'
                : 'Use at least 12 characters to protect your account.'}
          </p>
          {done ? (
            <div className="notice mt-6">
              {mode === 'forgot'
                ? 'If the staff account exists, a reset link will be sent.'
                : 'Your password was updated. Please sign in.'}
              <Link className="record-link" to="/login">
                Back to sign in
              </Link>
            </div>
          ) : (
            <form
              onSubmit={form.handleSubmit(async (values) => {
                setError('');
                try {
                  if (mode === 'login') {
                    const data = await api('/auth/login', { method: 'POST', body: values });
                    client.setQueryData(['session'], (data as { user: unknown }).user);
                    navigate('/');
                  } else {
                    await api(
                      mode === 'forgot' ? '/auth/forgot-password' : '/auth/reset-password',
                      {
                        method: 'POST',
                        body:
                          mode === 'forgot'
                            ? { email: values.email }
                            : { password: values.password },
                      },
                    );
                    setDone(true);
                  }
                } catch (e) {
                  setError((e as Error).message);
                }
              })}
            >
              {mode !== 'reset' && (
                <Field label="Email address" error={form.formState.errors.email?.message}>
                  <Input
                    type="email"
                    autoComplete="username"
                    placeholder="you@aerogroupintl.com"
                    {...form.register('email')}
                  />
                </Field>
              )}
              {mode !== 'forgot' && (
                <Field label="Password" error={form.formState.errors.password?.message}>
                  <Input
                    type="password"
                    autoComplete={mode === 'reset' ? 'new-password' : 'current-password'}
                    {...form.register('password')}
                  />
                </Field>
              )}
              {mode === 'login' && (
                <div className="text-right mt-3">
                  <Link to="/forgot-password" className="text-sm text-primary hover:underline">
                    Forgot password?
                  </Link>
                </div>
              )}
              {error && (
                <p role="alert" className="field-error mt-5">
                  {error}
                </p>
              )}
              <div className="mt-7 grid">
                <Submit pending={form.formState.isSubmitting}>
                  {mode === 'login'
                    ? 'Sign in'
                    : mode === 'forgot'
                      ? 'Send reset link'
                      : 'Update password'}
                </Submit>
              </div>
              {mode !== 'login' && (
                <Button asChild variant="ghost" className="w-full mt-3">
                  <Link to="/login">Back to sign in</Link>
                </Button>
              )}
            </form>
          )}
          <footer>
            Authorized staff access only
            <br />© {new Date().getFullYear()} Aero Group of Companies
          </footer>
        </div>
      </section>
    </div>
  );
}
