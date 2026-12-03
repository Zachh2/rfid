#include <WiFi.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <time.h>
#include <SPI.h>
#include <Wire.h>
#include <MFRC522.h>
#include <hd44780.h>
#include <hd44780ioClass/hd44780_I2Cexp.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <esp_system.h>
#if __has_include("config.h")
#include "config.h"
#else
#include "config.example.h"
#endif
constexpr uint8_t SS_PIN = 5;
constexpr uint8_t RST_PIN = 4;
constexpr uint8_t SCK_PIN = 18;
constexpr uint8_t MISO_PIN = 19;
constexpr uint8_t MOSI_PIN = 23;
constexpr uint8_t LCD_SDA = 21;
constexpr uint8_t LCD_SCL = 22;
constexpr uint8_t GREEN_LED_PIN = 25;
constexpr uint8_t RED_LED_PIN = 26;
constexpr uint8_t BUZZER_PIN = 27;
constexpr unsigned long RETRY_MS = 10000;
constexpr unsigned long HEARTBEAT_MS = 30000;
constexpr unsigned long WIFI_RETRY_MS = 30000;
constexpr unsigned long CARD_POLL_MS = 120;
constexpr unsigned long CARD_RELEASE_POLLS = 4;
MFRC522 rfid(SS_PIN, RST_PIN);
hd44780_I2Cexp lcd;
Preferences prefs;
bool lcdReady = false;
bool storageReady = false;
bool readerReady = false;
bool cardHeld = false;
bool serverOnline = false;
bool wifiWasConnected = false;
bool pendingBlocked = false;
bool pendingAlerted = false;
uint8_t absentCount = 0;
String pendingUID = "";
String pendingID = "";
String lastLine1 = "";
String lastLine2 = "";
String lastLine3 = "";
String lastLine4 = "";
unsigned long lastRetry = 0;
unsigned long lastHeartbeat = 0;
unsigned long lastWiFiAttempt = 0;
unsigned long displayUntil = 0;
unsigned long lastPresence = 0;
unsigned long ledUntil = 0;
void showLines(
  String first,
  String second,
  unsigned long keepMs = 0,
  String third = "",
  String fourth = ""
) {
  if (
    first != lastLine1 ||
    second != lastLine2 ||
    third != lastLine3 ||
    fourth != lastLine4
  ) {
    Serial.println(
      first + " | " + second
    );
    if (lcdReady) {
      lcd.clear();
      lcd.setCursor(0, 0);
      lcd.print(first.substring(0, LCD_COLS));
      lcd.setCursor(0, 1);
      lcd.print(second.substring(0, LCD_COLS));
      if (LCD_ROWS > 2) {
        lcd.setCursor(0, 2);
        lcd.print(third.substring(0, LCD_COLS));
      }
      if (LCD_ROWS > 3) {
        lcd.setCursor(0, 3);
        lcd.print(fourth.substring(0, LCD_COLS));
      }
    }
    lastLine1 = first;
    lastLine2 = second;
    lastLine3 = third;
    lastLine4 = fourth;
  }
  displayUntil = keepMs
    ? millis() + keepMs
    : 0;
}
void indicators(
  bool green,
  bool red,
  unsigned long duration = 3500
) {
  digitalWrite(
    GREEN_LED_PIN,
    green ? HIGH : LOW
  );
  digitalWrite(
    RED_LED_PIN,
    red ? HIGH : LOW
  );
  ledUntil = duration
    ? millis() + duration
    : 0;
}
void scanBeep() {
  digitalWrite(
    BUZZER_PIN,
    BUZZER_ACTIVE_HIGH ? HIGH : LOW
  );
  delay(80);
  digitalWrite(
    BUZZER_PIN,
    BUZZER_ACTIVE_HIGH ? LOW : HIGH
  );
}
void rejectedFlash() {
  for (uint8_t i = 0; i < 3; i++) {
    indicators(false, true, 0);
    delay(100);
    indicators(false, false, 0);
    delay(100);
  }
}
String requestID() {
  char out[33];
  snprintf(
    out,
    sizeof(out),
    "%08lx%08lx%08lx%08lx",
    (unsigned long)esp_random(),
    (unsigned long)esp_random(),
    (unsigned long)esp_random(),
    (unsigned long)esp_random()
  );
  return String(out);
}
int postJSON(
  const char *path,
  const String &body,
  String &response
) {
  response = "";
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[NET] WiFi disconnected");
    return -1;
  }
  if (time(nullptr) < 1735689600) {
    Serial.println("[NET] NTP time not synchronized");
    return -2;
  }
  String baseURL = String(SERVER_URL);
  String endpoint = String(path);
  baseURL.trim();
  while (baseURL.endsWith("/")) {
    baseURL.remove(baseURL.length() - 1);
  }
  if (!endpoint.startsWith("/")) {
    endpoint = "/" + endpoint;
  }
  String url = baseURL + endpoint;
  if (!baseURL.startsWith("https://")) {
    Serial.println("[NET] HTTPS required");
    return -2;
  }
  NetworkClientSecure client;
  client.useBuiltinCACertBundle();
  HTTPClient http;
  Serial.println();
  Serial.println("========== PHONEKEEP HTTP ==========");
  Serial.println("POST: " + url);
  Serial.print("WiFi RSSI: ");
  Serial.print(WiFi.RSSI());
  Serial.println(" dBm");
  Serial.println("Device: " + String(DEVICE_ID));
  if (!http.begin(client, url)) {
    Serial.println("[HTTP] Begin failed");
    return -3;
  }
  http.setConnectTimeout(15000);
  http.setTimeout(20000);
  http.setFollowRedirects(
    HTTPC_DISABLE_FOLLOW_REDIRECTS
  );
  const char *headers[] = {
    "Location"
  };
  http.collectHeaders(headers, 1);
  http.addHeader(
    "Content-Type",
    "application/json"
  );
  http.addHeader(
    "Accept",
    "application/json"
  );
  http.addHeader(
    "X-Device-Key",
    DEVICE_API_KEY
  );
  const int status = http.POST(body);
  Serial.printf(
    "[HTTP] Status: %d\n",
    status
  );
  if (status > 0) {
    if (http.getSize() > 4096) { http.end(); return -4; }
    response = http.getString();
    Serial.println("[HTTP] Response:");
    Serial.printf("[HTTP] Response bytes: %u\n", response.length());
    if (status >= 300 && status < 400) {
      Serial.println("[HTTP] Redirect:");
      Serial.println(
        http.header("Location")
      );
    }
  } else {
    Serial.print("[HTTP] Error: ");
    Serial.println(
      http.errorToString(status)
    );
  }
  http.end();
  Serial.println("====================================");
  return status;
}
bool clearPendingScan() {
  if (prefs.isKey("pending") && !prefs.remove("pending")) {
    storageReady = false;
    return false;
  }
  pendingUID = "";
  pendingID = "";
  pendingBlocked = false;
  pendingAlerted = false;
  lastRetry = millis();
  return true;
}

