import { ContainerRegistrationKeys, isPresent } from "@medusajs/framework/utils"
import type { MedusaContainer } from "@medusajs/framework/types"
import {
  type IOfferModuleService,
  MercurModules,
  ProductStatus,
} from "@mercurjs/types"

import {
  type IndexedShape,
  type Pagination,
  isIndexable,
  isIndexEngineEnabled,
  isOrderIndexable,
  reconcileCount,
  withClause,
} from "./index-engine"
import {
  isSellerVisibleInStore,
  resolveVisibleSellerIds,
  storeSellerVisibilityFilter,
} from "./sellers"

// `q` is left out on purpose, see INDEXED_PRODUCT in list-products.ts.
const INDEXED_OFFER: IndexedShape = {
  id: true,
  seller_id: true,
  product_id: true,
  variant_id: true,
  sku: true,
  condition_id: true,
  created_at: true,
  updated_at: true,
  seller: { id: true, status: true, closed_from: true, closed_to: true },
  product: { id: true, status: true },
}

// query.graph cannot filter on linked-module fields, hence one shape per engine.
export type OfferVisibility = {
  index: Record<string, unknown>
  graph: (filters: Record<string, unknown>) => Promise<Record<string, unknown>>
}

const productIdsOfSellers = (
  scope: MedusaContainer,
  sellerIds: string | string[]
): Promise<string[]> =>
  scope
    .resolve<IOfferModuleService>(MercurModules.OFFER)
    .listProductIdsOfSellers(Array.isArray(sellerIds) ? sellerIds : [sellerIds])

export const getStoreOfferVisibility = (
  scope: MedusaContainer
): OfferVisibility => ({
  index: {
    seller: storeSellerVisibilityFilter(),
    product: { status: ProductStatus.PUBLISHED },
  },
  graph: async (filters) => {
    const query = scope.resolve(ContainerRegistrationKeys.QUERY)
    const requestedProductIds = filters.product_id as
      | string
      | string[]
      | undefined
    const requestedSellerIds = filters.seller_id as
      | string
      | string[]
      | undefined

    const productIds =
      requestedProductIds ??
      (requestedSellerIds
        ? await productIdsOfSellers(scope, requestedSellerIds)
        : undefined)

    const [sellerIds, { data: products }] = await Promise.all([
      resolveVisibleSellerIds(scope),
      query.graph({
        entity: "product",
        fields: ["id"],
        filters: {
          status: ProductStatus.PUBLISHED,
          ...(productIds ? { id: productIds } : {}),
        },
      }),
    ])

    return {
      seller_id: sellerIds,
      product_id: products.map((product: { id: string }) => product.id),
    }
  },
})

type ListOffersInput = {
  fields: string[]
  filters?: Record<string, unknown>
  visibility?: OfferVisibility
  pagination?: Pagination
  locale?: string
}

type ListOffersResult<T> = {
  offers: T[]
  count: number
  estimate_count?: number
  offset: number
  limit: number
}

export const listOffers = async <T = Record<string, unknown>>(
  scope: MedusaContainer,
  { fields, filters = {}, visibility, pagination, locale }: ListOffersInput
): Promise<ListOffersResult<T>> => {
  const query = scope.resolve(ContainerRegistrationKeys.QUERY)

  const indexFilters = withClause(
    Object.fromEntries(
      Object.entries(filters).filter(([, value]) => value !== undefined)
    ),
    visibility?.index
  )

  // A product page asks for one product's offers. That is a btree lookup on
  // offer.product_id in the graph, while the index answers it with a DISTINCT
  // over cat_offer joined through the seller and product pivots, which costs
  // hundreds of milliseconds on a 500k-offer catalog. The index stays for
  // unscoped listings, where its filters and pagination earn their keep.
  const keyedByProduct = isPresent(filters.product_id)
  const keyedBySeller = isPresent(filters.seller_id)

  if (
    !keyedByProduct &&
    !keyedBySeller &&
    isIndexEngineEnabled(scope) &&
    isIndexable(indexFilters, INDEXED_OFFER) &&
    isOrderIndexable(pagination?.order, INDEXED_OFFER)
  ) {
    const { data, metadata } = await query.index(
      {
        entity: "offer",
        fields,
        filters: indexFilters,
        pagination,
      },
      { locale }
    )

    const skip = metadata?.skip ?? pagination?.skip ?? 0
    const take = metadata?.take ?? pagination?.take
    const estimate = metadata?.estimate_count ?? 0

    return {
      offers: data as T[],
      count: reconcileCount(estimate, skip, take, data.length),
      estimate_count: estimate,
      offset: skip,
      limit: take ?? data.length,
    }
  }

  const graphFilters = withClause(
    filters,
    visibility ? await visibility.graph(filters) : undefined
  )

  const { data, metadata } = await query.graph(
    {
      entity: "offer",
      fields,
      filters: graphFilters,
      pagination,
    },
    { locale }
  )

  return {
    offers: data as T[],
    count: metadata?.count ?? 0,
    offset: metadata?.skip ?? 0,
    limit: metadata?.take ?? 0,
  }
}

type VisibilityOffer = {
  seller?: Parameters<typeof isSellerVisibleInStore>[0] | null
  product?: { status?: string | null } | null
}

// Read from the database, not the index: the index syncs asynchronously and
// must not decide a 404.
export const isOfferVisibleInStore = (offer: VisibilityOffer) =>
  !!offer.seller &&
  isSellerVisibleInStore(offer.seller) &&
  offer.product?.status === ProductStatus.PUBLISHED
