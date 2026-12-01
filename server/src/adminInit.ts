import { randomBytes } from 'node:crypto';
import { hashPassword } from './services/password.js';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(bytes: Buffer): string {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  let result = '';
  for (let offset = 0; offset < bits.length; offset += 5) {
    result += alphabet[Number.parseInt(bits.slice(offset, offset + 5).padEnd(5, '0'), 2)]!;
  }
  return result;
}

function readHidden(prompt: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run this setup helper in a private interactive terminal.');
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    process.stdout.write(prompt);
    let value = '';
    const onData = (data: Buffer) => {
      for (const byte of data) {
        if (byte === 3) { cleanup(); reject(new Error('Canceled.')); return; }
        if (byte === 13 || byte === 10) { cleanup(); resolve(value); return; }
        if (byte === 8 || byte === 127) { value = value.slice(0, -1); continue; }
        if (byte >= 32 && byte <= 126 && value.length < 200) value += String.fromCharCode(byte);
      }
    };
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
    };
    stdin.on('data', onData);
  });
}

async function main(): Promise<void> {
  const first = await readHidden('Choose a unique admin password (input hidden): ');
  const second = await readHidden('Enter it again: ');
  if (first.length < 16 || first !== second) throw new Error('Passwords must match and be at least 16 characters.');
  const hash = await hashPassword(first);
  const secret = base32(randomBytes(20));
  const uri = `otpauth://totp/Mesa:Platform%20Admin?secret=${secret}&issuer=Mesa&algorithm=SHA1&digits=6&period=30`;
  process.stdout.write('\nCopy these values to your private root .env. Do not paste them in chat or commit them.\n');
  process.stdout.write(`PLATFORM_ADMIN_PASSWORD_HASH=${hash}\n`);
  process.stdout.write(`PLATFORM_ADMIN_TOTP_SECRET=${secret}\n`);
  process.stdout.write(`Authenticator setup URI: ${uri}\n`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Admin setup failed.');
  process.exitCode = 1;
});
