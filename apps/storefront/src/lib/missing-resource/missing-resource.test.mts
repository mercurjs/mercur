import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isMissingResource,
  notFoundPath,
  parseResourcePath,
  ResourceLookupError
} from './missing-resource.ts';

const api = (respond: (url: string) => Response | Promise<Response>) => {
  const requested: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    requested.push(url);
    return respond(url);
  }) as typeof fetch;
  return {
    requested,
    options: { backendUrl: 'http://api:9000', publishableKey: 'pk_test', fetchImpl }
  };
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('recognises the four handle pages under a locale', () => {
  assert.deepEqual(parseResourcePath('/de/products/vantage-204-runner'), {
    locale: 'de',
    kind: 'products',
    handle: 'vantage-204-runner'
  });
  assert.equal(parseResourcePath('/de/collections/vintage/')?.kind, 'collections');
  assert.equal(parseResourcePath('/de/categories/slides')?.kind, 'categories');
  assert.equal(parseResourcePath('/de/sellers/sole-society')?.kind, 'sellers');
});

test('ignores every other path', () => {
  for (const path of [
    '/de',
    '/de/products',
    '/de/products/a/b',
    '/de/order/order_1',
    '/products/a',
    '/deu/products/a'
  ]) {
    assert.equal(parseResourcePath(path), null, path);
  }
});

test('decodes the handle and ignores a malformed escape', () => {
  assert.equal(parseResourcePath('/de/sellers/sole%20society')?.handle, 'sole society');
  assert.equal(parseResourcePath('/de/sellers/%E0%A4%A'), null);
});

test('a handle the store API does not list is missing', async () => {
  const { requested, options } = api(() => json({ collections: [] }));
  const resource = parseResourcePath('/de/collections/nope')!;
  assert.equal(await isMissingResource(resource, options), true);
  assert.deepEqual(requested, [
    'http://api:9000/store/collections?handle=nope&fields=handle&limit=1'
  ]);
});

test('a handle the store API lists exists', async () => {
  const { requested, options } = api(() => json({ product_categories: [{ handle: 'slides' }] }));
  assert.equal(
    await isMissingResource(parseResourcePath('/de/categories/slides')!, options),
    false
  );
  assert.match(requested[0], /\/store\/product-categories\?handle=slides&/);
});

test('only an exact handle match counts as existing', async () => {
  const { options } = api(() => json({ sellers: [{ handle: 'other-seller' }] }));
  assert.equal(
    await isMissingResource(parseResourcePath('/de/sellers/sole-society')!, options),
    true
  );
});

test('an API error is never reported as missing', async () => {
  const resource = parseResourcePath('/de/products/vantage-204-runner')!;
  await assert.rejects(
    isMissingResource(resource, api(() => json({ message: 'down' }, 503)).options),
    ResourceLookupError
  );
  await assert.rejects(
    isMissingResource(resource, api(() => json({ unexpected: true })).options),
    ResourceLookupError
  );
  await assert.rejects(
    isMissingResource(resource, api(() => Promise.reject(new TypeError('fetch failed'))).options),
    ResourceLookupError
  );
});

test('the not-found path matches no route', () => {
  assert.equal(notFoundPath('de'), '/de/_missing');
  assert.equal(parseResourcePath(notFoundPath('de')), null);
});
