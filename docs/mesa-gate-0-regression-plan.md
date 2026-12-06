# Mesa Gate 0 regression evidence and fix plan

Scope: read the working tree, reproduce ordinary workflow defects using disposable local fixtures, and plan fixes. Production implementation requires a separate approval. All paths are relative to the repository root. Line numbers refer to the working tree inspected for this plan.

## Starting Git state

HEAD was `1374411`. `git status --short` showed no staged changes. The following paths were already modified or untracked before this task.

| State | Existing paths |
|---|---|
| Modified client | `client/public/theme-init.js`, `client/src/hooks/useOrderSocket.ts`, `client/src/lib/audio.ts`, `client/src/lib/demoData.ts`, `client/src/pages/DemoPage.tsx`, `client/src/pages/LandingPage.tsx`, `client/src/pages/customer/CheckoutPage.tsx`, `client/src/pages/dashboard/FloorMapPage.tsx`, `client/src/pages/dashboard/OrdersPage.tsx` |
| Modified server | `server/src/app.integration.test.ts`, `server/src/categoryOptimization.integration.test.ts`, `server/src/fullFeatureLoadtest.ts`, `server/src/hotelAndShiftControl.integration.test.ts`, `server/src/routes/orders.ts`, `server/src/routes/restaurant.ts` |
| Untracked | `MESA_ARCHITECTURE_AUDIT.md`, `client/src/components/StaffAlertControls.tsx`, `client/src/hooks/useStaffAlertAudio.ts`, `client/src/lib/audio.test.ts`, `client/src/lib/demoWorkflow.test.ts`, `client/src/lib/demoWorkflow.ts`, `client/src/vite-env.d.ts`, `server/src/liveReadProbe.mjs`, `server/src/liveTrialSetup.mjs`, `server/src/liveTrialSignup.mjs` |

This task adds this plan and `server/src/gate0.regression.integration.test.ts`. The test suite is opt-in while the known red cases await fixes. It uses the real Express routes, storage, and session middleware with disposable MongoDB and an in-memory HTTP session store. The queue tests seed fixtures directly to avoid unrelated side effects. The concurrency tests assert externally visible results. The settlement test controls the ordering at the Mongo write boundary, with both requests still committing through the application.

## Observed results

| ID | Evidence |
|---|---|
| C1 | Reproduced through the owner API. A price-only PATCH cleared description, stock, variants and add-ons and turned a disabled dish on. A price-only PATCH on a coded dish returned HTTP 409. |
| P1 | Reproduced through staff GETs. With 101 new orders and 31 pending requests, the API returned 100 and 30 respectively. Both responses omitted the oldest pending entry. |
| S3 | Static finding. The source applies inconsistent bill scope to guest reads and Socket.io audiences. Runtime behavior and any production exposure remain unverified. |
| S5 | Two local diners confirming the same shared snapshot both received HTTP 201 and the staff list contained two tickets. Both add-on selections survived simultaneous adds to an empty cart in the recorded runs. When the cart already contained that dish, only the butter configuration remained. The original line and cheese selection were lost. |
| S6 | Under a controlled interleaving, the kitchen transition to PREPARING succeeded, then cash settlement left the saved order PAID and ACCEPTED. Newly added coverage uses no payment gateway. |

**Test record.** The opt-in suite ended with 7 failures on defect assertions and 1 pass (the empty-cart case). The regular server suite passed 71 tests across 24 files with the 8 opt-in cases skipped; the client suite passed all 10 tests across 4 files. The initial full run at default concurrency had eight test timeouts and one setup-hook timeout across the password, auth, production reliability, and hotel/shift suites. The lower-concurrency rerun passed with a 20-second test timeout and 30-second hook timeout. No existing test timeout or configuration was edited.

Reproduce the opt-in run from PowerShell:

```powershell
$env:MESA_GATE0_REGRESSION = '1'
$env:MONGOMS_RUNTIME_DOWNLOAD = 'false'
npm run test -w server -- src/gate0.regression.integration.test.ts --maxWorkers=1 --testTimeout=30000 --hookTimeout=30000
```

## Finding references and smallest proposed fixes

