import { createHash } from 'node:crypto';
import type { Types } from 'mongoose';
import { MasterRecipePattern } from '../models/LivingAndPos.js';
import { CatalogReviewQueue } from '../models/MasterCatalog.js';
import { MenuItem } from '../models/MenuItem.js';
import { normalizeFoodName } from './foodNormalization.js';

export const MIN_CONSENSUS_RESTAURANTS = 3;

export function buildRecipePatternHash(ingredientNames: string[], instructions: string): {
  patternHash: string;
  normalizedIngredients: string[];
} {
  const normalizedIngredients = Array.from(
    new Set(ingredientNames.map((n) => normalizeFoodName(n)).filter(Boolean))
  ).sort();
  const normInst = normalizeFoodName(instructions).slice(0, 300);
  const digest = createHash('sha256')
    .update(`${normalizedIngredients.join('|')}::${normInst}`)
    .digest('hex')
    .slice(0, 24);
  return { patternHash: digest, normalizedIngredients };
}

/**
 * Records an anonymized, consented recipe/instruction pattern for a master-linked dish.
 * Never alters any restaurant's local menu/recipe or auto-overwrites global master data.
 * Only proposes a candidate to CatalogReviewQueue once >= MIN_CONSENSUS_RESTAURANTS adopt it.
 */
export async function recordConsentedRecipePattern(params: {
  restaurantId: string | Types.ObjectId;
  menuItemId: string | Types.ObjectId;
  ingredientNames: string[];
  instructions: string;
  minConsensus?: number;
}): Promise<{ recorded: boolean; adoptionCount: number; queuedForReview: boolean }> {
  const menuItem = await MenuItem.findOne({ _id: params.menuItemId, restaurantId: params.restaurantId })
    .select('masterItemId name')
    .lean();
  if (!menuItem?.masterItemId) {
    return { recorded: false, adoptionCount: 0, queuedForReview: false };
  }

  const { patternHash, normalizedIngredients } = buildRecipePatternHash(params.ingredientNames, params.instructions);
  if (!normalizedIngredients.length) {
    return { recorded: false, adoptionCount: 0, queuedForReview: false };
  }

  const pattern = await MasterRecipePattern.findOneAndUpdate(
    { masterFoodId: menuItem.masterItemId, patternHash },
    {
      $setOnInsert: {
        masterFoodId: menuItem.masterItemId,
        patternHash,
        normalizedIngredients,
        sampleInstructions: params.instructions.trim().slice(0, 2000)
      },
      $addToSet: { adoptedByRestaurantIds: params.restaurantId }
    },
    { upsert: true, returnDocument: 'after' }
  );

  const adoptionCount = pattern.adoptedByRestaurantIds.length;
  let queuedForReview = Boolean(pattern.promotedToQueueId);
  const threshold = params.minConsensus ?? MIN_CONSENSUS_RESTAURANTS;

  if (pattern.adoptionCount !== adoptionCount) {
    pattern.adoptionCount = adoptionCount;
  }

  if (adoptionCount >= threshold && !pattern.promotedToQueueId) {
    const queueItem = await CatalogReviewQueue.create({
      submissionType: 'CORRECTION',
      targetType: 'MasterFood',
      targetId: menuItem.masterItemId,
      payload: {
        kind: 'LIVING_RECIPE_CONSENSUS',
        patternHash,
        adoptionCount,
        normalizedIngredients,
        sampleInstructions: pattern.sampleInstructions
      },
      status: 'PENDING'
    });
    pattern.promotedToQueueId = queueItem._id;
    queuedForReview = true;
  }

  await pattern.save();
  return { recorded: true, adoptionCount, queuedForReview };
}
