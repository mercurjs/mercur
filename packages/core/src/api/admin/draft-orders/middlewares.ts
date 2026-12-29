import { validateAndTransformQuery } from "@medusajs/framework"
import { MiddlewareRoute } from "@medusajs/framework/http"

import { withOriginalMiddlewares } from "../../../utils/disable-medusa-middlewares"
import { requirePermission } from "../../utils"
import { adminOrderGroupQueryConfig } from "../order-groups/query-config"
import { AdminGetOrderGroupParams } from "../order-groups/validators"

const overrides: MiddlewareRoute[] = [
  {
    method: ["POST"],
    matcher: "/admin/draft-orders/:id/convert-to-order",
    middlewares: [
      requirePermission("orders", "edit"),
      validateAndTransformQuery(
        AdminGetOrderGroupParams,
        adminOrderGroupQueryConfig.retrieve
      ),
    ],
  },
]

export const adminDraftOrdersMiddlewares = withOriginalMiddlewares(
  "dist/api/admin/draft-orders/middlewares.js",
  overrides
)
