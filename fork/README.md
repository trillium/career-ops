# fork/ — files this fork owns

Nothing here ships from upstream career-ops, so `node update-system.mjs apply`
never writes to it. The directory is declared in `config/local-paths.txt`, which
this fork tracks (`!config/local-paths.txt` in `.gitignore`) so the declaration
survives a checkout and the coverage guard does not report it as an orphan.
Keep fork-only code, docs and fixtures here, not under a directory the updater
replaces (`docs/`, `templates/`). The one exception is a test file: `test-all.mjs`
only discovers `tests/`, so `tests/fork-*.test.mjs` hold this directory's tests;
upstream ships no file of that name, so an update leaves them alone.

## glimmervoid-board.mjs — the pipeline on a spatial canvas

Draws every job by pipeline stage as a Glimmervoid linked
board, so you can see where each job is. No AI, no network, no dependencies.

```bash
node fork/glimmervoid-board.mjs                       # data root from CAREER_OPS_ROOT / .career-ops-data, else this checkout
node fork/glimmervoid-board.mjs --root <dir>          # or name the data root
node fork/glimmervoid-board.mjs --today 2026-12-21    # fix "days in stage" to a date
node fork/glimmervoid-board.mjs --dry-run             # encode, write nothing
```

**Reads** the tracker career-ops resolves for the data root (`data/applications.md`)
and, beside it, the `## Pending` rows of `pipeline.md`, `status-log.tsv` and the
last row of `scan-runs.tsv`. **Writes** `<root>/boards/pipeline/board.jsonl`, under
the data root, not under `data/` (`boards/` is gitignored in this checkout). A file whose content did not
change is left untouched, so a watcher that redraws on modification stays quiet.

Left to right: Found by the scan (one count box) → Waiting to score (one
collapsed stack, best `rank:` first) → Scored, your call (Evaluated, yellow) →
Applied (blue) → Heard back → Interview → Offer → Hired. Below, the closed lane:
Discarded, Rejected (pink), SKIP. Dashed red wires start from a point under the
stage a job leaves, never from a job, and bend once to enter the top of the closed
box. A job box shows company, role, score, pay,
days in the stage (from the status log, else the tracker date) and the next step
from the notes. An empty stage holds one "No job here yet" box. A tracker row
with a status career-ops does not define goes in a violet "status not recognized"
box at the right of the closed lane, and is reported on stderr.

**Ownership.** The script owns exactly the elements whose id starts with `co-`
and rewrites them every run. Every other line of an existing `board.jsonl`, such
as your notes and pen marks, is carried over byte for byte. Link the folder
`boards/pipeline` to a Glimmervoid board and it redraws on each write.

**Format.** The file is Glimmervoid's linked-board document (version 7): a header
line, then one sparse element per line sorted by id, each with its stack key. The
writer reproduces Glimmervoid's own encoder, so Glimmervoid reads it and never
rewrites it back.

### Tests

```bash
node --test tests/fork-glimmervoid-board.test.mjs
GLIMMERVOID_SRC=/path/to/glimmervoid node --test tests/fork-glimmervoid-board.test.mjs   # also checks the bytes against Glimmervoid's real encoder and layout
```

`GLIMMERVOID_SRC` needs a Glimmervoid checkout whose dependencies (`zod`) resolve;
without it that one test is skipped. Re-run it whenever Glimmervoid's board
format version changes.
