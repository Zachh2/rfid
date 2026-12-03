# ESP32 wiring and upload

This version follows your updated ESP32 pin list and uses a 20×4 I2C LCD.

| Module pin | ESP32 connection |
|---|---|
| RC522 SDA / SS | GPIO 5 |
| RC522 SCK | GPIO 18 |
| RC522 MOSI | GPIO 23 |
| RC522 MISO | GPIO 19 |
| RC522 RST | GPIO 4 |
| RC522 3.3V | 3V3 |
| RC522 GND | GND |
| RC522 IRQ | Unconnected |
| LCD SDA | GPIO 21 through the I2C level shifter when using a 5V backpack |
| LCD SCL | GPIO 22 through the I2C level shifter when using a 5V backpack |
| LCD VCC | 5V / VIN only if the board supplies 5V there and the LCD is rated for it |
| LCD GND | GND |
| Green LED anode (+) | GPIO 25 through a 220–330 Ω resistor |
| Green LED cathode (−) | GND |
| Red LED anode (+) | GPIO 26 through a 220–330 Ω resistor |
| Red LED cathode (−) | GND |
| Active buzzer signal | GPIO 27; use a driver if the buzzer is not safe for direct GPIO operation |
| Buzzer/driver GND | Shared GND |

The RC522 runs at 3.3V. ESP32 GPIOs are 3.3V signals. Many 5V LCD backpacks pull SDA and SCL up to 5V: place a bidirectional I2C level shifter between the ESP32 and that backpack. Connect LV to 3V3, HV to 5V, and all grounds together. Do not directly expose GPIO 21/22 to 5V pull-ups. The hd44780 library detects the I2C address automatically.

For a two-wire active buzzer whose current or voltage rating is unsuitable for GPIO, use an NPN driver: GPIO 27 → about 1 kΩ → transistor base, emitter → GND, collector → buzzer negative, buzzer positive → its rated supply. Add a flyback diode for an inductive buzzer, cathode at supply positive. A three-pin module can use GPIO 27 as its signal only if it accepts 3.3V logic. Set `BUZZER_ACTIVE_HIGH` to `0` for an active-low module; the normal transistor circuit uses `1`.

Deploy website version 2.2.0 before uploading this firmware. See UPDATE-EXISTING.md for the existing installation.

## Arduino IDE

1. Install Arduino IDE and add the Espressif board URL in Preferences → Additional boards manager URLs:

   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`

2. Boards Manager → install **esp32 by Espressif Systems, version 4.0.0**. The sketch uses `useBuiltinCACertBundle()`, available in the verified core version. Older cores may not compile this API.
3. Library Manager → install **MFRC522 1.4.12**, **hd44780 by Bill Perry 1.3.2**, and **ArduinoJson 7.4.3**. WiFi, HTTPClient, NetworkClientSecure, SPI, Wire and Preferences come with the ESP32 board package.
4. Open `firmware/PhoneKeep/PhoneKeep.ino`. Use **ESP32 Dev Module** for a classic ESP32-WROOM board, then select its USB COM port. Use a data-capable USB cable.
5. After deploying the website, sign in → Settings → Download config.h. Save it inside `firmware/PhoneKeep/`, beside the `.ino` file.
6. Edit only your Wi-Fi name/password and reader identifier as needed. `SERVER_URL` must be the production `https://…vercel.app` address, without a trailing slash. The device key must match the Vercel `DEVICE_API_KEY` value. The downloaded configuration uses 20 columns, 4 rows, and an active-high buzzer.
7. Click Verify, then Upload. If connection stalls, hold BOOT when Arduino IDE starts connecting, then release after uploading starts. Serial Monitor speed: 115200.

The integrated source is also saved to your original sketch_nov28a.ino folder. Both `PhoneKeep.ino` and the configuration files are provided without `//` or `/* */` comments. The `//` inside `https://` is part of the URL and must remain.

## Signals and daily use

| Signal | Meaning |
|---|---|
| One short beep on a new card read | The reader detected the tap; wait for the LCD result |
| Green, about 3.5 seconds | Surrender saved successfully |
| Red, about 3.5 seconds | Return / Unsurrender saved successfully |
| Red blinks three times | Ignored/rejected scan or a save that is not yet confirmed; read the LCD |
| No LED + “Card registered” | New UID saved under New cards; complete student details before handovers |
| No LED + “Card captured” | Registration mode captured the card; no phone handover was recorded |
| “Already recorded” | Tap occurred inside the 10-second cooldown; status was not changed |
| “Not confirmed / Retrying...” | Keep the phone handover pending until the server confirms |

These LEDs describe the last scan, not the status of all phones. They normally turn off after the result display. A card held over the reader does not continuously beep or toggle. Remove it fully before tapping again. When Wi-Fi is disconnected, time is not synchronized, or another save is pending, the reader is not ready to accept a new scan.

Use **Surrender only** while class is in progress and switch to **Return only** at dismissal if you want the teacher to control release. **Auto toggle** alternates automatically and does not know the class timetable.

The LCD uses row 1 for Surrender/Unsurrender, row 2 for the student's name, row 3 for storage slot, and row 4 for the saved date/time in the Philippines. Other messages use fewer rows. Names and slots are shortened to the screen width; the website retains the full text.

Before changing the server URL or reader ID, resolve any pending scan. Its NVS record is tied to that server and reader. A mismatch deliberately stops processing rather than sending an old handover to a different database. If a mismatch occurs, restore the old configuration, resolve the pending scan, then reflash the new configuration.

Official references: [Espressif board installation](https://docs.espressif.com/projects/arduino-esp32/en/latest/installing.html), [NetworkClientSecure](https://github.com/espressif/arduino-esp32/tree/master/libraries/NetworkClientSecure), [MFRC522](https://github.com/miguelbalboa/rfid), [hd44780](https://github.com/duinoWitchery/hd44780).
