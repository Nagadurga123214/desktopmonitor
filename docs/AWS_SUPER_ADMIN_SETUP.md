# Employee Monitoring - AWS Super Admin Setup

## Purpose

Initialize the first Super Admin account in the
AWS Docker deployment using the existing secure
bootstrap script.

## Prerequisites

- Backend container is running.
- MySQL database connectivity is verified.
- RDS snapshot backup is available.
- Project owner has approved account creation.
- Approved email must not belong to an existing user.

## 1. Verify backend health

curl -fsS http://127.0.0.1:8080/api/health

## 2. Copy the reviewed bootstrap script

sudo docker cp backend/scripts/bootstrap_super_admin.py hrms-backend:/tmp/bootstrap_super_admin.py

## 3. Check existing administrator accounts

sudo docker exec -w /app -e PYTHONPATH=/app hrms-backend python /tmp/bootstrap_super_admin.py --check-only

Proceed only if no Super Admin exists.

## 4. Initialize the authorized Super Admin

sudo docker exec -it -w /app -e PYTHONPATH=/app hrms-backend python /tmp/bootstrap_super_admin.py --force-password-change

Enter the approved email, full name and password
interactively.

## 5. Password requirements

- Minimum 12 characters.
- Maximum 72 UTF-8 bytes.
- Uppercase and lowercase letters.
- At least one digit and special character.

## 6. Verify administrator creation

sudo docker exec -w /app -e PYTHONPATH=/app hrms-backend python /tmp/bootstrap_super_admin.py --check-only

## 7. Test application login

- Open the application HTTPS URL.
- Sign in using the authorized Super Admin account.
- Complete the required password change.
- Verify access to the Super Admin dashboard.
- Verify authorized employee approval.

## 8. Cleanup

sudo docker exec hrms-backend rm -f /tmp/bootstrap_super_admin.py

## Security

- Never commit passwords or AWS credentials.
- Never automatically promote existing employees.
- Do not expose MySQL publicly.
- Execute bootstrap only once.
- Preserve existing deployment configurations.
- Verify the super_admin_bootstrapped audit event.
