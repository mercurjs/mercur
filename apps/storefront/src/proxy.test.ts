import assert from 'node:assert/strict';
import { before, beforeEach, describe, it } from 'node:test';

import { NextRequest } from 'next/server';

import type { proxy as proxyFn } from './proxy';

const BACKEND_URL = 'http://backend.test';

let proxy: typeof proxyFn;
let storeCalls: string[] = [];
let respond: (url: URL) => Promise<Response>;

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    })
  );

const existingHandles: Record<string, { key: string; handle: string }> = {
  '/store/products': { key: 'products', handle: 'shirt' },
  '/store/collections': { key: 'collections', handle: 'summer' },
  '/store/product-categories': { key: 'product_categories', handle: 'shoes' },
  '/store/sellers': { key: 'sellers', handle: 'acme' }
};

const storeApi = (url: URL) => {
  if (url.pathname === '/store/regions') {
    return json({ regions: [{ id: 'reg_de', countries: [{ iso_2: 'de' }] }] });
  }

  const existing = existingHandles[url.pathname];

  if (!existing) {
    return json({ message: 'Not found' }, 404);
  }

  const handle = url.searchParams.get('handle');

  return json({ [existing.key]: handle === existing.handle ? [{ handle }] : [] });
};

const request = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost:3000${path}`, {
    headers: { cookie: '_medusa_cache_id=test', ...headers }
  });

const rewrittenTo = (response: Response) => response.headers.get('x-middleware-rewrite');

const handleCalls = () => storeCalls.filter(call => !call.endsWith('/store/regions'));

before(async () => {
  process.env.MEDUSA_BACKEND_URL = BACKEND_URL;
  process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY = 'pk_test';

  globalThis.fetch = ((input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    storeCalls.push(`${url.pathname}${url.search}`);
    return respond(url);
  }) as typeof fetch;

  ({ proxy } = await import('./proxy'));
});

beforeEach(() => {
  storeCalls = [];
  respond = storeApi;
});

describe('proxy handle check', () => {
  for (const [segment, existing] of [
    ['products', 'shirt'],
    ['collections', 'summer'],
    ['categories', 'shoes'],
    ['sellers', 'acme']
  ]) {
    it(`rewrites a missing ${segment} handle to an unmatched path`, async () => {
      const response = await proxy(request(`/de/${segment}/does-not-exist`));

      assert.equal(rewrittenTo(response), 'http://localhost:3000/de/not-found');
      assert.equal(handleCalls().length, 1);
    });

    it(`lets an existing ${segment} handle through`, async () => {
      const response = await proxy(request(`/de/${segment}/${existing}`));

      assert.equal(rewrittenTo(response), null);
      assert.equal(response.status, 200);
    });
  }

  it('scopes the product lookup to the locale region', async () => {
    await proxy(request('/de/products/does-not-exist'));

    const [call] = handleCalls();
    const params = new URL(call, BACKEND_URL).searchParams;

    assert.equal(params.get('region_id'), 'reg_de');
    assert.equal(params.get('handle'), 'does-not-exist');
    assert.equal(params.get('limit'), '1');
  });

  // Proxy never sees the rsc or next-router-prefetch headers: Next strips them. A client
  // navigation or prefetch is told apart by the Sec-Fetch-Dest the browser sends.
  it('skips the lookup for a client navigation or prefetch', async () => {
    const response = await proxy(
      request('/de/products/does-not-exist', { 'sec-fetch-dest': 'empty' })
    );

    assert.equal(rewrittenTo(response), null);
    assert.deepEqual(handleCalls(), []);
  });

  it('checks a browser page load', async () => {
    const response = await proxy(
      request('/de/products/does-not-exist', { 'sec-fetch-dest': 'document' })
    );

    assert.equal(rewrittenTo(response), 'http://localhost:3000/de/not-found');
  });

  it('passes through when the store API answers with an error status', async () => {
    respond = url => (url.pathname === '/store/regions' ? storeApi(url) : json({}, 500));

    const response = await proxy(request('/de/collections/does-not-exist'));

    assert.equal(rewrittenTo(response), null);
  });

  it('passes through when the store API times out', async () => {
    respond = url =>
      url.pathname === '/store/regions'
        ? storeApi(url)
        : Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'));

    const response = await proxy(request('/de/sellers/does-not-exist'));

    assert.equal(rewrittenTo(response), null);
  });

  it('passes through when the store API is unreachable', async () => {
    respond = url =>
      url.pathname === '/store/regions' ? storeApi(url) : Promise.reject(new TypeError('fetch failed'));

    const response = await proxy(request('/de/categories/does-not-exist'));

    assert.equal(rewrittenTo(response), null);
  });

  for (const path of ['/de/foo/bar', '/de/products/shirt/extra', '/de/products']) {
    it(`does not look up ${path}`, async () => {
      const response = await proxy(request(path));

      assert.equal(rewrittenTo(response), null);
      assert.deepEqual(handleCalls(), []);
    });
  }
});
