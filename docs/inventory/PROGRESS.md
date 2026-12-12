# Unified smart inventory

Baseline f6d929fc98fdf44daeecdf773e0a52b95c7aa87f. Original workspace has local OrdersPage and audio test edits. Inventory work is isolated on codex/unified-inventory.

## Evidence and decisions

- inventoryIntelligence.recipeCapacity already combines duplicate ingredients, yield and wastage. recipes.ts exposes it to the inventory dashboard.
- stockControl decrements daily dish stock separately and can write the manual available flag. Keep owner intent separate from calculated capacity.
- orders.ts calls deductRecipeInventoryForOrder asynchronously from two order paths. Current consumption does not guarantee strict admission. inventoryWrite uses replica-set transactions and a process-local standalone fallback.
- reorderSuggestion uses 30 days of usage and a seven-day target. It lacks unit, purchase pack, lead time and safety stock inputs.
- Preserve existing index definitions and tenant-scoped ledger. Default to Smart Advisory. Keep cash, gateway and kitchen transitions independent of inventory settlement.

## Verification queue

1. Whole-piece buying suggestions complete. Focused test reproduced 2.47 pieces; now returns 3. Fractional weights and zero demand remain supported. Vitest inventory unit + phase 2 integration suite: 6 passed. Server type check passed after resolving existing workspace-specific dependencies.
2. Purchase-pack, lead-time and buffer settings, forecast and display.
3. Unified availability contract, daily cap, reservations, limiting ingredients and manual override.
4. Manual, Smart Advisory and Automatic Strict policy for all ordering paths. Decide strict handling for legacy dishes without tracked stock.
5. Atomic full-cart reservation with immutable recipe snapshots, consumption, reversal, durable recovery and concurrent retries.
6. Customer menu, staff ordering, checkout, KDS and dashboard integration, affected dishes, deduplicated alerts and post-commit events.
7. Verify multi-tenant concurrency, legacy database startup, full regression and production build before deployment. Verify exact Render commit, startup, health and authenticated flow.

## Release status

Open. Production has not been changed by this branch.

