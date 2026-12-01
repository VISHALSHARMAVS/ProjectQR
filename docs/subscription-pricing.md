# Mesa subscription pricing (initial offer)

## Initial settings

- Trial: 14 days.
- Founding offer: first 5 newly verified restaurant registrations are assigned ₹699 per month.
- Standard price: later registrations are assigned ₹999 per month.
- Existing restaurants are not reassigned by this change.
- Each subscription stores its assigned monthly price and tier, so editing the catalog later does not silently alter an existing record.

The order is based on successful restaurant registration verification. The database atomically allocates founding slots, so simultaneous registrations cannot all receive the offer.

## What this implementation does

- Creates a trial subscription record during restaurant signup.
- Assigns the ₹699 founding rate while one of the five slots remains; otherwise assigns ₹999.
- Stores the 14-day trial end date and the assigned price in MongoDB.
- Shows plan limits and claimed founding slots in the local platform admin panel.

## What it does not do

Mesa does not yet collect recurring subscription payments or automatically charge a restaurant when its trial ends. The subscription status and trial date are recorded for admin use. Automatic billing, payment confirmation, expiry handling, and blocking a restaurant after non-payment need a subscription billing provider and follow-up integration.

Do not tell restaurants that automatic payment is enabled until that integration is complete. Existing accounts need an explicit migration or admin assignment if they should be included in the offer.
