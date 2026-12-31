# To do

Bugs, improvements and ideas for Tack. Most important first inside each section.

A daily review adds to this file. Tick things off, reorder or reword them freely: the review keeps your changes. To turn something down, move it to **Not doing** so it isn't suggested again.

**Effort:** S is under an hour, M is an afternoon, L is longer.

## Bugs

Each one was reproduced against the current code.

- [ ] **Very long notes never sync, with no warning.** Over about 200,000 characters, the server skips the task but the app shows it as synced. Return the rejected ids from `apply()` in `worker.js` and say so in the app. (S)
- [ ] **A large backlog blocks all syncing.** If waiting changes add up to more than 2 MB, the server refuses them and the app retries the same batch forever, small tasks included. Split batches by size in `sync()` in `store.js`. (S)
- [ ] **A reminder set too late never fires.** A task due in 2 hours with "1 day before" gets no alert at all. In `nextAlert()` in `core.js`, fall back to the due time when the early alert has passed. (S)
- [ ] **Ticking different steps on two devices loses one.** Steps are saved as a single field, so the newest list wins. Merge steps by their id. (M)
- [ ] **Monthly repeats drift.** A task on the 31st moves to 28 Feb, then stays on the 28th. Remember the original day. (S)
- [ ] **Repeating tasks keep an old nudge date.** The next copy shows up under Chase straight away. Move `chase` along with `due` in `toggle()` in `app.js`. (S)
- [ ] **Quick add reads ordinary words as dates.** "write weekly report" becomes a weekly task called "write report", and "email tuesday newsletter" loses "tuesday". Only accept these at the end of the text or after a cue such as "every" or "on". (M)
- [ ] **"feb 30" becomes 2 March.** Reject days that don't exist. (S)

## Speed and efficiency

- [ ] **Long lists redraw slowly.** With 3,000 undated tasks, every change redraws the whole list in about 370 ms on a test machine. Show the first 100 with a "show more" button, and skip rows that didn't change. (M)
- [ ] Pasting many lines asks the model for a plan for each longer one. Plan pasted tasks only when opened or asked. (S)
- [ ] Deleted and finished tasks are kept forever and load on every start. Archive old ones on the server, load them only in Done and search. (M)
- [ ] The pending-AI check scans every task on each change. Keep a small set of waiting ids. (S)

## Safety

- [ ] **Remove one lost device.** All devices share one key, so today you'd have to replace it everywhere. Give each device its own key and list them in Settings. (M)
- [ ] Limit pairing attempts by address. Right now, anyone can cancel a pairing code with six wrong guesses. (S)
- [ ] App updates can load a mix of old and new files after a dropped connection. Update all files together, and give each release its own cache name in `sw.js`. (M)
- [ ] Importing the same Google Tasks file twice overwrites edits made since. Skip tasks that are already here. (S)

## Sharing

Not decided yet. The two routes can both exist.

- [ ] **Shared boards inside Tack.** A list gets its own link. Anyone with the link can add, claim and finish tasks, with no account. Each board is stored separately with its own key, so the link never reaches private tasks. Needs: assign to a person, who did what, turn off a link. (L)
- [ ] **Send to a board the group already uses,** such as Trello, Notion, Linear or GitHub Issues. One way first: push a task and keep its link. The access token stays on the server. (M for each)
- [ ] Share one task as text through the phone's share menu. (S)

## Features

- [ ] "Nudged, ask again in 3 days" button on tasks you're waiting on (S)
- [ ] More quick-add dates, like `3/15` and `end of month` (S)
- [ ] Reorder tasks and steps by dragging (M)
- [ ] Show calendar events beside today's tasks (L)
- [ ] Choose the repeat day for monthly tasks, such as "last Friday" (M)

## Checks

- [ ] Run on a real iPhone, iPad and live Cloudflare: reminders, offline, pairing
- [ ] Try the prompts on Qwen3.5 4B with 20 real tasks, and note which plans are useful
- [ ] Run the tests on GitHub for every push (S)
- [ ] Add the two-device browser test to the repo. It has only been run by hand so far (M)

## Not doing

Nothing yet.

## Done

Nothing yet.
