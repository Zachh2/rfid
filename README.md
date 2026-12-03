# Calamba Institute PhoneKeep 2.2.0

Teacher-only phone surrender and return records using Vercel, Supabase PostgreSQL, and an ESP32 RFID reader. Start with [DEPLOY-GUIDE.md](DEPLOY-GUIDE.md). Hardware and upload instructions are in [HARDWARE.md](HARDWARE.md).

For your existing installation, follow [UPDATE-EXISTING.md](UPDATE-EXISTING.md). New cards appear automatically in **New cards**. Complete the student details once; subsequent taps record handovers.

The website retains the supplied school logo and Grade 12 sections: Altocumulos, Cirrus, Stratus, Nimbus, Currency. Grade 11 displays “Coming soon”. Register each student and RFID card, record handovers, filter history by student/section/date, export CSV/JSON, and make teacher corrections with a reason. Archived students retain their history. There is no student sign-up.

The first successful tap of a card with completed student details changes Unsurrender to Already surrendered; the next eligible tap changes it to Unsurrender. The LCD displays Surrender or Unsurrender only after the server confirms the stored result. Green means a confirmed surrender; red means a confirmed return. Blinking red means the scan was rejected, ignored, or unconfirmed. An 80 ms buzzer sound acknowledges each newly read card, before the save result. A beep alone does not mean the record was saved.

| Part | Location |
|---|---|
| Website | `public/` |
| Vercel function entry | `api/index.mjs` |
| Protected API | `server.mjs` |
| Supabase schema | `supabase/schema.sql` |
| Database adapter | `lib/database.mjs` |
| ESP32 sketch | `firmware/PhoneKeep/PhoneKeep.ino` |
| Firmware configuration template | `firmware/PhoneKeep/config.example.h` |
| Integration tests | `tests/system.test.mjs` |

## How records are protected

The browser calls the same-origin Vercel API. Only the API connects to the private `phonekeep` PostgreSQL schema. Supabase publishable, anon, and service-role API keys are not used. No database credential is sent to the browser or ESP32. The first teacher account requires a private setup token; passwords use salted scrypt. Sessions use Secure, HttpOnly, SameSite cookies, with CSRF checks for changes. Login throttles persist in PostgreSQL across Vercel function instances. The application currently has one teacher account; additional accounts are not exposed through public registration.

Every scan has a persistent request ID. Database transactions and a transaction-scoped advisory lock serialize custody changes across function instances. Retries return the original result rather than toggling twice. A second, different scan within 10 seconds is ignored. A teacher correction appends an event; database triggers reject edits/deletions of event and audit history. Database administrators retain administrative control of their database.

The ESP32 verifies HTTPS certificates with the ESP32 core's built-in CA bundle and synchronizes its clock before HTTPS requests. A request awaiting confirmation is stored in NVS and retried with the same ID after reconnection or restart. Other cards are blocked until the pending request is resolved. The timestamp is server acceptance time; this is not an offline attendance logger. No automatic midnight status reset occurs.

The dashboard and open History view refresh every 3 seconds while visible. Reader heartbeat is every 30 seconds; offline detection can take up to 75 seconds. Keep the phone handover supervised: an RFID tap proves a card was read, while the teacher checks the actual phone.

## Developer commands

Use Node.js 24. Copy `.env.example` to `.env` and enter your own values for an optional local preview. Set `APP_ORIGIN=http://localhost:3000` for that preview. This preview connects to the configured Supabase database; use a separate test project when experimenting.

```sh
npm ci
npm run build
npm test
npm start
```

Tests use disposable embedded PostgreSQL through PGlite, not your Supabase database. Cloud credentials are not needed for the tests. Hardware upload and actual hosted-network verification must be completed after your accounts and reader are configured.
