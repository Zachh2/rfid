# Existing records and recovery

These tools are optional. A fresh deployment does not need them. They require Node.js 24 on the computer running the tool and the destination Supabase credentials. Do not send credentials or student exports to chat or commit them to GitHub.

## Import the old localhost database or a cloud records export

1. Stop scanning and resolve pending card requests on the old reader. Download a complete SQLite backup from the old website's Settings. Keep a separate copy. Do not erase the old local database.
2. Create the cloud Supabase schema, deploy the site, and create the cloud teacher account. Leave its student list empty. The import intentionally refuses to overwrite existing students/events.
3. In the cloud project folder, copy `.env.example` to `.env`. Set `DATABASE_URL` to the destination database URL. Add `DATABASE_CA_CERT` if needed. Never commit `.env`.
4. Open a terminal in that folder and run:

```powershell
npm ci
node --env-file=.env scripts/import-records.mjs "C:\your-folder\phonekeep-backup.sqlite"
```

For a cloud records JSON export instead:

```powershell
node --env-file=.env scripts/import-records.mjs "C:\your-folder\phonekeep-records.json"
```

5. Verify student counts and historical records in the cloud website. Imported status and timestamps are preserved. The scanner is set to **Paused** until you explicitly choose the desired mode in Settings.
6. Download the new cloud `config.h`, upload the cloud ESP32 sketch, and run the surrender/return test. Stop using the old reader/server as the active recording system so the two databases do not diverge.

The import is one database transaction: a validation or insert failure rolls it back. It transfers students, events and audit records, and retains scan retry records when the source SQLite backup contains them. It does not import teacher passwords, sessions or device keys. Existing cloud teacher access remains. Keep the old backup even after verifying the move.

The JSON export is a records backup, not a full database image. If restoring it to a new Supabase project, run the schema first, create a new teacher account and configure a new device key. Resolve old pending scans and reconfigure/reflash readers before using the new database. Full PostgreSQL backup/recovery procedures are described in [Supabase's backup documentation](https://supabase.com/docs/guides/platform/backups).

## Reset a forgotten teacher account

This is an owner-only recovery tool. It removes the current teacher login and sessions, while preserving students and immutable history. The next account creation still requires the Vercel `SETUP_TOKEN`.

With the correct `.env` and Node.js 24:

```powershell
node --env-file=.env scripts/reset-teacher.mjs
```

Then open the production website and create the replacement teacher account using your setup key. All old sessions are invalidated. The account reset itself is added to the audit trail. If the setup key is lost, generate a new one and update only `SETUP_TOKEN` in Vercel, redeploy, then perform recovery. Do not accidentally replace `DEVICE_API_KEY` while doing this.
