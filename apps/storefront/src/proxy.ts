import { HttpTypes } from '@medusajs/types';
import { NextRequest, NextResponse } from 'next/server';

import { PROTECTED_ROUTES } from './lib/constants';
import { isTokenExpired } from './lib/helpers/token';

const BACKEND_URL = process.env.MEDUSA_BACKEND_URL;
const PUBLISHABLE_API_KEY = process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY;
const DEFAULT_REGION = process.env.NEXT_PUBLIC_DEFAULT_REGION || 'us';

const makeAuthRedirect = (
  req: NextRequest,
  locale: string,
  reason: 'sessionRequired' | 'sessionExpired'
) => {
  const redirectUrl = new URL(`/${locale}/login`, req.url);

  redirectUrl.searchParams.set(reason, 'true');

  const response = NextResponse.redirect(redirectUrl);

  if (reason === 'sessionExpired') {
    response.cookies.delete('_medusa_jwt');
  }

  return response;
};

const regionMapCache = {
  regionMap: new Map<string, HttpTypes.StoreRegion>(),
  regionMapUpdated: Date.now()
};

async function getRegionMap(cacheId: string) {
  const { regionMap, regionMapUpdated } = regionMapCache;

  if (!BACKEND_URL) {
    throw new Error(
      'proxy.ts: Error fetching regions. Did you set up regions in your Medusa Admin and define a MEDUSA_BACKEND_URL environment variable? Note that the variable is no longer named NEXT_PUBLIC_MEDUSA_BACKEND_URL.'
    );
  }

  if (!regionMap.keys().next().value || regionMapUpdated < Date.now() - 3600 * 1000) {
    // Plain fetch keeps the proxy free of the SDK and Next runtime imports.
    const { regions } = await fetch(`${BACKEND_URL}/store/regions`, {
      headers: {
        'x-publishable-api-key': PUBLISHABLE_API_KEY!
      },
      next: {
        revalidate: 3600,
        tags: [`regions-${cacheId}`]
      },
      cache: 'force-cache'
    }).then(async response => {
      const json = await response.json();

      if (!response.ok) {
        throw new Error(json.message);
      }

      return json;
    });

    if (!regions?.length) {
      throw new Error('No regions found. Please set up regions in your Medusa Admin.');
    }

    regions.forEach((region: HttpTypes.StoreRegion) => {
      region.countries?.forEach(c => {
        regionMapCache.regionMap.set(c.iso_2 ?? '', region);
      });
    });

    regionMapCache.regionMapUpdated = Date.now();
  }

  return regionMapCache.regionMap;
}

async function getCountryCode(
  request: NextRequest,
  regionMap: Map<string, HttpTypes.StoreRegion | number>
) {
  try {
    let countryCode;

    const vercelCountryCode = request.headers.get('x-vercel-ip-country')?.toLowerCase();

    const urlCountryCode = request.nextUrl.pathname.split('/')[1]?.toLowerCase();

    if (urlCountryCode && regionMap.has(urlCountryCode)) {
      countryCode = urlCountryCode;
    } else if (vercelCountryCode && regionMap.has(vercelCountryCode)) {
      countryCode = vercelCountryCode;
    } else if (regionMap.has(DEFAULT_REGION)) {
      countryCode = DEFAULT_REGION;
    } else if (regionMap.keys().next().value) {
      countryCode = regionMap.keys().next().value;
    }

    return countryCode;
  } catch (error) {
    if (process.env.NODE_ENV === 'development') {
      console.error(
        'proxy.ts: Error getting the country code. Did you set up regions in your Medusa Admin and define a MEDUSA_BACKEND_URL environment variable? Note that the variable is no longer named NEXT_PUBLIC_MEDUSA_BACKEND_URL.'
      );
    }
  }
}

const HANDLE_ROUTES = [
  { segment: 'products', endpoint: '/store/products', key: 'products', needsRegion: true },
  { segment: 'collections', endpoint: '/store/collections', key: 'collections', needsRegion: false },
  {
    segment: 'categories',
    endpoint: '/store/product-categories',
    key: 'product_categories',
    needsRegion: false
  },
  { segment: 'sellers', endpoint: '/store/sellers', key: 'sellers', needsRegion: false }
];

const HANDLE_CHECK_TIMEOUT_MS = 3000;

// Next strips the rsc and next-router-* headers before Proxy runs, so they cannot tell a page load
// from a client navigation or prefetch. Browsers send Sec-Fetch-Dest: "document" for a page load,
// "empty" for the router's fetch. A client without it (a crawler, curl) loads pages.
const isDocumentRequest = (request: NextRequest) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return false;
  }

  const destination = request.headers.get('sec-fetch-dest');

  return destination === null || destination === 'document';
};

