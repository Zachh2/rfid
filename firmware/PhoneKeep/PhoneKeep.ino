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

constexpr uint8_t SS_PIN = 5, RST_PIN = 4;
constexpr uint8_t SCK_PIN = 18, MISO_PIN = 19, MOSI_PIN = 23;
constexpr uint8_t LCD_SDA = 21, LCD_SCL = 22;
constexpr uint8_t GREEN_LED_PIN = 25, RED_LED_PIN = 26, BUZZER_PIN = 27;
constexpr unsigned long RETRY_MS = 3500, HEARTBEAT_MS = 30000;
MFRC522 rfid(SS_PIN, RST_PIN);
hd44780_I2Cexp lcd;
Preferences prefs;
bool lcdReady = false, storageReady = false, readerReady = false;
bool cardHeld = false, serverOnline = false;
uint8_t absentCount = 0;
String pendingUID, pendingID;
String lastLine1, lastLine2, lastLine3, lastLine4;
unsigned long lastRetry = 0, lastHeartbeat = 0, lastWiFiAttempt = 0;
unsigned long displayUntil = 0, lastPresence = 0;
unsigned long ledUntil = 0;
bool pendingAlerted = false;

void showLines(String first, String second, unsigned long keepMs = 0, String third = "", String fourth = "") {
  if (first != lastLine1 || second != lastLine2 || third != lastLine3 || fourth != lastLine4) {
    Serial.println(first + " | " + second);
    if (lcdReady) {
      lcd.clear(); lcd.setCursor(0, 0); lcd.print(first.substring(0, LCD_COLS));
      lcd.setCursor(0, 1); lcd.print(second.substring(0, LCD_COLS));
      if (LCD_ROWS > 2) { lcd.setCursor(0, 2); lcd.print(third.substring(0, LCD_COLS)); }
      if (LCD_ROWS > 3) { lcd.setCursor(0, 3); lcd.print(fourth.substring(0, LCD_COLS)); }
    }
    lastLine1 = first; lastLine2 = second;
    lastLine3 = third; lastLine4 = fourth;
  }
  displayUntil = keepMs ? millis() + keepMs : 0;
}

void indicators(bool green, bool red, unsigned long duration = 3500) {
  digitalWrite(GREEN_LED_PIN, green ? HIGH : LOW);
  digitalWrite(RED_LED_PIN, red ? HIGH : LOW);
  ledUntil = duration ? millis() + duration : 0;
}

void scanBeep() {
  digitalWrite(BUZZER_PIN, BUZZER_ACTIVE_HIGH ? HIGH : LOW);
  delay(80);
  digitalWrite(BUZZER_PIN, BUZZER_ACTIVE_HIGH ? LOW : HIGH);
}

void rejectedFlash() {
  for (uint8_t i = 0; i < 3; i++) {
    indicators(false, true, 0); delay(100);
    indicators(false, false, 0); delay(100);
  }
}

String requestID() {
  char out[33];
  snprintf(out, sizeof(out), "%08lx%08lx%08lx%08lx", (unsigned long)esp_random(),
    (unsigned long)esp_random(), (unsigned long)esp_random(), (unsigned long)esp_random());
  return String(out);
}

