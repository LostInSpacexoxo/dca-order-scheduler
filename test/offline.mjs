// Preloaded into the test runner, its workers, and every CLI child started by tests.
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';

function blocked() { throw new Error('Network disabled in offline tests'); }
net.Socket.prototype.connect = blocked;
net.connect = net.createConnection = tls.connect = blocked;
dgram.Socket.prototype.connect = dgram.Socket.prototype.send = blocked;
for (const api of [dns, dns.promises]) {
  for (const key of Object.keys(api)) {
    if (/^(lookup|resolve|reverse)/.test(key)) api[key] = blocked;
  }
}
globalThis.fetch = blocked;
syncBuiltinESMExports();
