import { Outlet } from 'react-router-dom';

export function AuthLayout() {
  return (
    <div className="min-h-screen flex flex-col justify-center items-center p-4 sm:p-6 text-ink relative">
      {/* Auth Content */}
      <div className="relative z-10 w-full max-w-md">
        <Outlet />
      </div>

      {/* Footer disclaimer */}
      <div className="mt-8 text-center text-xs text-muted relative z-10 space-y-0.5">
        <p>Desktop Monitor Enterprise Security & Observability</p>
        <p className="text-[11px] text-muted/80">
          Technomold IT Solutions Pvt Ltd • All systems operational
        </p>
      </div>
    </div>
  );
}
