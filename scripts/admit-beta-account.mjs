// Run on the identity host or through a loopback port-forward to the private Kratos admin listener.
import { readFileSync } from 'node:fs';

const email = readFileSync(0, 'utf8').trim().toLowerCase();
const port = Number(process.env.KRATOS_ADMIN_PORT || 4434);
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Provide one invited email on standard input and a valid private admin port.');
}
const result = await fetch('http://127.0.0.1:' + port + '/admin/identities', {
  method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ schema_id: 'email', traits: { email } }),
});
if (result.status !== 201) throw new Error('Identity admission returned HTTP ' + result.status + '. Check the private identity record before retrying.');
console.log('Account provisioned. The invited person can sign in with their email code.');
