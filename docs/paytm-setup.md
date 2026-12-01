# Paytm UPI setup

Mesa connects to Paytm Payment Gateway. It does not use the community `upi-gateway` service.

## Before you start

- A Paytm Payment Gateway merchant account is needed. A personal UPI ID alone cannot verify restaurant payments.
- Set `PAYMENT_CREDENTIALS_KEY` in the server environment. Keep it private and do not change it after credentials have been saved; Mesa uses it to encrypt each restaurant's gateway key.
- Keep online UPI disabled until the provider details are saved and checked.

## Sandbox test

1. Sign in to the restaurant dashboard and open **Settings**.
2. Choose **Paytm UPI Checkout** and **Sandbox (test)**.
3. Enter the staging Merchant ID (MID), Merchant Key, and `WEBSTAGING` website name from Paytm's test setup.
4. Save the settings, enable provider-verified UPI, and save again.
5. Place a test order, open its bill, choose UPI, and use Paytm's test payment details.

Sandbox payments are simulations. A real UPI payment from a personal app will not settle money in sandbox.

## Production

After Paytm activates the merchant account, switch to **Production**, and enter the production MID, Merchant Key, and website name shown in that merchant account. Keep the callback URL shown in Mesa reachable over HTTPS. Test first with a small real payment from a personal UPI app and confirm the status in both Mesa and Paytm.

Mesa only marks an order paid after checking Paytm's signed server-side transaction status. A browser success message or customer action cannot mark the order paid.

## Callback

Paytm receives the callback URL in the signed transaction-initiation request. The route is `/api/webhooks/paytm`. Mesa verifies Paytm's callback checksum, then checks the transaction with Paytm's status API before settling the bill.

For production, the server must have the correct public `PUBLIC_APP_URL` (for example, `https://trymesa.online`). Do not use localhost for live callbacks.
