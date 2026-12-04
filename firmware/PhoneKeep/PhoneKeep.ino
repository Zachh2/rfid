#include <WiFi.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <SPI.h>
#include <Wire.h>
#include <MFRC522.h>
#include <hd44780.h>
#include <hd44780ioClass/hd44780_I2Cexp.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <LittleFS.h>
#include <esp_timer.h>
#include <sys/time.h>
#include "trust.h"
#if __has_include("config.h")
#include "config.h"
#else
#include "config.example.h"
#endif

constexpr uint32_t MAGIC=0x504b4f33;
constexpr size_t MAX_CARDS=512;
constexpr uint32_t HOLD_MS=8000, COOLDOWN_MS=10000;
struct __attribute__((packed)) Frame {
  uint32_t magic; uint16_t version,bytes; uint32_t sequence,boot;
  uint64_t uptime,timestamp; uint8_t length,uid[10],state,previous,reserved[15]; uint32_t crc;
};
static_assert(sizeof(Frame)==64,"Record layout");
struct Card {
  char uid[21]={0},name[21]={0}; uint8_t state=2; bool active=true;
  uint32_t lastSequence=0,snapshot=0; uint64_t lastTap=0;
};
struct Job { uint8_t type; uint32_t base,after; char payload[1800]; };
struct Reply { uint8_t type; int status; uint32_t base; char payload[6000]; };
Card cards[MAX_CARDS]; size_t cardCount=0;
MFRC522 rfid(5,4); hd44780_I2Cexp lcd; Preferences prefs;
QueueHandle_t jobs,replies; Job job; Reply reply;
String legacyPayload,legacyUID,legacyID; bool legacyPending=false;
String instanceId,deviceId,serverUrl,mode="toggle",heldUid,serialLine;
String lastLines[4];
uint32_t lastSequence=0,ackSequence=0,bootId=0,rosterAfter=0,displaySequence=0;
bool rosterReady=false;bool wifiConnected=false; uint64_t nextStatus=0,nextDiagnostic=0; uint32_t retryDelay=1000;
uint64_t displayUntil=0,ledUntil=0,beepUntil=0,nextPoll=0,absentSince=0,nextNetwork=0,nextRoster=0;
bool lcdOK=false,storeOK=false,readerOK=false,bootGuard=true,netBusy=false,networkEnabled=false,profileDirty=false;
Frame block[64];

