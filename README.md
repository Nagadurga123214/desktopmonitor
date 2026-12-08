# DesktopMonitor

**Employee Desktop Monitoring & Workforce Management System**

DesktopMonitor is an employee monitoring and workforce management platform designed to help organizations monitor employee activities, manage attendance, review productivity, and administer workforce operations through a centralized web dashboard.

The project includes a React frontend, Python FastAPI backend, MySQL database, desktop monitoring agent, Electron application, and browser extension.

---

## Project Overview

The system provides role-based access and monitoring capabilities for different organizational users.

### Main Modules

- **Admin Dashboard** – Employee management, attendance, devices, reports, monitoring settings, and organization administration.
- **HR Dashboard** – Employee information, attendance visibility, and workforce-related operations.
- **Manager Dashboard** – Team monitoring and employee activity visibility.
- **Team Lead Dashboard** – Team attendance and monitoring information.
- **Employee Dashboard** – Personal attendance, activity, and profile information.
- **Super Admin Dashboard** – Platform-level administration and administrative management.

### Core Features

- Role-based authentication and access control
- Employee and user management
- Attendance tracking and management
- Work sessions and idle-time monitoring
- Application and website usage tracking
- Screenshot monitoring and access controls
- Employee productivity reports
- Notifications and administrative operations
- Desktop agent integration
- Browser activity tracking
- Electron desktop application

---

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React, JavaScript |
| Frontend Tooling | Vite |
| Styling | Tailwind CSS |
| Backend | Python, FastAPI |
| ORM | SQLAlchemy |
| Database | MySQL 8.0+ |
| Database Driver | PyMySQL |
| Desktop Application | Electron |
| Desktop Monitoring | Python Agent |
| Browser Monitoring | Chrome / Chromium Extension |
| Authentication | JWT |
| Version Control | Git and GitHub |

**Database Administration:** MySQL Workbench

---

## Project Structure

```text
desktopmonitor/
│
├── backend/
│   ├── app/
│   │   ├── routers/
│   │   ├── services/
│   │   ├── models.py
│   │   ├── schemas*.py
│   │   ├── config.py
│   │   ├── database.py
│   │   ├── deps.py
│   │   ├── security.py
│   │   ├── seed.py
│   │   └── main.py
│   │
│   ├── scripts/
│   ├── tests/
│   ├── storage/
│   ├── requirements.txt
│   ├── .env.example
│   └── README.md
│
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── assets/
│   │   ├── components/
│   │   ├── context/
│   │   ├── data/
│   │   ├── hooks/
│   │   ├── layouts/
│   │   ├── lib/
│   │   ├── pages/
│   │   ├── routes/
│   │   ├── services/
│   │   └── main.jsx
│   │
│   ├── package.json
│   └── vite.config.js
│
├── desktop-agent/
│   ├── agent.py
│   ├── agent_dist_reference.py
│   ├── requirements.txt
│   └── test_agent_attendance.py
│
├── browser-extension/
│   ├── background.js
│   ├── content-sync.js
│   ├── config.js
│   ├── manifest.json
│   ├── popup.html
│   └── popup.js
│
├── electron/
│   ├── main.cjs
│   └── preload.cjs
│
├── database/
│   ├── 20261201_recheckin_approval.sql
│   ├── 20261203_admin_dashboard_modules.sql
│   ├── 20261203_multi_tenant_technomold.sql
│   └── legacy_sql_reference/
│
├── docs/
│   ├── architecture/
│   └── reports/
│
├── README.md
└── .gitignore
```

---

## Prerequisites

Install the following software before running the project:

- Python 3.10 or compatible version supported by the dependencies
- Node.js and npm
- MySQL Server 8.0+
- MySQL Workbench
- Git

---

## Database Setup – MySQL Workbench

The project uses **MySQL** as its database.

### Step 1: Create the Database

Open MySQL Workbench and connect to your MySQL Server.

Execute:

```sql
CREATE DATABASE time_doctor_db
CHARACTER SET utf8mb4
COLLATE utf8mb4_unicode_ci;
```

Select the database:

```sql
USE time_doctor_db;
```

### Step 2: Configure Database Connection

Create the backend environment file:

`backend/.env`

Configure the MySQL connection:

```env
DATABASE_URL=mysql+pymysql://YOUR_USERNAME:YOUR_PASSWORD@localhost:3306/time_doctor_db?charset=utf8mb4

JWT_SECRET=REPLACE_WITH_A_RANDOM_SECRET_OF_AT_LEAST_32_CHARACTERS
JWT_EXPIRE_MINUTES=480

FRONTEND_ORIGIN=http://localhost:5173

ADMIN_EMAIL=your_admin_email
ADMIN_PASSWORD=your_secure_admin_password
```

Replace the database username and password with your actual MySQL credentials.

Do not commit `.env` files or real credentials to GitHub.

### Step 3: Database Schema and Migrations

The `database/` directory contains MySQL migration scripts.

