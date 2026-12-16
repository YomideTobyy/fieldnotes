import { createServer, request, type ClientRequest, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { limitSlowRequests } from '../src/slow-requests.js';

// An audio file may take an hour to arrive; nothing else may hold a connection
// open that long, signed in or not. (Here: 150 ms instead of 5 minutes.)

let server: Server;
afterEach(() => new Promise<void>((done) => (server.closeAllConnections(), server.close(() => done()))));

async function start(handler: RequestListener) {
  const limit = limitSlowRequests(150, 50);
  server = createServer((req, res) => limit(req, res, () => handler(req, res)));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
}

/** Starts a request that never finishes; tells what happened to it within `ms`. */
function unfinished(method: string, path: string, type: string, ms: number) {
  const { port } = server.address() as AddressInfo;
  let req: ClientRequest;
  return new Promise<{ status: number | null; cutOff: boolean }>((done) => {
    let status: number | null = null;
    const timer = setTimeout(() => (done({ status, cutOff: false }), req.destroy()), ms);
    req = request({ port, host: '127.0.0.1', method, path, headers: { 'content-type': type, 'content-length': 1000 } });
    req.on('response', (res) => (status = res.statusCode!, res.resume()));
    req.on('error', () => undefined);
    req.on('close', () => (clearTimeout(timer), done({ status, cutOff: true })));
    req.write('{"a":');
  });
}

describe('requests that arrive slowly', () => {
  it('are cut off, also before anyone looked at who sent them', async () => {
    await start((req) => void req.resume()); // waits for the rest
    expect(await unfinished('POST', '/auth/login', 'application/json', 2000)).toEqual({ status: null, cutOff: true });
    // Not an audio file, whatever its address says.
    expect(await unfinished('PUT', '/sync/recordings/x', 'application/json', 2000)).toEqual({ status: null, cutOff: true });
  });

  it('may go on when they are audio files being received', async () => {
    await start((req) => void req.resume());
    expect(await unfinished('PUT', '/sync/recordings/x', 'audio/mp4', 600)).toEqual({ status: null, cutOff: false });
  });

  it('are cut off soon after an upload was refused', async () => {
    await start((_req, res) => void res.writeHead(401).end());
    expect(await unfinished('PUT', '/sync/recordings/x', 'audio/mp4', 2000)).toEqual({ status: 401, cutOff: true });
  });

  it('leave a normal request and its connection alone', async () => {
    await start((req, res) => void req.resume().on('end', () => res.end('{"a":1}')));
    const { port } = server.address() as AddressInfo;
    const post = () => fetch(`http://127.0.0.1:${port}/x`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' }).then((r) => r.json());
    expect(await post()).toEqual({ a: 1 });
    await new Promise((done) => setTimeout(done, 300));
    expect(await post()).toEqual({ a: 1 });
  });
});
