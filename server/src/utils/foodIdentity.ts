import { randomBytes } from 'node:crypto';

export type GtinFormat = 'GTIN_8' | 'GTIN_12' | 'GTIN_13' | 'GTIN_14';

export interface GtinValidationResult {
  valid: boolean;
  rawInput: string;
  normalized: string;
  gtin14: string;
  format?: GtinFormat;
  inStoreRestrictedPrefix?: boolean;
  reason?: string;
}

const LENGTH_TO_FORMAT: Record<number, GtinFormat> = {
  8: 'GTIN_8',
  12: 'GTIN_12',
  13: 'GTIN_13',
  14: 'GTIN_14'
};

/**
 * Computes the GS1 Mod-10 check digit for a numeric payload (without check digit).
 */
export function computeGs1CheckDigit(payloadDigits: string): number {
  let sum = 0;
  // GS1 weights alternate 3, 1 from right to left starting at the rightmost payload digit.
  for (let i = payloadDigits.length - 1, pos = 0; i >= 0; i--, pos++) {
    const digit = Number(payloadDigits[i]);
    sum += pos % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Validates and normalizes GTIN-8, GTIN-12 (UPC-A), GTIN-13 (EAN-13), and GTIN-14.
 * Preserves leading zeros in `normalized` and returns canonical 14-digit `gtin14`.
 * Note: A valid check digit validates syntax only, never product identity.
 */
export function validateGtin(rawInput: string): GtinValidationResult {
  const cleaned = rawInput.trim().replace(/[\s-]+/g, '');
  if (!/^\d+$/.test(cleaned)) {
    return {
      valid: false,
      rawInput,
      normalized: cleaned,
      gtin14: '',
      reason: 'Barcode must contain digits only.'
    };
  }

  const format = LENGTH_TO_FORMAT[cleaned.length];
  if (!format) {
    return {
      valid: false,
      rawInput,
      normalized: cleaned,
      gtin14: '',
      reason: 'Unsupported barcode length. Use GTIN-8, UPC-A (12), EAN-13 (13), or GTIN-14.'
    };
  }

  if (/^0+$/.test(cleaned)) {
    return {
      valid: false,
      rawInput,
      normalized: cleaned,
      gtin14: '',
      format,
      reason: 'All-zero barcode is invalid.'
    };
  }

  const payload = cleaned.slice(0, -1);
  const actualCheckDigit = Number(cleaned[cleaned.length - 1]);
  const expectedCheckDigit = computeGs1CheckDigit(payload);
  if (actualCheckDigit !== expectedCheckDigit) {
    return {
      valid: false,
      rawInput,
      normalized: cleaned,
      gtin14: '',
      format,
      reason: `Invalid GTIN check digit (expected ${expectedCheckDigit}, got ${actualCheckDigit}).`
    };
  }

  const gtin14 = cleaned.padStart(14, '0');
  const ean13Equiv = gtin14.slice(1);
  const prefix2 = Number(ean13Equiv.slice(0, 2));
  const inStoreRestrictedPrefix =
    format !== 'GTIN_8' &&
    (prefix2 === 2 || prefix2 === 4 || (prefix2 >= 20 && prefix2 <= 29));

  return {
    valid: true,
    rawInput,
    normalized: cleaned,
    gtin14,
    format,
    inStoreRestrictedPrefix
  };
}

/**
 * Generates an immutable internal Mesa Food ID (`MFD-XXXXXXXX`) that cannot collide with numeric GTINs.
 */
export function generateMesaFoodId(): string {
  return `MFD-${randomBytes(4).toString('hex').toUpperCase()}`;
}

/**
 * Generates an immutable canonical Ingredient ID (`ING-XXXXXXXX`) in a separate namespace.
 */
export function generateIngredientId(): string {
  return `ING-${randomBytes(4).toString('hex').toUpperCase()}`;
}

export function isMesaFoodId(value: string): boolean {
  return /^MFD-[A-Z0-9]{6,16}$/i.test(value.trim());
}

export function isIngredientId(value: string): boolean {
  return /^ING-[A-Z0-9]{6,16}$/i.test(value.trim());
}
