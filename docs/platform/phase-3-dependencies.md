# Phase 3 dependencies (operating many customers)

Recorded during Phase 1B; none is needed for a first standalone customer.

| Topic | Today | Needed later |
|---|---|---|
| Product catalogue management | Owner-only `private.stock_put_product`; no UI, no importer | Import (spreadsheet), product admin UI, or a shared catalogue module implementing the [product interface](product-interface.md) |
| Switching product source | Refused | Migration tool that maps piece → product ids between sources |
| Read policy model | `current_user_hierarchy_level() >= 10` | Decide with Access whether reads should require `stock.view.inventory` (equivalent today only because every role holds it) |
| Legacy objects | `service_role` grants on Rhino, `inventory_*` names, `enforce_product_stock_permissions` in `public` | Production-side clean-up decision ([dependency matrix](dependency-matrix.md), candidates) |
| Fleet upgrades | `stock-db.sh install` per database | Provisioner loop over customers using `module.json`, status and drift reporting |
| Observability | none per customer | Per-installation health: ledger version, drift, security check |
| Backups / restore drills | Supabase project defaults | Documented per customer |
| Baseline renewal | single baseline (`20261220000001`) | New cut-off when replaying migrations becomes slow ([migration strategy](migration-strategy.md)) |
| Cross-module security review | Access and Stock each check their own objects | Shared reviewed lists (Phase 1C) |
