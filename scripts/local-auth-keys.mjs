import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [keyDirectory] = process.argv.slice(2);
if (!keyDirectory) throw new Error('Pass the local auth key directory.');
mkdirSync(keyDirectory, { recursive: true, mode: 0o700 });
const signingPath = join(keyDirectory, 'signing.jwks.json');

try {
  readFileSync(signingPath);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const signingKey = { ...privateKey.export({ format: 'jwk' }), alg: 'RS256', kid: randomUUID(), use: 'sig' };
  writeFileSync(signingPath, JSON.stringify({ keys: [signingKey] }), { flag: 'wx', mode: 0o600 });
}

const { keys } = JSON.parse(readFileSync(signingPath, 'utf8'));
const publicKeys = keys.map(({ kty, n, e, alg, kid, use }) => ({ kty, n, e, alg, kid, use }));
writeFileSync(join(keyDirectory, 'public.jwks.json'), JSON.stringify({ keys: publicKeys }), { mode: 0o600 });
