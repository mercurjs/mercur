import {
  CreateAddressDTO,
  CreateAdjustmentDTO,
  CreateCartDTO,
  CreateLineItemDTO,
  CreateShippingMethodDTO,
  CreateTaxLineDTO,
  LinkDefinition,
  OrderAddressDTO,
  OrderAdjustmentLineDTO,
  OrderDTO,
  OrderLineItemDTO,
  OrderTaxLineDTO,
} from "@medusajs/framework/types"
import { generateEntityId, MathBN, Modules } from "@medusajs/framework/utils"
import { MercurModules } from "@mercurjs/types"

/** Where the order edit, claim and exchange routes keep a line's offer too. */
const OFFER_METADATA_KEY = "offer_id"

export type DraftOrderItem = OrderLineItemDTO & {
  offer?: { id: string } | null
}

export type DraftOrder = Omit<OrderDTO, "items"> & {
  items?: DraftOrderItem[]
  promotions?: ({ id: string } | null)[]
}

export const draftOrderCartFields = [
  "id",
  "region_id",
  "customer_id",
  "sales_channel_id",
  "email",
  "currency_code",
  "locale",
  "metadata",
  "shipping_address.*",
  "billing_address.*",
  "items.*",
  "items.tax_lines.*",
  "items.adjustments.*",
  "items.offer.id",
  "shipping_methods.*",
  "shipping_methods.tax_lines.*",
  "shipping_methods.adjustments.*",
  "credit_lines.*",
  "promotions.id",
]

export const getDraftOrderItemOfferId = (
  item: Pick<DraftOrderItem, "offer" | "metadata">
): string | undefined => {
  const offerId = item.offer?.id ?? item.metadata?.[OFFER_METADATA_KEY]

  return typeof offerId === "string" && offerId ? offerId : undefined
}

/** An item removed by a draft edit stays on the order with no quantity. */
export const isActiveDraftOrderItem = (item: Pick<DraftOrderItem, "quantity">) =>
  MathBN.gt(item.quantity, 0)

const withoutOfferId = (metadata: DraftOrderItem["metadata"]) => {
  if (!metadata) {
    return null
  }

  const { [OFFER_METADATA_KEY]: _offerId, ...rest } = metadata

  return Object.keys(rest).length ? rest : null
}

const prepareAddress = (
  address?: OrderAddressDTO | null
): CreateAddressDTO | undefined =>
  address
    ? {
        customer_id: address.customer_id,
        company: address.company,
        first_name: address.first_name,
        last_name: address.last_name,
        address_1: address.address_1,
        address_2: address.address_2,
        city: address.city,
        country_code: address.country_code,
        province: address.province,
        postal_code: address.postal_code,
        phone: address.phone,
        metadata: address.metadata ?? undefined,
      }
    : undefined

const prepareTaxLines = (taxLines: OrderTaxLineDTO[] = []): CreateTaxLineDTO[] =>
  taxLines.map((taxLine) => ({
    description: taxLine.description,
    tax_rate_id: taxLine.tax_rate_id,
    code: taxLine.code,
    rate: taxLine.rate,
    provider_id: taxLine.provider_id,
  }))

const prepareAdjustments = (
  adjustments: (OrderAdjustmentLineDTO & { is_tax_inclusive?: boolean })[] = []
): CreateAdjustmentDTO[] =>
  adjustments.map((adjustment) => ({
    // Draft adjustments only come from promotions, which always have a code.
    code: adjustment.code as string,
    amount: adjustment.amount,
    is_tax_inclusive: adjustment.is_tax_inclusive,
    description: adjustment.description,
    promotion_id: adjustment.promotion_id,
    provider_id: adjustment.provider_id,
  }))

const prepareItem = (
  item: DraftOrderItem
): CreateLineItemDTO & { id: string } => ({
  id: generateEntityId(undefined, "cali"),
  title: item.title,
  subtitle: item.subtitle ?? undefined,
  thumbnail: item.thumbnail ?? undefined,
  quantity: MathBN.convert(item.quantity).toNumber(),
  variant_id: item.variant_id ?? undefined,
  product_id: item.product_id ?? undefined,
  product_title: item.product_title ?? undefined,
  product_description: item.product_description ?? undefined,
  product_subtitle: item.product_subtitle ?? undefined,
  product_type: item.product_type ?? undefined,
  product_type_id: item.product_type_id ?? undefined,
  product_collection: item.product_collection ?? undefined,
  product_handle: item.product_handle ?? undefined,
  variant_sku: item.variant_sku ?? undefined,
  variant_barcode: item.variant_barcode ?? undefined,
  variant_title: item.variant_title ?? undefined,
  variant_option_values: item.variant_option_values ?? undefined,
  requires_shipping: item.requires_shipping,
  is_discountable: item.is_discountable,
  is_tax_inclusive: item.is_tax_inclusive,
  is_custom_price: item.is_custom_price,
  unit_price: item.raw_unit_price ?? item.unit_price,
  compare_at_unit_price:
    item.raw_compare_at_unit_price ?? item.compare_at_unit_price ?? undefined,
  metadata: withoutOfferId(item.metadata),
  tax_lines: prepareTaxLines(item.tax_lines),
  adjustments: prepareAdjustments(item.adjustments),
})

/**
 * The cart a draft order is checked out through. Prices, tax lines and
 * adjustments are carried over as they are, so the customer pays what the
 * draft showed.
 */
export const prepareDraftOrderCart = (order: DraftOrder) => {
  const cartId = generateEntityId(undefined, "cart")
  const links: LinkDefinition[] = []

  const items = (order.items ?? [])
    .filter(isActiveDraftOrderItem)
    .map((draftItem) => {
      const item = prepareItem(draftItem)
      const offerId = getDraftOrderItemOfferId(draftItem)

      if (offerId) {
        links.push({
          [Modules.CART]: { line_item_id: item.id },
          [MercurModules.OFFER]: { offer_id: offerId },
        })
      }

      return item
    })

  for (const promotion of order.promotions ?? []) {
    if (promotion) {
      links.push({
        [Modules.CART]: { cart_id: cartId },
        [Modules.PROMOTION]: { promotion_id: promotion.id },
      })
    }
  }

  const cart: CreateCartDTO & { id: string } = {
    id: cartId,
    region_id: order.region_id,
    customer_id: order.customer_id,
    sales_channel_id: order.sales_channel_id,
    email: order.email,
    currency_code: order.currency_code,
    locale: order.locale,
    metadata: order.metadata ?? undefined,
    shipping_address: prepareAddress(order.shipping_address),
    billing_address: prepareAddress(order.billing_address),
    items,
  }

  const shippingMethods = (order.shipping_methods ?? []).map(
    (method): CreateShippingMethodDTO & { is_tax_inclusive: boolean } => ({
      cart_id: cartId,
      name: method.name,
      amount: method.raw_amount ?? method.amount,
      is_tax_inclusive: method.is_tax_inclusive,
      shipping_option_id: method.shipping_option_id,
      data: method.data,
      tax_lines: prepareTaxLines(method.tax_lines),
      adjustments: prepareAdjustments(method.adjustments),
    })
  )

  const creditLines = (order.credit_lines ?? []).map((creditLine) => ({
    cart_id: cartId,
    amount: MathBN.convert(creditLine.amount).toNumber(),
    reference: creditLine.reference,
    reference_id: creditLine.reference_id,
    metadata: creditLine.metadata,
  }))

  return {
    cart,
    shipping_methods: shippingMethods,
    credit_lines: creditLines,
    links,
  }
}
