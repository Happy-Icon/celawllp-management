# Google Calendar & Spaceship Email Integration Guide

Because `@celawllp.com` emails are hosted on **Spaceship** rather than Google Workspace, Google Cloud OAuth must be configured as an **External** application (not Workspace-only **Internal**).

---

## Part 1 — Fixing Google Cloud Console (One-Time Admin Setup)

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select your project.
2. Go to **APIs & Services → Library** and confirm **Google Calendar API** is **Enabled**.
3. Go to **APIs & Services → OAuth consent screen** (or **Google Auth Platform → Audience**):
   - **User Type / Audience:** Switch from **Internal** to **External**. *(Internal rejects any non-Workspace email with `Error 403: org_internal`.)*
   - **Publishing status:** Click **Publish App** so status is **In Production** (not **Testing**).
     - *Why this matters:* In **Testing** mode, Google limits access to manually added test users and **automatically expires all refresh tokens every 7 days** (`invalid_grant`).
     - *App verification:* For firm-internal staff (< 100 connected users), clicking **Publish App** works immediately without waiting for formal verification — staff simply click **Advanced → Continue to C & E Law LLP** on the consent screen once. To remove that screen, submit your Privacy Policy, domain verification, and Calendar scope demo video for free Google Trust & Safety verification.
   - **Scopes:** Ensure these two scopes are added:
     - `https://www.googleapis.com/auth/calendar`
     - `https://www.googleapis.com/auth/userinfo.email`
4. Go to **APIs & Services → Credentials → OAuth 2.0 Client IDs**:
   - Application type: **Web application**.
   - **Authorized redirect URIs** (must match character-for-character):
     - `https://app.celawllp.com/google-calendar-callback`
     - `http://localhost:3001/google-calendar-callback` *(for local testing)*
5. Set server-only environment variables in **Vercel** (and local `.env`):
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_TOKEN_ENCRYPTION_KEY` *(64-char hex key via `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`, never prefixed with `VITE_`)*

---

## Part 2 — How Staff Connect Calendars Without Google Workspace

### Option A — Connect Any Personal `@gmail.com` Account
1. Open **Settings → Integrations** in the portal and click **Connect Google Calendar**.
2. Sign into Google with your personal `@gmail.com` account.
3. The portal stores events inside a dedicated **"C & E Law Diary"** sub-calendar (keeping personal events separate) and **never emails clients from your personal Gmail** — client confirmations continue sending from `@celawllp.com` via Resend.

### Option B — Register Your Spaceship `@celawllp.com` Email as a Free Google Account
1. Visit `https://accounts.google.com/signup` and choose **Use my current email address instead**.
2. Enter your `@celawllp.com` Spaceship email and confirm via the verification code delivered to your Spaceship inbox.
3. Connect that Google account in **Settings → Integrations** (no Google Workspace billing required).

### Option C — Universal Private `.ics` Calendar Feed (Spaceship, Apple, Outlook, Google)
Every staff member can also open **Settings → Integrations → Private Calendar Feed (.ics)** and click **Enable Private Calendar Feed**:
- Works natively in **Spaceship / Spacemail Calendar**, **Apple Calendar**, **Outlook**, and **Google Calendar** (*Other calendars → + → From URL*).
- Uses a rotatable per-user secret token — zero OAuth prompts and zero 7-day token expiry.
