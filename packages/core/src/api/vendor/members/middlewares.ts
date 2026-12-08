import { validateAndTransformVendorQuery } from "../../utils/vendor-query-fields"
import {
  authenticate,
  validateAndTransformBody,
} from "@medusajs/framework"
import { MiddlewareRoute } from "@medusajs/medusa"

import {
  restrictVendorFields,
  VENDOR_CROSS_SELLER_FIELD_SEGMENTS,
} from "../../utils"
import { VendorGetSellerParams } from "../sellers/validators"
import { VendorAcceptMemberInvite, VendorUpdateMember } from "./validators"

const retrieveVendorMemberMeQueryConfig = {
  get defaults() {
    return ([
      "id",
      "is_owner",
      "role_id",
      "member.*",
      "seller.*",
      "seller.address.*",
      "seller.payment_details.*",
      "seller.professional_details.*",
    ])
  },
}

export const vendorMembersMiddlewares: MiddlewareRoute[] = [
  {
    method: ["POST"],
    matcher: "/vendor/members/invites/accept",
    middlewares: [
      authenticate("member", ["session", "bearer"], {
        allowUnregistered: true,
      }),
      validateAndTransformBody(VendorAcceptMemberInvite),
    ],
  },
  {
    method: ["GET"],
    matcher: "/vendor/members/me",
    middlewares: [
      restrictVendorFields(VENDOR_CROSS_SELLER_FIELD_SEGMENTS),
      validateAndTransformVendorQuery(
        VendorGetSellerParams,
        retrieveVendorMemberMeQueryConfig
      ),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/members/me",
    middlewares: [
      validateAndTransformBody(VendorUpdateMember),
      restrictVendorFields(VENDOR_CROSS_SELLER_FIELD_SEGMENTS),
      validateAndTransformVendorQuery(
        VendorGetSellerParams,
        retrieveVendorMemberMeQueryConfig
      ),
    ],
  },
]