bool savePending(const String &uid) {
  JsonDocument doc;
  String id = requestID();
  doc["uid"] = uid;
  doc["request_id"] = id;
  doc["server"] = SERVER_URL;
  doc["device"] = DEVICE_ID;
  String saved;
  serializeJson(doc, saved);
  if (
    prefs.putString("pending", saved)
    != saved.length()
  ) {
    Serial.println("[STORAGE] Save failed");
    return false;
  }
  pendingUID = uid;
  pendingID = id;
  pendingBlocked = false;
  pendingAlerted = false;
  lastRetry = 0;
  Serial.println("[STORAGE] Scan saved");
  return true;
}
void sendPending() {
  if (pendingID.isEmpty() || pendingBlocked || WiFi.status() != WL_CONNECTED) return;
  showLines("Checking record", "Please wait...");
  JsonDocument request;
  request["device_id"] = DEVICE_ID;
  request["uid"] = pendingUID;
  request["request_id"] = pendingID;
  String payload, response;
  serializeJson(request, payload);
  const int status = postJSON("/api/device/scan", payload, response);
  lastRetry = millis();
  if (status != 200) {
    serverOnline = false;
    if (!pendingAlerted) { rejectedFlash(); pendingAlerted = true; }
    if (status == 400 || status == 409 || status == 413 || status == 415) {
      pendingBlocked = true;
      showLines("Scan needs review", "See teacher", 0, "Record kept safely", "Check Serial Monitor");
    } else {
      String problem = status == 401 || status == 403 ? "Check device key" :
        status >= 300 && status < 400 ? "Use production URL" : "Check server / WiFi";
      showLines("Not confirmed", problem, 0, "Keep phone pending", "Retrying same scan");
    }
    return;
  }
  JsonDocument reply;
  if (deserializeJson(reply, response) || !reply["ok"].is<bool>() ||
      !reply["outcome"].is<const char *>() || !reply["line1"].is<const char *>() ||
      !reply["line2"].is<const char *>() || reply["request_id"] != pendingID || reply["uid"] != pendingUID) {
    serverOnline = false;
    showLines("Not confirmed", "Update website 2.2", 0, "Record kept safely", "Retrying same scan");
    return;
  }
  const String outcome = reply["outcome"].as<String>();
  const bool recorded = outcome == "recorded";
  const bool registered = outcome == "registration_pending" || outcome == "enrollment";
  const bool rejected = outcome == "enrollment_busy" || outcome == "unknown" || outcome == "duplicate" || outcome == "mode_locked";
  if ((!recorded && !registered && !rejected) || reply["ok"].as<bool>() != (recorded || registered) ||
      (recorded && ((reply["state"] != "surrender" && reply["state"] != "unsurrender") ||
      !reply["event_id"].is<int>() || reply["event_id"].as<int>() <= 0 || !reply["happened_at"].is<const char *>()))) {
    showLines("Not confirmed", "Invalid server reply", 0, "Record kept safely", "Retrying same scan");
    return;
  }
  if (!clearPendingScan()) { rejectedFlash(); showLines("Storage error", "See teacher"); return; }
  serverOnline = true;
  lastHeartbeat = millis();
  Serial.println("[SCAN] Confirmed: " + outcome);
  if (recorded) {
    const bool surrendered = reply["state"] == "surrender";
    indicators(surrendered, !surrendered);
  } else if (rejected) rejectedFlash();
  else indicators(false, false, 0);
  showLines(reply["line1"].as<String>(), reply["line2"].as<String>(), 5000,
    reply["line3"] | "", reply["line4"] | "");
}

