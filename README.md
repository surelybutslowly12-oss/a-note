# A.note

A small black-and-white note app for architecture exam study and work notes.
Three ways to look at your notes: **Timeline** (by date), **Exams**
(past-exam year + Planning / Structure / Regulations / Construction), and
**Keywords** (a page filled with your keywords). Notes can be past exam
notes or keyword notes, Study or Work. Export PDF is built in.

It runs full-screen from your phone Home Screen, works offline, and syncs
between devices through a **private** GitHub repository that only you can see.

> ⚠️ Two repositories, two jobs:
> - **Public repo `a-note`** — only this app's code. Anyone can see it.
> - **Private repo `a-note-data`** — only your notes (`notes.json`).
>
> Never put your token or your notes in the public repo.
> Never paste your token into any chat.

## Setup

### 1. Create the two GitHub repositories

1. On GitHub, create a **public** repository named `a-note`
   (no README needed — the zip already has one).
2. Create a **private** repository named `a-note-data`.
   Add one small file to it (for example a README) so the `main` branch exists.
   Your notes file will be created automatically on first sync.

### 2. Upload the app and turn on GitHub Pages

1. Unzip `a-note-pwa.zip`.
2. Upload **everything inside the zip** to the root of the public `a-note`
   repo (`index.html` must sit at the top level, not inside a folder).
3. In the `a-note` repo: **Settings → Pages → Build and deployment →
   Deploy from a branch → `main` / (root)** → Save.
4. Wait a minute, then open `https://<your-username>.github.io/a-note/`
   in Safari. You should see A.note, empty.

### 3. Add to iPhone Home Screen — do this BEFORE entering sync settings

> ⚠️ Order matters. The Home Screen app does **not** inherit Safari tab
> data. If you enter sync settings or import notes in Safari first, the
> Home Screen icon app will open blank and look like it failed.
> Nothing is lost — just enter the same settings again inside the icon app.

1. In Safari, open the Pages URL above.
2. Tap **Share → Add to Home Screen**. Name it `A.note`.
3. **Open A.note from the Home Screen icon.** From now on, always use the icon.

### 4. Create a token for the private data repo

1. GitHub → your profile photo → **Settings → Developer settings →
   Personal access tokens → Fine-grained tokens → Generate new token**.
2. Repository access: **Only select repositories** → choose **`a-note-data`** only.
3. Permissions → Repository permissions → **Contents: Read and write**.
   (Metadata: Read-only is added automatically. Nothing else is needed.)
4. Generate and copy the token. You will paste it into A.note on each
   device — nowhere else.

### 5. Turn on sync inside the icon app

1. Open A.note from the Home Screen icon.
2. Tap the gear (⚙) at the bottom of the left rail.
3. Fill in:
   - GitHub owner: your GitHub username
   - Private data repository: `a-note-data`
   - Branch: `main`
   - File path: `notes.json`
   - Token: paste the token from step 4
4. Tap **Save & sync**. The status at the top should change to **Synced**.

### 6. Use it on your computer too

Open `https://<your-username>.github.io/a-note/` in your computer browser,
tap the gear, and enter the same sync settings (same token is fine).
Notes now sync both ways: the app pulls when it opens and pushes shortly
after every change. Tap **Sync** at the top any time to sync immediately.

## Good to know

- **Offline:** notes are always saved on the device first. If you are
  offline, the status shows **Offline** and changes sync next time you are
  online and open the app (or tap Sync).
- **Deletes sync too.** Deleting a note on one device deletes it on the
  others after sync. If you edit the same note on two devices, the newest
  edit wins.
- **Backup:** Settings → **Export JSON** downloads a backup file.
  **Import JSON** merges a backup back in (newest version of each note wins).
  A good habit: export a backup now and then.
- **PDF:** **Export PDF** at the top exports the notes currently shown;
  inside a note it exports just that note. In the print dialog choose
  "Save as PDF" (on iPhone: Share → Print, then pinch out on the preview
  or use the share button to save as PDF).
- **Token safety:** the token lives only in each device's browser storage.
  It can only touch the private `a-note-data` repo. If you ever think it
  leaked, delete it in GitHub settings and make a new one.
- **Updating the app later:** upload the new files to the public repo,
  replacing the old ones. Your notes and settings are untouched.
