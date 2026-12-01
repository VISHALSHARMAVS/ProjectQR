import { Types } from 'mongoose';
import { Plan, type PlanDoc } from '../models/Plan.js';
import { Subscription, type SubscriptionDoc } from '../models/Subscription.js';
import { AppError } from '../utils/errors.js';

export const DEFAULT_SUBSCRIPTION_PLAN_KEY = 'mesa-plan';

/** Create the initial offer once; later admin edits are preserved. */
export async function ensureDefaultSubscriptionPlan(): Promise<PlanDoc> {
  const plan = await Plan.findOneAndUpdate(
    { key: DEFAULT_SUBSCRIPTION_PLAN_KEY },
    { $setOnInsert: {
      key: DEFAULT_SUBSCRIPTION_PLAN_KEY,
      name: 'Mesa plan',
      description: 'Mesa restaurant ordering plan',
      pricePaise: 99_900,
      foundingPricePaise: 69_900,
      foundingLimit: 5,
      foundingSlotsClaimed: 0,
      trialDays: 14,
      currency: 'INR',
      billingInterval: 'month',
      features: [],
      active: true,
      draft: false
    } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, runValidators: true }
  );
  return plan;
}

export async function createTrialSubscription(restaurantId: Types.ObjectId): Promise<SubscriptionDoc> {
  const plan = await ensureDefaultSubscriptionPlan();
  if (!plan.active || plan.draft) {
    throw new AppError(503, 'SUBSCRIPTION_PLAN_UNAVAILABLE', 'Restaurant signup is temporarily unavailable. Please try again later.');
  }
  const claimedPlan = plan.active && !plan.draft && plan.foundingPricePaise !== null && plan.foundingLimit > 0
    ? await Plan.findOneAndUpdate(
      {
        _id: plan._id,
        active: true,
        draft: false,
        foundingPricePaise: { $ne: null },
        $expr: { $lt: ['$foundingSlotsClaimed', '$foundingLimit'] }
      },
      { $inc: { foundingSlotsClaimed: 1 } },
      { returnDocument: 'after', runValidators: true }
    )
    : null;
  const assignedPlan = claimedPlan ?? plan;
  const priceTier = claimedPlan ? 'FOUNDING' as const : 'STANDARD' as const;
  const pricePaise = claimedPlan?.foundingPricePaise ?? assignedPlan.pricePaise;
  const trialEndsAt = new Date(Date.now() + assignedPlan.trialDays * 24 * 60 * 60 * 1000);

  try {
    const [subscription] = await Subscription.create([{
      restaurantId,
      planKey: assignedPlan.key,
      pricePaise,
      priceTier,
      currency: 'INR',
      billingInterval: assignedPlan.billingInterval,
      status: 'TRIAL',
      trialEndsAt,
      source: 'manual',
      provider: 'manual',
      changedBy: 'registration'
    }]);
    if (!subscription) throw new Error('Subscription record was not created.');
    return subscription;
  } catch (error) {
    if (claimedPlan) {
      await Plan.updateOne({ _id: claimedPlan._id, foundingSlotsClaimed: { $gt: 0 } }, { $inc: { foundingSlotsClaimed: -1 } });
    }
    throw error;
  }
}

export async function releaseFoundingSlot(subscription: Pick<SubscriptionDoc, 'planKey' | 'priceTier'>): Promise<void> {
  if (subscription.priceTier !== 'FOUNDING') return;
  await Plan.updateOne(
    { key: subscription.planKey, foundingSlotsClaimed: { $gt: 0 } },
    { $inc: { foundingSlotsClaimed: -1 } }
  );
}
