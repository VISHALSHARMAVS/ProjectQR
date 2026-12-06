import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';

const origin = 'https://trymesa.online';
const email = process.argv[2];
if (!email || !email.includes('@')) throw new Error('Provide the test signup email.');
const password = `Mesa!Aa7${randomBytes(18).toString('hex')}`;
let cookies = '';

async function post(path, body) {
  const response = await fetch(origin + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, ...(cookies ? { cookie: cookies } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000)
  });
  const incoming = response.headers.getSetCookie();
  if (incoming.length) cookies = incoming.map((value) => value.split(';', 1)[0]).join('; ');
  const result = await response.json();
  if (!response.ok) {
    console.log(JSON.stringify({ status: response.status, error: result.error?.code, message: result.error?.message }));
    return null;
  }
  return result;
}

const request = await post('/api/auth/register-request', {
  restaurantName: 'Mesa QA Load Test Restaurant', ownerName: 'Mesa QA Owner', email, password, website: ''
});
if (request) {
  console.log('Verification email requested. Waiting for the six-digit code.');
  const input = createInterface({ input: process.stdin, terminal: false });
  for await (const line of input) {
    if (!/^\d{6}$/.test(line.trim())) continue;
    const verified = await post('/api/auth/register-verify', { email, code: line.trim() });
    if (!verified) continue;
    console.log(JSON.stringify({ verified: true, restaurantId: verified.restaurant?.id }));
    for await (const command of input) {
      if (command.trim() === 'setup') {
        const { setupLiveTrial } = await import('./liveTrialSetup.mjs');
        await setupLiveTrial({ origin, cookies });
      }
    }
    break;
  }
}
