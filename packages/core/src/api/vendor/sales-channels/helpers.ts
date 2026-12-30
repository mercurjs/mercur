import { MedusaContainer } from "@medusajs/framework"
import { refetchEntity } from "@medusajs/framework/http"
import {
  ContainerRegistrationKeys,
  MedusaError,
} from "@medusajs/framework/utils"

import { getSellerOwnedProductIds } from "../products/helpers"

export const refetchSalesChannel = async (
  id: string,
  scope: MedusaContainer,
  fields: string[]
) => {
  return await refetchEntity({
    entity: "sales_channel",
    idOrFilter: id,
    scope,
    fields,
  })
}

export const ensureSellerOwnsProducts = async (
  scope: MedusaContainer,
  sellerId: string,
  productIds: string[]
) => {
  if (!productIds.length) {
    return
  }

  const query = scope.resolve(ContainerRegistrationKeys.QUERY)

  // Assigned via product_seller (eligibility) OR created by this seller.
  const { data: links } = await query.graph({
    entity: "product_seller",
    fields: ["product_id"],
    filters: { seller_id: sellerId, product_id: productIds },
  })

  const ownedProductIds = new Set<string | null>(
    links.map((link: { product_id: string | null }) => link.product_id)
  )
  for (const id of await getSellerOwnedProductIds(scope, sellerId, productIds)) {
    ownedProductIds.add(id)
  }
  const unowned = productIds.filter((id) => !ownedProductIds.has(id))

  if (unowned.length) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Product with id: ${unowned.join(", ")} was not found`
    )
  }

  const { data: allLinks } = await query.graph({
    entity: "product_seller",
    fields: ["product_id", "seller_id"],
    filters: { product_id: productIds },
  })

  const shared = [
    ...new Set(
      allLinks
        .filter(
          (link: { seller_id: string | null }) => link.seller_id !== sellerId
        )
        .map((link: { product_id: string }) => link.product_id)
    ),
  ]

  if (shared.length) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      `Product with id: ${shared.join(", ")} is shared with other sellers and can only be relinked by the marketplace operator`
    )
  }
}

export const ensureSalesChannelsAvailable = async (
  scope: MedusaContainer,
  salesChannelIds: string[]
) => {
  if (!salesChannelIds.length) {
    return
  }

  const query = scope.resolve(ContainerRegistrationKeys.QUERY)

  const { data: salesChannels } = await query.graph({
    entity: "sales_channel",
    fields: ["id"],
    filters: { id: salesChannelIds, is_disabled: false },
  })

  const found = new Set(
    salesChannels.map((salesChannel: { id: string }) => salesChannel.id)
  )
  const missing = salesChannelIds.filter((id) => !found.has(id))

  if (missing.length) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Sales channel with id: ${missing.join(", ")} was not found`
    )
  }
}
