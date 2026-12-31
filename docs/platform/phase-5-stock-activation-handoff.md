# Phase 5 correction — Stock: activation waits for the clean-up

31 December 2026. For the Platform agent. **Status: merged to `main` from the branch `fix/phase-5-activation-cleanup` at the owner's request. Not
pinned or approved by Platform:** its current release still points at the older check.

| | |
|---|---|
| Change | The branch `fix/phase-5-activation-cleanup`. The tests ran on the same files before they were committed |
| Base commit | `6c33f4829c887c1c1cd3e9789c3b4518c09ff05d`, the verified baseline. There was no other work on `main` |
| Access used in the tests | `f1372c2f44f088821716e95893a50cb1f51bdcb1` |
| Compared with | Platform's `release.lock.json`, SHA-256 `e91ca22202d339c3c6721b75f58ddafa31f4cb63db22677ab0ec6587d0443a4d` |

## The defect

`checks/activation.sql` took a scheduled job that had never run as good. Reproduced before any change, on a new local installation with the
published `preview-cleanup.sql` run once and 0 runs in the history:

```
ok   clean-up: every 10 minutes; it has not run yet: look again in 10 minutes
READY: the database is what the operator said.          (psql exit 0)
```

It also said `READY` after a success of any age, with a run in the future or without an end, with a second job for the same work under another
name, with a job or a run of another user, and with only an attempt on its way.

## Files

| Path | Before (SHA-256) | After (SHA-256) |
|---|---|---|
| `supabase/module/checks/activation.sql` **(pinned)** | `da79988b0a44c64d7313234afd2a586de8aed46158699e60242b41d3a3cfcae5` | `2f7d0374bc8d07583195252bbf1cfa96ae0a849148c222094adb9ad01eb4942d` |
| `tests/standalone/activation.sh` | `faca44c5d0e95d29ca59f14033a6ed62bfb83dcb589fe12b42382ed3157058a1` | `013597529bc551df6142b42e5f5662e11cf6b88fc43a74c868b47faaa3243a9c` |
| `tests/standalone/preview-cleanup.sh` | `ff33545c69e191bdb429f715b6307fc2a293d821c541fb7a53e30bd37218679e` | `778a63f869befe0a456b6571016deac7f841c7048992db5b59a52c54a09e6090` |

Guidance: `docs/deployment/activation-readiness.md`, `docs/platform/standalone-provisioning.md`, `docs/platform/phase-3-fixes-handoff.md`,
`.claude/skills/rhino-stock/platform.md`, and this new file.

**`checks/activation.sql` is the only one of the 39 pinned inputs that changed.** The other 38 equal the lock, `module.json`,
`maintenance/preview-cleanup.sql`, the installer, the migrations and both expected catalogs included. No migration, no catalog change, no app change.

## Contract

Unchanged: `psql` variables `source`, `origin`, `migration` and the optional `cleanup`, by `-v` or `\set`; one read-only transaction that
rolls back; every fault in one answer as `STOP <area>: …`; `READY:` with exit 0. A `STOP` is an SQL error: with `ON_ERROR_STOP=1`, `psql` ends with 3.
Rhino products have nothing to schedule and answer as before.

With standalone products and `pg_cron`, `READY` now needs all of this:

| | Rule |
|---|---|
| Extension | `pg_cron` is installed in this database, and the role that asks can read all its jobs and runs. No privilege, or row security that would hide other people's jobs, stops |
| One job | Exactly one job in `cron.job` is named `stock-preview-cleanup` or has `stock_purge_product_previews` in its statement |
| The published one | That name, `*/10 * * * *`, `SELECT private.stock_purge_product_previews()`, `current_database()`, run as the owner of that function (`postgres`), active |
| Its last finished run | The highest `runid` of that `jobid` whose status is not `starting`, `running`, `connecting` or `sending`. Any other status counts as finished, null included |
| Is of this job | The run's database, user and statement are the job's |
| Succeeded | Status `succeeded`. An older success never counts after something newer |
| Is recent | `end_time` from `now() - 20 minutes` to `now()`, both included, `now()` being the start of the transaction. Null, infinite and future stop |
| Nothing overdue | As before: no review expired more than an hour ago |

The answer names what is wrong, what to do and when to check again. It never repeats a run's message, a job's statement or a user name.

Reasons after `STOP clean-up:`: `pg_cron is not enabled` · `pg_cron's jobs and runs cannot be read completely` ·
`the job stock-preview-cleanup is missing` · `<n> jobs have its name or do its work` · `the job stock-preview-cleanup is not the one of …: schedule, statement, database, owner` ·
`the job stock-preview-cleanup is off` · `the job has not finished a run yet` · `the last run was not of this job as it is now` · `the last run failed` ·
`the last run did not succeed` · `the last run does not say when it ended` · `the last run ended in the future` · `the last run succeeded too long ago` ·
`what it needs is not in this database` · `<n> abandoned import(s) should be gone already`.

