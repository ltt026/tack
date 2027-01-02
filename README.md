<div align="center">

# Tack

**A small to-do app that tells you what to do next. Synced across your devices, with AI that stays on your Mac.**

![Server](https://img.shields.io/badge/server-Cloudflare_free_plan-0b6b73?style=flat-square&labelColor=14211f)
![App size](https://img.shields.io/badge/app-30_KB_compressed-0b6b73?style=flat-square&labelColor=14211f)
![License](https://img.shields.io/badge/license-MIT-7a5200?style=flat-square&labelColor=14211f)

<img src="docs/mac.png" alt="Tack on a Mac: today's tasks on the left, one task's plan and follow-ups on the right" width="860">

</div>

## The idea

Most to-do lists store tasks. Tack also works on them: it breaks bigger ones into steps, reminds you at the right time, tells you who to chase, and suggests what comes next when you finish.

You host it yourself for free, and the language model is a small one running on your own computer.

## What it does

| | |
|---|---|
| **Sync** | Changes reach your other devices right away. Works offline and catches up later |
| **Reminders** | Push alerts that arrive with the app closed and the Mac asleep, plus a morning summary |
| **Action plans** | Bigger tasks become short steps, and the list shows the next one |
| **Follow-ups** | Finish something and get suggestions for what's next, added with one tap |
| **People to chase** | Track who you're waiting on, when to nudge them, and draft the message |
| **Research leads** | Suggested searches rather than links, because small models invent links |
| **Shared boards** | Send a link, and your group can take, add and finish tasks with no account |
| **Your day** | A calendar view that finds time for your tasks around your events |
| **Google Calendar** | Your events, read-only, and how much free time is left |
| **Import** | Brings in Google Tasks, and exports a backup of everything |

## Typing tasks

| Type | Get |
|---|---|
| `tomorrow 5pm`, `fri`, `jan 12`, `in 20 min` | date and time |
| `every weekday`, `every 3 days`, `monthly` | repeats |
| `#work` | a list |
| `!` `!!` `!!!` | low, medium, high priority |
| `@Priya friday` | waiting on Priya, nudge her Friday |
| `nag me` | reminds again at 15, 30, 60 and 120 minutes |
| `"in quotes"` | left exactly as written |

Paste several lines to add several tasks. Click a chip above the box to undo what Tack understood.

<div align="center"><img src="docs/iphone.png" alt="Tack on an iPhone in dark mode, showing what it understood while a task is being typed" width="300"></div>

## Your day

**Day** shows your events and tasks on one timeline, with suggested times in dashed boxes. Click one to plan it, or choose **Use this plan** to take them all. Drag a planned task to move it. You get a reminder when it's time to start.

<div align="center"><img src="docs/day.png" alt="A day with events, and four tasks suggested in the free time between them" width="560"></div>

How it chooses:

- late and due tasks go first and early, then by deadline and priority
- short tasks fill small gaps, and long ones can split into up to three parts
- a task with a time estimate and a due time is placed before that time
- at most three tasks that aren't due are suggested, so the day never fills up

It uses plain rules, not AI, so it works offline and on every device. Set the hours it can use in Settings. It works without Google Calendar too, but then it can't see your events.

## Shared boards

Open **Boards**, name one and send the link. Anyone who opens it types their name and starts taking tasks. Tasks with your name also show up in your own **Now** view, and you can move any task from your list onto a board.

<div align="center"><img src="docs/board.png" alt="A shared board with three columns: up for grabs, in progress and done" width="860"></div>

On a board, `buy ice @Leo friday` gives the task to Leo. People who choose **Remind me** are only reminded about tasks with their name on them.

Anyone with the link can change or delete tasks on that board, so share it only with the group. They can't see your own list or other boards. **New link** turns the old one off.

**Signing in.** With [Google set up](#google-setup), a board can require people to sign in with Google. Names then come from Google, so nobody can write as someone else, and you can remove one person without changing the link. You see people's emails; the rest of the board only sees names.

## Set up

You need [Node.js](https://nodejs.org) 22 or newer, Chrome, and a free Cloudflare account.

```sh
git clone https://github.com/lttjiong/tack.git
cd tack
./setup.sh
```

The script signs you in to Cloudflare, puts your own copy online and opens it, already linked. In Settings, choose **Turn on reminders**.

**Local AI.** In [LM Studio](https://lmstudio.ai), download a small model (Qwen3.5 4B is a good fit), then:

```sh
lms server start --cors
```

In Tack's Settings choose **Connect LM Studio** and allow local network access when Chrome asks. Without LM Studio, choose **Use a built-in model** to run one inside Chrome. That downloads well over 1 GB, once.

> [!NOTE]
> `--cors` lets any website you open try to use the LM Studio server. Chrome asks permission per site, so only allow Tack.

**iPhone and iPad.** Open your Tack address in Safari, tap Share, then **Add to Home Screen**. Open it from there, enter a code from the Mac (Settings, **Get a code**) and turn on reminders.

**Google Tasks.** Export only Tasks at [takeout.google.com](https://takeout.google.com), then use **Import from Google Tasks** in Settings. Check clock times afterwards, since the export may leave them out. Repeats are not imported.

**Siri.** Settings, **Add by voice** has the steps for a Shortcut.

## Mac app

A small native window around the same app. Compared with Chrome, it reaches LM Studio without `--cors`, has a menu bar count, and adds a task from anywhere with Control Option T.

**[Download Tack for Mac](https://github.com/lttjiong/tack/releases/download/mac/Tack.dmg)** (macOS 13 or newer), open it and drag Tack to Applications.

This download isn't notarized by Apple yet, so macOS blocks the first launch. Open **System Settings, Privacy & Security**, scroll down and choose **Open Anyway**. You only do this once per version.

Then enter your Tack address, and a code from a device that's already linked. To sign in to Google, the app opens Tack in your browser.

To build it yourself instead, which avoids that warning:

```sh
xcode-select --install   # once, for Apple's build tools
mac/build.sh
open mac/build
```

GitHub builds and tests the app on every change, and replaces the download only if the tests pass. The latest result is on the `mac-test` branch. To notarize a build with a paid Apple developer account, set `SIGN_ID` and `NOTARY_PROFILE` before running `mac/build.sh`.

## Google setup

Optional. One free Google project adds both Google Calendar and sign-in for boards. It takes about 10 minutes.

1. In [Google Cloud](https://console.cloud.google.com/projectcreate), create a project called Tack.
2. Turn on the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com) for it.
3. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) and choose **Get started**. Name the app Tack, use your own email, and pick **External**.
4. Under **Audience**, choose **Publish app**. If you leave it on Testing, Google disconnects your calendar every 7 days.
5. Under **Clients**, create a client of type **Web application**. Add this authorized redirect URI, with your own Tack address:

   ```
   https://YOUR-TACK-ADDRESS/api/google/callback
   ```

6. Run `./google.sh` and paste the client ID and secret when it asks.
7. In Tack, open Settings and choose **Connect Google Calendar**. Tick both calendar boxes.

Google shows an "unverified app" warning when you connect the calendar, because the project is your own and Google hasn't reviewed it. Choose **Advanced** to continue. People signing in to a board only share their name and email.

Tack reads the calendars you have ticked in Google Calendar. It can't add or change events.

## How it works

```mermaid
flowchart LR
    P[iPhone / iPad] <--> S[(Your Cloudflare server)]
    M[Mac] <--> S
    M <--> L[Local model]
    S -- reminders --> P
    S -- reminders --> M
```

- **Phones don't run the model.** Asking for a plan marks the task. The next time Tack is open on the Mac, it runs the model and syncs the answer back.
- **Edits merge field by field.** Change the title on one device and the date on another, and both survive. Steps merge one by one.
- **Every board is stored apart.** Each has its own storage and its own signed link, so a board link can't open anything else. Your own devices carry a second signature that marks you as the owner.
- **Times follow you.** A 5pm task stays 5pm when you change time zones.
- **No framework build.** Plain JavaScript with Preact, plus one Durable Object that stores tasks in SQLite.

| Path | What's there |
|---|---|
| `public/app.js` | Interface |
| `public/sync.js`, `store.js` | Offline storage and sync |
| `public/board.js` | The shared board page |
| `public/boards.js` | Boards inside your own app |
| `public/ai.js` | Prompts, model connection and request queue |
| `public/core.js` | Dates, quick-add parsing, merging, reminder times |
| `public/plan.js`, `day.js` | Finding time for tasks, and the calendar view |
| `mac/` | The Mac app |
| `src/worker.js` | Server: sync, pairing, reminders |
| `src/google.js` | Google sign-in and calendar reading |
| `src/board.js` | Rules for what a board accepts |
| `src/push.js` | Encrypted push notifications |

## Privacy

Tasks are stored in your Cloudflare account and on your linked devices. They are not end-to-end encrypted, so Cloudflare could technically read them. Task text sent to the model stays on your computer.

If you connect Google Calendar, the permission is kept on your server and never sent to a browser. **Disconnect** in Settings cancels it with Google. This week's and next week's events are also kept on each device so they show offline.

`setup.sh` creates `.sync-key`, which unlocks your tasks. Git ignores it. Keep a copy, and don't share it.

## Shortcuts

`n` new, `/` search, `j` `k` move, `x` complete, `t` tomorrow, `p` plan, `1` to `6` views, `Esc` close

## Development

```sh
npm install
npm run dev   # then open http://localhost:8787/#k=dev
npm test      # about 5 minutes, because it waits for real reminders
```

Run `./setup.sh` again to publish changes.

**Status:** new. Screenshots show sample tasks and sample AI text. The tests cover sync, pairing, reminders, boards and parsing against a local server, and Google against a stand-in. It hasn't had much use on real devices yet.

Known bugs and plans are in [TODO.md](TODO.md).

## License

[MIT](LICENSE)