uint64_t uptimeMs(){return esp_timer_get_time()/1000ULL;}
uint32_t checksum(const uint8_t *p,size_t size){uint32_t c=0xffffffff;for(size_t i=0;i<size;i++){c^=p[i];for(int j=0;j<8;j++)c=(c>>1)^((c&1)?0xedb88320:0);}return c^0xffffffff;}
bool validFrame(const Frame &f){return f.magic==MAGIC&&f.version==1&&f.bytes==64&&f.sequence&&f.boot&&(f.length==4||f.length==7||f.length==10)&&(f.state==1||f.state==2)&&f.previous==3-f.state&&f.crc==checksum((const uint8_t*)&f,60);}
String uidText(const uint8_t *bytes,uint8_t len){String s;for(uint8_t i=0;i<len;i++){if(bytes[i]<16)s+='0';s+=String(bytes[i],HEX);}s.toUpperCase();return s;}
Card *cardFor(const String &uid,bool create){for(size_t i=0;i<cardCount;i++)if(uid==cards[i].uid)return &cards[i];if(!create||cardCount>=MAX_CARDS)return nullptr;Card *c=&cards[cardCount++];uid.toCharArray(c->uid,21);return c;}
void lcdLines(String a,String b,String c="",String d="",uint32_t hold=0){
  String lines[4]={a,b,c,d};
  for(int row=0;row<4;row++){lines[row]=lines[row].substring(0,20);if(lastLines[row]!=lines[row]){lastLines[row]=lines[row];if(lcdOK){lcd.setCursor(0,row);lcd.print(lines[row]);for(size_t n=lines[row].length();n<20;n++)lcd.print(' ');}}}
  displayUntil=hold?uptimeMs()+hold:0;
}
void standby(){displaySequence=0;lcdLines("Please surrender","your phone and","goodluck to your","study!");}
void signalResult(bool success,uint8_t state){digitalWrite(25,success&&state==1);digitalWrite(26,!success||state==2);ledUntil=uptimeMs()+2000;digitalWrite(27,BUZZER_ACTIVE_HIGH?HIGH:LOW);beepUntil=uptimeMs()+(success?70:180);}
void serialJSON(JsonDocument &d){Serial.print("PK:");serializeJson(d,Serial);Serial.println();}
void storageError(String detail){storeOK=false;lcdLines("Storage needs help",detail,"Save unconfirmed","Export via USB");signalResult(false,0);}
String pathFor(uint32_t seq){char p[40];snprintf(p,sizeof(p),"/events/%08lu.bin",(unsigned long)((seq-1)/64));return String(p);}
size_t readBlock(const String &path,Frame *out){File f=LittleFS.open(path,"r");if(!f)return 0;size_t n=f.size();if(!n||n>4096||n%64){f.close();return 0;}bool ok=f.read((uint8_t*)out,n)==n;f.close();if(!ok)return 0;for(size_t i=0;i<n/64;i++)if(!validFrame(out[i])||(i&&out[i].sequence!=out[i-1].sequence+1))return 0;return n/64;}
bool getFrame(uint32_t seq,Frame &out){if(!seq||seq>lastSequence)return false;File f=LittleFS.open(pathFor(seq),"r");if(!f||!f.seek(((seq-1)%64)*64)){f.close();return false;}bool ok=f.read((uint8_t*)&out,64)==64;f.close();return ok&&validFrame(out)&&out.sequence==seq;}
String frameHex(const Frame &f){String s;s.reserve(128);const uint8_t *p=(const uint8_t*)&f;for(int i=0;i<64;i++){if(p[i]<16)s+='0';s+=String(p[i],HEX);}return s;}
String outboxPath(uint32_t seq){char path[40];snprintf(path,sizeof(path),"/outbox/%08lu.json",(unsigned long)((seq-1)/64));return String(path);}
bool writeOutbox(uint32_t seq){
  uint32_t first=((seq-1)/64)*64+1;size_t n=readBlock(pathFor(seq),block);if(!n)return false;
  JsonDocument d;d["format"]="phonekeep-offline-v1";d["instance_id"]=instanceId;d["device_id"]=deviceId;
  JsonArray frames=d["frames"].to<JsonArray>();
  for(size_t i=0;i<n;i++)if(block[i].sequence>ackSequence)frames.add(frameHex(block[i]));
  String path=outboxPath(first);if(frames.size()==0)return !LittleFS.exists(path)||LittleFS.remove(path);
  File f=LittleFS.open("/outbox.tmp","w");if(!f)return false;size_t expected=measureJson(d),written=serializeJson(d,f);f.flush();f.close();if(written!=expected)return false;
  f=LittleFS.open("/outbox.tmp","r");JsonDocument check;bool ok=f&&!deserializeJson(check,f)&&measureJson(check)==expected;f.close();
  return ok&&LittleFS.rename("/outbox.tmp",path);
}
bool rebuildOutbox(){
  if(!LittleFS.exists("/outbox")&&!LittleFS.mkdir("/outbox"))return false;
  File dir=LittleFS.open("/outbox");File file=dir.openNextFile();
  while(file){String path=file.path();file.close();uint32_t first=strtoul(path.substring(path.lastIndexOf('/')+1).c_str(),nullptr,10)*64+1;
    if(min(first+63,lastSequence)<=ackSequence)LittleFS.remove(path);file=dir.openNextFile();}
  dir.close();
  for(uint32_t seq=ackSequence+1;seq<=lastSequence;seq=((seq-1)/64+1)*64+1){if(!writeOutbox(seq))return false;yield();}
  return true;
}
bool readOutboxBatch(JsonArray frames,uint32_t &end){
  uint32_t first=ackSequence+1;end=min(lastSequence,min(ackSequence+10,((first-1)/64+1)*64));
  File f=LittleFS.open(outboxPath(first),"r");JsonDocument d;bool ok=f&&!deserializeJson(d,f);f.close();if(!ok)return false;
  JsonArray saved=d["frames"].as<JsonArray>();
  for(uint32_t n=first;n<=end;n++){Frame record;if(!getFrame(n,record))return false;String hex=frameHex(record);bool found=false;for(JsonVariant v:saved)if(v.as<String>()==hex){found=true;break;}if(!found)return false;frames.add(hex);}
  return true;
}
bool acknowledge(uint32_t ack){
  if(ack<ackSequence||ack>lastSequence)return false;
  uint32_t old=ackSequence;if(prefs.putUInt("ack",ack)!=4)return false;ackSequence=ack;
  for(uint32_t seq=old+1;seq<=ack;seq=((seq-1)/64+1)*64+1){if(min(((seq-1)/64+1)*64,lastSequence)<=ack)LittleFS.remove(outboxPath(seq));}
  return true;
}
void updateSyncLine(){
  if(!displaySequence||!displayUntil||uptimeMs()>=displayUntil)return;
  String line=ackSequence>=displaySequence?"Synced to website":WiFi.status()==WL_CONNECTED?"Saved / syncing...":"Saved / Wi-Fi off";
  if(lastLines[2]!=line){lastLines[2]=line;if(lcdOK){lcd.setCursor(0,2);lcd.print(line);for(size_t i=line.length();i<20;i++)lcd.print(' ');}}
}
bool saveProfiles(){
  JsonDocument d;d["mode"]=mode;d["roster_ready"]=rosterReady;JsonArray rows=d["cards"].to<JsonArray>();
  for(size_t i=0;i<cardCount;i++){Card &c=cards[i];if(!c.name[0]&&!c.snapshot)continue;JsonObject r=rows.add<JsonObject>();r["uid"]=c.uid;r["name"]=c.name;r["active"]=c.active;r["state"]=c.state;r["snapshot"]=c.snapshot;}
  File f=LittleFS.open("/profiles.tmp","w");if(!f)return false;size_t expected=measureJson(d),written=serializeJson(d,f);f.flush();f.close();if(written!=expected)return false;
  f=LittleFS.open("/profiles.tmp","r");JsonDocument check;bool ok=f&&!deserializeJson(check,f);f.close();if(!ok)return false;
  if(!LittleFS.rename("/profiles.tmp","/profiles.json"))return false;profileDirty=false;return true;
}
bool loadProfiles(){
  if(!LittleFS.exists("/profiles.json"))return true;
  File f=LittleFS.open("/profiles.json","r");JsonDocument d;bool ok=f&&!deserializeJson(d,f);f.close();if(!ok)return false;
  mode=d["mode"]|"toggle";rosterReady=d["roster_ready"]|true;
  for(JsonObject r:d["cards"].as<JsonArray>()){String uid=r["uid"]|"";Card *c=cardFor(uid,true);if(!c)return false;strlcpy(c->name,r["name"]|"",21);c->active=r["active"]|true;c->state=r["state"]|2;c->snapshot=r["snapshot"]|0;}
  return true;
}
bool restoreJournal(){
  if(!prefs.begin("pk-offline",false))return false;
  uint8_t initialized=prefs.getUChar("fs",0);
  if(!LittleFS.begin(false)){
    if(initialized)return false;
    if(prefs.putUChar("fs",1)!=1||!LittleFS.format()||!LittleFS.begin(false))return false;
  }
  if(prefs.putUChar("fs",2)!=1)return false;
  instanceId=prefs.getString("instance","");
  if(instanceId.isEmpty()){char id[17];snprintf(id,sizeof(id),"%08lx%08lx",(unsigned long)esp_random(),(unsigned long)esp_random());instanceId=id;if(prefs.putString("instance",instanceId)!=16)return false;}
  bootId=prefs.getUInt("boot",0)+1;if(!bootId||prefs.putUInt("boot",bootId)!=4)return false;
  ackSequence=prefs.getUInt("ack",0);
  if(!LittleFS.exists("/events")&&!LittleFS.mkdir("/events"))return false;
  if(LittleFS.exists("/pending.tmp")){
    size_t n=readBlock("/pending.tmp",block);
    if(n&&((block[0].sequence-1)%64==0)){
      String target=pathFor(block[0].sequence);Frame old[64];size_t oldCount=LittleFS.exists(target)?readBlock(target,old):0;
      if(LittleFS.exists(target)&&!oldCount)return false;
      if(oldCount+1!=n||memcmp(old,block,oldCount*64)!=0)return false;
      if(!LittleFS.rename("/pending.tmp",target))return false;
    }else if(!LittleFS.remove("/pending.tmp"))return false;
  }
  if(!loadProfiles())return false;
  File dir=LittleFS.open("/events");File f=dir.openNextFile();uint32_t maximum=0;size_t fileCount=0;
  while(f){String path=f.path();f.close();size_t n=readBlock(path,block);if(!n||(block[0].sequence-1)%64||path!=pathFor(block[0].sequence))return false;maximum=max(maximum,block[n-1].sequence);fileCount++;f=dir.openNextFile();}
  dir.close();if(fileCount!=(maximum+63)/64)return false;
  for(uint32_t first=1;first<=maximum;first+=64){size_t n=readBlock(pathFor(first),block);if(!n||block[0].sequence!=first||n!=min((uint32_t)64,maximum-first+1))return false;
    for(size_t j=0;j<n;j++){Frame &e=block[j];Card *c=cardFor(uidText(e.uid,e.length),true);if(!c)return false;if(e.sequence>c->snapshot)c->state=e.state;c->lastSequence=e.sequence;}
    yield();
  }
  lastSequence=maximum;if(ackSequence>lastSequence)return false;
  for(size_t i=0;i<cardCount;i++)if(cards[i].snapshot>lastSequence)return false;
  return rebuildOutbox();
}
bool appendFrame(Frame &f){
  if(LittleFS.totalBytes()-LittleFS.usedBytes()<16384)return false;
  uint32_t index=(f.sequence-1)%64;size_t n=0;String target=pathFor(f.sequence);
  if(index){n=readBlock(target,block);if(n!=index||block[n-1].sequence+1!=f.sequence)return false;}
  else if(LittleFS.exists(target))return false;
  block[n]=f;File temp=LittleFS.open("/pending.tmp","w");if(!temp)return false;
  size_t written=temp.write((const uint8_t*)block,(n+1)*64);temp.flush();temp.close();if(written!=(n+1)*64)return false;
  size_t verified=readBlock("/pending.tmp",block);if(verified!=n+1||memcmp(&block[n],&f,64))return false;
  if(!LittleFS.rename("/pending.tmp",target))return false;lastSequence=f.sequence;return true;
}
void acceptCard(const String &uid,const uint8_t *bytes,uint8_t len){
  if(!storeOK){storageError("Not ready");return;}
  if(legacyPending){lcdLines("Old scan pending","Connect Wi-Fi once","Finishing v2 request","New scan NOT saved",HOLD_MS);signalResult(false,0);return;}
  Card *c=cardFor(uid,true);if(!c){lcdLines("Card limit reached","512 cards maximum","Export / see teacher","Scan NOT saved",HOLD_MS);signalResult(false,0);return;}
  if(c->lastTap&&uptimeMs()-c->lastTap<COOLDOWN_MS){lcdLines(c->name[0]?c->name:uid,"Already recorded","Remove card / wait","Status unchanged",HOLD_MS);signalResult(false,0);return;}
  if(networkEnabled&&WiFi.status()==WL_CONNECTED&&!rosterReady&&!c->lastSequence){lcdLines("Loading student list","Automatic setup...","Tap again shortly","No scan saved yet",4000);signalResult(false,0);return;}
  uint8_t target=3-c->state;
  if(!c->active||mode=="paused"||(mode=="surrender"&&target!=1)||(mode=="unsurrender"&&target!=2)){lcdLines(c->name[0]?c->name:uid,"Action not allowed","See teacher","Status unchanged",HOLD_MS);signalResult(false,0);return;}
  Frame e={};e.magic=MAGIC;e.version=1;e.bytes=64;e.sequence=lastSequence+1;e.boot=bootId;e.uptime=uptimeMs();
  time_t t=time(nullptr);e.timestamp=t>=1577836800?(uint64_t)t*1000:0;e.length=len;memcpy(e.uid,bytes,len);e.state=target;e.previous=c->state;e.crc=checksum((const uint8_t*)&e,60);
  if(!e.sequence||!appendFrame(e)||!writeOutbox(e.sequence)){storageError("Full or write error");return;}
  nextNetwork=0;displaySequence=e.sequence;
  c->state=target;c->lastSequence=e.sequence;c->lastTap=uptimeMs();
  String date="Time not set";if(e.timestamp){struct tm ph;localtime_r(&t,&ph);char out[21];strftime(out,sizeof(out),"%m/%d %I:%M:%S %p",&ph);date=out;}
  lcdLines(c->name[0]?c->name:uid,target==1?"SURRENDER":"UNSURRENDER","Saved on device",date,HOLD_MS);signalResult(true,target);
  JsonDocument d;d["type"]="scan";d["sequence"]=e.sequence;d["uid"]=uid;d["state"]=target==1?"surrender":"unsurrender";serialJSON(d);
}
void pollCard(){
  if(!readerOK||uptimeMs()<nextPoll)return;nextPoll=uptimeMs()+30;
  byte atqa[2],size=2;MFRC522::StatusCode status=rfid.PICC_WakeupA(atqa,&size);
  bool present=status==MFRC522::STATUS_OK||status==MFRC522::STATUS_COLLISION;
  if(!present){if(!absentSince)absentSince=uptimeMs();if(uptimeMs()-absentSince>=120){heldUid="";bootGuard=false;}return;}
  absentSince=0;
  if(!rfid.PICC_ReadCardSerial())return;
  String uid=uidText(rfid.uid.uidByte,rfid.uid.size);
  if(bootGuard){if(heldUid!=uid){heldUid=uid;lcdLines("Remove card first","Then tap to record","Power restored","Previous state kept",HOLD_MS);}}
  else if(uid!=heldUid){heldUid=uid;acceptCard(uid,rfid.uid.uidByte,rfid.uid.size);}
  rfid.PICC_HaltA();rfid.PCD_StopCrypto1();
}
void networkWorker(void*){
  Job task;Reply result;uint64_t lastAttempt=0;bool started=false,hadWiFi=false;uint64_t clockAttempt=0;
  for(;;){
    if(WiFi.status()!=WL_CONNECTED&&(!started||uptimeMs()-lastAttempt>10000)){started=true;lastAttempt=uptimeMs();WiFi.disconnect();WiFi.begin(WIFI_SSID,WIFI_PASSWORD);}
    bool online=WiFi.status()==WL_CONNECTED;
    if(online&&(!hadWiFi||(time(nullptr)<1577836800&&uptimeMs()-clockAttempt>30000))){configTime(8*3600,0,"time.cloudflare.com","time.google.com","pool.ntp.org");clockAttempt=uptimeMs();}
    hadWiFi=online;
    if(xQueueReceive(jobs,&task,pdMS_TO_TICKS(100))!=pdTRUE)continue;
    memset(&result,0,sizeof(result));result.type=task.type;result.base=task.base;result.status=-1;
    if(WiFi.status()==WL_CONNECTED&&time(nullptr)>=1577836800){
      NetworkClientSecure client;client.setCACert(ROOT_CA);client.setHandshakeTimeout(6);
      HTTPClient http;http.setConnectTimeout(5000);http.setTimeout(8000);http.setReuse(false);
      String url=serverUrl+(task.type==4?"/api/device/status":task.type==3?"/api/device/scan":task.type==1?"/api/device/offline-sync":"/api/device/roster?after="+String(task.after)+"&device_id="+deviceId);
      if(http.begin(client,url)){http.addHeader("X-Device-Key",DEVICE_API_KEY);http.addHeader("Content-Type","application/json");result.status=task.type!=2?http.POST((uint8_t*)task.payload,strlen(task.payload)):http.GET();
        if(result.status==200){String body=http.getString();if(body.length()<sizeof(result.payload))body.toCharArray(result.payload,sizeof(result.payload));else result.status=-2;}http.end();}
    }
    xQueueSend(replies,&result,portMAX_DELAY);
  }
}
bool validUid(const String &uid){if(uid.length()!=8&&uid.length()!=14&&uid.length()!=20)return false;for(char c:uid)if(!((c>='0'&&c<='9')||(c>='A'&&c<='F')))return false;return true;}
bool applyProfile(JsonObject r,uint32_t base){
  String uid=r["uid"]|"";if(!validUid(uid))return false;Card *c=cardFor(uid,true);if(!c)return false;
  String name=r["name"]|"";for(size_t i=0;i<name.length();i++)if((uint8_t)name[i]<32||(uint8_t)name[i]>126)name[i]='?';
  if(name.length()>20)name=name.substring(0,20);
  if(name!=c->name||c->active!=(bool)(r["active"]|true)){name.toCharArray(c->name,21);c->active=r["active"]|true;profileDirty=true;}
  if(c->lastSequence<=base){uint8_t st=String(r["state"]|"unsurrender")=="surrender"?1:2;if(c->state!=st||c->snapshot!=base){c->state=st;c->snapshot=base;profileDirty=true;}}
  return true;
}
void processNetwork(){
  if(!networkEnabled||!storeOK)return;
  if(xQueueReceive(replies,&reply,0)==pdTRUE){
    netBusy=false;nextNetwork=uptimeMs()+retryDelay;retryDelay=min((uint32_t)15000,retryDelay*2);
    JsonDocument d;bool ok=reply.status==200&&!deserializeJson(d,reply.payload)&&d["ok"].as<bool>();
    if(reply.type==3&&reply.status==200&&String(d["uid"]|"")==legacyUID&&String(d["request_id"]|"")==legacyID&&d["outcome"].is<const char*>()){
      Card *c=cardFor(legacyUID,true);
      if(c){if(!c->lastSequence){if(d["state"].is<const char*>())c->state=String(d["state"].as<const char*>())=="surrender"?1:2;strlcpy(c->name,d["student_name"]|legacyUID.c_str(),21);c->snapshot=lastSequence;}
        if(saveProfiles()){Preferences old;if(old.begin("pk-cloud",false)){bool removed=old.remove("pending");old.end();if(removed){legacyPending=false;legacyPayload="";nextNetwork=uptimeMs()+200;}}}}
    }
    else if(ok&&reply.type==1){uint32_t ack=d["last_sequence"]|0;if(String(d["instance_id"]|"")==instanceId&&ack>=ackSequence&&ack<=lastSequence&&ack>=reply.base){if(acknowledge(ack)){nextNetwork=uptimeMs()+50;nextRoster=0;retryDelay=1000;}else storageError("Sync marker error");}}
    else if(ok&&reply.type==2&&d["protocol"].as<int>()==1&&d["students"].is<JsonArray>()){
      String newMode=d["mode"]|"toggle";if((newMode=="toggle"||newMode=="surrender"||newMode=="unsurrender"||newMode=="paused")&&newMode!=mode){mode=newMode;profileDirty=true;}
      for(JsonObject r:d["students"].as<JsonArray>())if(!applyProfile(r,reply.base)){lcdLines("Roster limit/error","Check teacher site","Existing scans safe","",HOLD_MS);}
      bool more=d["more"]|false;if(!more&&!rosterReady){rosterReady=true;profileDirty=true;}
      if((profileDirty||!rosterReady)&&!saveProfiles()){storageError("Name cache error");return;}
      rosterAfter=more?(d["after"]|0):0;nextRoster=more?0:uptimeMs()+15000;nextNetwork=uptimeMs()+50;retryDelay=1000;
    }
    if(ok&&reply.type==4){nextStatus=uptimeMs()+10000;nextNetwork=uptimeMs();retryDelay=1000;}
    updateSyncLine();
    JsonDocument out;out["type"]="sync";out["http"]=reply.status;out["ack"]=ackSequence;out["pending"]=lastSequence-ackSequence;serialJSON(out);
  }
  bool connected=WiFi.status()==WL_CONNECTED;
  if(connected&&!wifiConnected){nextNetwork=0;nextStatus=0;nextRoster=0;retryDelay=1000;}
  wifiConnected=connected;updateSyncLine();
  if(uptimeMs()>nextDiagnostic){nextDiagnostic=uptimeMs()+10000;JsonDocument info;info["type"]="network";info["wifi"]=connected;info["clock_ready"]=time(nullptr)>=1577836800;info["pending"]=lastSequence-ackSequence;serialJSON(info);}
  if(netBusy||uptimeMs()<nextNetwork||WiFi.status()!=WL_CONNECTED||time(nullptr)<1577836800)return;
  memset(&job,0,sizeof(job));job.base=lastSequence;
  if(legacyPending){job.type=3;legacyPayload.toCharArray(job.payload,sizeof(job.payload));}
  else if(!rosterReady&&ackSequence==lastSequence){job.type=2;job.after=rosterAfter;}
  else if(uptimeMs()>=nextStatus){job.type=4;JsonDocument d;d["device_id"]=deviceId;d["last_sequence"]=lastSequence;d["acked_sequence"]=ackSequence;d["firmware"]="3.1.0";serializeJson(d,job.payload,sizeof(job.payload));nextStatus=uptimeMs()+10000;}
  else if(ackSequence<lastSequence){job.type=1;JsonDocument d;d["instance_id"]=instanceId;d["device_id"]=deviceId;d["last_sequence"]=lastSequence;JsonArray a=d["frames"].to<JsonArray>();
    uint32_t end=0;if(!readOutboxBatch(a,end)){storageError("JSON queue error");return;}job.base=end;serializeJson(d,job.payload,sizeof(job.payload));
  }else if(uptimeMs()>=nextRoster){job.type=2;job.after=rosterAfter;}
  else return;
  if(xQueueSend(jobs,&job,0)==pdTRUE)netBusy=true;
}
void serialCommand(String command){
  JsonDocument d;d["type"]="reply";d["command"]=command;d["ok"]=true;
  if(command=="INFO"){d["format"]="phonekeep-offline-v1";d["instance_id"]=instanceId;d["device_id"]=deviceId;d["last_sequence"]=lastSequence;d["synced_sequence"]=ackSequence;d["storage_ok"]=storeOK;d["legacy_pending"]=legacyPending;d["firmware"]="3.1.0";d["wifi_enabled"]=networkEnabled;d["wifi_connected"]=WiFi.status()==WL_CONNECTED;d["clock_ready"]=time(nullptr)>=1577836800;}
  else if(command.startsWith("READ ")){uint32_t n=command.substring(5).toInt();Frame f;if(getFrame(n,f)){d["sequence"]=n;d["frame"]=frameHex(f);}else{d["ok"]=false;d["error"]="Record unavailable";}}
  else if(command.startsWith("TIME ")){int64_t seconds=strtoll(command.substring(5).c_str(),nullptr,10);if(seconds>=1577836800&&seconds<4102444800LL){struct timeval tv={(time_t)seconds,0};settimeofday(&tv,nullptr);}else d["ok"]=false;}
  else if(command.startsWith("ACK ")){uint32_t n=command.substring(4).toInt();if(!acknowledge(n))d["ok"]=false;else nextNetwork=0;}
  else if(command.startsWith("PROFILE ")&&storeOK){JsonDocument profile;if(deserializeJson(profile,command.substring(8))||!applyProfile(profile.as<JsonObject>(),ackSequence)|| (profileDirty&&!saveProfiles()))d["ok"]=false;}
  else if(command.startsWith("MODE ")&&storeOK){String next=command.substring(5);if(next=="toggle"||next=="surrender"||next=="unsurrender"||next=="paused"){mode=next;if(!saveProfiles())d["ok"]=false;}else d["ok"]=false;}
  else{d["ok"]=false;d["error"]="Unknown command";}
  serialJSON(d);
}
void pollSerial(){for(int n=0;n<80&&Serial.available();n++){char c=Serial.read();if(c=='\n'){serialLine.trim();serialCommand(serialLine);serialLine="";}else if(c!='\r'){serialLine+=c;if(serialLine.length()>512)serialLine="";}}}
void setup(){
  Serial.begin(115200);pinMode(25,OUTPUT);pinMode(26,OUTPUT);pinMode(27,OUTPUT);digitalWrite(27,BUZZER_ACTIVE_HIGH?LOW:HIGH);
  Wire.begin(21,22);Wire.setTimeOut(50);lcdOK=lcd.begin(20,4)==0;if(lcdOK)lcd.backlight();
  lcdLines("Starting reader...","Restoring saved data");
  setenv("TZ","PHT-8",1);tzset();
  deviceId=DEVICE_ID;serverUrl=SERVER_URL;while(serverUrl.endsWith("/"))serverUrl.remove(serverUrl.length()-1);
  storeOK=restoreJournal();if(!storeOK)storageError("Restore failed");
  Preferences old;if(old.begin("pk-cloud",true)){legacyPayload=old.getString("pending","");old.end();}
  if(legacyPayload.length()){legacyPending=true;JsonDocument legacy;if(!deserializeJson(legacy,legacyPayload)){legacyUID=legacy["uid"]|"";legacyID=legacy["request_id"]|"";String previousServer=legacy["server"]|"";while(previousServer.endsWith("/"))previousServer.remove(previousServer.length()-1);if(previousServer!=serverUrl||String(legacy["device"]|"")!=deviceId)storageError("Old reader mismatch");}else storageError("Old scan unreadable");}
  SPI.begin(18,19,23,5);rfid.PCD_Init();byte version=rfid.PCD_ReadRegister(MFRC522::VersionReg);readerOK=version!=0&&version!=255;
  networkEnabled=strlen(WIFI_SSID)>0&&String(WIFI_SSID)!="YOUR_WIFI_NAME"&&serverUrl.startsWith("https://")&&strlen(DEVICE_API_KEY)==64;
  if(networkEnabled){jobs=xQueueCreate(1,sizeof(Job));replies=xQueueCreate(1,sizeof(Reply));WiFi.mode(WIFI_STA);WiFi.setSleep(false);WiFi.setAutoReconnect(true);configTime(8*3600,0,"pool.ntp.org","time.google.com");if(!jobs||!replies||xTaskCreatePinnedToCore(networkWorker,"phonekeep-sync",24576,nullptr,1,nullptr,0)!=pdPASS)networkEnabled=false;}
  if(storeOK&&readerOK){standby();if(!networkEnabled)lcdLines("Wi-Fi not configured","Saved scans stay here","Set config.h Wi-Fi","Auto sync needs Wi-Fi",HOLD_MS);}else if(!readerOK)lcdLines("RFID not detected","Check RC522 wiring","3.3V power only");
  serialCommand("INFO");
}
void loop(){
  uint64_t t=uptimeMs();if(beepUntil&&t>=beepUntil){digitalWrite(27,BUZZER_ACTIVE_HIGH?LOW:HIGH);beepUntil=0;}
  if(ledUntil&&t>=ledUntil){digitalWrite(25,LOW);digitalWrite(26,LOW);ledUntil=0;}
  if(displayUntil&&t>=displayUntil&&storeOK&&readerOK)standby();
  pollCard();pollSerial();processNetwork();delay(1);
}
