# Mesa Phase 1: Complete Master Food Catalog & EAN/GTIN Intelligence System — Implementation Report

**Branch:** `feat/phase1-master-catalog` (checkpoint tag: `checkpoint/pre-phase1` at `fa4fc4d`)
**Date:** 7 December 2026

---

## 1. Executive Summary
Mesa Phase 1 has been designed, implemented, integrated, and verified across the full stack (MongoDB/Mongoose models, Express REST APIs, external barcode provider adapters, idempotent migration tooling, React/TypeScript UI, and automated unit + integration tests) while preserving all existing QR ordering, KDS, billing, and Gate 0 concurrency/security guarantees.

**Verification totals (post-final-edit):**
- **Server:** `tsc --noEmit`, `eslint src`, `tsc -p tsconfig.build.json`, and **30 / 30 test files (112 / 112 tests, 0 skipped)** passed.
- **Client:** `tsc --noEmit`, `eslint src`, `vite build`, and **4 / 4 test files (10 / 10 tests)** passed.

---

## 2. Architecture and Design Decisions
- **Modular Monolith Extension:** Extended the existing React/Express/MongoDB monolith without adding Redis, Elasticsearch, microservices, or paid infrastructure.
- **Consolidated Source of Truth:** Extended `MasterMenuItem` and `MenuItem` additively rather than duplicating catalog tables, while adding dedicated canonical models (`MasterIngredient`, `PackagedProduct`, `FoodIdentifier`, `FoodAlias`, `FoodCategory`, `FoodTranslation`, `FoodSource`, `FoodRevision`, `RestaurantCatalogMapping`, `CatalogReviewQueue`).
- **Namespace-Separated Identities:**
  - **Packaged Products:** GS1 Mod-10 validated GTIN-8/12/13/14 stored with canonical 14-digit zero-padded `gtin14` (`validateGtin`). Syntax validation is explicitly separated from `identityVerified`.
  - **Prepared Dishes:** Immutable internal `MFD-XXXXXXXX` (`generateMesaFoodId`), non-colliding with numeric GTINs.
  - **Raw Ingredients:** Independent `ING-XXXXXXXX` (`generateIngredientId`) that can link to packaged products without becoming packaged products.
- **Hybrid Override Protection:** `Shared Master Catalog -> RestaurantCatalogMapping -> MenuItem`. Master updates never overwrite restaurant selling prices, variants, add-ons, or availability; restaurants opt in to adopting metadata revisions (`POST /api/catalog-intel/menu/:menuItemId/adopt-revision`).

---

## 3. Feature-by-Feature Completion Matrix
| Area | Status | Notes |
|---|---|---|
| 3.1 Canonical Food Identity (GTIN-8/12/13/14, `MFD-`, `ING-`) | **Implemented & Tested** | `server/src/utils/foodIdentity.ts` + `foodIdentity.test.ts` |
| 3.2 Canonical MongoDB Models (10 new + 2 extended) | **Implemented & Tested** | `MasterCatalog.ts`, `MasterMenuItem.ts`, `MenuItem.ts` |
| 3.3 Hybrid Master Catalog & Restaurant Overrides | **Implemented & Tested** | Link, unlink, re-link, custom dishes, controlled revision adoption |
| 3.4 Duplicate Detection & Culinary Normalization | **Implemented & Tested** | `foodNormalization.ts`; modifier guard keeps `Paneer Tikka` vs `Paneer Tikka Masala` separate for human review |
| 3.5 EAN/GTIN Barcode Search & Camera Scanner | **Implemented & Tested** | `BarcodeScannerModal.tsx` (on-demand `getUserMedia` + `BarcodeDetector` + manual fallback) & `/api/catalog-intel/barcode/:code` |
| 3.6 External Product Data Sources | **Implemented (OFF live + GS1 Mock)** | `OpenFoodFactsProvider` (ODbL-1.0, 3s timeout, 15m TTL cache, `PROVISIONAL`) & `MockGs1IndiaProvider` (requires paid GS1 credentials) |
| 3.7 Master Catalog Search Engine | **Implemented & Tested** | Bounded paginated search across names, aliases, barcodes, `MFD-` IDs, translations, and restaurant overrides |
| 3.8 Multilingual Food Catalog (`en`, `hi`, `mr` + extensible) | **Implemented & Tested** | `FoodTranslation` collection + fallback + missing-translation indicator |
| 3.9 Master Catalog Administration | **Implemented & Tested** | Strictly gated via `requireCatalogAdmin` (`platformAdmin` session); mounted on both `app.ts` and `adminServer.ts` |
| 3.10 Restaurant Catalog Experience | **Implemented & Built** | `CatalogIntelligencePage.tsx` + `MenuPage.tsx` integration |
| 3.11 Bulk CSV Import & Export | **Implemented & Tested** | `csvCatalog.ts` with dry-run, template download, row errors, duplicate skip, and formula-injection neutralization |
| 3.12 Data Provenance & Review Queue | **Implemented & Tested** | `FoodSource`, `provenance` metadata, `CatalogReviewQueue` approval/rejection |
| 3.13 Catalog Versioning & Auditability | **Implemented & Tested** | Optimistic `revision` concurrency (`409 REVISION_CONFLICT`), immutable `FoodRevision`, restore, merge redirects |
| 3.14 Future Phase Interfaces | **Implemented** | `MasterIngredient`, `subCategory`, `nutrition`, `FoodRevision` contracts ready for Phases 2–5 |

