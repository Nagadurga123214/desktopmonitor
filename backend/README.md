# Desktop Monitor Backend (Phase 1)

FastAPI + PostgreSQL backend for authentication and admin user management.

---

## Before You Start

1. Make sure **PostgreSQL** is running on `localhost:5432` and the database `desktop_monitor` exists in pgAdmin.
2. Open `backend/.env` and replace `YOUR_PASSWORD` with your PostgreSQL `postgres` user password:
   ```env
   DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/desktop_monitor
   ```
   *(Optional: also change `JWT_SECRET` to a random secret string and update `ADMIN_PASSWORD` if desired.)*

---

## Windows Setup & Run Commands

Open **Command Prompt** or **PowerShell** in the project root folder, then run these commands in order:

1. Go into the `backend` folder:
   ```cmd
   cd backend
   ```

2. Create a Python virtual environment:
   ```cmd
   python -m venv venv
   ```

3. Activate the virtual environment:
   ```cmd
   venv\Scripts\activate
   ```
   *(If PowerShell blocks activation with a script execution policy error, run `venv\Scripts\Activate.ps1` after running `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or simply use Command Prompt `cmd`.)*

4. Install the Python packages:
   ```cmd
   pip install -r requirements.txt
   ```

5. Create the database table and seed the first admin user:
   ```cmd
   python -m app.seed
   ```

6. Start the FastAPI server:
   ```cmd
   uvicorn app.main:app --reload --port 8000
   ```

7. Open your browser to test the API:
   http://localhost:8000/docs

---

## Quick Test Guide in `/docs`

1. **Check health:** Open `GET /health` -> **Try it out** -> **Execute**. You should see `{"status": "ok"}`.
2. **Log in as Admin:** Open `POST /auth/login` -> **Try it out** -> enter:
   ```json
   {
     "identifier": "admin@technomold.com",
     "password": "Admin@@346123"
   }
   ```
   Copy the `access_token` value from the response.
3. **Authorize Swagger:** Click the green **Authorize** button at the top-right of `/docs`, paste your `access_token` into the **Value** box, click **Authorize**, then **Close**.
4. **Test protected routes:** You can now run `GET /auth/me`, `POST /users`, `GET /users`, `PATCH /users/{id}`, and `POST /users/{id}/reset-password`.