void heartbeat() {
  JsonDocument request;
  request["device_id"] = DEVICE_ID;
  String payload;
  String response;
  serializeJson(request, payload);
  Serial.println(
    "[HEARTBEAT] Checking server..."
  );
  const int status = postJSON(
    "/api/device/heartbeat",
    payload,
    response
  );
  JsonDocument reply;
  DeserializationError error =
    deserializeJson(reply, response);
  const bool accepted =
    status == 200 &&
    !error &&
    reply["ok"] == true;
  serverOnline = accepted;
  lastHeartbeat = millis();
  if (accepted) {
    Serial.println(
      "[HEARTBEAT] SERVER ONLINE"
    );
  } else {
    Serial.println(
      "[HEARTBEAT] SERVER OFFLINE"
    );
    if (status == 401 || status == 403) {
      Serial.println(
        "[HEARTBEAT] Authentication rejected"
      );
    } else if (status == 404) {
      Serial.println(
        "[HEARTBEAT] Heartbeat route not found"
      );
    } else if (status == 405) {
      Serial.println(
        "[HEARTBEAT] POST method not allowed"
      );
    } else if (status >= 500) {
      Serial.println(
        "[HEARTBEAT] Backend error"
      );
    } else if (error && status > 0) {
      Serial.println(
        "[HEARTBEAT] Invalid JSON response"
      );
      Serial.println(
        error.c_str()
      );
    }
  }
}
void connectWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.persistent(false);
  WiFi.setSleep(false);
  configTime(
    0,
    0,
    "pool.ntp.org",
    "time.google.com",
    "time.cloudflare.com"
  );
  WiFi.begin(
    WIFI_SSID,
    WIFI_PASSWORD
  );
  lastWiFiAttempt = millis();
}
void setup() {
  Serial.begin(115200);
  delay(250);
  Serial.println();
  Serial.println("====================================");
  Serial.println("       PHONEKEEP ESP32");
  Serial.println("       FIRMWARE 2.2.0");
  Serial.println("====================================");
  Serial.println(
    "Server: " + String(SERVER_URL)
  );
  Serial.println(
    "Device: " + String(DEVICE_ID)
  );
  pinMode(GREEN_LED_PIN, OUTPUT);
  pinMode(RED_LED_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(
    BUZZER_PIN,
    BUZZER_ACTIVE_HIGH ? LOW : HIGH
  );
  indicators(false, false, 0);
  Wire.begin(
    LCD_SDA,
    LCD_SCL
  );
  lcdReady =
    lcd.begin(
      LCD_COLS,
      LCD_ROWS
    ) == 0;
  if (lcdReady) {
    lcd.backlight();
  }
  showLines(
    "PhoneKeep",
    "Starting..."
  );
  storageReady = prefs.begin(
    "pk-cloud",
    false
  );
  if (storageReady) {
    String saved =
      prefs.getString("pending", "");
    if (!saved.isEmpty()) {
      JsonDocument doc;
      if (
        deserializeJson(doc, saved) ||
        !doc["uid"].is<const char *>() ||
        !doc["request_id"].is<const char *>() ||
        doc["server"] != SERVER_URL ||
        doc["device"] != DEVICE_ID
      ) {
        Serial.println(
          "[STORAGE] Invalid pending record"
        );
        storageReady = false;
      } else {
        pendingUID =
          doc["uid"].as<String>();
        pendingID =
          doc["request_id"].as<String>();
        pendingBlocked = false;
        Serial.println(
          "[STORAGE] Pending scan restored"
        );
      }
    }
  } else {
    Serial.println(
      "[STORAGE] Initialization failed"
    );
  }
  SPI.begin(
    SCK_PIN,
    MISO_PIN,
    MOSI_PIN,
    SS_PIN
  );
  rfid.PCD_Init();
  delay(50);
  const byte version =
    rfid.PCD_ReadRegister(
      MFRC522::VersionReg
    );
  readerReady =
    version != 0x00 &&
    version != 0xFF;
  Serial.printf(
    "[RFID] Version: 0x%02X\n",
    version
  );
  connectWiFi();
  showLines(
    "Connecting WiFi",
    "Please wait..."
  );
}
void loop() {
  const unsigned long tick = millis();
  if (
    ledUntil &&
    (long)(tick - ledUntil) >= 0
  ) {
    indicators(
      false,
      false,
      0
    );
  }
  if (!storageReady) {
    showLines(
      "Storage error",
      "Check device"
    );
    delay(100);
    return;
  }
  if (!readerReady) {
    showLines(
      "RFID not found",
      "Check wiring"
    );
    delay(100);
    return;
  }
  if (WiFi.status() != WL_CONNECTED) {
    if (wifiWasConnected) {
      Serial.println(
        "[WiFi] Connection lost"
      );
    }
    wifiWasConnected = false;
    serverOnline = false;
    showLines(
      "WiFi offline",
      pendingID.isEmpty()
        ? "Scan when online"
        : "Record pending"
    );
    if (
      tick - lastWiFiAttempt >= WIFI_RETRY_MS
    ) {
      WiFi.disconnect(false, false);
      WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
      lastWiFiAttempt = tick;
    }
    delay(30);
    return;
  }
  if (!wifiWasConnected) {
    wifiWasConnected = true;
    lastHeartbeat = 0;
    Serial.print(
      "[WiFi] Connected. IP: "
    );
    Serial.println(
      WiFi.localIP()
    );
    Serial.print(
      "[WiFi] RSSI: "
    );
    Serial.print(
      WiFi.RSSI()
    );
    Serial.println(" dBm");
  }
  if (time(nullptr) < 1735689600) {
    showLines(
      "Syncing time",
      "Internet needed"
    );
    delay(100);
    return;
  }
  if (!pendingID.isEmpty()) {
    if (pendingBlocked) {
      showLines(
        "Scan paused",
        "Check server/API"
      );
      delay(100);
      return;
    }
    if (
      tick - lastRetry >= RETRY_MS
    ) {
      sendPending();
    }
    delay(30);
    return;
  }
  if (
    (!displayUntil || (long)(tick - displayUntil) >= 0) &&
    (lastHeartbeat == 0 || tick - lastHeartbeat >= HEARTBEAT_MS)
  ) {
    heartbeat();
  }
  if (
    !displayUntil ||
    (long)(millis() - displayUntil) >= 0
  ) {
    if (cardHeld) {
      showLines(
        "Remove your card",
        "Before next tap"
      );
    } else if (!serverOnline) {
      showLines(
        "Server offline",
        "Check internet"
      );
    } else {
      showLines(
        "PhoneKeep ready",
        "Scan your card",
        0,
        "New cards auto-save",
        "Surrender / Return"
      );
    }
  }
  if (cardHeld) {
    if (
      tick - lastPresence < CARD_POLL_MS
    ) {
      delay(10);
      return;
    }
    lastPresence = tick;
    byte atqa[2];
    byte size = sizeof(atqa);
    MFRC522::StatusCode status =
      rfid.PICC_WakeupA(
        atqa,
        &size
      );
    if (
      status == MFRC522::STATUS_TIMEOUT
    ) {
      if (++absentCount >= CARD_RELEASE_POLLS) {
        cardHeld = false;
        absentCount = 0;
        Serial.println(
          "[RFID] Card removed"
        );
      }
    } else {
      absentCount = 0;
      if (rfid.PICC_ReadCardSerial()) {
        rfid.PICC_HaltA();
      }
    }
    delay(10);
    return;
  }
  if (
    !rfid.PICC_IsNewCardPresent() ||
    !rfid.PICC_ReadCardSerial()
  ) {
    delay(15);
    return;
  }
  String uid = "";
  for (
    byte i = 0;
    i < rfid.uid.size;
    i++
  ) {
    if (
      rfid.uid.uidByte[i] < 0x10
    ) {
      uid += '0';
    }
    uid += String(
      rfid.uid.uidByte[i],
      HEX
    );
  }
  uid.toUpperCase();
  Serial.println();
  Serial.println(
    "[RFID] Card detected"
  );
  Serial.println(
    "[RFID] UID: " + uid
  );
  indicators(false, false, 0);
  scanBeep();
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
  cardHeld = true;
  absentCount = 0;
  if (!savePending(uid)) {
    rejectedFlash();
    showLines(
      "Not recorded",
      "Storage error",
      3500
    );
    return;
  }
  sendPending();
}