---

## 4. Exact Files Changed
- **Added (Server):**
  - `server/src/utils/foodIdentity.ts`
  - `server/src/utils/foodNormalization.ts`
  - `server/src/utils/foodIdentity.test.ts`
  - `server/src/utils/csvCatalog.ts`
  - `server/src/models/MasterCatalog.ts`
  - `server/src/services/barcodeProviders.ts`
  - `server/src/routes/catalogIntelligence.ts`
  - `server/src/migrations/phase1CatalogMigration.ts`
  - `server/src/phase1.masterCatalogIntelligence.integration.test.ts`
- **Modified (Server):**
  - `server/src/models/MasterMenuItem.ts`
  - `server/src/models/MenuItem.ts`
  - `server/src/app.ts`
  - `server/src/adminServer.ts`
- **Added (Client):**
  - `client/src/components/BarcodeScannerModal.tsx`
  - `client/src/pages/dashboard/CatalogIntelligencePage.tsx`
- **Modified (Client):**
  - `client/src/App.tsx`
  - `client/src/components/DashboardLayout.tsx`
  - `client/src/pages/dashboard/MenuPage.tsx`

---

## 5. Database Migration Details
- **Script:** `server/src/migrations/phase1CatalogMigration.ts` (`runPhase1CatalogMigration('dry-run' | 'execute' | 'rollback')`).
- **Additive changes:** `MasterMenuItem.mesaFoodId` (partial unique index `{ mesaFoodId: 1 }` where string), `normalizedName`, `recordType`, `verificationStatus`, `revision`, `mergedIntoId`, `provenance`; `MenuItem.masterRevisionAdopted`, `overriddenFields`, `catalogLinkStatus`.
- **Idempotency & Rollback:** Verified in `phase1.masterCatalogIntelligence.integration.test.ts` (`execute` twice yields `0` updates on second run; `rollback` removes additive mapping/identifier/translation/migration-revision records without touching `MenuItem` or `Order` data). Never runs automatically against production.

---

## 6. API Endpoint Inventory (`/api/catalog-intel`)
- `GET /search` (staff, rate-limited, paginated)
- `GET /foods/:id` & `GET /foods/:id/revisions` (staff, redirect-aware)
- `GET /barcode/:code` (staff, rate-limited, GTIN validation + local/external lookup)
- `POST /barcode/submit` (staff `canEditMenu`, duplicate-checked queue submission)
- `GET /ingredients` & `POST /submissions` (staff)
- `POST /menu/:menuItemId/link`, `DELETE /menu/:menuItemId/link`, `POST /menu/:menuItemId/adopt-revision` (staff `canEditMenu`, tenant-isolated)
- `GET /import-template.csv`, `GET /export.csv`, `POST /import.csv` (staff `canEditMenu`, formula-safe)
- **Platform Admin only (`requireCatalogAdmin`):**
  - `POST /admin/foods`, `PATCH /admin/foods/:id`, `POST /admin/foods/:id/restore/:revision`, `POST /admin/foods/merge`
  - `POST /admin/ingredients`, `POST /admin/translations`, `GET /admin/categories`
  - `GET /admin/duplicates`, `GET /admin/review-queue`, `POST /admin/review-queue/:id/decision`

