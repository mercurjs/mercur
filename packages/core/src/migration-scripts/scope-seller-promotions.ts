import { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { syncSellerPromotionScopeWorkflow } from "../workflows/promotion/workflows/sync-seller-promotion-scope"

const BATCH_SIZE = 200

// Seller promotions used to be scoped by a core-flows patch at adjustment time.
// They now carry a seller target rule, which promotions created before that
// change do not have.
export default async function scopeSellerPromotions({ container }: ExecArgs) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  for (let skip = 0; ; skip += BATCH_SIZE) {
    const { data: links } = await query.graph({
      entity: "promotion_seller",
      fields: ["promotion_id"],
      pagination: { skip, take: BATCH_SIZE },
    })

    if (!links.length) {
      break
    }

    await syncSellerPromotionScopeWorkflow(container).run({
      input: {
        promotion_ids: (links as Array<{ promotion_id: string }>).map(
          (link) => link.promotion_id
        ),
      },
    })

    if (links.length < BATCH_SIZE) {
      break
    }
  }
}
