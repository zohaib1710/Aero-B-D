import { useState } from 'react';
import { PageExport } from './pdf-actions';
import { NavLink, Outlet, useLocation, Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard,
  Users,
  Building2,
  WalletCards,
  Settings2,
  PanelLeft,
  Sun,
  Moon,
  LogOut,
  ShieldCheck,
  Menu,
  Mail,
  HelpCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetTrigger,
} from '@/components/ui/sheet';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useSession } from '@/lib/session';
import { api, clearCsrf } from '@/lib/api';
import { toast } from 'sonner';
import { Assistant } from './assistant';
export function ThemeSwitch() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
      onClick={() => {
        const next = !dark;
        setDark(next);
        document.documentElement.classList.toggle('dark', next);
        localStorage.setItem('aero-theme', next ? 'dark' : 'light');
      }}
    >
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </Button>
  );
}
export function Brand() {
  return (
    <div className="brand-lockup">
      <img className="brand-logo" src="/brand/logo.png" alt="Aero Group logo" />
      <div>
        <div className="brand-name">Aero Group</div>
        <div className="brand-caption">Staff workspace</div>
      </div>
    </div>
  );
}
export function Layout() {
  const { user } = useSession();
  const client = useQueryClient();
  const [collapsed, setCollapsed] = useState(false),
    [mobile, setMobile] = useState(false);
  const location = useLocation();
  const section = location.pathname.split('/')[1] || 'dashboard';
  const canManage = user && ['admin', 'manager'].includes(user.role);
  const items = [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/customers', label: 'Customers', icon: Users },
    { to: '/sales', label: 'Sales', icon: Building2 },
    ...(user?.role !== 'officer'
      ? [{ to: '/payments', label: 'Payments', icon: WalletCards }]
      : []),
    ...(canManage ? [{ to: '/administration', label: 'Administration', icon: Settings2 }] : []),
  ];
  const nav = (compact = false) => (
    <>
      <Brand />
      <div className="nav-label">{compact ? '' : 'Workspace'}</div>
      <nav aria-label="Main navigation">
        {items.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            title={compact ? label : undefined}
            onClick={() => setMobile(false)}
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          >
            <Icon size={19} />
            {!compact && label}
          </NavLink>
        ))}
      </nav>
      <div className="sidebar-foot">
        <div className="flex gap-3 items-center px-2">
          <div className="staff-avatar">
            {user?.name
              .split(' ')
              .map((v) => v[0])
              .slice(0, 2)
              .join('')}
          </div>
          {!compact && (
            <div className="min-w-0">
              <div className="text-sm text-white truncate">{user?.name}</div>
              <div className="text-xs text-slate-300 capitalize">{user?.role}</div>
            </div>
          )}
        </div>
        {!compact && (
          <p className="text-xs text-slate-300 mt-5 px-2">
            Aero Group of Companies
            <br />
            Karachi, Pakistan
          </p>
        )}
      </div>
    </>
  );
  return (
    <div className="app-shell">
      <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
        {collapsed ? (
          <>
            <Link to="/" aria-label="Aero Group dashboard" className="mx-auto mb-6">
              <img className="brand-logo" src="/brand/logo.png" alt="Aero Group" />
            </Link>
            <nav aria-label="Main navigation">
              {items.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === '/'}
                  title={label}
                  className={({ isActive }) =>
                    `nav-item justify-center ${isActive ? 'active' : ''}`
                  }
                >
                  <Icon size={19} />
                  <span className="sr-only">{label}</span>
                </NavLink>
              ))}
            </nav>
          </>
        ) : (
          nav()
        )}
      </aside>
      <div className={`workspace ${collapsed ? 'is-collapsed' : ''}`}>
        <a className="sr-only focus:not-sr-only" href="#main-content">
          Skip to content
        </a>
        <header className="topbar">
          <div className="topbar-location">
            <Button
              variant="ghost"
              size="icon"
              className="desktop-only"
              aria-label="Toggle sidebar"
              onClick={() => setCollapsed(!collapsed)}
            >
              <PanelLeft size={18} />
            </Button>
            <Sheet open={mobile} onOpenChange={setMobile}>
              <SheetTrigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  className="mobile-only"
                  aria-label="Open navigation"
                >
                  <Menu size={19} />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="!bg-[#073752] !text-white flex flex-col p-5">
                <SheetHeader className="sr-only">
                  <SheetTitle>Aero Group navigation</SheetTitle>
                  <SheetDescription>Choose a workspace section.</SheetDescription>
                </SheetHeader>
                {nav()}
              </SheetContent>
            </Sheet>
            <Link to="/" className="desktop-only">
              Workspace
            </Link>
            <span className="desktop-only text-slate-300">/</span>
            <span className="capitalize text-foreground font-medium">{section}</span>
          </div>
          <div className="topbar-tools">
            <Assistant />
            <span className="inline-stat desktop-only">
              <ShieldCheck size={13} className="inline mr-1" />
              Staff access
            </span>
            <ThemeSwitch />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="gap-2" aria-label="Account menu">
                  <span className="staff-avatar !bg-secondary !text-foreground !w-8 !h-8">
                    {user?.name[0]}
                  </span>
                  <span className="desktop-only text-sm">{user?.name.split(' ')[0]}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link to="/about">
                    <HelpCircle size={16} />
                    Company information
                  </Link>
                </DropdownMenuItem>
                {canManage && (
                  <DropdownMenuItem asChild>
                    <Link to="/administration?tab=reminders">
                      <Mail size={16} />
                      Reminders
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onClick={async () => {
                    try {
                      await api('/auth/logout', { method: 'POST', body: {} });
                      clearCsrf();
                      client.clear();
                      window.location.assign('/login');
                    } catch (e) {
                      toast.error((e as Error).message);
                    }
                  }}
                >
                  <LogOut size={16} />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main id="main-content" className="workspace-main">
          <PageExport />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
