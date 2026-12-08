# TIME DOCTOR – Super Admin Account Setup Guide

No default or hardcoded Super Administrator account was inserted into `time_doctor_db` during deployment. Use the secure one-time CLI tool [bootstrap_super_admin.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/bootstrap_super_admin.py) to create the organization's initial Super Administrator.

---

## 1. Pre-Check Current MySQL State
Run the read-only check from the backend directory to confirm no `super_admin` account exists yet:

```powershell
cd TIME_DOCTOR\backend
.\venv311\Scripts\python.exe bootstrap_super_admin.py --check-only
```

Expected output before initial setup:
```text
[MySQL Check] super_admin=0, admin=1
```

---

## 2. Password Requirements
- Minimum **12 characters** (maximum 72 UTF-8 bytes for bcrypt).
- Must contain at least:
  - 1 uppercase letter (`A-Z`)
  - 1 lowercase letter (`a-z`)
  - 1 digit (`0-9`)
  - 1 special character (e.g., `!@#$%^&*`)

---

## 3. Recommended Interactive Creation
Run interactively so the password is never exposed in shell history or process lists:

```powershell
cd TIME_DOCTOR\backend
.\venv311\Scripts\python.exe bootstrap_super_admin.py --email "owner@yourcompany.com" --full-name "Platform Super Admin"
```

Optional flags:
- `--employee-code "SA001"` — assign a unique employee code.
- `--password-env VAR_NAME` — read password from a temporary environment variable instead of interactive `getpass`.
- `--force-password-change` — require immediate password change upon first UI login.

---

## 4. Security Safeguards Built Into the CLI
1. **Duplicate Prevention:** Once 1 `super_admin` record exists in `users`, subsequent runs of `bootstrap_super_admin.py` abort immediately with exit code `1`. Additional Super Admins or Administrators must be created inside the authenticated `/super-admin/admins` portal.
2. **No Auto-Promotion:** If `--email` already belongs to an existing `admin` or employee account, the script refuses cleanly and leaves the existing account untouched.
3. **Audit Trail:** Every successful bootstrap writes a `super_admin_bootstrapped` record into `audit_logs`.

---

## 5. First Sign-In Routing
Once bootstrapped:
1. Sign in via the TIME DOCTOR login screen with the bootstrapped email and password.
2. You are automatically routed to `/dashboard/super-admin` (**Super Admin System Portal**).
3. Regular Administrators (`admin`) continue routing to `/dashboard/admin` and receive HTTP `403` / `/unauthorized` on all Super Admin governance routes and APIs.
