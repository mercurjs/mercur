import assert from 'node:assert/strict';
import { before, beforeEach, describe, it } from 'node:test';

import { NextRequest } from 'next/server';

import type { proxy as proxyFn } from './proxy';

const BACKEND_URL = 'http://backend.test';

type Offer = { id: string; product_id: string; seller_status: 'open' | 'suspended' };

const products = [
  { id: 'prod_open', handle: 'open-shirt' },
  { id: 'prod_suspended', handle: 'suspended-shirt' }
];

const offers: Offer[] = [
  { id: 'offer_open', product_id: 'prod_open', seller_status: 'open' },
  { id: 'offer_suspended', product_id: 'prod_suspended', seller_status: 'suspended' }
];

let proxy: typeof proxyFn;
let storeCalls: URL[] = [];
let offersAvailable = true;

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    })
  );

const storeApi = (url: URL) => {
  if (url.pathname === '/store/regions') {
    return json({ regions: [{ id: 'reg_de', countries: [{ iso_2: 'de' }] }] });
  }

  if (url.pathname === '/store/products') {
    const handle = url.searchParams.get('handle');
    return json({ products: products.filter(product => product.handle === handle) });
  }

  if (url.pathname === '/store/offers') {
    if (!offersAvailable) {
      return json({ message: 'Internal error' }, 500);
    }

    const productId = url.searchParams.get('product_id');
    return json({
      offers: offers
        .filter(offer => offer.product_id === productId && offer.seller_status === 'open')
        .map(({ id }) => ({ id }))
    });
  }

  return json({ message: 'Not found' }, 404);
};

const request = (path: string) =>
  new NextRequest(`http://localhost:3000${path}`, {
    headers: { cookie: '_medusa_cache_id=test' }
  });

const rewrittenTo = (response: Response) => response.headers.get('x-middleware-rewrite');

before(async () => {
  process.env.MEDUSA_BACKEND_URL = BACKEND_URL;
  process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY = 'pk_test';

  globalThis.fetch = ((input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    storeCalls.push(url);
    return storeApi(url);
  }) as typeof fetch;

  ({ proxy } = await import('./proxy'));
});

beforeEach(() => {
  storeCalls = [];
  offersAvailable = true;
});

describe('proxy product visibility', () => {
  it('rewrites a product whose only seller is suspended to an unmatched path', async () => {
    const response = await proxy(request('/de/products/suspended-shirt'));

    assert.equal(rewrittenTo(response), 'http://localhost:3000/de/not-found');

    const offerCall = storeCalls.find(url => url.pathname === '/store/offers');
    assert.equal(offerCall?.searchParams.get('product_id'), 'prod_suspended');
  });

  it('lets a product offered by a visible seller through', async () => {
    const response = await proxy(request('/de/products/open-shirt'));

    assert.equal(rewrittenTo(response), null);
    assert.equal(response.status, 200);
  });

  it('passes through when the offer lookup fails', async () => {
    offersAvailable = false;

    const response = await proxy(request('/de/products/suspended-shirt'));

    assert.equal(rewrittenTo(response), null);
  });

  it('does not look up offers for a missing product', async () => {
    const response = await proxy(request('/de/products/does-not-exist'));

    assert.equal(rewrittenTo(response), 'http://localhost:3000/de/not-found');
    assert.equal(
      storeCalls.some(url => url.pathname === '/store/offers'),
      false
    );
  });
});