`cleanup=elsewhere` stays as an operator's explicit choice. It answers `note clean-up: … NOT checked here` and can be `READY`: that is no evidence of the
clean-up. **Platform must never pass it.** The check cannot know who is asking, so it cannot refuse it.

## What changes for Platform

1. Showing Stock right after scheduling is now a `STOP`. Schedule, wait for the next run (minutes 0, 10, 20…: at most 10 minutes), check, show. A `STOP` for
   `has not finished a run yet` is a normal wait, not a failed installation. `tests/onboarding-live.ts` expects the old behaviour.
2. `READY` is true when it is asked. Time can pass before Stock is shown, so Platform's own look inside the transaction that shows it is still needed.
   Platform says that it compares with `clock_timestamp()`, read after the run, instead of `now()`. That is compatible: here a run that ends while the check
   is being asked can only give a `STOP` that goes away when it is asked again.
3. Running `preview-cleanup.sql` again **does not turn on a job that is off** (seen on `pg_cron` 1.6.4; the older guidance said it did). Remove it with
   `cron.unschedule` first. The new job has a new `jobid`, so it needs a run of its own.
4. `activation.sql` still does not look for drift: `verify`, `security` and `drift` go before it, as in the Phase 5C handoff.
5. Pin the merge commit of that branch, in a new candidate with its own approval.

## Results

All local, synthetic, on three disposable Supabase projects made for this and removed afterwards: the containers (64), volumes (27) and networks (16) of the computer are the same as before. Live suites ran one at a time; unit tests,
types and lint ran beside them, and the scheduler proof waited on customer B while customer A was tested.

| Command | Result |
|---|---|
| New tests with the old check | Fail as they should: `preview-cleanup.sh` at `scheduled, and it never ran`, and `activation.sh` in each new situation above |
| `npm run test:standalone:db -- customer-b` (standalone) | Exit 0; both `[preview-cleanup] PASS` and `[activation] PASS` |
| `npm run test:standalone:db -- customer-a` (rhino) | Exit 0; clean-up refused, `[activation] PASS` |
| 25 changes that each remove or move one rule of the check | All 25 caught by `activation.sh` |
| `npm test` | 261 of 261 |
| `npx tsc --noEmit`, `npm run lint` | Clean |
| `npm run test:integrity` | Customer A 35 of 35, customer B 35 of 35 |
| `npm run test:equivalence` | Pass: 244 replay facts with the 36 allowed differences, both customers match `expected/`, two rebuilds give the same 534 facts |
| Values by `\set` on standard input, as Platform gives them | `STOP` exit 3; `READY` exit 0 (tried there with `cleanup=elsewhere`; with `pg_cron` it was tried with `-v`) |
| `git diff --check` | Clean, this file included |

**The scheduler itself, at the published interval** (customer B, nothing shortened, no row written by hand in the history):

| | 17:52:58 UTC | 18:00:01 UTC |
|---|---|---|
| Successful runs of the job in 20 minutes | 0 | 1, ended 18:00:00 |
| The check | `STOP clean-up: the job has not finished a run yet`, exit 3 | `READY`, exit 0 |
| Expired reviews | 25 | 0 |
| Live review · 16 receipts · launcher (hidden) | — | Kept · identical · still hidden |
| Job | The published name, interval, statement, user and database, active | The same |

`preview-cleanup.sh` repeats it in every run of the suite with real runs of the scheduler, at one second, and puts the published interval back before
each check; there a real failure stops it too, and a later real success makes it ready. `activation.sh` writes **synthetic** history rows, inside
transactions that are rolled back, only for exact times (20 minutes is ready, a microsecond more is not) and for states that cannot be made on demand.

Along the way: three mistakes of the new tests themselves were corrected (left-over reviews, a fixture under the wrong owner, scheduling with the
function away), and one `test:integrity` did not start because of a typing error in the command; the results above are the later, complete runs.

## Not done

- No hosted project: `pg_cron` there, its version, whether `postgres` bypasses row security there (without it, the check stops), and a paused project.
- The API and browser suites, the builds and the upgrade suites were not repeated: no app file, migration or installer file changed.
- `cron.job.nodename` and `nodeport` are not compared. Only a superuser can change them; `cron.schedule` always writes this server.
- `module.json` still says in a comment that an installation without the clean-up works. That is true of the app; it is pinned, so it was left.
- Platform's own enforcement, spending and batch reporting: Platform's.

## Reproduce

```bash
git diff 6c33f4829c887c1c1cd3e9789c3b4518c09ff05d..<merge commit>
```

In a clean clone at the merge commit: compare the SHA-256 values above, change project names and ports in the three `config.toml` files if other stacks
are up, and run the commands of the table. `test:standalone:db` erases its target: only a stack of your own.