---

## 7. Frontend Workflow Inventory
- **Catalog & GTIN Explorer (`/dashboard/catalog`):** Search, record type/dietary/language filters, pagination, Master Food Detail modal with revision history, menu linking/unlinking, and correction submission (`CatalogIntelligencePage.tsx`).
- **Barcode Scanner & Lookup (`BarcodeScannerModal.tsx`):** Accessible from both `MenuPage.tsx` and `CatalogIntelligencePage.tsx`; on-demand camera scan (`BarcodeDetector`), manual fallback, verification/provenance display, missing product submission.
- **Bulk CSV Import/Export (`/dashboard/catalog` CSV tab):** Template download, full menu export, dry-run validation preview, and non-destructive commit.

---

## 8. Security Verification
Verified via automated negative integration tests in `phase1.masterCatalogIntelligence.integration.test.ts`:
- Restaurant owners/staff receive `403 MASTER_ADMIN_REQUIRED` on all `/api/catalog-intel/admin/*` endpoints.
- Cross-tenant menu linking returns `404` (tenant-isolated via `tenantFilter`).
- CSV formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) neutralized in both import and export.
- Regex inputs escaped (`escapeRegex`) and all payloads `.strict()`-validated via Zod.

---

## 9. Performance Measurements
- Bounded pagination (`limit <= 50` on `/search`), field projections, and MongoDB indexes on `mesaFoodId`, `gtin14`, `normalizedName`, `normalizedAlias`, `verificationStatus`, and `popularityScore`.
- `Server-Timing: catalog_search;dur=...` instrumented on `/api/catalog-intel/search`; verified on 120+ seeded records in `MongoMemoryServer` with bounded `limit=20` pages. *(Note: Multi-hundred-thousand-record production latency should be benchmarked against Atlas M10+ before scaling beyond small-restaurant workloads.)*

---

## 10. Test Commands & Results
All run **after final edit**:
- **Server:**
  `npm run typecheck; npm run lint; npm run build; $env:MESA_GATE0_REGRESSION='1'; npx vitest run --maxWorkers=2`
  -> **Passed:** `typecheck` (0 errors), `lint` (0 errors), `build` (clean), **30 / 30 test files, 112 / 112 tests passed (0 skipped)**.
- **Client:**
  `npm run typecheck; npm run lint; npm run build; npx vitest run`
  -> **Passed:** `typecheck` (0 errors), `lint` (0 errors), `vite build` (clean, 143 modules), **4 / 4 test files, 10 / 10 tests passed**.

---

## 11. Known Limitations
- Camera barcode scanning relies on the browser `BarcodeDetector` API; browsers without it automatically fall back to manual barcode entry.
- Production-scale load testing with >100k `MasterMenuItem` records on Atlas was not executed in this local pass.

---

## 12. External Provider Dependencies
- **Open Food Facts (`OpenFoodFactsProvider`):** Live free ODbL-1.0 REST v2 adapter with 3s timeout, 15-minute TTL cache, and `PROVISIONAL` verification status.
- **GS1 India DataKart (`MockGs1IndiaProvider`):** Mocked behind `GS1_MOCK_ENABLED` because commercial GS1 credentials are not provisioned.

---

## 13. Deployment & Rollback Plan
1. Run `npx tsx server/src/migrations/phase1CatalogMigration.ts --dry-run` against staging/target DB first to inspect conflicts.
2. Deploy `feat/phase1-master-catalog` to staging, execute `--execute` migration, and smoke-test `/dashboard/catalog`.
3. **Rollback:** Revert the Phase 1 commit(s) cleanly (`git revert`) and run `phase1CatalogMigration.ts --rollback` if additive Phase 1 metadata needs cleanup; existing `MenuItem` and `Order` records remain unaffected.

---

## 14. Final GO / NO-GO Recommendation
- **GO** for staging deployment, migration dry-run, and review on `feat/phase1-master-catalog` (do not deploy to production until staging migration and admin review workflows are verified).
