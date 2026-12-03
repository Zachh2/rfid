# I-deploy ang PhoneKeep sa Vercel + Supabase

One-time setup lang ito. Pagkatapos ma-deploy, website link na ang bubuksan ng teacher; hindi kailangang mag-run ng server sa teacher's PC. Kailangan ng ESP32 ng 2.4 GHz Wi-Fi na may internet. Hindi kailangang pareho ang Wi-Fi ng teacher at ESP32.

I-extract muna ang ZIP. Ang project root ay ang folder na may `package.json`, `vercel.json`, `public`, `api`, at `supabase`. Walang student records o tunay na passwords sa package. Hindi pa ito isang live hosted website hangga't hindi mo nai-connect ang sarili mong accounts.

## 1. Gumawa ng Supabase database

1. Buksan ang [Supabase dashboard](https://supabase.com/dashboard) at gumawa ng account.
2. Gumawa ng Free organization/project. Puwedeng project name: `calamba-phonekeep`. Pumili ng available region na malapit sa Pilipinas, halimbawa Singapore.
3. Gumawa ng malakas na **database password** at itago ito. Iba ito sa password ng teacher sa website. Para mas madaling ilagay sa connection URL, puwedeng gumamit ng mahabang randomly generated password na letters/numbers lang.
4. Hintaying maging ready ang project. Buksan ang **SQL Editor → New query**.
5. Buksan ang `supabase/schema.sql` gamit ang Notepad, copy lahat, paste sa SQL Editor, at click **Run**. Dapat successful. Gumagawa ito ng private `phonekeep` schema; walang public student sign-up at walang public database policy.
6. Buksan ang **Connect → Connection string → Transaction pooler**. Kopyahin ang connection string. Karaniwan itong may port **6543** at username na `postgres.PROJECT_REF`. Huwag piliin ang Direct Connection kung IPv6-only iyon.
7. Palitan ang password placeholder ng iyong database password. Kung may special characters gaya ng `@`, `:`, `#`, `/`, o `%`, kailangang URL-encoded ang password portion. Huwag i-encode ang buong URL. Huwag ilagay ang database URL sa GitHub o sa ESP32.

Halimbawa lang ng format, hindi totoong credentials:

```text
postgresql://postgres.PROJECT_REF:URL_ENCODED_PASSWORD@YOUR_POOLER_HOST:6543/postgres
```

Gumagamit ang code ng encrypted, certificate-verified database connection at `prepare: false`, na kailangan sa transaction pooler. Kasama na sa version 2.1.0 ang official Supabase CA certificate kaya hindi kailangan ng dagdag na variable para sa karaniwang hosted Supabase connection. Kung nagbago ang certificate ng project, i-download ang bago sa Supabase **Database → Settings → SSL Configuration**, at ilagay ang buong PEM text sa optional Vercel variable na `DATABASE_CA_CERT`. Nananatiling naka-enable ang certificate verification. Tingnan ang [certificate update](SUPABASE-TLS.md) at [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres).

## 2. Gumawa ng dalawang private keys

Sa extracted folder, double-click **GENERATE-KEYS.bat**. Walang kailangang Node installation para dito sa Windows. May lalabas na dalawang magkaibang random values:

- `SETUP_TOKEN` — gagamitin sa paggawa ng unang teacher account.
- `DEVICE_API_KEY` — gagamitin ng ESP32 para sa scan API.

Kopyahin at itago ang dalawang value. Huwag ipost sa screenshots, chat, GitHub, o ibigay sa students. Huwag mag-generate ng panibago tuwing mag-upload; kailangang magkapareho ang device key sa Vercel at ESP32.

## 3. Ilagay ang source sa GitHub

1. Mag-sign in sa [GitHub](https://github.com/new), gumawa ng bagong **private** repository, halimbawa `calamba-phonekeep`.
2. Piliin ang **uploading an existing file** o **Add file → Upload files**.
3. I-upload ang laman ng clean extracted project folder. Dapat nasa repository root ang `package.json` at `vercel.json`, hindi nasa loob ng dobleng folder. Huwag ZIP lang ang i-upload.
4. Kasama dapat ang `public/`, `api/`, `lib/`, `scripts/`, `supabase/`, `server.mjs`, `package.json`, `package-lock.json`, at `vercel.json`. Puwede ring isama ang documentation, tests at firmware template.
5. Huwag isama ang `node_modules`, `.env`, tunay na `config.h`, anumang `.sqlite`, database backup, o student export. May `.gitignore` na para sa Git workflow; sa manual browser upload, ikaw ang pipili ng files.
6. Click **Commit changes**.

## 4. I-import sa Vercel

1. Mag-sign in sa [Vercel](https://vercel.com/new) gamit ang GitHub, pagkatapos **Add New → Project**.
2. Piliin ang `calamba-phonekeep` repository. Kung wala sa listahan, bigyan ang Vercel GitHub integration ng access sa repository na iyon.
3. **Framework Preset: Other**. Root Directory: folder kung saan naroon ang `package.json`. Gamitin ang Node.js **24.x**. Naka-configure na sa `vercel.json` ang build at output:

   - Build command: `npm run build`
   - Output directory: `public`
   - Install command: default `npm install` / lockfile-aware installation

4. Bago mag-Deploy, idagdag sa **Environment Variables**, para sa **Production**, ang mga sumusunod:

| Variable | Ilalagay |
|---|---|
| `DATABASE_URL` | Supabase Transaction pooler URL mula sa step 1, kasama ang tamang database password |
| `SETUP_TOKEN` | Unang 64-character random key mula sa generator |
| `DEVICE_API_KEY` | Pangalawang 64-character random key mula sa generator |
| `DATABASE_CA_CERT` | Optional: PEM certificate kung kailangan ng Supabase connection |

5. Click **Deploy**. Hintaying maging **Ready**. Hindi kailangang i-run ang `npm start` sa Vercel.
6. Kopyahin ang stable **Production domain**, halimbawa `https://calamba-phonekeep.vercel.app`. Gamitin ang domain ng project, hindi ang nagbabagong preview deployment URL.
7. Sa **Settings → Environment Variables**, magdagdag ng `APP_ORIGIN` = eksaktong production URL, walang trailing slash, at **Redeploy** para mag-apply. Kapag wala pa ang variable, gumagamit muna ang app ng kasalukuyang HTTPS host.
8. Sa deployment protection settings, tiyaking naa-access ng ESP32 ang **production** domain nang walang Vercel-account login/challenge. Panatilihing protected ang preview deployments. App-level teacher login at device key pa rin ang required sa PhoneKeep API.

Ang `DATABASE_URL`, `SETUP_TOKEN`, at `DEVICE_API_KEY` ay server environment variables. Walang `NEXT_PUBLIC_` o `VITE_` prefix. Hindi kailangan ng Supabase anon key, publishable key, service-role key, o Supabase Auth setup para sa implementation na ito.

## 5. Gumawa ng teacher account

1. Buksan ang production website. Dapat makita ang Calamba Institute logo at first-time setup form.
2. Ilagay ang `SETUP_TOKEN` sa **Setup key**, pangalan ng teacher, username, at password na may hindi bababa sa 10 characters. I-confirm ang password at submit.
3. Pagkatapos nito, teacher sign-in na ang lalabas. Hindi na puwedeng gumawa ng pangalawang account sa public setup endpoint.
4. Sa Settings, piliin ang scanner mode. Auto toggle ang default. Para teacher-controlled ang release, gamitin ang **Surrender only** habang may klase, pagkatapos **Return only** sa dismissal.
5. Gamitin ang **Add student** para sa pangalan, student ID, section, card UID, phone description at storage slot. Puwedeng **Scan card** para kunin ang UID pagkatapos ma-upload ang ESP32 firmware. Sa registration mode, walang handover na nire-record.

Teacher username/password ang gamit sa PhoneKeep; hindi ito ang Vercel login o Supabase login.

## 6. I-upload ang ESP32 code

Sundin ang [HARDWARE.md](HARDWARE.md). Ang tamang sketch ay `firmware/PhoneKeep/PhoneKeep.ino` sa **cloud package na ito**. Gumagamit ito ng RC522 RST sa GPIO 4, 20×4 LCD, green GPIO 25, red GPIO 26, at buzzer GPIO 27.

Sa website → Settings → **Download config.h**. Ilagay ang file katabi ng `.ino`, palitan ang Wi-Fi name/password, pagkatapos Verify at Upload sa Arduino IDE. Huwag i-upload sa GitHub ang config na may tunay na keys/passwords.

## 7. Subukan ang buong system

1. Hintayin ang “PhoneKeep ready”. Dapat online ang reader sa dashboard sa loob ng humigit-kumulang 30 seconds.
2. Mag-register ng isang test student at card. Tapusin/isara ang registration mode.
3. I-set sa Auto toggle. I-tap ang card: beep, pagkatapos **Surrender** sa LCD at green LED kapag saved. Lalabas ang **Already surrendered** sa website sa susunod na refresh, hanggang 10 seconds.
4. Alisin ang card. Maghintay ng higit sa 10 seconds. I-tap ulit: beep, pagkatapos **Unsurrender** sa LCD at red LED kapag saved.
5. Buksan ang History: dapat may dalawang magkahiwalay na timestamp, pangalan at section.
6. Subukang i-hold ang card: dapat walang tuloy-tuloy na toggle. Subukang unknown card: red blink at Unknown student, walang handover.
7. I-close ang browser at patayin ang teacher's PC kung hiwalay ang power ng ESP32. Dapat gumana pa rin ang ESP32 habang may internet. Buksan muli ang website at tingnan ang history.
8. Kapag internet/server unavailable, walang dapat lumabas na success light habang hindi pa confirmed. Kapag may pending request, ibabalik ang original result sa retry at hindi dapat madoble ang history.

## Backup, old local data, and account recovery

Sa Settings, puwedeng i-download ang JSON records export at CSV history. Ang JSON ay student/history/audit records lamang; walang teacher password hash, sessions o device key. Para sa full database recovery, gumawa rin ng PostgreSQL backup gamit ang Supabase-supported database backup/CLI workflow. Ang Free plan ay walang automatic downloadable backups na maaasahan para sa iyong sariling recovery procedure. [Supabase database backups](https://supabase.com/docs/guides/platform/backups)

Nananatili sa lumang localhost folder ang dati mong local database. Hindi ito awtomatikong ipinapadala sa cloud. Para ilipat ang existing records, gamitin ang `scripts/import-records.mjs` na ipinaliwanag sa [MIGRATION.md](MIGRATION.md). Mag-backup muna at itigil ang scanning habang lumilipat.

Kung nakalimutan ang teacher password, ang database owner lang ang dapat gumamit ng recovery procedure sa [MIGRATION.md](MIGRATION.md). Walang public password-reset endpoint o email service na kailangang i-setup.

## Kapag may error

| Nakikita | Gagawin |
|---|---|
| Cloud setup is incomplete | Check ang environment variable names/values; run schema.sql; redeploy after changing variables |
| Server unavailable | Check kung paused ang Supabase, tama ang transaction-pooler URL/password, at reachable ang DB; tingnan ang Vercel Function logs |
| SELF_SIGNED_CERT_IN_CHAIN / DATABASE_TLS_UNTRUSTED | I-deploy ang version 2.1.0 na may official Supabase CA; tingnan ang SUPABASE-TLS.md |
| CONFIG_DATABASE_CA_CERT | Alisin ang maling optional certificate value para gamitin ang bundled Supabase CA, saka redeploy |
| DATABASE_AUTH_FAILED | Itama ang database password at pooler username sa DATABASE_URL, saka redeploy |
| DATABASE_SCHEMA_MISSING | I-run ang buong supabase/schema.sql sa parehong project ng DATABASE_URL |
| Incorrect username/password | Teacher account credentials ang gamitin, hindi Supabase/Vercel login |
| Too many attempts | Maghintay ng 15 minutes; persistent ang login throttle |
| Cross-origin request blocked | Itama ang `APP_ORIGIN` sa eksaktong production domain, redeploy, at doon buksan ang site |
| LCD Syncing time | Kailangan ng internet/NTP access; subukang Wi-Fi hotspot na walang captive portal |
| LCD Wrong device key | Dapat magkapareho ang `DEVICE_API_KEY` sa Vercel at config.h; redeploy/re-upload pagkatapos palitan |
| LCD Request rejected / Vercel login page | Gamitin ang production domain; alisin ang production Vercel login challenge para ma-access ng device |
| LCD RFID not found | Check 3.3V, common ground, SPI wires, at RST GPIO 4 |
| LCD blank/backlight only | Adjust contrast, check SDA21/SCL22, level shifter at 5V supply; run hd44780 I2CexpDiag if needed |
| Buzzer always on | Check active-high vs active-low setting at rating/driver circuit |
| Large export fails | Export narrower CSV date ranges, or use a database backup; Vercel responses have payload limits |

## Free plan expectations

May free tier ang dalawang provider, pero may usage limits at policies. Ang Vercel Hobby ay para sa personal/non-commercial use; i-check muna ang terms kung magiging official institutional production service ito. Ang Supabase Free ay puwedeng ma-pause pagkatapos ng isang linggong low activity; puwedeng kailangang i-resume sa dashboard bago gamitin ulit. Walang garantiyang unlimited o forever-free ang anumang hosted deployment. [Vercel Hobby](https://vercel.com/docs/plans/hobby), [Supabase pricing](https://supabase.com/pricing), [Supabase pausing](https://supabase.com/docs/guides/platform/free-project-pausing)

Official deployment references: [Vercel Node.js functions](https://vercel.com/docs/functions/runtimes/node-js), [Vercel environment variables](https://vercel.com/docs/environment-variables), [Supabase PostgreSQL connections](https://supabase.com/docs/guides/database/connecting-to-postgres).
