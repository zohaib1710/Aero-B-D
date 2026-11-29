import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SessionProvider, useSession } from '@/lib/session';
import { Layout } from '@/components/layout';
import { ErrorState, Loading } from '@/components/shared';
import { ApiError } from '@/lib/api';
import AuthPage from '@/pages/auth';
import './styles.css';
const Dashboard = lazy(() => import('@/pages/dashboard')),
  Customers = lazy(() => import('@/pages/customers')),
  CustomerProfile = lazy(() =>
    import('@/pages/customers').then((m) => ({ default: m.CustomerProfile })),
  ),
  Sale = lazy(() => import('@/pages/sale')),
  NewSale = lazy(() => import('@/pages/entry').then((m) => ({ default: m.NewSale }))),
  ReceivePayment = lazy(() => import('@/pages/entry').then((m) => ({ default: m.ReceivePayment }))),
  Payments = lazy(() => import('@/pages/payments')),
  Administration = lazy(() => import('@/pages/administration')),
  About = lazy(() => import('@/pages/about'));
const Showcase = import.meta.env.DEV ? lazy(() => import('@/pages/showcase')) : null;
const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15000,
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 1,
      refetchOnWindowFocus: true,
    },
  },
});
function Protected({ roles }: { roles?: string[] }) {
  const { user, loading, error } = useSession();
  if (loading)
    return (
      <div className="p-10">
        <Loading />
      </div>
    );
  if (error)
    return (
      <div className="p-10">
        <ErrorState
          error={error}
          retry={() => client.invalidateQueries({ queryKey: ['session'] })}
        />
        <a className="record-link inline-block mt-5" href="/login">
          Go to sign in
        </a>
      </div>
    );
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <Outlet />;
}
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div className="p-10">
        <ErrorState
          error={new Error('This screen encountered an unexpected error. Reload to recover.')}
          retry={() => window.location.reload()}
        />
      </div>
    ) : (
      this.props.children
    );
  }
}
ReactDOM.createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SessionProvider>
          <BrowserRouter>
            <Suspense
              fallback={
                <div className="p-8">
                  <Loading />
                </div>
              }
            >
              <Routes>
                <Route path="/login" element={<AuthPage />} />
                <Route path="/forgot-password" element={<AuthPage mode="forgot" />} />
                <Route path="/reset-password" element={<AuthPage mode="reset" />} />
                <Route element={<Protected />}>
                  <Route element={<Layout />}>
                    <Route index element={<Dashboard />} />
                    <Route path="customers" element={<Customers />} />
                    <Route path="customers/:id" element={<CustomerProfile />} />
                    <Route path="sales" element={<Dashboard salesOnly />} />
                    <Route path="sales/:id" element={<Sale />} />
                    <Route element={<Protected roles={['admin', 'manager', 'officer']} />}>
                      <Route path="sales/new" element={<NewSale />} />
                    </Route>
                    <Route element={<Protected roles={['admin', 'manager', 'accounts']} />}>
                      <Route path="payments" element={<Payments />} />
                      <Route path="payments/new" element={<ReceivePayment />} />
                    </Route>
                    <Route element={<Protected roles={['admin', 'manager']} />}>
                      <Route path="administration" element={<Administration />} />
                    </Route>
                    <Route path="about" element={<About />} />
                    {Showcase && <Route path="components" element={<Showcase />} />}
                    <Route
                      path="*"
                      element={
                        <div className="panel">
                          <h1>Page not found</h1>
                          <a className="record-link" href="/">
                            Return to dashboard
                          </a>
                        </div>
                      }
                    />
                  </Route>
                </Route>
              </Routes>
            </Suspense>
          </BrowserRouter>
          <Toaster richColors position="bottom-right" />
        </SessionProvider>
      </TooltipProvider>
    </QueryClientProvider>
  </ErrorBoundary>,
);
