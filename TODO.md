# To do

Bugs, improvements and ideas for Tack. Most important first inside each section.

A daily review adds to this file. Tick things off, reorder or reword them freely: the review keeps your changes. To turn something down, move it to **Not doing** so it isn't suggested again.

**Effort:** S is under an hour, M is an afternoon, L is longer.

## Bugs

Each one was reproduced against the current code.

- [ ] **Reminders can stop without any sign.** If a push subscription expires, the server drops it but Settings still says "On". Check with the server each time the app opens, and subscribe again if needed. (S)
- [ ] **A reminder is lost if the push service is down for a moment.** The server tries twice, 1.5 seconds apart, then gives up. If the service says "too many requests", it doesn't retry at all. Save failed reminders and try again over the next few minutes, in `alarm()` and `push()` in `src/worker.js`. (M)
- [ ] **Edits can be lost after storage drops out.** Browsers, iOS above all, can close the app's local database in the background. After that, every edit fails until the app is reloaded. Reopen the database and retry in `sync.js`. (M)
- [ ] **A wrong clock blocks later edits.** If a device whose clock runs fast edits a task offline, it ignores newer edits to that field until its clock catches up. After a sync, take the server's version of the timestamp in `sync.js`. (S)
- [ ] **"New link" stops board reminders for good.** It removes every device from the board's reminders, including your own. People who open the new link don't see "Remind me" again, because their browser still thinks it's on. Your other devices don't rejoin either. Remember which link each device signed up with, and sign up again when it changes, in `board.js` and `boards.js`. (S)
- [ ] **"1 day before" reminders are misleading.** The alert the day before says "Due 17:00", as if it were today. With "Keep reminding me" on, all the repeats also come the day before, and none near the due time. Add "tomorrow" to the text in `src/worker.js` and `app.js`, and count repeats from the due time in `alertTimes` in `core.js`. (S)
- [ ] **Two AI computers do the same job twice.** With Chrome and the Mac app both connected to LM Studio, a plan gets every step twice. Claim a job on the server before running it. (M)
- [ ] **One stuck push service holds up every reminder.** If it accepts a message but never answers, later reminders wait, even for your other devices. In a local test, two were still missing after two and a half minutes. Add a 10 second limit to the request in `src/push.js`. (S)
- [ ] **A blank page when storage is blocked,** as in some private windows. Show a message instead. (S)

## Before v1.0.0

The first production release: a GitHub release tagged `v1.0.0`. The automatic Mac build, tagged `mac`, doesn't count. [doitAll](https://github.com/ltt026/doitAll) waits for this release before it connects to Tack.

- [ ] **Each device has its own key.** See "Remove one lost device" under Safety. Other apps get a key the same way, so one can be removed without touching the rest
- [ ] **A stable way for other apps to use tasks.** `/api/add` can already add one. Add reading open tasks, optionally for one list, and finishing a task by id. Keep `/api/sync` for Tack itself, so it can still change (M)
- [ ] Describe those calls in `docs/API.md`, with a version in the address and a promise not to break it (S)
- [ ] Tests for those calls: wrong key, removed key, finishing the same task twice, and finishing a repeating task (S)
- [ ] Clear everything under Bugs
- [ ] Finish "Run on a real iPhone, iPad and live Cloudflare" and "Connect a real Google account" under Checks
- [ ] Tag `v1.0.0` and list what changed (S)

## Speed and efficiency

- [ ] **Very long lists are still a bit slow.** Drawing 100 tasks at a time cut a change with 3,000 tasks from about 370 to 180 ms on a test machine. Find what takes the rest; working out today's date once per redraw is a good first try. (S)
- [ ] Pasting many lines asks the model for a plan for each longer one. Plan pasted tasks only when opened or asked. (S)
- [ ] Deleted and finished tasks are kept forever and load on every start. Archive old ones on the server, load them only in Done and search. (M)
- [ ] The pending-AI check scans every task on each change. Keep a small set of waiting ids. (S)

## Safety

- [ ] **Remove one lost device.** All devices share one key, so today you'd have to replace it everywhere. Give each device its own key and list them in Settings. (M)
- [ ] Limit pairing attempts by address. Right now, anyone can cancel a pairing code with six wrong guesses. (S)
- [ ] App updates can load a mix of old and new files after a dropped connection. Update all files together, and give each release its own cache name in `sw.js`. (M)
- [ ] Importing the same Google Tasks file twice overwrites edits made since. Skip tasks that are already here. (S)

## Sharing

- [ ] **Send to a board the group already uses,** such as Trello, Notion, Linear or GitHub Issues. One way first: push a task and keep its link. The access token stays on the server. (M for each)
- [ ] Turn a whole list into a board in one step (S)
- [ ] Repeating tasks on boards, for chores (M)
- [ ] Share one task as text through the phone's share menu. (S)

## Features

- [ ] "Nudged, ask again in 3 days" button on tasks you're waiting on (S)
- [ ] More quick-add dates, like `3/15` and `end of month` (S)
- [ ] Reorder tasks and steps by dragging (M)
- [ ] Learn how long tasks really take, and use that instead of 30 minutes when there's no estimate (M)
- [ ] Preferred hours, such as deep work in the morning and errands after lunch (M)
- [ ] Copy planned times into Google Calendar. Needs permission to write events (M)
- [ ] Choose the repeat day for monthly tasks, such as "last Friday" (M)

## Mac app

- [ ] Check on your own Mac: reminders, the Control Option T shortcut, opening at login, file import and export. GitHub's test can't cover these (S)
- [ ] Sign and notarize it, so it opens without a warning on other people's Macs. Needs a paid Apple developer account (S)
- [ ] Update itself (M)

## For many users

Today everyone runs their own copy. One service that anyone can join needs these, roughly in order.

- [ ] Accounts: sign in with Google or Apple, with one separate store per person. Boards already work this way (L)
- [ ] Delete my account and data, a privacy policy and terms (M)
- [ ] A device key per device, and limits on requests per account (M)
- [ ] A domain and home page, then Google's review for calendar access. Without it, only 100 people can connect a calendar (M)
- [ ] Payments, if hosting costs should be covered (M)
- [ ] An iPhone app for the App Store, with real push and a widget (L)

## Checks

- [ ] Run on a real iPhone, iPad and live Cloudflare: reminders, offline, pairing
- [ ] Connect a real Google account: calendar, board sign-in, and sign-in from an iPhone Home Screen app
- [ ] Try the prompts on Qwen3.5 4B with 20 real tasks, and note which plans are useful
- [ ] Run the tests on GitHub for every push (S)
- [ ] Add the two-device browser test to the repo. It has only been run by hand so far (M)

## Not doing

Nothing yet.

## Done

2026-12-31
- [x] Tasks too long to sync now say so, instead of looking synced
- [x] A large backlog syncs in smaller batches instead of getting stuck
- [x] A "1 day before" reminder set too late falls back to the due time
- [x] Ticking different steps on two devices keeps both
- [x] Monthly repeats on the 31st return to the 31st
- [x] Repeating tasks move their nudge date along
- [x] Quick add leaves "weekly report" and "tuesday newsletter" alone
- [x] "feb 30" is no longer read as a date
- [x] Long lists draw 100 tasks at a time
- [x] Shared boards
- [x] Google sign-in for boards, with a way to remove one person
- [x] Google Calendar events for today, free time left, and events in the morning summary
- [x] Day and week calendar that suggests times for tasks
- [x] Mac app, built, tested and published by GitHub
