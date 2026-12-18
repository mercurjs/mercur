import { configManager } from "@medusajs/framework/config"
import {
  Context,
  DAL,
  FindConfig,
  InternalModuleDeclaration,
  ModulesSdkTypes,
} from "@medusajs/framework/types"
import {
  EmitEvents,
  generateJwtToken,
  InjectManager,
  isValidHandle,
  MedusaContext,
  MedusaError,
  MedusaService,
  toHandle,
  InjectTransactionManager,
} from "@medusajs/framework/utils"
import jwt, { JwtPayload } from "jsonwebtoken"
import crypto from "node:crypto"
import {
  Seller,
  ProfessionalDetails,
  SellerAddress,
  PaymentDetails,
  Member,
  SellerMember,
  MemberInvite,
  OrderGroup,
} from "./models"
import { OrderGroupRepository, SellerStatisticsRepository } from "./repositories"
import { validatePermissions } from "../../permissions"
import {
  ISellerModuleService,
  MemberDTO,
  MemberInviteDTO,
  OrderGroupDTO,
  SellerDTO,
  SellerModuleOptions,
  SellerStatisticsInput,
  SellerStatisticsOutput,
  SellerStatus,
} from "@mercurjs/types"

type SellerInput = Record<string, unknown> & {
  name?: string
  handle?: string | null
}

const DEFAULT_INVITE_VALID_DURATION_SECONDS = 60 * 60 * 24 * 7 // 7 days

type InjectedDependencies = {
  orderGroupRepository: OrderGroupRepository
  sellerStatisticsRepository: SellerStatisticsRepository
  baseRepository: DAL.RepositoryService
  sellerService: ModulesSdkTypes.IMedusaInternalService<typeof Seller>
}

