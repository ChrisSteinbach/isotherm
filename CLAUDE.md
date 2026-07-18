# CLAUDE.md — isotherm

Repo-specific notes for Claude Code. Issue tracking and session workflow live in
`AGENTS.md` (beads); this file covers git/PR mechanics that have bitten
automation here.

## Git & PR policy (linear history)

- **Merge commits are disabled — history is linear.** The repo allows only
  **squash** and **rebase** (`allow_merge_commit: false`). A merge-commit
  attempt fails: `gh pr merge --merge` returns
  `GraphQL: Merge commits are not allowed on this repository.` (REST: `HTTP 405`).
  Land PRs by **squash** (house style: the commit is titled `<PR title> (#N)`).
- **`main` is protected** — no direct pushes; every change goes through a PR.
- **After a squash-merge, sync local `main` yourself.** `gh pr merge --squash`
  merges fine on the remote, but its follow-up local step can't fast-forward
  `main` — a squash is a brand-new commit, not a descendant of your branch — so
  it aborts with `fatal: Not possible to fast-forward, aborting` and leaves your
  working tree switched to the *pre-merge* `main` (feature files look reverted).
  Nothing is lost; the squash already landed on the remote. Recover with:

  ```sh
  git fetch origin
  git checkout main
  git reset --hard origin/main   # or: git pull --rebase
  ```

- **Merged branches aren't auto-deleted** (`delete_branch_on_merge: false`).
  Pass `gh pr merge --delete-branch`, or prune afterward. If a `--delete-branch`
  run aborts on the fast-forward above, the remote branch may already be gone —
  clear the stale local ref with `git fetch --prune`.

## Dependency pinning

- **`spherical-delaunay` is consumed from npm** (not a workspace path). Caret on
  a `0.x` version locks the minor: `^0.1.0` means `>=0.1.0 <0.2.0` and does
  **not** pick up `0.2.0`. To adopt a new library release, widen the range in
  `package.json` explicitly (e.g. `^0.1.0` → `^0.2.0`) and reinstall.
