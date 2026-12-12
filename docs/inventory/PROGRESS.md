# Unified smart inventory

Baseline f6d929fc98fdf44daeecdf773e0a52b95c7aa87f. Original workspace has local OrdersPage and audio test edits. Inventory work is isolated on codex/unified-inventory.

## Evidence and decisions

- inventoryIntelligence.recipeCapacity already combines duplicate ingredients, yield and wastage. recipes.ts exposes it to the inventory dashboard.
- stockControl decrements daily dish stock separately and can write the manual available flag. Keep owner intent separate from calculated capacity.
- orders.ts calls deductRecipeInventoryForOrder asynchronously from two order paths. Current consumption does not guarantee strict admission. inventoryWrite uses replica-set transactions and a process-local standalone fallback.
- reorderSuggestion uses 30 days of usage and a seven-day target. It lacks unit, purchase pack, lead time and safety stock inputs.
- Preserve existing index definitions and tenant-scoped ledger. Default to Smart Advisory. Keep cash, gateway and kitchen transitions independent of inventory settlement.

## Verification queue

1. Whole-piece buying suggestions complete in 9833bcf. Focused test reproduced 2.47 pieces; now returns 3. Fractional weights and zero demand remain supported. Vitest inventory unit + phase 2 integration suite: 6 passed. Server type check passed after resolving existing workspace-specific dependencies.
2. Purchase-pack, lead-time and buffer settings, forecast and display.
3. Unified availability contract, daily cap, reservations, limiting ingredients and manual override.
4. Manual, Smart Advisory and Automatic Strict policy for all ordering paths. Owner decision: dishes without recipes and daily limits stay on manual availability and show Untracked even in Strict.
5. Atomic full-cart reservation with immutable recipe snapshots, consumption, reversal, durable recovery and concurrent retries.
6. Customer menu, staff ordering, checkout, KDS and dashboard integration, affected dishes, deduplicated alerts and post-commit events.
7. Verify multi-tenant concurrency, legacy database startup, full regression and production build before deployment. Verify exact Render commit, startup, health and authenticated flow.

## Release status

Open. Production has not been changed by this branch.

## Lifecycle decisions

Guest NEW reserves raw stock immediately. Acceptance consumes the reservation without another debit. Rejection releases the original quantities. Staff orders start consumed. Manual mode keeps owner flags and daily caps, skipping automated ingredient deductions. Recover pending work on startup and periodically for interrupted operations where needed. Use transactions for multi-document writes on replica sets. Standalone development cannot guarantee transactional strict mode.

## Alert verification
The zero-stock Paneer Tikka test initially found no operational alert. It now finds one stable ingredient warning, no leak to the second tenant, and no warning after reconciliation. Ten tests passed across the recipe integration and operational alert suites. Test assertions share the phase 2 integration file with the purchasing iteration.

## Live menu updates
Alerts landed in 9ad5022. Purchase calculation and controls landed in 2cf1955 and 2900109. The Socket.io integration test timed out before implementation. It now passes for authenticated staff and customer sockets, without sending any ingredient payload or event to another restaurant. Reconnect invalidates menu queries. Burst updates are grouped over 200 ms.

## Dashboard consistency
Live invalidation and shared regression tests landed in 4c73b09. The recipe dashboard test failed on the missing mode field. After switching to the same availability function as the menu, all ten recipe and mode tests passed, including 25 possible portions capped at 3 and manual pause. A transient suite failure called the removed async helper. Its replacement checks repeated recovery against recorded balances.

## Transaction verification
The menu and owner controls landed in 074474d, dashboard projection in d9eb01c, shared tests in 0115d3d and reservation lifecycle in af2cb51. The replica-set test covers shared ingredients, two tenant races, rollback after a failed save, recipe edits, repeated recovery and manual/advisory behavior. Standalone strict checkout originally returned 201 despite absent transaction support. The new guard returns 503 for tracked stock before writing. Twelve focused tests passed. The first full run overlapped edits and other database tests and timed out in two suites (stale claim and MongoDB startup). An isolated rerun is required.

## Shared portion arithmetic
The strict standalone guard is ef5403d. An absolute tolerance produced ten portions from zero stock for a tiny ingredient amount. The same yield and wastage calculation now serves capacity and cart admission. Relative comparisons keep zero stock at zero. Thirteen tests passed across inventory math and replica-set checkout.

## Staff wording
Shared calculation landed in bf1593d. The UI review found a remaining In stock badge alongside advisory warnings. Both client tests failed before correcting the shared labels. All 14 client tests and client type checking passed after the change. Staff now see sale status, daily balance, recipe portions, limiting ingredient, manual pause or untracked status.

## Menu write responses and restocking
Staff wording is f45b869. Gate 0 initially returned 143 passes and one obsolete expectation that restocking reopens a deliberately paused item. Owner pauses take priority. Replaced that expectation with checks covering pause, explicit reopening, exhaustion and restocking. The expanded test failed because PATCH omitted manualAvailable. Menu mutations and staff socket updates now return the same effective availability as the list. Gate 0 passed on rerun. Legacy records already saved as unavailable stay paused until explicitly reopened because prior intent cannot be inferred safely.

Production build, lint and 14 client tests passed. The first full rerun passed 142 tests but the test database timed out starting for two ETA cases. Both passed in the next serial run. Render confirmed TryMesa, main, f6d929f and the authenticated test restaurant displayed 2.47 pcs for Ladi Pav before release.

Rollback guidance
- Before reverting, pause new checkouts and finish or reconcile outstanding RESERVED orders using this version. Older builds cannot release these snapshots. Keep the inventory ledger and order data intact.
- Restore the prior Render release f6d929f if necessary. Verify database health, order access, daily limits and ingredient balances. No destructive migrations or index replacements.
- Replica sets provide transactional recovery. Standalone development has process-local compensation only. Strict tracked checkout refuses standalone storage. Do not use standalone storage for production.