class SellerModuleService extends MedusaService({
  Seller,
  ProfessionalDetails,
  SellerAddress,
  PaymentDetails,
  Member,
  SellerMember,
  MemberInvite,
  OrderGroup,
}) implements ISellerModuleService {
  protected readonly orderGroupRepository_: OrderGroupRepository
  protected readonly sellerStatisticsRepository_: SellerStatisticsRepository
  protected readonly baseRepository_: DAL.RepositoryService
  protected readonly sellerService_: ModulesSdkTypes.IMedusaInternalService<
    typeof Seller
  >
  protected readonly options_: SellerModuleOptions

  // Runs after every plugin's API routes are loaded, so a requirePermission
  // call naming an undefined key or right fails the boot instead of a request.
  __hooks = {
    onApplicationStart: async () => {
      validatePermissions()
    },
  }

  constructor(
    {
      orderGroupRepository,
      sellerStatisticsRepository,
      baseRepository,
      sellerService,
    }: InjectedDependencies,
    protected readonly moduleDeclaration?: InternalModuleDeclaration,
  ) {
    // @ts-ignore
    // eslint-disable-next-line prefer-rest-params
    super(...arguments)
    this.orderGroupRepository_ = orderGroupRepository
    this.sellerStatisticsRepository_ = sellerStatisticsRepository
    this.baseRepository_ = baseRepository
    this.sellerService_ = sellerService

    const opts = (moduleDeclaration?.options as SellerModuleOptions) ?? {}
    this.options_ = {
      ...opts,
      jwt_secret:
        opts.jwt_secret ??
        (configManager.config.projectConfig.http.jwtSecret as string),
      vendor_url: opts.vendor_url ?? process.env.MERCUR_VENDOR_URL ?? "",
    }
  }

  @InjectManager()
  async getStatistics(
    _input: SellerStatisticsInput = {},
    @MedusaContext() sharedContext: Context = {},
  ): Promise<SellerStatisticsOutput> {
    const rows = await this.sellerStatisticsRepository_.countByStatus(sharedContext)

    const by_status = Object.fromEntries(
      Object.values(SellerStatus).map((status) => [status, 0]),
    ) as Record<SellerStatus, number>
    let premium = 0
    for (const row of rows) {
      by_status[row.status as SellerStatus] = Number(row.count)
      premium += Number(row.premium ?? 0)
    }

    return {
      total: Object.values(by_status).reduce((sum, count) => sum + count, 0),
      premium,
      by_status,
    }
  }

  // Entity events are only queued when the context carries a message aggregator,
  // so overrides of generated methods need @EmitEvents to emit seller.seller.*.
  @InjectManager()
  @EmitEvents()
  // @ts-expect-error
  async createSellers<T extends any | any[]>(
    data: T,
    @MedusaContext() sharedContext: Context = {},
  ): Promise<T extends any[] ? SellerDTO[] : SellerDTO> {
    const sellers = await this.sellerService_.create(
      this.prepareSellerInput_(data),
      sharedContext,
    )
    const result = await this.baseRepository_.serialize<SellerDTO[]>(sellers)
    return (Array.isArray(data) ? result : result[0]) as any
  }

  @InjectManager()
  @EmitEvents()
  // @ts-expect-error
  async updateSellers<T extends any | any[]>(
    data: T,
    @MedusaContext() sharedContext: Context = {},
  ): Promise<T extends any[] ? SellerDTO[] : SellerDTO> {
    const sellers = await this.sellerService_.update(
      this.prepareSellerInput_(data),
      sharedContext,
    )
    const result = await this.baseRepository_.serialize<SellerDTO[]>(sellers)
    return (Array.isArray(data) ? result : result[0]) as any
  }

  protected prepareSellerInput_(data: unknown) {
    const input = (Array.isArray(data) ? data : [data]) as SellerInput[]
    return input.map((seller) => {
      this.validateSellerData_(seller)

      if (!seller.handle && seller.name) {
        seller.handle = toHandle(seller.name)
      }

      return seller
    })
  }

  @InjectTransactionManager()
  async upsertMembers(
    data: { email: string; first_name?: string | null; last_name?: string | null }[],
    sharedContext?: Context,
  ): Promise<MemberDTO[]> {
    const emails = data.map((d) => d.email)
    const existing = await this.listMembers(
      { email: emails },
      {},
      sharedContext,
    )

    const existingMap = new Map(existing.map((m) => [m.email, m]))

    const toCreate = data.filter((d) => !existingMap.has(d.email))

    const created = toCreate.length
      ? await this.createMembers(toCreate, sharedContext)
      : []

    const createdMap = new Map(
      (Array.isArray(created) ? created : [created]).map((m) => [m.email, m])
    )

    const toUpdate = data
      .filter((d) => existingMap.has(d.email))
      .map((d) => {
        const existingMember = existingMap.get(d.email)!
        const update: { id: string; first_name?: string; last_name?: string } = {
          id: existingMember.id,
        }
        if (d.first_name != null && !existingMember.first_name) {
          update.first_name = d.first_name
        }
        if (d.last_name != null && !existingMember.last_name) {
          update.last_name = d.last_name
        }
        return Object.keys(update).length > 1 ? update : null
      })
      .filter((u): u is { id: string; first_name?: string; last_name?: string } => !!u)

    if (toUpdate.length) {
      await this.updateMembers(toUpdate, sharedContext)
    }

    return data.map(
      (d) => existingMap.get(d.email) ?? createdMap.get(d.email)!
    )
  }

  protected hashInviteToken(token: string): string {
    return crypto.createHash("sha256").update(token).digest("hex")
  }

  @InjectTransactionManager()
  // @ts-ignore
  async createMemberInvites<T extends any | any[]>(
    data: T,
    sharedContext?: Context,
  ): Promise<T extends any[] ? MemberInviteDTO[] : MemberInviteDTO> {
    const validDuration = this.options_.invite_valid_duration ?? DEFAULT_INVITE_VALID_DURATION_SECONDS

    const inviteList = Array.isArray(data) ? data : [data]

    const sellerIds = [...new Set(inviteList.map((i) => i.seller_id))]
    const sellers = await this.listSellers(
      { id: sellerIds },
      { select: ["id", "name"] },
      sharedContext,
    )
    const sellerMap = new Map(sellers.map((s) => [s.id, s.name]))

    const emails = inviteList.map((i) => i.email)
    const existingMembers = await this.listMembers(
      { email: emails },
      { select: ["id", "email"] },
      sharedContext,
    )
    const existingEmailSet = new Set(existingMembers.map((m) => m.email))

    if (existingMembers.length > 0) {
      const memberIds = existingMembers.map((m) => m.id)
      const existingSellerMembers = await this.listSellerMembers(
        { seller_id: sellerIds, member_id: memberIds },
        { select: ["seller_id", "member_id"] },
        sharedContext,
      )

      if (existingSellerMembers.length > 0) {
        const memberIdToEmail = new Map(existingMembers.map((m) => [m.id, m.email]))
        const alreadyInSeller = new Set(
          existingSellerMembers.map((sm) => `${sm.seller_id}:${memberIdToEmail.get(sm.member_id)}`)
        )

        const duplicates = inviteList.filter((i) =>
          alreadyInSeller.has(`${i.seller_id}:${i.email}`)
        )

        if (duplicates.length > 0) {
          const emails = duplicates.map((d) => d.email).join(", ")
          throw new MedusaError(
            MedusaError.Types.INVALID_DATA,
            `The following emails are already members of the seller: ${emails}`
          )
        }
      }
    }

    const rawTokens = new Map<string, string>()
    const input = inviteList.map((invite) => {
      const id = invite.id ?? `meminv_${crypto.randomUUID()}`
      const token = this.generateInviteToken_(
        {
          id,
          email: invite.email,
          seller_name: sellerMap.get(invite.seller_id) ?? "",
          existing_member: existingEmailSet.has(invite.email),
        },
        validDuration,
      )
      rawTokens.set(id, token)

      return {
        ...invite,
        id,
        token_hash: this.hashInviteToken(token),
        accepted: invite.accepted ?? false,
        expires_at: invite.expires_at ?? new Date(Date.now() + validDuration * 1000),
      }
    })

    const created = await super.createMemberInvites(input, sharedContext)
    const result = created.map((invite) => ({
      ...invite,
      token: rawTokens.get(invite.id),
    }))

    return (Array.isArray(data) ? result : result[0]) as any
  }

  @InjectManager()
  async validateMemberInviteToken(
    token: string,
    @MedusaContext() sharedContext: Context = {},
  ): Promise<MemberInviteDTO> {
    let decoded: JwtPayload
    try {
      decoded = jwt.verify(token, this.options_.jwt_secret, {
        complete: true,
      }) as JwtPayload
    } catch {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Invalid invite token"
      )
    }

    const invite = await this.retrieveMemberInvite(
      decoded.payload.id,
      {},
      sharedContext,
    ) as MemberInviteDTO

    const presented = Buffer.from(this.hashInviteToken(token))
    const stored = Buffer.from(invite.token_hash ?? "")
    if (
      presented.length !== stored.length ||
      !crypto.timingSafeEqual(presented, stored)
    ) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Invalid invite token"
      )
    }

    if (invite.accepted) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "Invite has already been accepted"
      )
    }

    if (new Date() > new Date(invite.expires_at)) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "Invite token has expired"
      )
    }

    return invite
  }

  private generateInviteToken_(
    data: { id: string; email: string; seller_name: string; existing_member: boolean },
    expiresIn: number,
  ): string {
    return generateJwtToken(data, {
      secret: this.options_.jwt_secret,
      expiresIn,
      jwtOptions: {
        jwtid: crypto.randomUUID(),
      },
    })
  }

  private validateSellerData_(data: any) {
    if (data.handle && !isValidHandle(data.handle)) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Invalid seller handle '${data.handle}'. It must contain URL safe characters`
      )
    }
  }

  @InjectManager()
  // @ts-ignore
  async listOrderGroups(
    filters: any = {},
    config: FindConfig<any> = {},
    @MedusaContext() sharedContext: Context = {}
  ) {
    const [orderGroups] = await this.orderGroupRepository_.findAndCount(
      {
        where: filters,
        options: config,
      },
      sharedContext
    )

    return await this.baseRepository_.serialize<OrderGroupDTO[]>(orderGroups)
  }

  @InjectManager()
  // @ts-ignore
  async listAndCountOrderGroups(
    filters: any = {},
    config: FindConfig<any> = {},
    @MedusaContext() sharedContext: Context = {}
  ) {
    const [orderGroups, count] = await this.orderGroupRepository_.findAndCount(
      {
        where: filters,
        options: config,
      },
      sharedContext
    )
    return [
      await this.baseRepository_.serialize<OrderGroupDTO[]>(orderGroups),
      count,
    ]
  }

  @InjectManager()
  // @ts-ignore
  async retrieveOrderGroup(
    id: string,
    config: FindConfig<any> = {},
    @MedusaContext() sharedContext: Context = {}
  ) {
    const [orderGroups] = await this.orderGroupRepository_.findAndCount(
      {
        where: { id },
        options: config,
      },
      sharedContext
    )

    return await this.baseRepository_.serialize<OrderGroupDTO>(orderGroups[0])
  }
}

export default SellerModuleService
