# To do

Bugs, improvements and ideas for Tack. Most important first inside each section.

A daily review adds to this file. Tick things off, reorder or reword them freely: the review keeps your changes. To turn something down, move it to **Not doing** so it isn't suggested again.

**Effort:** S is under an hour, M is an afternoon, L is longer.

## Bugs

Each one was reproduced against the current code.

None known right now.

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

- [ ] **Build it and run it on a real Mac.** It was written without a Mac to compile on, so expect small fixes. (S)
- [ ] Build and test it on GitHub for every change, and publish the download (M)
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
- [x] Mac app, first version
