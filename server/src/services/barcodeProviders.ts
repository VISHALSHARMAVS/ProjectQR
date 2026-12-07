import { PackagedProduct } from '../models/MasterCatalog.js';
import { MasterMenuItem } from '../models/MasterMenuItem.js';
import { validateGtin, type GtinFormat } from '../utils/foodIdentity.js';

export interface ExternalBarcodeLookupResult {
  found: boolean;
  source: 'local_packaged' | 'local_master' | 'open_food_facts' | 'gs1_mock';
  gtin14: string;
  rawBarcode: string;
  barcodeFormat: GtinFormat;
  barcodeValid: true;
  identityVerified: boolean;
  verificationStatus: 'VERIFIED' | 'PROVISIONAL' | 'RESTAURANT_SUBMITTED' | 'IMPORTED';
  product?: {
    id?: string;
    name: string;
    brand: string;
    netQuantity: string;
    categoryName: string;
    dietary: 'VEG' | 'NON_VEG' | 'EGG';
    imageUrl: string;
  };
  provenance: {
    sourceName: string;
    sourceIdentifier: string;
    sourceUrl: string;
    retrievedAt: string;
    license: string;
    note: string;
  };
  cached?: boolean;
}

export interface BarcodeProductProvider {
  readonly name: string;
  lookup(gtin14: string, rawNormalized: string, format: GtinFormat): Promise<ExternalBarcodeLookupResult | null>;
}

const offCache = new Map<string, { expiresAt: number; result: ExternalBarcodeLookupResult | null }>();
const OFF_CACHE_TTL_MS = 15 * 60 * 1000;

/**
 * Open Food Facts API v2 adapter (ODbL-1.0, free/non-exclusive, provisional until verified).
 */
export class OpenFoodFactsProvider implements BarcodeProductProvider {
  readonly name = 'open_food_facts';

  async lookup(gtin14: string, rawNormalized: string, format: GtinFormat): Promise<ExternalBarcodeLookupResult | null> {
    const cached = offCache.get(gtin14);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result ? { ...cached.result, cached: true } : null;
    }

    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(rawNormalized)}.json`;
    try {
      const response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'MesaRestaurantOS/1.0 (https://trymesa.online)'
        },
        signal: AbortSignal.timeout(3000)
      });
      if (!response.ok) {
        offCache.set(gtin14, { expiresAt: Date.now() + 60_000, result: null });
        return null;
      }
      const data = (await response.json()) as {
        status?: number;
        product?: {
          product_name?: string;
          brands?: string;
          quantity?: string;
          categories?: string;
          image_front_small_url?: string;
          labels_tags?: string[];
        };
      };
      if (data.status !== 1 || !data.product?.product_name) {
        offCache.set(gtin14, { expiresAt: Date.now() + OFF_CACHE_TTL_MS, result: null });
        return null;
      }

      const labels = (data.product.labels_tags || []).join(' ').toLowerCase();
      const dietary: 'VEG' | 'NON_VEG' | 'EGG' = labels.includes('non-vegetarian') ? 'NON_VEG' : 'VEG';

      const result: ExternalBarcodeLookupResult = {
        found: true,
        source: 'open_food_facts',
        gtin14,
        rawBarcode: rawNormalized,
        barcodeFormat: format,
        barcodeValid: true,
        identityVerified: false,
        verificationStatus: 'PROVISIONAL',
        product: {
          name: data.product.product_name.trim(),
          brand: (data.product.brands || '').split(',')[0]?.trim() || '',
          netQuantity: (data.product.quantity || '').trim(),
          categoryName: (data.product.categories || '').split(',')[0]?.trim() || 'Packaged Beverages & Snacks',
          dietary,
          imageUrl: data.product.image_front_small_url || ''
        },
        provenance: {
          sourceName: 'Open Food Facts',
          sourceIdentifier: rawNormalized,
          sourceUrl: `https://world.openfoodfacts.org/product/${rawNormalized}`,
          retrievedAt: new Date().toISOString(),
          license: 'ODbL-1.0',
          note: 'External crowd-sourced data; unverified until reviewed.'
        }
      };
      offCache.set(gtin14, { expiresAt: Date.now() + OFF_CACHE_TTL_MS, result });
      return result;
    } catch {
      return null;
    }
  }
}

/**
 * Mock adapter for commercial GS1 India DataKart / GS1 Verified-by-GS1 APIs that require paid credentials.
 */
export class MockGs1IndiaProvider implements BarcodeProductProvider {
  readonly name = 'gs1_mock';

