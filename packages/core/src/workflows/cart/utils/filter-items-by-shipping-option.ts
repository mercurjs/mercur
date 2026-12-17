type ItemWithOffer = {
    offer?: {
        seller_id?: string | null
        shipping_profile_id?: string | null
    } | null
    variant?: {
        product?: { shipping_profile?: { id?: string } | null } | null
    } | null
}

type ShippingOptionScope = {
    shipping_profile_id?: string | null
    seller?: { id?: string } | null
}

// Shipping profiles are shared across sellers, so the profile alone would hand
// one seller's provider the items of every other seller on that profile.
export const filterCartItemsByShippingOption = <T extends ItemWithOffer>(
    items: T[] | undefined | null,
    option: ShippingOptionScope
): T[] => {
    const shippingProfileId = option.shipping_profile_id
    const sellerId = option.seller?.id

    if (!items?.length || !shippingProfileId || !sellerId) {
        return []
    }

    return items.filter(
        (item) =>
            item.offer?.seller_id === sellerId &&
            (item.offer.shipping_profile_id ??
                item.variant?.product?.shipping_profile?.id) === shippingProfileId
    )
}
