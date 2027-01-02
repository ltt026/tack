# To do

Bugs, improvements and ideas for Tack. Most important first inside each section.

A daily review adds to this file. Tick things off, reorder or reword them freely: the review keeps your changes. To turn something down, move it to **Not doing** so it isn't suggested again.

**Effort:** S is under an hour, M is an afternoon, L is longer.

## Bugs

Each one was reproduced against the current code.

- [ ] **Putting off a repeating task once moves it for good.** Move a Friday task to tomorrow, tick it off, and it comes back every Saturday. A daily 10:30 task put off by an hour comes back at the later time every day. Remember the original date and time when snoozing in `snooze()` in `public/app.js`, and repeat from those in `roll()` in `public/core.js`. (S)
- [ ] **New repeats with a time can start on the wrong day.** Added on a Friday at 10:00, `every weekday 9am` starts on Saturday, and `every friday 9am` starts out already overdue. Once the day and time are known, move the first date to the next one that fits the repeat and hasn't passed, in `parse()` in `public/core.js`. (S)
- [ ] **Quick add understands only part of some repeats.** `every other friday` doesn't repeat at all. `every mon, wed, fri` repeats on one day only. `monthly on the 1st` starts today and stays on today's date. In each case, leftover words stay in the title. The first and last are small fixes in `parse()` in `public/core.js`; several days a week needs a new repeat type in `nextDate()` too. (M)
- [ ] **Naming today's weekday skips a week.** On a Friday morning, `pay this friday 5pm` is set for the Friday after. Use today when the word is "this", or when the time given is still ahead, in `parse()` in `public/core.js`. (S)
- [ ] **`@5pm` is read as a person.** `call mom @5pm` waits on someone called "5pm" and sets no time. `@ 5pm` with a space works. Skip clock times when looking for a name in `parse()` in `public/core.js`. (S)

## Before v1.0.0

The first production release: a GitHub release tagged `v1.0.0`. The automatic Mac build, tagged `mac`, doesn't count. [doitAll](https://github.com/lttjiong/doitAll) waits for this release before it connects to Tack.

- [ ] **Each device has its own key.** See "Remove one lost device" under Safety. Other apps get a key the same way, so one can be removed without touching the rest
- [ ] **A stable way for other apps to use tasks.** `/api/add` can already add one. Add reading open tasks, optionally for one list, and finishing a task by id. Keep `/api/sync` for Tack itself, so it can still change (M)
- [ ] Describe those calls in `docs/API.md`, with a version in the address and a promise not to break it (S)
- [ ] Tests for those calls: wrong key, removed key, finishing the same task twice, and finishing a repeating task (S)
- [ ] Nothing left under Bugs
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
- [ ] Run the tests on GitHub for every push, with a check for undefined names. One slipped past the other tests (S)
- [ ] Add the two-device browser test to the repo. It has only been run by hand so far (M)

## Not doing

Nothing yet.

## Done

2027-01-01
- [x] Expired reminder sign-ups renew themselves, or Tack says reminders stopped
- [x] Reminders that fail to send are saved and retried for up to an hour
- [x] One stuck push service no longer delays other devices
- [x] Board reminders carry on after "New link"
- [x] "1 day before" alerts say "tomorrow", and repeats follow the due time
- [x] Edits are kept and saved again when the browser drops its storage
- [x] A fast clock no longer blocks newer edits
- [x] Only one computer works on each AI request
- [x] Blocked storage shows a message instead of a blank page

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