type StoreListItem = { id?: string; handle?: string };

async function listStore(
  endpoint: string,
  key: string,
  params: Record<string, string>
): Promise<StoreListItem[] | null> {
  const response = await fetch(`${BACKEND_URL}${endpoint}?${new URLSearchParams(params)}`, {
    headers: { 'x-publishable-api-key': PUBLISHABLE_API_KEY! },
    cache: 'no-store',
    signal: AbortSignal.timeout(HANDLE_CHECK_TIMEOUT_MS)
  });

  if (!response.ok) {
    return null;
  }

  const json: Record<string, StoreListItem[] | undefined> = await response.json();
  const items = json[key];

  return Array.isArray(items) ? items : null;
}

// With cacheComponents the page streams a 200 shell before its handle lookup
// resolves, so notFound() there can't change the status. Checking here lets
// a missing handle get a real 404.
async function handleExists(
  request: NextRequest,
  locale: string,
  pathnameWithoutLocale: string,
  cacheId: string
): Promise<boolean> {
  const [, segment, rawHandle, ...rest] = pathnameWithoutLocale.split('/');
  const route = HANDLE_ROUTES.find(r => r.segment === segment);

  if (!route || !rawHandle || rest.some(Boolean) || !BACKEND_URL || !isDocumentRequest(request)) {
    return true;
  }

  try {
    const handle = decodeURIComponent(rawHandle);
    const params: Record<string, string> = { handle, fields: 'id,handle', limit: '1' };

    if (route.needsRegion) {
      const region = (await getRegionMap(cacheId)).get(locale.toLowerCase());

      if (!region) {
        return true;
      }

      params.region_id = region.id;
    }

    const items = await listStore(route.endpoint, route.key, params);

    if (!items) {
      return true;
    }

    const match = items.find(item => item.handle === handle);

    if (!match) {
      return false;
    }

    // Products are a shared catalog: only the store offers API hides suspended
    // or closed sellers, so a product no visible seller offers counts as missing.
    if (route.segment !== 'products' || !match.id) {
      return true;
    }

    const offers = await listStore('/store/offers', 'offers', {
      product_id: match.id,
      fields: 'id',
      limit: '1'
    });

    return !offers || offers.length > 0;
  } catch {
    return true;
  }
}

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.includes('.')) {
    return NextResponse.next();
  }

  const { pathname } = request.nextUrl;
  const cacheIdCookie = request.cookies.get('_medusa_cache_id');
  const cacheId = cacheIdCookie?.value || crypto.randomUUID();

  const urlSegment = pathname.split('/')[1];
  const looksLikeLocale = /^[a-z]{2}$/i.test(urlSegment || '');

  const pathnameWithoutLocale = looksLikeLocale ? pathname.replace(/^\/[^/]+/, '') : pathname;

  const isProtectedRoute = PROTECTED_ROUTES.some(route => pathnameWithoutLocale.startsWith(route));

  if (isProtectedRoute) {
    const jwtCookie = request.cookies.get('_medusa_jwt');
    const token = jwtCookie?.value;

    const locale = looksLikeLocale ? urlSegment : DEFAULT_REGION;

    if (!jwtCookie) {
      return makeAuthRedirect(request, locale, 'sessionRequired');
    }

    if (token && isTokenExpired(token)) {
      return makeAuthRedirect(request, locale, 'sessionExpired');
    }
  }

  if (
    looksLikeLocale &&
    !(await handleExists(request, urlSegment, pathnameWithoutLocale, cacheId))
  ) {
    return NextResponse.rewrite(new URL(`/${urlSegment}/not-found`, request.url));
  }

  if (looksLikeLocale && cacheIdCookie) {
    return NextResponse.next();
  }

  let response = NextResponse.next();

  if (!cacheIdCookie) {
    response.cookies.set('_medusa_cache_id', cacheId, {
      maxAge: 60 * 60 * 24
    });
  }

  const regionMap = await getRegionMap(cacheId);
  const countryCode = regionMap && (await getCountryCode(request, regionMap));
  const urlHasCountryCode = countryCode && pathname.split('/')[1].includes(countryCode);

  if (!urlHasCountryCode && countryCode) {
    const redirectPath = pathname === '/' ? '' : pathname;
    const queryString = request.nextUrl.search ? request.nextUrl.search : '';
    const redirectUrl = `${request.nextUrl.origin}/${countryCode}${redirectPath}${queryString}`;
    return NextResponse.redirect(redirectUrl, 307);
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|images|assets|png|svg|jpg|jpeg|gif|webp).*)'
  ]
};