| ID | Evidence in the current code | Smallest fix to approve | Exact initial file scope |
|---|---|---|---|
| C1 · High | `server/src/routes/catalog.ts:26–27,267–272,325,394–413` derives patch schemas from create defaults. The menu handler applies parsed fields to MongoDB and enforces the EAN lock against the parsed input. | Give menu and category PATCH schemas optional fields without create defaults. Preserve explicit clears and false, reject empty/unknown-only updates, and keep the existing intentional availability rule for actual stock edits. | `server/src/routes/catalog.ts`, `server/src/gate0.regression.integration.test.ts`. |
| P1 · High | `server/src/routes/orders.ts:335–341` sorts newest first and limits to 100. `server/src/routes/restaurant.ts:474–491` does the same at 30 pending requests. No continuation appears in either list. The socket cache limits its own array in `client/src/hooks/useOrderSocket.ts:52–63`. | Serve oldest first for actionable statuses, add a stable `createdAt,_id` cursor and `nextCursor`, retain legacy array fields, and show remaining work. Keep history newest first. For staff boards, invalidate cursor pages on live events instead of blindly prepending/truncating them. | `server/src/routes/orders.ts`, `server/src/routes/restaurant.ts`, `client/src/pages/dashboard/OrdersPage.tsx`, `client/src/hooks/useOrderSocket.ts`, `server/src/gate0.regression.integration.test.ts`. Index files only if query plans warrant them (below). |
| S3 · High | Static review: `server/src/routes/orders.ts:223–300` scopes guest order operations inconsistently compared with the bill-scoped list. `server/src/app.ts:251–273` uses table rooms and staff active checks. `server/src/routes/orders.ts:590–618` reuses a serialized order for settlement notifications. `server/src/middleware/auth.ts:10–20,70–129` supplies the REST session checks. Runtime exposure was not exercised in this task. | Centralize a tenant/table/bill access predicate for all guest order reads and payment actions. Restrict settlement events to the authorized bill audience and minimal fields. Match current REST revocation checks for open staff sockets. Exercise positive authorization and revocation flows and review negative tests jointly before rollout. | `server/src/middleware/auth.ts`, `server/src/routes/orders.ts`, `server/src/app.ts`, `client/src/hooks/useOrderSocket.ts`, `client/src/pages/customer/TrackingPage.tsx`, `server/src/app.integration.test.ts`. |
| S5 · High | `server/src/routes/customer.ts:809–894` identifies cart lines by item plus variant and replaces add-ons/quantity. `server/src/routes/orders.ts:109–220` deduplicates by customer session/key and clears cart after persistence. `server/src/models/Order.ts:67–73` confirms that a shared table has no independent checkout claim. | First key lines by stable configuration/line ID and use delta operations for increments, with explicit versioned edits. Then introduce one atomic checkout claim per tenant/table/tab/cart generation and clear only the claimed snapshot. Resolve retries to the same committed order or return an explicit stale-cart response. Continue to validate prices/stock server-side. | `server/src/models/TableCart.ts`, `server/src/models/Order.ts`, `server/src/routes/customer.ts`, `server/src/routes/orders.ts`, `server/src/utils/stockControl.ts`, `client/src/types.ts`, `client/src/pages/customer/MenuPage.tsx`, `client/src/pages/customer/CheckoutPage.tsx`, `server/src/gate0.regression.integration.test.ts`. |
| S6 · High | `server/src/routes/orders.ts:538–575` reads status, then repeats it in the payment update without requiring that it stayed current. `orders.ts:577–596` writes table clearing conditionally but publishes clearing regardless. | Remove the kitchen status write from settlement and record settlement separately from kitchen transition history. Retain the unpaid guard and rejected-order guard. Derive and publish clearing only when business rules and authoritative table state agree. | `server/src/routes/orders.ts`, `server/src/gate0.regression.integration.test.ts`. If payment audit needs a new field or event, review `server/src/models/Order.ts`, `client/src/types.ts`, and consumers separately. |

## Fix order

1. **S3 alongside C1.** Make guest access consistent and stop partial catalog changes from resetting values. Verify separate-bill participants still receive their own updates and both dish-code and uncoded edits succeed.
2. **P1 and S6.** Put bounded queue navigation and the payment/state fix in separate changes. Verify counts across pages, and interleavings for cancel, settle and deliver. Run the existing staff and register tests.
3. **S5.** Land cart configuration identity and revision handling first. Ship the checkout claim behind a per-restaurant rollout control with old/new contract compatibility. Test retries, transaction interruption and preservation of late cart edits before enabling it. Keep the two failure signals separate in monitoring.

## Migration, compatibility and rollback

| ID | Database requirements | Compatibility and rollback |
|---|---|---|
| C1 | Schema migration unnecessary. A read-only audit may identify suspicious fields already reset, but omitted historic values cannot be reliably derived. | Preserve documented explicit null/false behavior. Roll forward for compatibility issues. Recover already lost values from an approved backup or owner review rather than bulk rewriting live menus. |
| P1 | Measure explain plans before any index change. If needed add `{restaurantId,status,createdAt,_id}` indexes to `server/src/models/Order.ts` and `server/src/models/ServiceRequest.ts`, after checking actual filter and sort directions. No history rewrite. | Keep legacy response arrays and introduce cursor metadata additively. Use a board-policy flag and restore previous view on rollback while leaving additive indexes in place. Oldest-first intentionally changes operator ordering. |
| S3 | Existing orders and sessions have bill identifiers. Review how legacy missing identifiers map to the authorized main bill. Use a dry-run count before any optional backfill. | All authorized customer views need to switch to minimal invalidation events. Stale clients may need a forced refresh or reconnect. On regression, fall back to authorized polling, keeping the tighter authorization active. |
| S6 | Removing the status write needs no data migration. Existing settled/order history stays intact. Reconcile suspicious discrepancies with staff before correcting records. | Maintain settlement response shape and compare gateway, staff and table-clearing views. Roll forward if notification compatibility fails. Avoid re-enabling stale status writes. |
| S5 | Add a version/configuration identity to active carts with legacy interpretation, and an optional durable claim key with a partial unique index or a separate tenant-scoped claim collection. Confirm Mongo transaction support and demonstrate claim/order/inventory atomicity or a recoverable journal before rollout. Existing orders and receipts retain their snapshots and existing idempotency keys. | Legacy clients must refresh/retry explicitly, and checkout protection must apply to every active writer. Canary by venue, pause new claims before rollback, drain/reconcile in-flight claims and only then switch clients/readers. Keep completed orders and unique claim ledger; never replay paid or fulfilled work from a rollback. |

## Pending evidence

- C1 category PATCH shares the schema pattern. Its route behavior is outside this focused suite.
- S3 has source evidence of inconsistent scoping. No cross-bill access or data disclosure test was run as part of this task, and the local baseline cannot certify deployed behavior.
- S5 clearing an edit that arrives during checkout and the correlation of prior `DUPLICATE_RECORD` responses with a specific index require separate evidence. The new tests distinguish same-cart double submission from random order-number collision.
- S6 premature clearing notification is source evidence, separate from the status interleaving test. Real provider attempts, reconciliation and production latency remain outside this gate.

Implementation and deployment are pending product-owner approval.
