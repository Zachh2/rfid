# Calamba Institute PhoneKeep 3.1

Offline-first ESP32 phone surrender/return with a teacher-only Vercel website and Supabase database. See START-HERE.txt and UPDATE-EXISTING.md for your existing installation.

## Daily use

Power the ESP32 from a suitable USB wall adapter. It reads cards and saves handovers to internal flash without Wi-Fi or a computer. Green means Surrender saved on the device; red means Unsurrender saved, or an error explained on the LCD. A short beep accompanies an accepted tap. Held cards do not repeatedly toggle. The same card has a 10-second cooldown; a different student's card can be read immediately.

The LCD result stays for 8 seconds unless another card replaces it. Standby reads:

```text
Please surrender
your phone and
goodluck to your
study!
```

The result shows the cached student name (first 20 display characters), SURRENDER or UNSURRENDER, Saved / syncing... or Saved / Wi-Fi off, and time if available. Only a server acknowledgement changes the result to Synced to website. A new UID displays its card number until teacher details have been downloaded to the reader. First unknown-card tap registers the UID locally AND records Surrender. Subsequent taps toggle its saved state. After sync, use New cards → Add details to link every saved handover to the student. Automatic UID registration cannot discover the student's name.

## Sync and power loss

Configured Wi-Fi uploads every saved scan automatically in the background. No USB sync button is needed during normal operation. The JSON outbox under /outbox contains pending frames; a checksummed flash journal rebuilds it after a restart. Uploads are ordered and acknowledged before JSON segments are removed. The dashboard polls automatically and distinguishes a live Wi-Fi connection from a USB import. Network waits do not stop RFID polling. Pending records retry with the same reader identity and sequence; the server rejects conflicting records and ignores exact retries. The reader restores its last state and journal after restart. Remove a card already sitting on the antenna during startup, then tap it again.

As an optional recovery path without Wi-Fi on the reader, open the website in desktop Chrome or Edge, sign in, connect a USB data cable, close Arduino Serial Monitor, and choose Settings → Sync via USB. The computer needs internet to reach the cloud website. This transfers pending records and downloads names/status/mode to the reader. Download reader backup saves the full device journal as JSON; the teacher can import that JSON later.

Without a battery RTC, the device cannot know the real date/time after a complete power loss until NTP or USB sets the clock. Those scans honestly show Time not set and retain boot number, uptime and scan order. The separate received/sync timestamp is not presented as the original scan time. No scans can occur while the device has no power. Website records update only after a connection succeeds.

## Limits and recovery

Use one authoritative offline reader per classroom. Do not alternate independent offline readers for the same cards while disconnected. Sync pending scans before teacher status corrections, card reassignment or reader replacement; otherwise disconnected readers still use their cached state. Mode/archiving changes take effect on a disconnected reader only after its next roster download or USB sync.

The reader caches at most 512 distinct cards. Flash capacity is finite. Records are never automatically erased to make space. On full/corrupt storage the device stops accepting handovers instead of falsely reporting success. Export backups regularly. Do not enable Erase All Flash, change partition layout, or upload a filesystem image on a device holding records. Normal sketch-only updates with the same partition preserve the journal. Existing v2 pending requests are retained and must finish on their configured Wi-Fi before accepting new offline scans.

## Development

Node 24, PostgreSQL via postgres.js, vanilla browser JavaScript. Run npm ci, npm run build and npm test. Tests use isolated PGlite PostgreSQL, never production student data. New installations run supabase/schema.sql. Version 3.0 databases need no SQL change for 3.1. Older existing installations use supabase/upgrade-offline.sql after upgrade-auto-register.sql if still on v2.1. RLS and private-schema permissions intentionally deny direct browser database access; the authenticated server handles all records.

The dashboard fetches a consistent database snapshot in one query. Student registration has a retry identifier, and successful saves do not fail because a later cleanup request failed. The Vercel function region is bom1 to match this project's Mumbai database. Keep the included certificate verification enabled.

School logo and all five Grade 12 sections are retained; Grade 11 is Coming soon. Hardware wiring and upload instructions are in HARDWARE.md. Verification scope and remaining physical tests are in VERIFICATION.txt.

The certificate fix includes GTS Root R1/R2/R3/R4 and ISRG Root X1. A strict hostname-verified TLS connection to ci-sand.vercel.app passed with exactly this bundle; the old ISRG-only bundle failed. See [Google Trust Services roots](https://pki.goog/repository/) and [ISRG Root X1](https://letsencrypt.org/certs/isrgrootx1.pem).