Review the target database, existing tables, foreign keys, indexes, and data before executing any migration.

**Important:**
- Take a verified database backup before schema changes.
- Confirm that the SQL script is compatible with MySQL 8.0+.
- Do not execute files under `database/legacy_sql_reference/` as MySQL migrations. They contain legacy PostgreSQL-specific SQL.
- The multi-tenant migration is a separate planned change. It must not be executed without a complete review and explicit approval.
- Creating an empty database does not automatically create the complete application schema. Confirm that the required baseline schema is available before starting the backend.

---

## Backend Setup – Python FastAPI

Open a terminal in the project root.

### Step 1: Navigate to Backend

```bash
cd backend
```

### Step 2: Create a Virtual Environment

Windows:

```powershell
python -m venv .venv
```

Activate:

```powershell
.venv\Scripts\activate
```

### Step 3: Install Dependencies

```bash
pip install -r requirements.txt
```

### Step 4: Configure Environment

Create `backend/.env` using the configuration described in the MySQL setup section.

### Step 5: Start FastAPI

```bash
uvicorn app.main:app --reload
```

Backend URL:

http://127.0.0.1:8000

API Documentation:

http://127.0.0.1:8000/docs

Health Check:

http://127.0.0.1:8000/health

The health endpoint checks API availability and MySQL connectivity.

---

## Frontend Setup – React + Vite

Open another terminal.

### Step 1: Navigate to Frontend

```bash
cd frontend
```

### Step 2: Install Dependencies

```bash
npm install
```

### Step 3: Start Development Server

```bash
npm run dev
```

Frontend URL:

http://localhost:5173

### Step 4: Production Build

```bash
npm run build
```

---

## Desktop Agent Setup

The Python desktop agent is located in:

`desktop-agent/`

Install its dependencies:

```bash
cd desktop-agent
python -m venv .venv
```

Windows activation:

```powershell
.venv\Scripts\activate
```

Install requirements:

```bash
pip install -r requirements.txt
```

Run the agent:

```bash
python agent.py
```

The desktop agent requires the backend API to be configured and available.

---

## Electron Desktop Application

The Electron application is located in:

`electron/`

The frontend package provides a combined development command:

```bash
cd frontend
npm run electron:dev
```

This command starts the Vite development server, Electron application, and Python desktop agent.

Ensure all required dependencies and environment configurations are available before running it.

---

## Browser Extension

The browser extension is located in:

`browser-extension/`

It contains:
- Background service worker
- Content synchronization
- Extension configuration
- Browser manifest
- Popup interface

For development, load the extension as an unpacked extension through the browser's extension management page.

The extension must be configured to communicate with the correct backend API.

---

## API and Backend Architecture

The backend follows a modular FastAPI architecture.

Main router modules include:

- Authentication
- Users
- Attendance
- Idle monitoring
- Screenshots
- Activities
- Reports
- Admin
- Super Admin
- Settings
- Search

The backend uses SQLAlchemy for database access and PyMySQL as its MySQL driver.

API documentation is available through FastAPI Swagger UI at `/docs`.

---

## Documentation

The repository includes technical documentation covering:

- Admin implementation and audits
- Functional QA and regression testing
- Production readiness
- Super Admin functionality
- Database changes
- Multi-tenant architecture and audits
- Migration planning and safety reviews

Multi-tenant documentation describes future architecture and readiness planning. It should not be interpreted as confirmation that multi-tenant functionality has already been implemented.

---

## Database Compatibility

This project is intended to use:

- MySQL Server 8.0+
- MySQL Workbench
- SQLAlchemy
- PyMySQL

Some files in `database/legacy_sql_reference/` contain PostgreSQL / PLpgSQL syntax. These are preserved reference files and are not part of the active MySQL migration workflow.

GitHub language statistics may identify those legacy files as PLpgSQL. This does not mean the application database is configured to use PostgreSQL.

---

## Security Notes

- Keep database credentials inside local environment files.
- Use a strong JWT signing secret.
- Do not commit production credentials or private keys.
- Restrict database access to authorized users.
- Back up the database before migrations.
- Review authentication, authorization, and tenant isolation before production deployment.
- Do not expose internal monitoring data to unauthorized users.

---

## Development Workflow

Recommended startup order:

1. Start the MySQL Server.
2. Verify the `time_doctor_db` database and required schema.
3. Configure and start the FastAPI backend.
4. Start the React frontend.
5. Start the desktop agent when monitoring is required.
6. Configure and load the browser extension when browser tracking is required.

---

## Project Status

This repository contains the DesktopMonitor application source, backend APIs, frontend dashboards, desktop monitoring components, browser extension, database scripts, and technical documentation.

Actual deployment readiness and feature completeness should be verified through application testing, API validation, database checks, and end-to-end integration testing.

---

## Repository

GitHub:

https://github.com/Nagadurga123214/desktopmonitor

**DesktopMonitor – Employee Desktop Monitoring & Workforce Management System**
