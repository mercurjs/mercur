// Product, collection, category and seller pages look their handle up under <Suspense>. With
// cacheComponents Next sends the static shell, and with it a 200 status, before that lookup ends,
// so notFound() there can only show the not-found page, never answer 404. proxy.ts asks the store
// API first and sends a handle that does not exist to a path no route matches, which Next answers
// with its 404 page. This module has no imports so node --test can load it directly.

const RESOURCES = {
  products: { endpoint: '/store/products', listKey: 'products' },
  collections: { endpoint: '/store/collections', listKey: 'collections' },
  categories: { endpoint: '/store/product-categories', listKey: 'product_categories' },
  sellers: { endpoint: '/store/sellers', listKey: 'sellers' }
} as const;

const RESOURCE_PATH = /^\/([a-z]{2})\/(products|collections|categories|sellers)\/([^/]+)\/?$/i;
const LOOKUP_TIMEOUT_MS = 3000;

export type ResourceKind = keyof typeof RESOURCES;

export type ResourceRef = {
  locale: string;
  kind: ResourceKind;
  handle: string;
};

type StoreApi = {
  backendUrl: string;
  publishableKey: string;
  fetchImpl?: typeof fetch;
};

export class ResourceLookupError extends Error {}

export function parseResourcePath(pathname: string): ResourceRef | null {
  const match = pathname.match(RESOURCE_PATH);
  if (!match) {
    return null;
  }

  try {
    return {
      locale: match[1],
      kind: match[2] as ResourceKind,
      handle: decodeURIComponent(match[3])
    };
  } catch {
    // A malformed escape cannot name a stored handle; the page itself answers it.
    return null;
  }
}

// True only when the store API answers and lists no entry with exactly this handle. Throws
// ResourceLookupError when the API cannot answer, so the caller lets the page handle the request.
export async function isMissingResource(
  { kind, handle }: ResourceRef,
  { backendUrl, publishableKey, fetchImpl = fetch }: StoreApi
): Promise<boolean> {
  const { endpoint, listKey } = RESOURCES[kind];
  const url = `${backendUrl}${endpoint}?handle=${encodeURIComponent(handle)}&fields=handle&limit=1`;

  const response = await fetchImpl(url, {
    headers: { 'x-publishable-api-key': publishableKey },
    cache: 'no-store',
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS)
  }).catch((error: unknown) => {
    throw new ResourceLookupError(`${kind} "${handle}": ${String(error)}`);
  });

  if (!response.ok) {
    throw new ResourceLookupError(`${kind} "${handle}": store API answered ${response.status}`);
  }

  const body = (await response.json()) as Record<string, unknown>;
  const entries = body[listKey];
  if (!Array.isArray(entries)) {
    throw new ResourceLookupError(`${kind} "${handle}": response has no "${listKey}" list`);
  }

  return !entries.some(entry => (entry as { handle?: unknown }).handle === handle);
}

// A path under the locale that no route matches: Next renders its not-found page with status 404.
export function notFoundPath(locale: string): string {
  return `/${locale}/_missing`;
}
