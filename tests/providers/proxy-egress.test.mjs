import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { fetchText, fetchResponse } from '../../providers/_http.mjs';

async function listening(server, host = '127.0.0.1') {
  server.listen(0, host.replace(/^\[|\]$/g, ''));
  await new Promise((resolve) => server.once('listening', resolve));
  return `http://${host}:${server.address().port}`;
}

async function withProxyEnv(values, run) {
  const keys = ['CAREER_OPS_TRUST_PROXY_EGRESS', 'http_proxy', 'HTTP_PROXY', 'https_proxy', 'HTTPS_PROXY', 'no_proxy', 'NO_PROXY'];
  const prior = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    Object.assign(process.env, values);
    return await run();
  } finally {
    for (const key of keys) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  }
}

for (const emptyLowercase of [false, true]) {
test(`opted-in provider request uses a scoped proxy (empty lowercase: ${emptyLowercase})`, {
  // Windows aliases HTTP_PROXY and http_proxy, so assigning the empty lowercase
  // value also clears the uppercase URL. This two-variable state only exists
  // on platforms with case-sensitive environment variable names.
  skip: emptyLowercase && process.platform === 'win32',
}, async () => {
  const destinations = [];
  const proxy = http.createServer();
  proxy.on('connect', (req, socket) => {
    destinations.push(req.url);
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nPROXIED!'));
  });
  const proxyUrl = await listening(proxy);
  try {
    await withProxyEnv({ CAREER_OPS_TRUST_PROXY_EGRESS: '1', HTTP_PROXY: proxyUrl.replace('127.0.0.1', 'localhost'), NO_PROXY: 'localhost,127.0.0.1', ...(emptyLowercase ? { http_proxy: '', no_proxy: '' } : {}) }, async () => {
      assert.equal(await fetchText('http://unresolvable.invalid/job', { redirect: 'error' }), 'PROXIED!');
      assert.deepEqual(destinations, ['unresolvable.invalid:80']);
      // NO_PROXY goes direct and still meets the private-address guard.
      await assert.rejects(fetchText('http://localhost:8080/'), (err) =>
        (err.cause ?? err).code === 'ECAREEROPS_BLOCKED_ADDRESS');
      await assert.rejects(fetchText('http://127.0.0.1:8080/'), (err) =>
        (err.cause ?? err).code === 'ECAREEROPS_BLOCKED_ADDRESS');
      assert.equal(destinations.length, 1);
    });
  } finally { proxy.close(); }
});

}

test('unrelated fetch is never assigned the provider proxy', async () => {
  const server = http.createServer((_req, res) => res.end('LOCAL'));
  const url = await listening(server);
  try {
    await withProxyEnv({ CAREER_OPS_TRUST_PROXY_EGRESS: '1', HTTP_PROXY: url, NO_PROXY: '' }, async () => {
      assert.equal(await (await fetch(url)).text(), 'LOCAL');
    });
  } finally { server.close(); }
});

test('proxied manual redirects remain inspectable only through fetchResponse', async () => {
  const proxy = http.createServer();
  const destinations = [];
  proxy.on('connect', (req, socket) => {
    destinations.push(req.url);
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.once('data', () => socket.end('HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1/private\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'));
  });
  const proxyUrl = await listening(proxy);
  try {
    await withProxyEnv({ CAREER_OPS_TRUST_PROXY_EGRESS: '1', HTTP_PROXY: proxyUrl }, async () => {
      const response = await fetchResponse('http://unresolvable.invalid/job', { redirect: 'manual' });
      assert.equal(response.status, 302);
      assert.equal(response.headers.get('location'), 'http://127.0.0.1/private');
      await assert.rejects(fetchText('http://unresolvable.invalid/job', { redirect: 'manual' }),
        (error) => error.status === 302);
      assert.deepEqual(destinations, ['unresolvable.invalid:80', 'unresolvable.invalid:80']);
    });
  } finally { proxy.close(); }
});

test('proxy environment alone does not silently bypass the address guard', async () => {
  await withProxyEnv({ HTTP_PROXY: 'http://127.0.0.1:3128' }, async () => {
    await assert.rejects(fetchText('http://localhost:8080/job', { timeoutMs: 2000 }),
      (err) => (err.cause ?? err).code === 'ECAREEROPS_BLOCKED_ADDRESS');
  });
});

test('private IPv6 literals are blocked before a trusted proxy can receive them', async () => {
  await withProxyEnv({ CAREER_OPS_TRUST_PROXY_EGRESS: '1', HTTP_PROXY: 'http://127.0.0.1:3128' }, async () => {
    await assert.rejects(fetchText('http://[::1]:8080/'),
      (err) => err.code === 'ECAREEROPS_BLOCKED_ADDRESS');
  });
});

test('HTTPS_PROXY receives HTTPS provider destinations without local DNS', async () => {
  const destinations = [];
  const proxy = http.createServer();
  proxy.on('connect', (req, socket) => {
    destinations.push(req.url);
    socket.destroy(); // reaching CONNECT is enough; there is no remote TLS server
  });
  const proxyUrl = await listening(proxy);
  try {
    await withProxyEnv({ CAREER_OPS_TRUST_PROXY_EGRESS: '1', HTTPS_PROXY: proxyUrl }, async () => {
      await assert.rejects(fetchText('https://unresolvable.invalid/job', { timeoutMs: 1000 }));
      assert.ok(destinations.includes('unresolvable.invalid:443'));
    });
  } finally { proxy.close(); }
});

