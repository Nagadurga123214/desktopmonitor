import { useState, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from '../components/navigation/Sidebar';
import { Header } from '../components/navigation/Header';
import { DemoBanner } from '../components/common/DemoBanner';
import { useStaleShiftGuard } from '../hooks/useStaleShiftGuard';

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'td_sidebar_collapsed';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}

export function DashboardLayout({ globalSearch, setGlobalSearch }) {
  const location = useLocation();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage?.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  useStaleShiftGuard();

  const toggleSidebarCollapsed = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage?.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  return (
    <div className="min-h-screen text-ink flex flex-col font-body selection:bg-accent selection:text-on-accent">
      <ScrollToTop />
      {/* Sidebar Navigation */}
      <Sidebar
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={toggleSidebarCollapsed}
      />

      {/* Main Content Area (offset by sidebar width on large screens) */}
      <div
        className={`flex flex-col flex-1 min-w-0 transition-all duration-300 ${
          isSidebarCollapsed ? 'lg:pl-[var(--sidebar-collapsed-w)]' : 'lg:pl-[var(--sidebar-w)]'
        }`}
      >
        {/* Top Navigation Bar */}
        <Header
          onMenuClick={() => setIsSidebarOpen(true)}
          searchValue={globalSearch}
          onSearchChange={setGlobalSearch}
        />

        {/* Global Demo Notice Banner */}
        <div className="w-full max-w-[1640px] mx-auto px-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] pt-4">
          <DemoBanner />
        </div>

        {/* Routed Page Content */}
        <main className="flex-1 w-full max-w-[1640px] mx-auto px-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] py-6 flex flex-col gap-[var(--gap)]">
          <Outlet key={location.state?.globalSearchNavId || 'main'} />
        </main>

        {/* Footer: 12px muted note */}
        <footer className="w-full max-w-[1640px] mx-auto px-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] py-4 border-t border-line bg-surface/60 text-[12px] text-muted flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-ink">TechnoMold Monitor</span>
            <span>•</span>
            <span>Technomold IT Solutions Pvt Ltd</span>
            <span>•</span>
            <span>Enterprise Workforce Telemetry &amp; Compliance</span>
          </div>
          <div className="text-[12px] text-muted flex items-center gap-2">
            <span>All logs cryptographically audited &amp; verified</span>
            <span>•</span>
            <span>Enterprise Workspace</span>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default DashboardLayout;
