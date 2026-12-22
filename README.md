# Doable

A Todoist-style task manager for Windows and the web. Sign in with your Google account to back up and sync your tasks and see them in Google Calendar. The Android app is the next step (see the end of this file).

## Opening the app

Use the **Doable** shortcut on your desktop or in the Start menu.

- Closing the window keeps Doable running in the system tray (bottom-right of the taskbar), so reminders still pop up. To quit completely, right-click the tray icon and choose **Quit Doable**.
- **Ctrl + Alt + A** opens Quick Add from anywhere in Windows.
- To start Doable with Windows, turn it on in **Settings**.

## Adding tasks

Press **Q** (or click **Add task**) and type naturally. Doable picks out these parts:

| Type this | Meaning |
|---|---|
| `tomorrow`, `fri`, `next week`, `oct 12`, `in 3 days`, `5pm`, `tom at 9:30` | due date / time |
| `every day`, `every monday`, `every weekday`, `every 2 weeks`, `every 1st`, `every last day`, `every 3rd fri`, `every jan 27` | repeating date |
| `every! 3 days` | repeats counted from the day you complete it |
| `p1` `p2` `p3` | priority (red, orange, blue) |
| `#Project`, `/Section` | where the task goes (start typing to get suggestions) |
| `@label` | label (new labels are created automatically) |

Example: `Pay rent every 1st at 9am p1 #Home @bills`

If a word is picked up as a date by mistake (e.g. "Watch *Friday* Night Lights"), click the **×** on the date chip and it stays part of the name.

## Keyboard shortcuts

`Q` / `A` add task · `/` or `Ctrl K` search · `G` then `I`/`T`/`U`/`V`/`C` go to Inbox / Today / Upcoming / Filters & Labels / Completed · `M` hide sidebar · `Ctrl Z` undo · `?` all shortcuts

## Filters

In **Filters & Labels → +**, write a query such as `(today | overdue) & #Work`, `p1 & 7 days`, `@errand & !no date`, `due before: friday`, `search: report`. Use `&` (and), `|` (or), `!` (not) and parentheses. A comma (`today, overdue`) shows separate lists.

## Connecting your Google account

In **Settings → Google account**:

- **Keep my tasks synced with this Google account** — your tasks are saved in a private Doable folder in your Google Drive (it doesn't appear among your Drive files). Every device signed in to the same account gets the same tasks, even when this computer is off.
- **Show my tasks in Google Calendar (two-way)** — tasks with a date appear in a calendar called **Doable**. Moving, renaming or deleting an event there updates the task (deleting an event only removes the task's date), and events you add to that calendar become tasks in your Inbox. Repeating tasks show their next date.

Sync runs when Doable starts, every minute, a few seconds after each change, and when you click **Sync now**. The cloud icon next to "Doable" in the sidebar shows the status.

### One-time setup (about 10 minutes)

Google requires every app that uses Calendar or Drive to be registered under your own Google account. It's free:

1. Open [Google Cloud Console](https://console.cloud.google.com/projectcreate), sign in with your Gmail and create a project named **Doable**.
2. With that project selected at the top, enable the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com) and the [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
3. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) → **Get started**: app name **Doable**, your Gmail as support and contact email, audience **External**.
4. On the [Audience](https://console.cloud.google.com/auth/audience) page, under **Test users**, click **Add users**, add your own Gmail address and save. Leave the app in **Testing** — publishing would require a website and privacy policy on a domain you own.
5. On the [Clients](https://console.cloud.google.com/auth/clients) page click **Create client** → **Desktop app** → name **Doable** → **Create**, and paste the Client ID and Client secret into Doable's Settings.
6. Click **Sign in with Google**. Google will warn that it "hasn't verified this app" — expected for an app you registered yourself: press **Continue** (or **Advanced → Go to Doable**) and allow access.

Because the app stays in Testing, Google signs Doable out every 7 days. When that happens a red **Sign in again** button appears next to "Doable" in the sidebar (and a Windows notification if Doable is in the background); one click signs you back in and anything you changed meanwhile is synced.

Doable only asks for access to its own Drive folder and to calendars it creates — not your email, files or other calendars. The sign-in is stored encrypted on this computer; **Sign out of Google** in Settings removes it.

## Web version (any browser, any computer)

Doable also runs in the browser at **https://rlshir302010-cpu.github.io/doable/**. It uses the same Google account sync, so after signing in it shows the same tasks as the desktop app.

To connect it, open **Settings → Google account** on the website. In the same Google Cloud project as the desktop app, create a second client of type **Web application** (Settings shows the exact two addresses to paste into Google, with Copy buttons), then paste its Client ID and secret and sign in. The first time, choose **Use the tasks from my Google account**.

Each browser keeps its own copy of the tasks and its own sign-in (Google signs you out every 7 days, as on desktop). Desktop-only features — the tray, Ctrl + Alt + A, start with Windows and daily backup files — aren't available on the website. Reminders appear only while the tab is open.

To update the website after a change, run `npm run publish:web` (it builds the web version, runs the tests and uploads it to the `gh-pages` branch, which GitHub Pages serves).

## Your data

Tasks are stored on this computer (in `%APPDATA%\Doable`) and, when signed in, in your Google account. A backup file is written automatically every day (the last 14 are kept). **Settings → Data** can export a backup file, import one, or open the backups folder.

---

## For development

Requires Node.js (installed). From this folder:

| Command | What it does |
|---|---|
| `npm run dev` | Runs the app with live reload (uses separate test data) |
| `npm test` | Unit tests for the Quick Add parser, repeating dates, filters and storage |
| `npm run test:e2e` | Opens the real app, clicks through the main features and saves screenshots to `out/screenshots` |
| `npm run test:google` | Runs two copies of the app against a simulated Google (sign-in, Drive, Calendar) and checks they stay in sync |
| `node scripts/web-google-test.mjs` | Desktop app + web version (in Edge) against a simulated Google: the website signs in, gets the desktop's tasks and edits travel both ways |
| `node scripts/subtask-drag-test.mjs` | Drags sub-tasks in the task window (indent, outdent, out of the task) and checks the saved tree |
| `npm run publish:web` | Builds and publishes the web version to GitHub Pages |
| `npm run install-app` | Builds and (re)installs the desktop app with Start menu and desktop shortcuts |

How it's organised (`src/`):

- `domain/` — pure logic, no UI: Quick Add parsing, recurrence, the filter language, dates, ordering. Fully unit-tested.
- `data/` — storage (IndexedDB via Dexie). All writes go through `repo.ts`, and the UI reads through `live.tsx`, so the storage can be swapped for a cloud database without touching the screens.
- `ui/` — React screens and components. `state/` holds UI state and settings. `services/` runs reminders and backups.
- `sync/` — Google sync. `accountSync.ts` keeps the task list in one JSON file in the Drive app-data folder (newest version of each record wins; deletions are kept as tombstones). `calendarSync.ts` does the two-way Calendar sync with Google's sync tokens. `testing/fakeGoogle.ts` is the simulated Google used by the tests.
- `electron/` — the Windows shell: window, tray, global hotkey, start-with-Windows, backup files, and Google sign-in (`google.cjs`: browser sign-in with PKCE; tokens stay in the main process, encrypted with Windows DPAPI).

### Next phase

**Android:** wrap the same app with Capacitor and add an Android sign-in client to the same Google Cloud project, so the phone reads the same Drive folder and calendar. The layout already adapts to narrow screens; the phone layout adds a bottom bar and native reminders.
