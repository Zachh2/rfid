# Update your existing system to 3.0.0

1. Extract PhoneKeep-Offline-Stable-v3.0.zip. Upload the CONTENTS of rfid-main to the root of Zachh2/rfid on GitHub. Replace the older source files; uploading only the ZIP does not deploy the app.
2. Keep the existing Vercel environment variables and teacher account. Do not regenerate keys. Wait for Vercel Ready. This release sets the function region to bom1, matching the existing Mumbai database.
3. Open https://ci-sand.vercel.app/api/health and confirm version 3.0.0. Hard-refresh the website. Until this step, the live site still runs the previous code.
4. Your connected Supabase project has already received phonekeep_offline_reader_and_safe_registration. Existing students, history and pending cards were preserved. For a DIFFERENT project, run supabase/upgrade-offline.sql (and upgrade-auto-register.sql first if needed).
5. Back up your old sketch. Upload firmware/PhoneKeep/PhoneKeep.ino with trust.h and your private config.h in the same folder. Use the complete firmware/PhoneKeep folder from this ZIP, including trust.h. Copy your existing private config.h beside PhoneKeep.ino. Use normal sketch upload with the existing default 4 MB partition; Erase All Flash must stay Disabled. Do not upload a LittleFS image.
6. Before using the upgraded reader for existing students, do Settings → Sync via USB once, or let it download its roster over Wi-Fi. This seeds existing student names AND current surrender states. Do not start scanning existing surrendered cards on an empty, uninitialized roster.
7. Add a new card by tapping it, then sync and choose New cards → Add details. The offline first tap already records Surrender. Adding details links its history without resetting status. Sync once more to send the student's name to the LCD.
8. Perform the checks in VERIFICATION.txt with two test cards before classroom use.

Wi-Fi is optional for scanning. Leave WIFI_SSID and WIFI_PASSWORD blank for USB-only synchronization. To enable automatic background sync, retain the correct 2.4 GHz Wi-Fi credentials, production HTTPS URL and DEVICE_API_KEY. The key belongs only in config.h, never GitHub.

If a save response is interrupted, keep the student form open and retry. The same form retains its registration identifier, so an already-completed save returns the existing student instead of adding a duplicate.

The database update is complete. Website deployment, firmware upload and physical scan/power-cycle verification are separate steps; do not assume downloading the ZIP performed them.
