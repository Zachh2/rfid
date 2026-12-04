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

## Upload

Deploy website 3.1.0 first. Install esp32 by Espressif Systems 4.0.0, MFRC522 1.4.12, hd44780 by Bill Perry 1.3.2, and ArduinoJson 7.4.3 in Arduino IDE. LittleFS, WiFi, HTTPClient, NetworkClientSecure, SPI, Wire and Preferences come with the ESP32 core.

Open firmware/PhoneKeep/PhoneKeep.ino. Replace the old trust.h with the new one from this ZIP and keep it next to the sketch. Download config.h from teacher Settings or reuse your original private config.h. The ZIP contains placeholders only. For automatic sync, configure the 2.4 GHz Wi-Fi name/password, production SERVER_URL, and matching DEVICE_API_KEY. Empty WIFI_SSID disables network use; scans and USB sync still work.

Select ESP32 Dev Module, the correct COM port, and the existing default 4 MB partition. Leave Erase All Flash Disabled. Verify, then Upload. If connecting stalls, hold BOOT while it connects. Close Serial Monitor before browser USB sync. Serial speed is 115200. Never upload a filesystem image onto saved records.

With Wi-Fi configured, the cached roster and current status download automatically. Wait for Auto sync connected before first use of existing cards. No USB sync is required. The sketch uses only the supplied 20×4 LCD and pins listed above. No DS3231 is assumed.

## LCD and signals

Standby: Please surrender / your phone and / goodluck to your / study!

A saved tap displays name (or UID), SURRENDER / UNSURRENDER, Saved / syncing... or Saved / Wi-Fi off, and time / Time not set. Only a confirmed upload changes the line to Synced to website. It stays for 8 seconds, and the next different student can replace it immediately. Green indicates saved Surrender, red indicates saved Unsurrender; an error also lights red with an explanatory LCD message. LEDs last 2 seconds. Short success beep: 70 ms. Rejected tap beep: 180 ms. A held card does not repeatedly beep or toggle; the same card has a 10-second cooldown.

Records are verified and committed to flash before success is displayed. Wi-Fi work runs in another task. The device does not require a website response before accepting the next student's card. If storage is full or fails, no new handover is accepted; export data and inspect the device rather than erasing flash.

Offline mode remembers its last downloaded teacher mode and archive flags. Download a changed mode before relying on it. Names are limited to the LCD's 20 characters and printable display characters; full names remain on the website.

If the display says Old scan pending, let the previous v2 request finish over its configured Wi-Fi. If it says Old reader mismatch, restore the old server/device configuration first. That pending request is deliberately preserved.

No firmware comments were added. The slashes inside https:// are part of the URL.

References: [Espressif installation](https://docs.espressif.com/projects/arduino-esp32/en/latest/installing.html), [LittleFS implementation](https://github.com/espressif/arduino-esp32/tree/master/libraries/LittleFS), [Google Trust Services roots](https://pki.goog/repository/), [ISRG Root X1](https://letsencrypt.org/certs/isrgrootx1.pem), [MFRC522](https://github.com/miguelbalboa/rfid), [hd44780](https://github.com/duinoWitchery/hd44780).
