# Rules for AI agents (Gemini in Antigravity, Claude and others)

The owner works on this app with more than one AI, one at a time. Before any edit:

1. Read `HANDOFF.md` in this folder. It is the rulebook and is kept out of git on purpose
   (this repo is public); follow it as written.
2. `git status --short --branch`. Uncommitted changes are another agent's work in progress:
   stop and tell the owner, never commit or overwrite them.
3. Check what GitHub has (`git ls-remote https://github.com/friberg1991/korkort.git main`):
   the local `origin` lags behind on purpose, as `HANDOFF.md` explains.

While working and finishing:

* **One agent at a time.** Never work while another AI session is open on this folder.
* Commits carry the owner's name, `Friberg1991 <Friberg1991@users.noreply.github.com>`: set it
  with `git config user.name` and `user.email` in your copy if it is not; no AI name or trailer.
* Publish the way `HANDOFF.md` says, as soon as the work is done and checked; never leave
  uncommitted work behind, since the next agent starts from what is committed.
* **Sign your work:** add a dated line to `HANDOFF.md` saying what changed, starting with your
  name in brackets, e.g. "(Gemini)". The next agent reviews what you did from that line.
* Never force-push or rewrite history.

## The busy sign: `.ai-busy` (never committed)

Two AIs editing one project at once overwrite each other's unsaved work, so the one working leaves
a one-line sign at the project root, `.ai-busy`: who and when, e.g. `Antigravity 2026-11-27 21:00`.

* **Before your first edit, look for it.** A sign starting `Claude` whose file changed within the
  last 60 minutes means Claude is working here: stop and ask him in one plain line whether it is
  done. Go on only on his word (then overwrite the sign with yours).
* **Then write yours**, `Antigravity <date time>`, and write it again whenever you start a new task.
* **Remove it when you are done** and have pushed, or when he says you are finished.
* Claude's side writes and removes its own sign by itself, and warns him when yours is fresh.
