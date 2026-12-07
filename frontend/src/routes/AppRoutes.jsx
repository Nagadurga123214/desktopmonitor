import { useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { AuthLayout } from '../layouts/AuthLayout';
import { ProtectedRoute } from './ProtectedRoute';
import { RoleRoute } from './RoleRoute';
import { RoleDashboardDispatcher } from './RoleDashboardDispatcher';
import { LoginPage } from '../pages/LoginPage';
import { ForcePasswordChangePage } from '../pages/ForcePasswordChangePage';
import { EmployeeDashboard } from '../pages/EmployeeDashboard';
import { TeamLeadDashboard } from '../pages/TeamLeadDashboard';
import { HrDashboard } from '../pages/HrDashboard';
import { ManagerDashboard } from '../pages/ManagerDashboard';
import { AdminDashboard } from '../pages/AdminDashboard';
import { SuperAdminDashboard } from '../pages/SuperAdminDashboard';
import { SuperAdminAdminsPage } from '../pages/SuperAdminAdminsPage';
import { SuperAdminSystemPage } from '../pages/SuperAdminSystemPage';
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
import { TeamAttendancePage } from '../pages/TeamAttendancePage';
import { AdminUsersPage } from '../pages/AdminUsersPage';
import { AdminEmployeesPage } from '../pages/AdminEmployeesPage';
import { AdminOrganizationPage } from '../pages/AdminOrganizationPage';
import { AdminAttendancePage } from '../pages/AdminAttendancePage';
import { AdminTimesheetsPage } from '../pages/AdminTimesheetsPage';
import { AdminProductivityPage } from '../pages/AdminProductivityPage';
import { AdminUsagePage } from '../pages/AdminUsagePage';
import { AdminIdleAlertsPage } from '../pages/AdminIdleAlertsPage';
import { AdminShiftsPage } from '../pages/AdminShiftsPage';
import { AdminDevicesPage } from '../pages/AdminDevicesPage';
import { AdminReportsPage } from '../pages/AdminReportsPage';
import { AdminNotificationsPage } from '../pages/AdminNotificationsPage';
import { AdminRbacPage } from '../pages/AdminRbacPage';
import { AdminAuditLogsPage } from '../pages/AdminAuditLogsPage';
import { AppWebUsagePage } from '../pages/AppWebUsagePage';
import LiveStatus from '../pages/LiveStatus';
import { ROLES } from '../lib/roleUtils';

function RootRoute() {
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
      {/* Legacy Authentication Callback Route */}
      <Route path="/auth/callback" element={<AuthCallbackPage />} />

      {/* Public Authentication Route */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
      </Route>

      {/* Root Route Handler */}
      <Route path="/" element={<RootRoute />} />

      {/* Protected Routes (Requires valid FastAPI JWT Session & mandatory password rotation check) */}
      <Route element={<ProtectedRoute />}>
        {/* Mandatory password rotation gate outside DashboardLayout */}
        <Route path="/change-password" element={<ForcePasswordChangePage />} />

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
                  ROLES.SUPER_ADMIN,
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
                allowedRoles={[ROLES.TEAM_LEAD, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN]}
              />
            }
          >
            <Route path="/dashboard/team-lead" element={<TeamLeadDashboard />} />
          </Route>

          {/* 3. HR Dashboard */}
          <Route
            element={
              <RoleRoute allowedRoles={[ROLES.HR, ROLES.ADMIN, ROLES.SUPER_ADMIN]} />
            }
          >
            <Route path="/dashboard/hr" element={<HrDashboard />} />
          </Route>

          {/* 4. Manager Dashboard */}
          <Route
            element={
              <RoleRoute allowedRoles={[ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN]} />
            }
          >
            <Route
              path="/dashboard/manager"
              element={<ManagerDashboard searchQuery={globalSearch} />}
            />
          </Route>

          {/* 5. Exclusive Super Admin Portal & Governance Modules */}
          <Route element={<RoleRoute allowedRoles={[ROLES.SUPER_ADMIN]} />}>
            <Route path="/dashboard/super-admin" element={<SuperAdminDashboard />} />
            <Route path="/super-admin/admins" element={<SuperAdminAdminsPage />} />
            <Route path="/super-admin/system" element={<SuperAdminSystemPage />} />
          </Route>

          {/* 6. Admin Dashboard & Permission-Gated Administration Modules */}
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="dashboard.view" />}>
            <Route path="/dashboard/admin" element={<AdminDashboard />} />
          </Route>
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="employees.edit" />}>
            <Route path="/admin/users" element={<AdminUsersPage />} />
          </Route>
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="employees.view" />}>
            <Route path="/admin/employees" element={<AdminEmployeesPage />} />
          </Route>
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="departments.manage" />}>
            <Route path="/admin/organization" element={<AdminOrganizationPage />} />
          </Route>
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="attendance.view" />}>
            <Route path="/admin/attendance" element={<AdminAttendancePage />} />
          </Route>
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="productivity.manage" />}>
            <Route path="/admin/productivity" element={<AdminProductivityPage />} />
          </Route>
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="reports.export" />}>
            <Route path="/admin/usage" element={<AdminUsagePage />} />
            <Route path="/admin/reports" element={<AdminReportsPage />} />
          </Route>
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="shifts.manage" />}>
            <Route path="/admin/shifts" element={<AdminShiftsPage />} />
          </Route>
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="devices.manage" />}>
            <Route path="/admin/devices" element={<AdminDevicesPage />} />
          </Route>
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="notifications.broadcast" />}>
            <Route path="/admin/notifications" element={<AdminNotificationsPage />} />
          </Route>
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="rbac.manage" />}>
            <Route path="/admin/rbac" element={<AdminRbacPage />} />
          </Route>
          <Route element={<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]} requiredPermission="audit.view" />}>
            <Route path="/admin/audit-logs" element={<AdminAuditLogsPage />} />
          </Route>

          {/* HR / Manager / Admin / Super Admin Timesheets & Idle Approvals (effective RBAC gated) */}
          <Route
            element={
              <RoleRoute
                allowedRoles={[ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN]}
                requiredPermission="timesheets.view"
              />
            }
          >
            <Route path="/admin/timesheets" element={<AdminTimesheetsPage />} />
          </Route>
          <Route
            element={
              <RoleRoute
                allowedRoles={[ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN]}
                requiredPermission="idle.manage"
              />
            }
          >
            <Route path="/admin/idle-alerts" element={<AdminIdleAlertsPage />} />
          </Route>

          {/* Manager / Admin / Team Lead Operational Monitoring */}
          <Route
            element={
              <RoleRoute
                allowedRoles={[ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN, ROLES.TEAM_LEAD]}
                requiredPermission="screenshots.view"
              />
            }
          >
            <Route path="/monitoring" element={<LiveMonitoringPage />} />
          </Route>

          {/* Screenshots + Team Attendance Report */}
          <Route
            element={
              <RoleRoute
                allowedRoles={[ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN, ROLES.TEAM_LEAD]}
                requiredPermission="screenshots.view"
              />
            }
          >
            <Route path="/screenshots" element={<ScreenshotsPage />} />
          </Route>
          <Route
            element={
              <RoleRoute
                allowedRoles={[ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN, ROLES.TEAM_LEAD]}
                requiredPermission="attendance.view"
              />
            }
          >
            <Route path="/team-attendance" element={<TeamAttendancePage />} />
            <Route path="/live-status" element={<LiveStatus />} />
          </Route>

          <Route
            element={
              <RoleRoute
                allowedRoles={[ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN]}
                requiredPermission="employees.view"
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
                  ROLES.SUPER_ADMIN,
                ]}
              />
            }
          >
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/app-usage" element={<AppWebUsagePage />} />
          </Route>

          <Route
            element={
              <RoleRoute allowedRoles={[ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN]} />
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