test('direct requests work without undici; opting in explains how to install it', async () => {
  const { spawnSync } = await import('node:child_process');
  const loader = 'data:text/javascript,' + encodeURIComponent(
    'export async function resolve(s, c, next) { if (s === "undici") throw new Error("undici unavailable"); return next(s, c); }',
  );
  const moduleUrl = new URL('../../providers/_http.mjs', import.meta.url).href;
  const script = `
    import assert from 'node:assert/strict';
    const { fetchText } = await import(${JSON.stringify(moduleUrl)});
    globalThis.fetch = async () => new Response('DIRECT');
    delete process.env.CAREER_OPS_TRUST_PROXY_EGRESS;
    process.env.HTTP_PROXY = 'http://localhost:3128';
    assert.equal(await fetchText('http://public.example/'), 'DIRECT');
    process.env.CAREER_OPS_TRUST_PROXY_EGRESS = '1';
    await assert.rejects(fetchText('http://public.example/'), /run npm install/);
  `;
  const result = spawnSync(process.execPath, ['--experimental-loader', loader, '--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('credential-bearing HTTP proxies are rejected without exposing their credentials', async () => {
  for (const proxyVariable of ['HTTP_PROXY', 'HTTPS_PROXY']) {
    await withProxyEnv({ CAREER_OPS_TRUST_PROXY_EGRESS: '1', [proxyVariable]: 'http://user:secret@proxy.example:3128' }, async () => {
      await assert.rejects(fetchText('https://public.example/'), (error) => {
        assert.match(error.message, /credentials must use HTTPS/);
        assert.ok(!error.message.includes('secret'));
        assert.ok(!error.message.includes('user:'));
        return true;
      });
    });
  }
});

test('credential-bearing HTTPS proxies remain available to provider requests', async () => {
  // A plain TCP listener stands in for the proxy. The first bytes it receives
  // show where the request went and how: a TLS handshake record (0x16) means
  // the request was routed to the HTTPS proxy, not refused for carrying
  // credentials, and that the CONNECT with its credentials travels encrypted.
  const firstBytes = [];
  const proxy = net.createServer((socket) => {
    socket.once('data', (chunk) => { firstBytes.push(chunk); socket.destroy(); });
  });
  const { port } = new URL(await listening(proxy));
  try {
    await withProxyEnv({ CAREER_OPS_TRUST_PROXY_EGRESS: '1', HTTPS_PROXY: `https://user:secret@localhost:${port}` }, async () => {
      await assert.rejects(fetchText('https://public.example/', { timeoutMs: 2000 }));
    });
    assert.equal(firstBytes.length, 1);
    assert.equal(firstBytes[0][0], 0x16);
  } finally { proxy.close(); }
});

const hasIPv6Loopback = Object.values(os.networkInterfaces()).flat().some(({ address }) => address === '::1');
for (const host of ['127.0.0.1', '[::1]']) {
  test(`an HTTPS proxy given by IP address is reached without naming that address in the TLS handshake (${host})`, {
    skip: host === '[::1]' && !hasIPv6Loopback && 'no IPv6 loopback on this machine',
  }, async () => {
    // nodejs/undici#6144: undici names the proxy's host in the ClientHello, where
    // it is readable as plain text. For an IPv4 address Node 26 throws before
    // connecting, so the proxy receives nothing; older Node sends it. A bracketed
    // IPv6 address is sent by every Node. Asserting both the handshake and the
    // missing address makes this fail on any Node version.
    const firstBytes = [];
    const proxy = net.createServer((socket) => {
      socket.once('data', (chunk) => { firstBytes.push(chunk); socket.destroy(); });
    });
    const proxyUrl = (await listening(proxy, host)).replace('http:', 'https:');
    try {
      await withProxyEnv({ CAREER_OPS_TRUST_PROXY_EGRESS: '1', HTTPS_PROXY: proxyUrl }, async () => {
        await assert.rejects(fetchText('https://public.example/', { timeoutMs: 2000 }));
      });
      assert.equal(firstBytes.length, 1);
      assert.equal(firstBytes[0][0], 0x16);
      assert.ok(!firstBytes[0].includes(host), 'the ClientHello names the proxy IP address');
    } finally { proxy.close(); }
  });
}

test('proxied provider requests do not depend on the global fetch', async () => {
  // Node's global fetch bundles its own undici, which need not match the
  // installed undici that builds the proxy agent: on Node 26 the pair failed
  // every proxied request with "invalid onError method". Making the global
  // fetch unusable reproduces that mismatch on any Node version.
  const proxy = http.createServer();
  proxy.on('connect', (_req, socket) => {
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nPROXIED!'));
  });
  const proxyUrl = await listening(proxy);
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error('the global fetch carried a proxied provider request'); };
    await withProxyEnv({ CAREER_OPS_TRUST_PROXY_EGRESS: '1', HTTP_PROXY: proxyUrl }, async () => {
      assert.equal(await fetchText('http://unresolvable.invalid/job'), 'PROXIED!');
    });
  } finally {
    globalThis.fetch = originalFetch;
    proxy.close();
  }
});
