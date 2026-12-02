# Private platform admin

The first platform-admin console is a local tool. It binds only to `127.0.0.1` and refuses to run with `NODE_ENV=production`; it is not included in the public Mesa client or Render start command. Open it at `http://127.0.0.1:4174` only after completing the setup below.

## Security boundary

- The browser never receives the MongoDB URI. A separate local Node process connects to MongoDB.
- Do not give the admin tool the normal application's database user. Create a dedicated database user with a custom role. It needs `find` on `restaurants` and `users`, plus `update` on `restaurants` for pause/reactivate; `find`, `insert`, `update`, and `createIndex` on `plans`, `subscriptions`, and `mastermenuitems`; and `find`, `insert`, and `createIndex` on `platformadminaudits`. It does not need delete, drop, or cluster administration actions. The local process creates the required unique indexes when it starts and uses MongoDB transactions to save each admin change together with its audit record. Use MongoDB Atlas or another replica-set deployment that supports transactions.
- If an admin action reports a missing database permission, edit the custom role and add the named action to the exact collection. Restaurant pause needs `update` on `test.restaurants`. If a price or subscription save fails, check that the role has the listed access to `plans`, `subscriptions`, and `platformadminaudits`. Save the role, then restart `npm run admin:local -w server`.
- Restrict Atlas Network Access to the current trusted network/VPN address used by this computer. Do not allow `0.0.0.0/0`. If the network address changes, update the allowlist deliberately.
- Keep the admin URI, password hash, TOTP secret, and session secret only in the ignored root `.env`. Never put them in Vite variables, source files, Git, screenshots, or chat.
- Login requires a bcrypt password hash and a current 6-digit TOTP code. A TOTP code can only be used once while this process is running. Sessions are in memory and expire after 30 minutes. Restarting the admin process signs the admin out.
- Unsafe requests require the exact local origin; the server binds to loopback and checks the Host header. The audit collection is append-only from the admin tool's database role.

These controls lower risk; they do not make the system invulnerable. Keep the computer protected and use a separate admin password and authenticator secret.

## One-time setup

1. In MongoDB Atlas, create a dedicated database user and custom role as described above. Grant only the listed collection-level actions. Add this computer's trusted public IP (or VPN egress IP) to the Atlas project access list.
2. Generate a unique password and TOTP secret for this tool by running `npm run admin:init -w server` in a private terminal. It asks for the password without echoing it and prints a bcrypt hash, a random TOTP secret, and an `otpauth` setup URI. Add the secret to an authenticator app, then copy the hash and secret into `.env`. Never paste these values into chat.
3. Add these entries to the root `.env` file:

   ```dotenv
   PLATFORM_ADMIN_MONGODB_URI=mongodb+srv://<restricted_admin_user>:<url_encoded_password>@<cluster>/<database>
   PLATFORM_ADMIN_PASSWORD_HASH=<bcrypt_hash>
   PLATFORM_ADMIN_TOTP_SECRET=<base32_totp_secret>
   PLATFORM_ADMIN_SESSION_SECRET=<random_secret_at_least_32_characters>
   PLATFORM_ADMIN_PORT=4174
   ```

   URL-encode reserved characters in the MongoDB username/password. The admin URI must use the restricted database user, not the production app user.
4. Start it from the project root with `npm run admin:local -w server`. Visit `http://127.0.0.1:4174`. Do not change the address to `0.0.0.0` or forward the port from your router.

## What it manages

The console shows real counts for restaurants and saved subscription records. You can search by restaurant, slug, owner name, or owner email; filter by restaurant access and saved subscription status; edit the single Mesa price and a restaurant's saved subscription dates/status; and pause or reactivate a restaurant. Pausing blocks staff access and new QR orders. It does not delete restaurant data or old orders. Each change asks for a reason and is saved in the audit collection.

The price fields mean: standard monthly price is used after the founding offer is full; founding monthly price is used for the first set number of signups; number of founding prices is the size of that offer; and free trial length applies to new signups. Changing these settings does not change prices already saved on existing restaurant subscriptions. A restaurant's “saved subscription status” is an admin record only. It does not verify payment or automatically pause access. Use the separate “Pause restaurant” action to stop access.

The default plan is ₹699/month for the first five new verified signups and ₹999/month after that, with a 14-day trial. Each signup receives a saved price record. The “active subscription” count reflects the status stored in the database; it does not confirm a payment.

This tool does not collect subscription payments or automatically change a restaurant's status when its trial ends. Feature entitlements are also not enforced by the public API yet. Do not tell restaurants that automatic billing or feature limits are active until those integrations are complete.

## Operational checks

- Verify the console is unreachable from another device on the Wi-Fi network.
- Verify restaurant accounts cannot reach this console or its API.
- Review audit entries after every access, subscription, or price change.
- Back up MongoDB before changing plan data, and test restore procedures before relying on the console for paid accounts.
