'use client';

// First: hands the panel's own Supabase client to @tricigo/api before any service runs.
import '@/lib/sharedClient';
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslation } from '@tricigo/i18n';
import { initAdminI18n } from '@tricigo/i18n/admin';
import { menuRole } from '@tricigo/utils/adminPanelAccess';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { BottomNav } from './BottomNav';
import { SidebarProvider } from './SidebarContext';
import { ThemeProvider } from './ThemeProvider';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { watchDialogs } from '@/components/ui/dialogFocus';
import { AdminUserProvider, useAdminUser } from '@/lib/useAdminUser';
import { PanelRoleProvider, usePanelRole } from '@/lib/panelRole';
import { SupportWaitingBanner } from '@/components/support/SupportWaitingBanner';

let i18nInitialized = false;

function ShellSpinner() {
  const { t } = useTranslation('admin');
  return (
    <div role="status" className="flex h-dvh items-center justify-center bg-surface-sunken">
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary-500/20 border-t-primary-500" aria-hidden="true" />
      <span className="sr-only">{t('common.loading')}</span>
    </div>
  );
}

/** The first Tab of every page: past the menu and the header, straight to the page (TG-15). */
function SkipLink() {
  const { t } = useTranslation('admin');
  return (
    <a
      href="#main-content"
      onClick={(e) => {
        // The focus moves; the address keeps what it had (some pages read their filter from it).
        e.preventDefault();
        document.getElementById('main-content')?.focus();
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-surface-elevated focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-ink focus:shadow-elev-3"
    >
      {t('header.skip_to_content')}
    </a>
  );
}

/** The panel once the role is known. Marketing does not get support's waiting-rides banner. */
function ShellLayout({ children }: { children: React.ReactNode }) {
  const { role, loading } = usePanelRole();
  // From the first click: a window gives the focus back to the control that opened it.
  useEffect(watchDialogs, []);
  if (loading) return <ShellSpinner />;
  const isMarketing = menuRole(role) === 'marketing';

  return (
    <div className="flex h-dvh bg-surface-sunken text-ink">
      <SkipLink />
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Header />
        {!isMarketing && <SupportWaitingBanner />}
        {/* The bottom bar covers the last 56 px on phones and tablets: the page ends above it, and a
            control reached with Tab scrolls clear of it. */}
        <main
          id="main-content"
          tabIndex={-1}
          className="relative flex-1 scroll-pb-20 overflow-y-auto pb-20 focus-visible:outline-none lg:scroll-pb-0 lg:pb-6"
        >
          {/* The margin does not grow with the text: on a phone it took a fifth of the screen from it. */}
          <div className="mx-auto w-full max-w-[1600px] px-[16px] py-5 md:px-[24px] md:py-7">{children}</div>
        </main>
      </div>
      <BottomNav />
    </div>
  );
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  return (
    <AdminUserProvider>
      <ShellRoot>{children}</ShellRoot>
    </AdminUserProvider>
  );
}

function ShellRoot({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isAuthPage =
    pathname === '/login' ||
    pathname === '/forgot-password' ||
    pathname === '/reset-password' ||
    // Public team invitation pages (00661): no session or no panel role yet.
    pathname === '/sin-acceso' ||
    pathname.startsWith('/invitacion/');
  const [ready, setReady] = useState(i18nInitialized);
  const { user, loading: authLoading } = useAdminUser();

  useEffect(() => {
    if (!i18nInitialized) {
      initAdminI18n();
      i18nInitialized = true;
      setReady(true);
    }
  }, []);

  // Allow design-preview routes (dev only) to render without a session.
  // Mirrors the guard in middleware.ts.
  const bypassAuth =
    typeof window !== 'undefined' &&
    process.env.NODE_ENV === 'development' &&
    new URLSearchParams(window.location.search).has('__preview');

  useEffect(() => {
    if (bypassAuth) return;
    if (!authLoading && !user && !isAuthPage) {
      router.replace('/login');
    }
  }, [authLoading, user, isAuthPage, router, bypassAuth]);

  if (!ready) return null;

  if (isAuthPage) {
    return (
      <ThemeProvider>
        <AdminToastProvider>{children}</AdminToastProvider>
      </ThemeProvider>
    );
  }

  if (!bypassAuth && (authLoading || !user)) {
    return <ShellSpinner />;
  }

  return (
    <ThemeProvider>
      <AdminToastProvider>
        <PanelRoleProvider userId={user?.id ?? ''} initialRole={bypassAuth ? 'admin' : undefined}>
          <SidebarProvider>
            <ShellLayout>{children}</ShellLayout>
          </SidebarProvider>
        </PanelRoleProvider>
      </AdminToastProvider>
    </ThemeProvider>
  );
}
