TIME DOCTOR
Employee Monitoring, Attendance & Productivity Management System

TIME DOCTOR is a desktop-based employee monitoring and productivity management platform designed to manage employee attendance, work activity, application usage, screenshots, idle time, and organizational productivity through role-based dashboards.

1. Project Overview
TIME DOCTOR provides a centralized platform for monitoring employee work activity and managing workforce productivity.

The system consists of:
- React-based frontend dashboard
- FastAPI backend services
- MySQL relational database
- Electron desktop application
- Desktop monitoring agent
- Browser extension
- Role-based authentication and authorization
The platform collects employee activity information through its monitoring components and makes relevant information available through authorized dashboards.
2. Core Features
Employee Management
- Employee account management
- Employee profile management
- User status and account controls
- Role-based access permissions
Attendance Management
- Employee check-in and check-out
- Attendance history
- Attendance reports
- Shift management
- Attendance correction workflows
Productivity Monitoring
- Application usage tracking
- Website usage tracking
- Productive and unproductive activity classification
- Idle time monitoring
- Employee activity reporting
Screenshot Monitoring
- Screenshot capture through the monitoring agent
- Screenshot storage and metadata management
- Role-based screenshot access
Dashboard & Reports
- Organization-level dashboard
- Employee productivity information
- Attendance summaries
- Activity analytics
- Operational reports
- Audit information
Administration
- Admin dashboard
- Super Admin management
- Role-based access control (RBAC)
- User approvals
- Employee suspension and reactivation
- System health monitoring
3. Technology Stack
Component	Technology
Frontend	React
Frontend Build Tool	Vite
Backend	Python, FastAPI
Database	MySQL
ORM	SQLAlchemy
Database Driver	PyMySQL
Desktop Application	Electron
Authentication	JWT
Password Security	Password Hashing
API Communication	REST APIs
Browser Integration	Browser Extension4. Project Structure
TIME_DOCTOR/
â”‚
â”œâ”€â”€ backend/
â”‚   â”œâ”€â”€ app/
â”‚   â”‚   â”œâ”€â”€ routers/
â”‚   â”‚   â”œâ”€â”€ services/
â”‚   â”‚   â”œâ”€â”€ models.py
â”‚   â”‚   â”œâ”€â”€ database.py
â”‚   â”‚   â”œâ”€â”€ config.py
â”‚   â”‚   â”œâ”€â”€ deps.py
â”‚   â”‚   â””â”€â”€ main.py
â”‚   â”œâ”€â”€ .env
â”‚   â”œâ”€â”€ .env.example
â”‚   â””â”€â”€ requirements.txt
â”‚
â”œâ”€â”€ browser-extension/
â”‚
â”œâ”€â”€ database/
â”‚
â”œâ”€â”€ desktop-agent/
â”‚
â”œâ”€â”€ docs/
â”‚   â””â”€â”€ markdown/
â”‚
â”œâ”€â”€ electron/
â”‚
â”œâ”€â”€ frontend/
â”‚   â”œâ”€â”€ public/
â”‚   â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ package.json
â”‚   â””â”€â”€ package-lock.json
â”‚
â””â”€â”€ README.md
The structure above is a high-level overview. Refer to the actual project folders for the complete file structure.
5. System Requirements
Install the following before running the application:
- Python 3.11
- Node.js and npm
- MySQL Server
- Git
- Visual Studio Code (recommended)
6. Database Configuration
TIME DOCTOR uses MySQL as its primary relational database.
Database Details
Configuration	Value
Database Engine	MySQL
Host	localhost
Port	3306
Database Name	time_doctor_db
Database Driver	PyMySQLCreate Database
Open MySQL and execute:
CREATE DATABASE time_doctor_db
CHARACTER SET utf8mb4
COLLATE utf8mb4_unicode_ci;
Select the database:
USE time_doctor_db;
The application database tables and migrations must be initialized using the project's existing database initialization and migration procedures.
Database Connection
The backend uses SQLAlchemy with the PyMySQL driver.

Connection URL format:
DATABASE_URL=mysql+pymysql://USERNAME:PASSWORD@localhost:3306/time_doctor_db
Replace USERNAME and PASSWORD with your actual MySQL credentials.
7. Backend Setup
Navigate to the backend directory:
cd backend
Create a Python virtual environment:
py -3.11 -m venv venv311
Activate it:
.\venv311\Scripts\Activate.ps1
Install dependencies:
pip install -r requirements.txt
Configure the backend environment variables in:
backend/.env
Example configuration:
DATABASE_URL=mysql+pymysql://USERNAME:PASSWORD@localhost:3306/time_doctor_db

JWT_SECRET=REPLACE_WITH_A_SECURE_SECRET_OF_AT_LEAST_32_CHARACTERS

JWT_EXPIRE_MINUTES=480

