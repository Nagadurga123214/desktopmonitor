import { Outlet } from 'react-router-dom';

export function AuthLayout() {
  return (
    <div className="min-h-screen flex flex-col justify-center items-center p-4 sm:p-6 lg:p-10 text-ink relative">
      {/* Auth Content */}
      <div className="relative z-10 w-full max-w-5xl">
        <Outlet />
      </div>

      {/* Footer disclaimer */}
      <div className="mt-8 text-center text-xs text-muted relative z-10 space-y-1">
        <p className="font-medium text-ink/80">
          TechnoMold Enterprise Security &amp; Workforce Telemetry
        </p>
        <p className="text-[12px] text-muted">
          Technomold IT Solutions Pvt Ltd • Support: IT &amp; HR Administration • All systems operational
        </p>
      </div>
    </div>
  );
}
