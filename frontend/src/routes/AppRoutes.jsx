import { useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { AuthLayout } from '../layouts/AuthLayout';
import { ProtectedRoute } from './ProtectedRoute';
import { RoleRoute } from './RoleRoute';
import { RoleDashboardDispatcher } from './RoleDashboardDispatcher';
import { LoginPage } from '../pages/LoginPage';
import { EmployeeDashboard } from '../pages/EmployeeDashboard';
import { TeamLeadDashboard } from '../pages/TeamLeadDashboard';
import { HrDashboard } from '../pages/HrDashboard';
import { ManagerDashboard } from '../pages/ManagerDashboard';
import { AdminDashboard } from '../pages/AdminDashboard';
import { LiveMonitoringPage } from '../pages/LiveMonitoringPage';
import { EmployeesPage } from '../pages/EmployeesPage';
import { ActivityLogsPage } from '../pages/ActivityLogsPage';
import { AlertsPage } from '../pages/AlertsPage';
import { SettingsPage } from '../pages/SettingsPage';
import { EmployeeProfilePage } from '../pages/EmployeeProfilePage';
import { AttendancePage } from '../pages/AttendancePage';
import { UnauthorizedPage } from '../pages/UnauthorizedPage';
import { AuthCallbackPage } from '../pages/AuthCallbackPage';
import { ScreenshotsPage } from '../pages/ScreenshotsPage';
import { TeamAttendancePage } from '../pages/TeamAttendancePage'; // NEW
import { AdminUsersPage } from '../pages/AdminUsersPage';
import { AppWebUsagePage } from '../pages/AppWebUsagePage';
import LiveStatus from '../pages/LiveStatus';
import { ROLES } from '../lib/roleUtils';

function RootRoute() {
  // If the browser opens the root URL with email confirmation code or tokens in search/hash,
  // do not wipe them out with a redirect to /dashboard. Process them via AuthCallbackPage.
  const hasAuthParams =
    window.location.search.includes('code=') ||
    window.location.search.includes('token_hash=') ||
    window.location.search.includes('error=') ||
    window.location.hash.includes('access_token=') ||
    window.location.hash.includes('error=');

  if (hasAuthParams) {
    return <AuthCallbackPage />;
  }

  return <Navigate to="/dashboard" replace />;
}

export function AppRoutes() {
  const [globalSearch, setGlobalSearch] = useState('');

  return (
    <Routes>
      {/* Supabase Authentication Callback Route */}
      <Route path="/auth/callback" element={<AuthCallbackPage />} />

      {/* Standalone Supabase Connection Test Routes */}
      {/* Public Authentication Route */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
      </Route>

      {/* Root Route Handler (Preserves confirmation tokens if present at root) */}
      <Route path="/" element={<RootRoute />} />

      {/* Protected Dashboard Routes (Requires valid Supabase Session) */}
      <Route element={<ProtectedRoute />}>
        <Route
          element={
            <DashboardLayout
              globalSearch={globalSearch}
              setGlobalSearch={setGlobalSearch}
            />
          }
        >
          {/* Dispatcher: dynamically redirects /dashboard to the user's role dashboard */}
          <Route path="/dashboard" element={<RoleDashboardDispatcher />} />

          {/* 1. Employee Dashboard */}
          <Route
            element={
              <RoleRoute
                allowedRoles={[
                  ROLES.EMPLOYEE,
                  ROLES.TEAM_LEAD,
                  ROLES.HR,
                  ROLES.MANAGER,
                  ROLES.ADMIN,
                ]}
              />
            }
          >
            <Route path="/dashboard/employee" element={<EmployeeDashboard />} />
          </Route>

          {/* 2. Team Lead Dashboard */}
          <Route
            element={
              <RoleRoute
                allowedRoles={[ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.ADMIN]}
              />
            }
          >
            <Route path="/dashboard/team-lead" element={<TeamLeadDashboard />} />
          </Route>

          {/* 3. HR Dashboard */}
          <Route
            element={
              <RoleRoute allowedRoles={[ROLES.HR, ROLES.ADMIN]} />
            }
          >
            <Route path="/dashboard/hr" element={<HrDashboard />} />
          </Route>

          {/* 4. Manager Dashboard (Kept unchanged, restricted to Manager and Admin) */}
          <Route
            element={
              <RoleRoute allowedRoles={[ROLES.MANAGER, ROLES.ADMIN]} />
            }
          >
            <Route
              path="/dashboard/manager"
              element={<ManagerDashboard searchQuery={globalSearch} />}
            />
          </Route>

          {/* 5. Admin Dashboard & User Approvals */}
          <Route
            element={
              <RoleRoute allowedRoles={[ROLES.ADMIN]} />
            }
          >
            <Route path="/dashboard/admin" element={<AdminDashboard />} />
            <Route path="/admin/users" element={<AdminUsersPage />} />
          </Route>

          {/* Manager / Admin Operational Views */}
          <Route
            element={
              <RoleRoute
                allowedRoles={[ROLES.MANAGER, ROLES.ADMIN, ROLES.TEAM_LEAD]}
              />
            }
          >
            <Route path="/monitoring" element={<LiveMonitoringPage />} />
          </Route>

          {/* Screenshots + Team Attendance Report (HR / Manager / Admin / Team Lead only) */}
          <Route
            element={
              <RoleRoute
                allowedRoles={[ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.TEAM_LEAD]}
              />
            }
          >
            <Route path="/screenshots" element={<ScreenshotsPage />} />
            <Route path="/team-attendance" element={<TeamAttendancePage />} /> {/* NEW */}
            <Route path="/live-status" element={<LiveStatus />} />
          </Route>

          <Route
            element={
              <RoleRoute
                allowedRoles={[ROLES.HR, ROLES.MANAGER, ROLES.ADMIN]}
              />
            }
          >
            <Route path="/employees" element={<EmployeesPage />} />
            <Route path="/activity" element={<ActivityLogsPage />} />
          </Route>

          <Route
            element={
              <RoleRoute
                allowedRoles={[
                  ROLES.EMPLOYEE,
                  ROLES.TEAM_LEAD,
                  ROLES.HR,
                  ROLES.MANAGER,
                  ROLES.ADMIN,
                ]}
              />
            }
          >
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/app-usage" element={<AppWebUsagePage />} />
          </Route>

          <Route
            element={
              <RoleRoute allowedRoles={[ROLES.MANAGER, ROLES.ADMIN]} />
            }
          >
            <Route path="/settings" element={<SettingsPage />} />
          </Route>

          {/* Universal Authenticated Features */}
          <Route path="/attendance" element={<AttendancePage />} />
          <Route path="/profile" element={<EmployeeProfilePage />} />
          <Route path="/unauthorized" element={<UnauthorizedPage />} />
        </Route>
      </Route>

      {/* Fallback */}
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}