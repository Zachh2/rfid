# Supabase certificate update

PhoneKeep 2.1.0 bundles the official Supabase Root 2021 CA in `lib/supabase-ca.mjs`. Hosted Supabase database and pooler hosts use this certificate in addition to Node's standard trusted roots. TLS certificate and hostname verification remain enabled. No `rejectUnauthorized: false` or global TLS bypass is used.

The certificate is public, not a password or API key. Its SHA-256 fingerprint is:

`80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`

It expires on April 26, 2031. If Supabase changes its issuing CA, download the current certificate from your project's Database Settings and set `DATABASE_CA_CERT` to the complete PEM text, then redeploy. The optional value supports actual line breaks and escaped `\n` line breaks.

Official certificate download: https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt

Supabase's own dashboard source specifying this download location: https://github.com/supabase/supabase/blob/585477752aa35db85d41c0ef4ccd906e767ac503/apps/studio/components/interfaces/Settings/Database/SSLConfiguration.tsx

Certificate verification guidance: https://supabase.com/docs/guides/platform/ssl-enforcement

For an existing installation, replace the application files with this release and redeploy. Keep the existing Vercel variables, teacher account, database, and device key. There is no database reset or data migration for this certificate fix. A successful `/api/health` response reports version `2.1.0` and database `ready`.