int postJSON(const char *path, const String &body, String &response) {
  if (WiFi.status() != WL_CONNECTED) return -1;
  if (time(nullptr) < 1735689600 || !String(SERVER_URL).startsWith("https://")) return -2;
  NetworkClientSecure client;
  client.useBuiltinCACertBundle();
  HTTPClient http;
  String url = String(SERVER_URL) + path;
  if (!http.begin(client, url)) return -1;
  http.setConnectTimeout(10000); http.setTimeout(15000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Key", DEVICE_API_KEY);
  int status = http.POST(body);
  if (status > 0) response = http.getString();
  http.end();
  return status;
}

bool savePending(const String &uid) {
  JsonDocument doc;
  String id = requestID();
  doc["uid"] = uid; doc["request_id"] = id;
  doc["server"] = SERVER_URL; doc["device"] = DEVICE_ID;
  String saved; serializeJson(doc, saved);

  if (prefs.putString("pending", saved) != saved.length()) return false;
  pendingUID = uid; pendingID = id;
  pendingAlerted = false;
  return true;
}

void sendPending() {
  if (pendingID.isEmpty() || WiFi.status() != WL_CONNECTED) return;
  lastRetry = millis();
  showLines("Checking record", "Please wait...");
  JsonDocument request;
  request["device_id"] = DEVICE_ID;
  request["uid"] = pendingUID;
  request["request_id"] = pendingID;
  String payload, response; serializeJson(request, payload);
  const int status = postJSON("/api/device/scan", payload, response);
  JsonDocument reply;
  if (status == 200 && !deserializeJson(reply, response) &&
      reply["outcome"].is<const char *>() && reply["ok"].is<bool>() &&
      reply["line1"].is<const char *>() && reply["line2"].is<const char *>()) {
    serverOnline = true;

    if (!prefs.remove("pending")) {
      rejectedFlash();
      showLines("Storage error", "See teacher", 3500); return;
    }
    pendingID = ""; pendingUID = ""; pendingAlerted = false;
    const String outcome = reply["outcome"].as<String>();
    if (outcome == "recorded") {
      const bool surrendered = reply["state"] == "surrender";
      indicators(surrendered, !surrendered);
    } else if (outcome != "enrollment") rejectedFlash();
    showLines(reply["line1"].as<String>(), reply["line2"].as<String>(), 3500,
      reply["line3"] | "", reply["line4"] | "");
    return;
  }
  serverOnline = false;
  if (!pendingAlerted) { rejectedFlash(); pendingAlerted = true; }
  if (status == 401) showLines("Wrong device key", "Check Settings", 3000);
  else if (status >= 400 && status < 500) showLines("Request rejected", "See teacher", 3000);
  else showLines("Not confirmed", "Retrying...", 3000);

}

void heartbeat() {
  lastHeartbeat = millis();
  JsonDocument request; request["device_id"] = DEVICE_ID;
  String payload, response; serializeJson(request, payload);
  const int status = postJSON("/api/device/heartbeat", payload, response);
  JsonDocument reply;
  serverOnline = status == 200 && !deserializeJson(reply, response) && reply["ok"] == true;
}

void setup() {
  Serial.begin(115200);
  pinMode(GREEN_LED_PIN, OUTPUT); pinMode(RED_LED_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, BUZZER_ACTIVE_HIGH ? LOW : HIGH);
  pinMode(BUZZER_PIN, OUTPUT);
  indicators(false, false, 0);
  Wire.begin(LCD_SDA, LCD_SCL);
  lcdReady = lcd.begin(LCD_COLS, LCD_ROWS) == 0;
  if (lcdReady) lcd.backlight();
  showLines("PhoneKeep", "Starting...");
  storageReady = prefs.begin("pk-cloud", false);
  if (storageReady) {
    String saved = prefs.getString("pending", "");
    if (!saved.isEmpty()) {
      JsonDocument doc;
      if (deserializeJson(doc, saved) || !doc["uid"].is<const char *>() || !doc["request_id"].is<const char *>() ||
          doc["server"] != SERVER_URL || doc["device"] != DEVICE_ID) {
        storageReady = false;
      } else { pendingUID = doc["uid"].as<String>(); pendingID = doc["request_id"].as<String>(); }
    }
  }
  SPI.begin(SCK_PIN, MISO_PIN, MOSI_PIN, SS_PIN);
  rfid.PCD_Init(); delay(50);
  const byte version = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  readerReady = version != 0x00 && version != 0xFF;
  Serial.printf("RC522 version: 0x%02X\n", version);
  WiFi.mode(WIFI_STA); WiFi.setAutoReconnect(true);
  configTime(0, 0, "pool.ntp.org", "time.google.com", "time.cloudflare.com");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  lastWiFiAttempt = millis();
  showLines("Connecting WiFi", "Please wait...");
}

void loop() {
  const unsigned long tick = millis();
  if (ledUntil && (long)(tick - ledUntil) >= 0) indicators(false, false, 0);
  if (!storageReady) { showLines("Storage error", "See teacher"); delay(100); return; }
  if (!readerReady) { showLines("RFID not found", "Check wiring"); delay(100); return; }
  if (WiFi.status() != WL_CONNECTED) {
    serverOnline = false;
    showLines("WiFi offline", pendingID.isEmpty() ? "Scan when online" : "Record pending");
    if (tick - lastWiFiAttempt >= 10000) { WiFi.reconnect(); lastWiFiAttempt = tick; }
    delay(30); return;
  }
  if (time(nullptr) < 1735689600) { showLines("Syncing time", "Internet needed"); delay(100); return; }
  if (!pendingID.isEmpty()) {
    if (tick - lastRetry >= RETRY_MS) sendPending();
    delay(30); return;
  }
  if (tick - lastHeartbeat >= HEARTBEAT_MS || lastHeartbeat == 0) heartbeat();
  if (!displayUntil || (long)(millis() - displayUntil) >= 0) {
    if (cardHeld) showLines("Remove your card", "Before next tap");
    else if (!serverOnline) showLines("Server offline", "Check internet");
    else showLines("PhoneKeep ready", "Scan your card", 0, "Surrender / Return", "Await confirmation");
  }
  if (cardHeld) {
    if (tick - lastPresence < 120) { delay(10); return; }
    lastPresence = tick;
    byte atqa[2]; byte size = sizeof(atqa);
    MFRC522::StatusCode status = rfid.PICC_WakeupA(atqa, &size);
    if (status == MFRC522::STATUS_TIMEOUT) {

      if (++absentCount >= 4) { cardHeld = false; absentCount = 0; }
    } else {
      absentCount = 0;
      if (rfid.PICC_ReadCardSerial()) rfid.PICC_HaltA();
    }
    delay(10); return;
  }
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) { delay(15); return; }
  String uid;
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) uid += '0';
    uid += String(rfid.uid.uidByte[i], HEX);
  }
  uid.toUpperCase();
  indicators(false, false, 0);
  scanBeep();
  Serial.println("Card UID: " + uid);
  rfid.PICC_HaltA(); rfid.PCD_StopCrypto1();
  cardHeld = true; absentCount = 0;
  if (!serverOnline) { rejectedFlash(); showLines("Not recorded", "Server offline", 3500); return; }
  if (!savePending(uid)) { rejectedFlash(); showLines("Not recorded", "Storage error", 3500); return; }
  sendPending();
}
