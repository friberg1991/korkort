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
