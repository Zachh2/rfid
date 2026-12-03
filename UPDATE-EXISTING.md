# Update your existing PhoneKeep system to 2.2.0

This release connects the supplied sketch_nov28a firmware to the website in rfid-main.zip and adds automatic registration of new card UIDs.

The pending_cards table was added to your connected Supabase project on December 3, 2026, with RLS enabled and public database access denied. Your existing account, students, phone status and history are preserved.

## Update the website first

1. Extract the ZIP and open its rfid-main folder.
2. In GitHub Zachh2/rfid, use Add file → Upload files. Upload the contents of that folder, including server.mjs, public, lib, api, supabase, scripts, package.json and package-lock.json. Do not upload the ZIP itself or a nested rfid-main folder.
3. Commit the changes. Wait for Vercel to show Ready.
4. Open https://ci-sand.vercel.app/api/health. It must report version 2.2.0, database ready, and auto_registration true before uploading the new firmware.
5. Reload the website and sign in with your existing teacher account. New cards appears in the navigation.

Keep your existing DATABASE_URL, SETUP_TOKEN and DEVICE_API_KEY. Do not create a replacement project or generate replacement keys. The supplied sketch's device key passed a live heartbeat check.

For another existing Supabase project, run supabase/upgrade-auto-register.sql before deploying. New installations use the full supabase/schema.sql. Your connected project is already upgraded.

## Upload the ESP32 sketch

Your local C:\Users\Tom\Desktop\dsa\sketch_nov28a\sketch_nov28a.ino is updated. Its existing config.h is preserved. Open that sketch in Arduino IDE and upload it to the ESP32. The identical firmware is also in firmware/PhoneKeep/PhoneKeep.ino in this package.

Use ESP32 core 4.0.0, MFRC522 1.4.12, hd44780 1.3.2 and ArduinoJson 7.4.3. HARDWARE.md contains pins and upload instructions. The code uses RC522 RST4/SS5, LCD SDA21/SCL22, green25, red26 and buzzer27. Use a 20x4 LCD configuration.

This shareable ZIP has no private Wi-Fi password or device key. If needed, download config.h from teacher Settings, enter your 2.4 GHz Wi-Fi details locally, and save it beside the sketch.

## Automatic registration and handovers

1. Wait for PhoneKeep ready on the LCD.
2. Tap a new card once. The LCD says Card registered. Its UID appears under New cards on the website within about three seconds while the page is visible.
3. Click Add details. The UID is already filled in. Enter the name, student ID, section and storage slot, then save.
4. Remove and tap again. A confirmed surrender lights green; the website shows Already surrendered.
5. Remove the card and wait at least ten seconds. In Auto toggle mode, the next tap records Unsurrender and lights red. Both events appear in History with Philippine date and time.

Automatic registration saves the UID, first/latest tap time and reader. The teacher supplies the student's identity: the UID cannot reveal a name or section. Registration itself creates no phone custody record. Repeated taps keep one card entry. Archived students cannot automatically re-register. Paused mode blocks new automatic registrations.

## Reliability and recovery

A beep means the reader detected a card. Success lights require a valid server response matching the pending UID and request ID. An unconfirmed scan stays in NVS and retries the same request after network failures, restarts or malformed replies. Retries cannot toggle a completed handover twice. Other cards wait until that request is resolved.

If the LCD says Not confirmed, keep the handover pending. Scan needs review or Storage error requires the teacher to check the serial log. Do not erase NVS to clear an unresolved handover.

The dashboard and open History view refresh every three seconds while visible and recover after network interruptions. Reader heartbeats run about every thirty seconds when idle; the online indicator can take up to 75 seconds to expire.

Automated software and compile checks are listed in VERIFICATION.txt. The physical card/LCD/LED/buzzer test is left for you, as requested.
