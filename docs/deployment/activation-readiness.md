# Before turning Stock on for a customer

For the operator who activates an installation: is this the right database, does it have what the app needs, and
will its people see what they should? One operator setup for each database; nothing here is shared between customers,
and nothing here is for Rhino (its database has no installation record: see
[production compatibility](../platform/production-compatibility.md)).

The checks only read. They were tried on this computer, on the two local test customers. **No hosted project was
tried:** `scripts/stock-db.sh` refuses any address that is not local, and the SQL files are what the Platform's
provisioner, or the operator with `psql`, runs on a hosted one.

## The order

| | Step | With what | Done when |
|---|---|---|---|
| 1 | Name the installation: customer, project ref, Stock address, product source, release | The installation's own record. Never what the database or the app says about itself | The five are written down |
| 2 | Bind app and database | [The project and its public key](README.md#the-project-and-its-public-key): project ref, key and address of the build | The key belongs to that project |
| 3 | Install, or bring up to date | `scripts/stock-db.sh install` (local), the Platform's provisioner (hosted) | It ends without an error; a failure leaves the migration that failed, and its ledger records, undone |
| 4 | Verify | `stock-db.sh verify`, `security`, `drift`; on a hosted project `checks/verify.sql`, `security.sql` and `catalog.sql` | The three pass |
| 5 | Schedule the clean-up (standalone products only) | `supabase/module/maintenance/preview-cleanup.sql`, once | Step 6 says `ok clean-up` |
| 6 | **Check that it is ready** | `supabase/module/checks/activation.sql`, below | It ends in `READY` |
| 7 | Deploy the app of that release | The settings of [Deploying Stock](README.md) | The build ends; it refuses missing or mismatched settings |
| 8 | Try it as a person | Sign in; print one label; read its QR code with a phone: it opens `<Stock address>/p/1` | The label holds this customer's address |
| 9 | Show it in the launcher | Access → connected apps → Stock active | People see the link |

The database goes first and the app after it, every time: the app calls functions that the migrations create.

## The check

```bash
psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 \
  -v source=standalone \
  -v origin=https://stock.customer.example \
  -v migration=20261228000002 \
  -f supabase/module/checks/activation.sql
```

Run it as the owner of the database objects (`postgres`), from the checkout of the release that is being activated. Give
it what step 1 wrote down: it is useful because it compares. `migration` is the 14 digits of the last file in
`supabase/migrations`. It opens a read-only transaction and ends with a rollback.

```
NOTICE:  note identity: database postgres on this server, Stock installed on 2026-12-28 21:04 UTC; compare both with …
NOTICE:  ok   origin: Stock is registered at https://stock.customer.example
NOTICE:  ok   product source: standalone
NOTICE:  ok   migrations: up to 20261228000002
NOTICE:  ok   migrations: both ledgers say the same
NOTICE:  note launcher: Stock is hidden in Access's launcher. …
NOTICE:  note people: 6 with a role, 6 of them see the inventory …
NOTICE:  ok   clean-up: every 10 minutes; last run succeeded at 2026-12-28 21:10 UTC
NOTICE:  READY: the database is what the operator said. …
```

Any `STOP` makes `psql` end with an error, and all of them are listed together.

| STOP | What it means | Recovery |
|---|---|---|
| `identity: … looks like the Rhino database` / `not installed` | Wrong connection, or step 3 did not happen | Go back to step 1. Never install over it |
| `origin: this database registers Stock at …` | Another customer's database, or the address was never set or changed | First rule out the wrong database. If it is the right one, correct the address in Access's connected apps. The address is printed on every label: after the first label it does not change |
| `… is registered at the same address as Stock` | Two apps with one address | Correct the other one in Access |
| `product source: installed with …` | It was installed for another kind of catalog | It cannot be switched. While the installation is empty, install again in an empty project |
| `migrations: … is not applied here` | The app of this release would call what does not exist | `install`; it applies the pending ones, oldest first |
| `migrations: the database is at …, after …` | The checkout is older than the database | Use the release that the database has. Do not go back: an older app may show less, but the ledgers never go back |
| `the two ledgers do not say the same` | One of them was changed by hand | Stop. [Recovery](../platform/standalone-provisioning.md). Never insert or change a row to make them agree |
| `clean-up: …` | See below | See below |

`note` lines are facts to compare, not faults. Hidden in the launcher is only a missing link: a person with permissions who
knows the address can enter. To keep people out, do not give them permissions.

## The clean-up of import reviews

Only with standalone products. A review of an imported file that nobody confirmed expires after 30 minutes and can no longer be
used; the scheduled job deletes its rows. It needs no app and no key, and does at most 500 for each run.

| | |
|---|---|
| Set up, once for each database | `psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/module/maintenance/preview-cleanup.sql`. Running it again replaces the job |
| Verify the schedule | The check above: the job exists once, is active, has the interval and the statement of that file, and its last run did not fail. Just after scheduling it says `it has not run yet`: look again in 10 minutes |
| Verify the result | The check above also counts reviews that expired more than an hour ago. There should be none, whoever runs the clean-up |
| Another scheduler | `-v cleanup=elsewhere`, and schedule `SELECT private.stock_purge_product_previews()` there, as the owner |
| It failed | `SELECT status, return_message, start_time FROM cron.job_run_details ORDER BY runid DESC LIMIT 5;`. A failed run changes nothing and the next one catches up |
| Many are waiting | `SELECT private.stock_purge_product_previews(10000);` until it answers 0 |
| Missing after a restore or a move | Run the file again: jobs are not part of a dump of Stock |
| Stop it | `SELECT cron.unschedule('stock-preview-cleanup');` Nothing else depends on it |

What it never deletes, and why it is not part of the installer: [Phase 3 fixes, "Cleanup"](../platform/phase-3-fixes-handoff.md#5-cleanup).

## Who will stop seeing the inventory

`20261228000002_stock_inventory_view_permission.sql` makes the database respect an individual denial of
`stock.view.inventory`, and a role that does not have it. Every role has it when Access and Stock are installed, so usually
nobody notices. Look before applying it to a database that people already use, **Rhino's included**:

```bash
psql "$DB_URL" -X -f supabase/module/checks/inventory-viewers.sql
```

It lists each person with a role who does not have the permission, with the reason. No rows: nobody notices. It only reads, and
it prints e-mail addresses: keep the answer private. For each person listed, decide in Access: leave the denial, and it
starts to be true, or remove it before the migration. What such a person can still do:
[Seeing the inventory](../platform/security-model.md#seeing-the-inventory).

## Going back

- **A migration failed.** Nothing of it stayed, nor its ledger records; those before it did. Correct the cause and run
  `install` again: it goes on from there. The app of the previous release keeps working meanwhile.
- **The app is wrong.** Deploy the previous build. The database can stay ahead: the app of Phase 3 works on a database with
  `20261228000002` (people without a denial notice nothing; a person with one sees empty lists instead of an explanation).
- **The migration is wrong.** In a module installation, a newer migration; never the undo files, which are for the Rhino
  database alone.
- **The wrong people see it.** Permissions, in Access. It takes effect in the next request, and in a page that is already
  open as soon as the person returns to it.

## Tried

`tests/standalone/activation.sh`, part of `npm run test:standalone:db` for both customers: ready as installed; another
customer's address, no address, a shared address, the other product source, a missing migration, an older checkout, ledgers that
disagree, no installation record, no `pg_cron`, no job, another job, and abandoned reviews are each refused with their reason;
a hidden launcher and denied people are notes; the list of people names exactly those that Access refuses; nothing
in the database changes. The job itself running, failing and catching up: `tests/standalone/preview-cleanup.sh`.
