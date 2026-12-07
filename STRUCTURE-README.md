# TIME_DOCTOR project structure

This ZIP reorganizes the supplied project files into the requested folder layout.
Existing source-file contents have not been rewritten as part of this reorganization.

## Important
- MySQL Workbench is the intended database administration tool for the next phase.
- SQL files in `database/legacy_sql_reference/` are preserved references from the supplied project. They are NOT confirmed to be MySQL-compatible; do not execute them in MySQL Workbench without conversion and review.
- Existing frontend/backend source may still contain PostgreSQL/Supabase integration code. This ZIP does not convert that code.
- Planned router/service files are placeholders, not working APIs.
- Local `.env` secrets, virtual environments, `node_modules`, build output, and `.git` history are excluded. Dependencies must be installed locally.