FRONTEND_ORIGIN=http://localhost:5173

ADMIN_EMAIL=admin@technomold.com

ADMIN_PASSWORD=REPLACE_WITH_A_SECURE_PASSWORD

AUTO_CLOSE_THRESHOLD_HOURS=14

AUTO_CLOSE_CREDIT_HOURS=9
Do not commit actual passwords, database credentials, or JWT secrets to GitHub.
Start Backend
From the backend directory:
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
Backend API:
http://127.0.0.1:8000
API documentation:
http://127.0.0.1:8000/docs
Health check:
http://127.0.0.1:8000/health
8. Frontend Setup
Open another terminal.

Navigate to the frontend directory:
cd frontend
Install dependencies:
npm install
Start the development server:
npm run dev
The default Vite development address is:
http://localhost:5173
Use the frontend's existing package scripts for Electron development and production builds.
9. Desktop Monitoring Agent
The desktop agent is responsible for collecting supported employee activity information from the user's computer.

Its responsibilities include:
- Monitoring application activity
- Tracking supported website usage
- Recording idle activity
- Capturing screenshots according to configured policies
- Communicating with backend services
- Sending monitoring information for storage and reporting
The agent must be configured with the correct backend API address and required permissions before deployment.
10. Authentication & Authorization
TIME DOCTOR uses JWT-based authentication and role-based authorization.

Key responsibilities:
- User authentication
- Access token validation
- Session management
- Role-based API permissions
- Protected backend routes
- Administrative access controls
All protected APIs must validate the authenticated user's permissions before providing access to sensitive information.
Registration Workflows
The planned registration workflows include:

Self-Service Registration
1. User submits an email address.
2. Backend sends a registration verification link.
3. User verifies the email address.
4. User completes registration.
5. Backend creates the account according to configured approval rules.
Admin Invitation Registration
1. Authorized administrator sends an invitation.
2. User receives an invitation link by email.
3. User opens and verifies the invitation.
4. User completes account registration.
5. Backend creates the account with the permitted role and approval status.
Email-link registration and invitation workflows must be documented as implemented only after their backend APIs and database changes are completed and tested.
11. API Documentation
The backend exposes REST APIs through FastAPI.

API documentation is available at:
http://127.0.0.1:8000/docs
The API modules are organized around the application's functional areas, including:
- Authentication
- User management
- Attendance
- Activity monitoring
- Application and website usage
- Screenshots
- Reports
- Administration
- Super Admin operations
Refer to the live Swagger documentation for the exact available endpoints, request formats, and response structures.
12. Environment Variables
Environment-specific configuration is stored separately from application source code.

Important backend variables include:
Variable	Purpose
DATABASE_URL	MySQL connection
JWT_SECRET	JWT signing secret
JWT_EXPIRE_MINUTES	Token expiration
FRONTEND_ORIGIN	Allowed frontend origin
ADMIN_EMAIL	Configured administrator email
ADMIN_PASSWORD	Configured administrator password
AUTO_CLOSE_THRESHOLD_HOURS	Automatic attendance close threshold
AUTO_CLOSE_CREDIT_HOURS	Attendance credit hoursEmail SMTP configuration should be added when email-based registration and invitation services are implemented.

Never commit .env files containing real credentials.
13. Running the Application
The basic development startup sequence is:
1. Start MySQL Server.
2. Confirm the time_doctor_db database exists.
3. Activate the backend Python environment.
4. Start the FastAPI backend.
5. Start the React frontend.
6. Start the Electron desktop application using the existing project script.
7. Verify that the desktop monitoring agent can communicate with the backend.
8. Test login, dashboards, and monitoring functionality.
14. Security Considerations
- Keep database credentials outside source code.
- Use strong JWT signing secrets.
- Hash user passwords securely.
- Validate authentication tokens on protected APIs.
- Enforce role-based authorization.
- Protect employee screenshots and activity information.
- Validate user input on backend endpoints.
- Use HTTPS in production.
- Restrict access to administrative functions.
- Never commit sensitive environment files to version control.
15. Deployment
Before production deployment:
- Configure production MySQL credentials.
- Configure secure environment variables.
- Set the production frontend origin.
- Configure backend hosting and API access.
- Build and package the Electron application.
- Configure desktop agent deployment.
- Verify database migrations.
- Test authentication and RBAC.
- Verify monitoring and reporting workflows.
- Perform production security checks.
16. Documentation
Additional project documentation is maintained under:
docs/markdown/
This directory contains technical documentation, implementation reports, audits, testing reports, database documentation, and operational guides.

Refer to the relevant Markdown files for detailed module-specific information.

Project: TIME DOCTOR
Architecture: React + FastAPI + MySQL + Electron
Database: MySQL
Backend Framework: FastAPI
Desktop Framework: Electron