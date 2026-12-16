import { ApplicationMethodTargetType } from "@medusajs/framework/utils"

// Promotion target rules are ANDed, so a seller promotion that always carries
// one of these rules can only ever discount that seller's lines. Line items get
// their `offer.seller_id` from the setPromotionContext hook; shipping methods
// carry the seller in their metadata from the moment they are added.
export const SELLER_SCOPE_ITEM_ATTRIBUTE = "items.offer.seller_id"
export const SELLER_SCOPE_SHIPPING_ATTRIBUTE =
  "shipping_methods.metadata.seller_id"

const SELLER_SCOPE_ATTRIBUTES = new Set<string>([
  SELLER_SCOPE_ITEM_ATTRIBUTE,
  SELLER_SCOPE_SHIPPING_ATTRIBUTE,
])

export const isSellerScopeAttribute = (
  attribute: string | null | undefined
): boolean => !!attribute && SELLER_SCOPE_ATTRIBUTES.has(attribute)

export const sellerScopeAttributeFor = (
  targetType: string | null | undefined
): string =>
  targetType === ApplicationMethodTargetType.SHIPPING_METHODS
    ? SELLER_SCOPE_SHIPPING_ATTRIBUTE
    : SELLER_SCOPE_ITEM_ATTRIBUTE
