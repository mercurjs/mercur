import { createClient, vendorAuth, type InferClient } from "@mercurjs/client"
import type { MedusaResponse } from "@medusajs/framework"
import type {
  VendorPayoutAccountMeResponse,
  VendorPayoutListResponse,
  VendorSettlementListResponse,
  VendorSettlementResponse,
} from "../../types/http"

type ListQuery = Record<string, unknown> & { limit?: number; offset?: number }
type Route<Input, Output> = (req: { validatedBody: Input }, res: MedusaResponse<Output>) => Promise<void>
type Empty = { fields?: string }

export type VendorAccount = NonNullable<VendorPayoutAccountMeResponse["payout_account"]>
export type VendorSettlementRow = VendorSettlementListResponse["settlements"][number]

type Routes = {
  vendor: {
    "payout-accounts": {
      POST: Route<{ data?: Record<string, unknown>; context?: Record<string, unknown> }, { payout_account: VendorAccount }>
      me: { GET: Route<Empty, VendorPayoutAccountMeResponse> }
    }
    payouts: { GET: Route<ListQuery, VendorPayoutListResponse> }
    stripe: {
      settlements: {
        GET: Route<ListQuery, VendorSettlementListResponse>
        $id: { GET: Route<Empty, VendorSettlementResponse> }
      }
    }
  }
}

declare const __BACKEND_URL__: string | undefined

export const backendUrl =
  typeof __BACKEND_URL__ !== "undefined" ? __BACKEND_URL__ : "http://localhost:9000"

export const client: InferClient<Routes> = createClient({
  baseUrl: backendUrl,
  fetchOptions: { credentials: "omit" },
  auth: vendorAuth(),
})