  async lookup(gtin14: string, rawNormalized: string, format: GtinFormat): Promise<ExternalBarcodeLookupResult | null> {
    if (!process.env.GS1_MOCK_ENABLED) return null;
    return {
      found: true,
      source: 'gs1_mock',
      gtin14,
      rawBarcode: rawNormalized,
      barcodeFormat: format,
      barcodeValid: true,
      identityVerified: false,
      verificationStatus: 'PROVISIONAL',
      product: {
        name: `Sample GS1 Product (${rawNormalized})`,
        brand: 'Mock GS1 Brand',
        netQuantity: '200 g',
        categoryName: 'Packaged Beverages & Snacks',
        dietary: 'VEG',
        imageUrl: ''
      },
      provenance: {
        sourceName: 'GS1 India DataKart (Mock)',
        sourceIdentifier: rawNormalized,
        sourceUrl: '',
        retrievedAt: new Date().toISOString(),
        license: 'Commercial Credential Required',
        note: 'Mock adapter response because GS1 commercial credentials are not configured.'
      }
    };
  }
}

export async function lookupBarcodeAcrossProviders(
  rawBarcode: string,
  options: { allowExternal?: boolean } = {}
): Promise<{
  validation: ReturnType<typeof validateGtin>;
  result: ExternalBarcodeLookupResult | null;
}> {
  const validation = validateGtin(rawBarcode);
  if (!validation.valid || !validation.format) {
    return { validation, result: null };
  }

  // 1. Check local PackagedProduct registry by canonical GTIN-14
  const packaged = await PackagedProduct.findOne({ gtin14: validation.gtin14, active: true }).lean();
  if (packaged) {
    return {
      validation,
      result: {
        found: true,
        source: 'local_packaged',
        gtin14: packaged.gtin14,
        rawBarcode: packaged.rawBarcode,
        barcodeFormat: packaged.barcodeFormat as GtinFormat,
        barcodeValid: true,
        identityVerified: Boolean(packaged.identityVerified),
        verificationStatus: packaged.verificationStatus as ExternalBarcodeLookupResult['verificationStatus'],
        product: {
          id: String(packaged._id),
          name: packaged.name,
          brand: packaged.brand || '',
          netQuantity: packaged.netQuantity || '',
          categoryName: packaged.categoryName || 'Packaged Beverages & Snacks',
          dietary: (packaged.dietary as 'VEG' | 'NON_VEG' | 'EGG') || 'VEG',
          imageUrl: ''
        },
        provenance: {
          sourceName: packaged.provenance?.sourceName || 'mesa_packaged_registry',
          sourceIdentifier: packaged.gtin14,
          sourceUrl: packaged.provenance?.sourceUrl || '',
          retrievedAt: (packaged.provenance?.retrievedAt || new Date()).toISOString(),
          license: packaged.provenance?.license || 'Mesa Curated',
          note: packaged.identityVerified ? 'Verified packaged product.' : 'Provisional packaged product.'
        }
      }
    };
  }

  // 2. Check MasterMenuItem by normalized barcode / ean
  const master = await MasterMenuItem.findOne({
    active: true,
    $or: [{ ean: validation.normalized }, { ean: validation.gtin14 }]
  }).lean();
  if (master) {
    return {
      validation,
      result: {
        found: true,
        source: 'local_master',
        gtin14: validation.gtin14,
        rawBarcode: validation.normalized,
        barcodeFormat: validation.format,
        barcodeValid: true,
        identityVerified: master.verificationStatus === 'VERIFIED',
        verificationStatus: (master.verificationStatus as ExternalBarcodeLookupResult['verificationStatus']) || 'VERIFIED',
        product: {
          id: String(master._id),
          name: master.name,
          brand: '',
          netQuantity: master.servingLabel || '',
          categoryName: master.defaultCategoryName,
          dietary: master.dietary,
          imageUrl: master.imageUrl || ''
        },
        provenance: {
          sourceName: master.provenance?.sourceName || 'mesa_curated',
          sourceIdentifier: master.mesaFoodId || master.ean,
          sourceUrl: master.provenance?.sourceUrl || '',
          retrievedAt: new Date().toISOString(),
          license: master.provenance?.license || 'Mesa Curated',
          note: 'Matched in Mesa Master Catalog.'
        }
      }
    };
  }

  // 3. Query external providers if allowed
  if (options.allowExternal !== false) {
    const providers: BarcodeProductProvider[] = [new MockGs1IndiaProvider(), new OpenFoodFactsProvider()];
    for (const provider of providers) {
      const ext = await provider.lookup(validation.gtin14, validation.normalized, validation.format);
      if (ext) return { validation, result: ext };
    }
  }

  return { validation, result: null };
}
