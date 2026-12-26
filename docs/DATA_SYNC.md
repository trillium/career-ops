# Syncing the user layer through a private repo

The code (this repo) and the user layer (CV, profile, tracker, reports) live apart so several computers can run career-ops on the same data.

- **Code:** this repo, public fork. Never put personal data in it.
- **Data:** a private git repo cloned as the data root. Set `CAREER_OPS_ROOT` to the clone, or put its path in `.career-ops-data` at the code root.
- **Left out of the data repo:** `data/cache/`, logs, and third-party contact files (`data/Connections.csv`, `data/contacts.tsv`, `data/linkedin-export/`). Its `.gitignore` carries these.

## Every career-ops session, on any computer

1. `node data-sync.mjs pull` before reading or writing any data.
2. Do the work.
3. `node data-sync.mjs push` after. It commits, rebases onto the remote and pushes; on a rebase conflict it stops and leaves the files for you to resolve.

Scheduled jobs (scan, follow-up) run pull before and push after the same way.

Nothing here submits or sends an application.
