import jwt from "jsonwebtoken"

import SellerModuleService from "../service"

describe("SellerModuleService.createMemberInvites", () => {
  const jwtSecret = "test-invite-secret"

  function createService(existingMembers: { id: string; email: string }[] = []) {
    const service = Object.create(SellerModuleService.prototype) as SellerModuleService & {
      options_: { jwt_secret: string; invite_valid_duration?: number }
    }

    service.options_ = { jwt_secret: jwtSecret }
    ;(service as any).baseRepository_ = {
      transaction: async (cb: (manager: unknown) => Promise<unknown>) => cb({}),
    }
    service.listSellers = async () => [{ id: "sel_1", name: "Test Store" }] as any
    service.listMembers = async () => existingMembers as any
    service.listSellerMembers = async () => [] as any

    const superProto = Object.getPrototypeOf(SellerModuleService.prototype)
    const origSuperCreate = superProto.createMemberInvites
    superProto.createMemberInvites = async (input: any[]) => input

    const restore = () => {
      superProto.createMemberInvites = origSuperCreate
    }

    return { service, restore }
  }

  it("encodes existing_identity=true in the invite token when provided without an existing member", async () => {
    const { service, restore } = createService([])
    try {
      const invite = await service.createMemberInvites({
        seller_id: "sel_1",
        email: "registered-only@test.com",
        role_id: "role_1",
        existing_identity: true,
      })

      expect(invite.token).toBeDefined()
      const decoded = jwt.verify(invite.token!, jwtSecret) as Record<string, unknown>
      expect(decoded.email).toBe("registered-only@test.com")
      expect(decoded.existing_member).toBe(false)
      expect(decoded.existing_identity).toBe(true)
    } finally {
      restore()
    }
  })

  it("defaults existing_identity to false when not provided", async () => {
    const { service, restore } = createService([])
    try {
      const invite = await service.createMemberInvites({
        seller_id: "sel_1",
        email: "fresh@test.com",
        role_id: "role_1",
      })

      const decoded = jwt.verify(invite.token!, jwtSecret) as Record<string, unknown>
      expect(decoded.existing_member).toBe(false)
      expect(decoded.existing_identity).toBe(false)
    } finally {
      restore()
    }
  })
})
