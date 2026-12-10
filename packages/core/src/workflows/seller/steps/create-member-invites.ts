import { StepResponse, createStep } from "@medusajs/framework/workflows-sdk"
import { IAuthModuleService } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import { MercurModules, MemberInviteDTO } from "@mercurjs/types"

import SellerModuleService from "../../../modules/seller/service"

type CreateMemberInviteStepInput = {
  seller_id: string
  email: string
  role_id: string
}

export const createMemberInvitesStep = createStep(
  "create-member-invites",
  async (input: CreateMemberInviteStepInput[], { container }) => {
    const service = container.resolve<SellerModuleService>(MercurModules.SELLER)

    let existingIdentityEmails = new Set<string>()
    try {
      const authService = container.resolve<IAuthModuleService>(Modules.AUTH)
      const emails = [...new Set(input.map((i) => i.email))]
      if (emails.length > 0) {
        const results = await Promise.all(
          emails.map((email) =>
            authService.listProviderIdentities(
              {
                entity_id: email,
                provider: "emailpass",
              },
              { select: ["entity_id"], take: 1 }
            )
          )
        )
        existingIdentityEmails = new Set(
          results.flat().map((pi) => pi.entity_id)
        )
      }
    } catch {
      // Auth module may be unavailable in isolated unit test containers.
    }

    const enrichedInput = input.map((item) => ({
      ...item,
      existing_identity: existingIdentityEmails.has(item.email),
    }))

    const created: MemberInviteDTO[] = await service.createMemberInvites(enrichedInput)
    const invites = created.map(({ token_hash: _hash, ...invite }) => invite)

    return new StepResponse(invites, invites.map((inv) => inv.id))
  },
  async (ids: string[], { container }) => {
    if (!ids?.length) {
      return
    }

    const service = container.resolve<SellerModuleService>(MercurModules.SELLER)
    await service.deleteMemberInvites(ids)
  }
)
