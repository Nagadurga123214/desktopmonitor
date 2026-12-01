import { useState, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from '../components/navigation/Sidebar';
import { Header } from '../components/navigation/Header';
import { DemoBanner } from '../components/common/DemoBanner';
import { useStaleShiftGuard } from '../hooks/useStaleShiftGuard';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}

export function DashboardLayout({ globalSearch, setGlobalSearch }) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  useStaleShiftGuard();

  return (
    <div className="min-h-screen text-ink flex flex-col font-body selection:bg-accent selection:text-on-accent">
      <ScrollToTop />
      {/* Sidebar Navigation */}
      <Sidebar
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
      />

      {/* Main Content Area (offset by sidebar width on large screens) */}
      <div className="lg:pl-[var(--sidebar-w)] flex flex-col flex-1 min-w-0 transition-all duration-300">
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
          <Outlet />
        </main>

        {/* Footer: 12px muted note */}
        <footer className="w-full max-w-[1640px] mx-auto px-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] py-4 border-t border-line text-[12px] text-muted flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-ink">Desktop Monitor</span>
            <span>•</span>
            <span>Technomold IT Solutions Pvt Ltd</span>
            <span>•</span>
            <span>Enterprise Workforce Telemetry &amp; Compliance</span>
          </div>
          <div className="text-[12px] text-muted flex items-center gap-2">
            <span>All logs cryptographically audited &amp; verified</span>
            <span>•</span>
            <span>Monsoon Glass Engine</span>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default DashboardLayout;
