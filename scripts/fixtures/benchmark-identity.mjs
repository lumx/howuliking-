import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function fixtureIdentity(run, kind, n) {
  return createHash('md5').update(`${run}/${kind}/${n}`).digest('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

export function fixtureSigner(path, issuer, lifetimeSeconds) {
  const { keys: [key] } = JSON.parse(readFileSync(path, 'utf8'));
  const signer = createPrivateKey({ key, format: 'jwk' });
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', kid: key.kid, typ: 'JWT' });
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + lifetimeSeconds;
  return (subject, session) => {
    const claims = encode({ iss: issuer, aud: ['authenticated'], sub: subject, sid: session,
      session_end: new Date(exp * 1000).toISOString(), iat, exp });
    const input = header + '.' + claims;
    return input + '.' + sign('RSA-SHA256', Buffer.from(input), signer).toString('base64url');
  };
}
