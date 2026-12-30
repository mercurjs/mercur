import { BigNumberInput } from "@medusajs/framework/types"
import { MedusaError } from "@medusajs/framework/utils"
import {
  AccountOutput,
  CreateAccountInput,
  CreateLoginLinkInput,
  CreateOnboardingInput,
  CreatePayoutInput,
  DeleteAccountInput,
  IPayoutProvider,
  LinkOutput,
  ListAccountsInput,
  ListAccountsOutput,
  PayoutAccountStatus,
  PayoutOutput,
  PayoutProviderError,
  PayoutStatus,
  PayoutWebhookActionInput,
  PayoutWebhookResult,
  RetrieveAccountInput,
  ReversePayoutInput,
} from "@mercurjs/types"
import Stripe from "stripe"

import { getAmountFromSmallestUnit, getSmallestUnit } from "../../lib/amounts"
import { landedOfReversal, landedOfTransfer } from "../../lib/landed"
import { getStripeClient } from "../../lib/stripe-client"
import { toPayoutProviderError } from "../../lib/stripe-errors"
import { StripeConnectPayoutProviderOptions } from "../../types"

const DEFAULT_ACCOUNT_VALIDATION = {
  detailsSubmitted: true,
  chargesEnabled: true,
  payoutsEnabled: true,
  noOutstandingRequirements: true,
  requiredCapabilities: [] as string[],
}

const asRecord = (value: unknown) => value as unknown as Record<string, unknown>

// Requested explicitly so onboarding links work for any country, not only
// those enabled in the platform's Express settings. Stripe refuses
// `transfers` on its own for US accounts, so both are requested together.
const EXPRESS_CAPABILITIES: Stripe.AccountCreateParams["capabilities"] = {
  card_payments: { requested: true },
  transfers: { requested: true },
}

type V2CoreAccountsClient = {
  create: (
    params: Record<string, unknown>,
    options?: Stripe.RequestOptions
  ) => Promise<{ id: string }>
}

// stripe@19 does not ship typed `v2.core.accounts` bindings yet; fall back to
// a StripeResource method targeting `/v2/core/accounts` when absent.
const V2CoreAccountsResource = Stripe.StripeResource.extend({
  create: Stripe.StripeResource.method({
    method: "POST",
    fullPath: "/v2/core/accounts",
  }),
})

const hasRequestedCapabilities = (data: Record<string, unknown> | null | undefined) => {
  const capabilities = (data?.capabilities ?? null) as Record<string, string> | null
  return !!capabilities && "transfers" in capabilities
}

/**
 * Stripe Connect adapter for the payout module. A payout is a Stripe transfer
 * to the seller's connected account; when and how much to pay out is decided
 * by the caller.
 */
export class StripeConnectPayoutProviderService implements IPayoutProvider {
  static identifier = "stripe-connect"
  static _isPayoutProvider = true

  protected readonly stripe_: Stripe
  protected readonly options_: StripeConnectPayoutProviderOptions

  constructor(_cradle: Record<string, unknown>, options: StripeConnectPayoutProviderOptions) {
    StripeConnectPayoutProviderService.validateOptions(options)
    this.options_ = options
    this.stripe_ = getStripeClient(options.apiKey)
  }

  static validateOptions(options: Partial<StripeConnectPayoutProviderOptions>): void {
    if (!options.apiKey) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Stripe Connect payout provider: apiKey is required")
    }
    if (!options.webhookSecret) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Stripe Connect payout provider: webhookSecret is required")
    }
  }

  protected normalizeAccount(account: Stripe.Account): AccountOutput {
    const validation = { ...DEFAULT_ACCOUNT_VALIDATION, ...this.options_.accountValidation }
    const requirements = account.requirements
    const disabledReason = requirements?.disabled_reason ?? null
    const outstanding = {
      currently_due: requirements?.currently_due ?? [],
      past_due: requirements?.past_due ?? [],
      pending_verification: requirements?.pending_verification ?? [],
    }
    const hasOutstanding =
      outstanding.currently_due.length > 0 ||
      outstanding.past_due.length > 0 ||
      outstanding.pending_verification.length > 0
    const inactiveCapability = (validation.requiredCapabilities ?? []).some(
      (capability) => account.capabilities?.[capability as keyof Stripe.Account.Capabilities] !== "active"
    )

    let status: PayoutAccountStatus
    if (disabledReason?.startsWith("rejected")) {
      status = PayoutAccountStatus.REJECTED
    } else if (
      (!validation.detailsSubmitted || account.details_submitted) &&
      (!validation.chargesEnabled || account.charges_enabled) &&
      (!validation.payoutsEnabled || account.payouts_enabled) &&
      (!validation.noOutstandingRequirements || !hasOutstanding) &&
      !inactiveCapability
    ) {
      status = PayoutAccountStatus.ACTIVE
    } else if (!account.details_submitted) {
      status = PayoutAccountStatus.PENDING
    } else {
      status = PayoutAccountStatus.RESTRICTED
    }

    return {
      id: account.id,
      status,
      payouts_enabled: !!account.payouts_enabled,
      charges_enabled: !!account.charges_enabled,
      details_submitted: !!account.details_submitted,
      disabled_reason: disabledReason,
      requirements: outstanding,
      data: asRecord(account),
    }
  }

  protected payoutSettings(): NonNullable<Stripe.AccountCreateParams["settings"]> {
    return {
      payouts: {
        debit_negative_balances: false,
        ...(this.options_.manualPayouts ? { schedule: { interval: "manual" } } : {}),
      },
    }
  }

  protected businessProfileParams(
    profile: CreateAccountInput["business_profile"]
  ): Stripe.AccountCreateParams.BusinessProfile | undefined {
    if (!profile) {
      return undefined
    }
    return {
      name: profile.name ?? undefined,
      url: profile.url ?? undefined,
      support_email: profile.support_email ?? undefined,
      support_phone: profile.support_phone ?? undefined,
    }
  }

  protected async createAccountV1(input: CreateAccountInput): Promise<AccountOutput> {
    const businessProfile = this.businessProfileParams(input.business_profile)
    const params: Stripe.AccountCreateParams = {
      type: "express",
      country: input.country,
      metadata: input.metadata,
      capabilities: EXPRESS_CAPABILITIES,
      ...(input.business_type ? { business_type: input.business_type } : {}),
      ...(businessProfile ? { business_profile: businessProfile } : {}),
      settings: this.payoutSettings(),
    }

    const account = await this.stripe_.accounts.create(params, {
      idempotencyKey: input.context?.idempotency_key,
    })

    return this.normalizeAccount(account)
  }

  protected async createAccountV2(input: CreateAccountInput): Promise<AccountOutput> {
    const v2Accounts =
      (this.stripe_ as unknown as { v2?: { core?: { accounts?: V2CoreAccountsClient } } }).v2?.core?.accounts ??
      (new V2CoreAccountsResource(this.stripe_) as unknown as V2CoreAccountsClient)

    const identity =
      input.country || input.business_type
        ? {
            ...(input.country ? { country: input.country.toLowerCase() } : {}),
            ...(input.business_type ? { entity_type: input.business_type } : {}),
          }
        : undefined

    const created = await v2Accounts.create(
      {
        ...(input.business_profile?.name ? { display_name: input.business_profile.name } : {}),
        ...(input.business_profile?.support_email ? { contact_email: input.business_profile.support_email } : {}),
        dashboard: "express",
        defaults: {
          responsibilities: {
            fees_collector: "stripe",
            losses_collector: "stripe",
          },
        },
        ...(identity ? { identity } : {}),
        configuration: {
          merchant: {
            capabilities: {
              card_payments: { requested: true },
            },
          },
          recipient: {
            capabilities: {
              stripe_balance: {
                stripe_transfers: { requested: true },
              },
            },
          },
        },
        ...(input.metadata ? { metadata: input.metadata } : {}),
      },
      { idempotencyKey: input.context?.idempotency_key }
    )

    const businessProfile = this.businessProfileParams(input.business_profile)
    const account = await this.stripe_.accounts.update(created.id, {
      ...(businessProfile ? { business_profile: businessProfile } : {}),
      settings: this.payoutSettings(),
    })

    return this.normalizeAccount(account)
  }

  async createAccount(input: CreateAccountInput): Promise<AccountOutput> {
    if (this.options_.accountsApiVersion === "v1") {
      return this.createAccountV1(input)
    }
    return this.createAccountV2(input)
  }

  async retrieveAccount(input: RetrieveAccountInput): Promise<AccountOutput> {
    const account = await this.stripe_.accounts.retrieve(input.account.id)
    return this.normalizeAccount(account)
  }

  async listAccounts(input: ListAccountsInput): Promise<ListAccountsOutput> {
    const page = await this.stripe_.accounts.list({
      limit: input.limit ?? 100,
      starting_after: input.starting_after,
    })
    return {
      accounts: page.data.map((account) => this.normalizeAccount(account)),
      has_more: page.has_more,
    }
  }

  async createOnboarding(input: CreateOnboardingInput): Promise<LinkOutput> {
    if (!hasRequestedCapabilities(input.account.data)) {
      await this.stripe_.accounts.update(input.account.id, { capabilities: EXPRESS_CAPABILITIES })
    }

    const link = await this.stripe_.accountLinks.create({
      account: input.account.id,
      refresh_url: input.refresh_url,
      return_url: input.return_url,
      type: "account_onboarding",
    })
    return {
      url: link.url,
      expires_at: link.expires_at ? new Date(link.expires_at * 1000) : null,
      data: asRecord(link),
    }
  }

  async createLoginLink(input: CreateLoginLinkInput): Promise<LinkOutput> {
    const link = await this.stripe_.accounts.createLoginLink(input.account.id)
    return { url: link.url, data: asRecord(link) }
  }

  protected sourceTransactionFrom(source: CreatePayoutInput["source_payment"]): string | undefined {
    if (!source) {
      return undefined
    }
    const data = source.data ?? {}
    const latestCharge = data.latest_charge
    if (typeof latestCharge === "string" && latestCharge.startsWith("ch_")) {
      return latestCharge
    }
    if (latestCharge && typeof latestCharge === "object" && typeof (latestCharge as { id?: string }).id === "string") {
      return (latestCharge as { id: string }).id
    }
    const id = data.id
    if (typeof id === "string" && (id.startsWith("ch_") || id.startsWith("py_"))) {
      return id
    }
    if (typeof id === "string" && id.startsWith("pi_")) {
      return undefined
    }
    throw new PayoutProviderError(`Payment ${source.id} is not a Stripe charge or PaymentIntent`, { final: true })
  }

  protected async resolveSourceTransaction(source: CreatePayoutInput["source_payment"]): Promise<string | undefined> {
    const direct = this.sourceTransactionFrom(source)
    if (direct || !source) {
      return direct
    }
    const intent = await this.stripe_.paymentIntents.retrieve(source.data.id as string)
    const charge = intent.latest_charge
    if (!charge) {
      throw new PayoutProviderError(`PaymentIntent ${intent.id} has no charge yet (status ${intent.status})`)
    }
    return typeof charge === "string" ? charge : charge.id
  }

  /**
   * A platform whose balance currency differs from the order currency settles
   * the charge in the balance currency, and a transfer sourced on that charge
   * must use it. The requested amount is converted at the charge's own rate.
   */
  protected async settleAmount(
    sourceTransaction: string | undefined,
    amount: BigNumberInput,
    currency: string
  ): Promise<{ amount: number; currency: string; rate: number | null }> {
    const requested = getSmallestUnit(amount, currency)
    if (!sourceTransaction) {
      return { amount: requested, currency, rate: null }
    }

    const charge = await this.stripe_.charges.retrieve(sourceTransaction, { expand: ["balance_transaction"] })
    const balanceTransaction = charge.balance_transaction as Stripe.BalanceTransaction | null
    if (!balanceTransaction || balanceTransaction.currency === currency.toLowerCase()) {
      return { amount: requested, currency, rate: null }
    }

    const rate = balanceTransaction.amount / (charge.amount_captured || charge.amount)
    return {
      amount: Math.round(requested * rate),
      currency: balanceTransaction.currency,
      rate,
    }
  }

  async createPayout(input: CreatePayoutInput): Promise<PayoutOutput> {
    try {
      const sourceTransaction = await this.resolveSourceTransaction(input.source_payment)
      const settled = await this.settleAmount(sourceTransaction, input.amount, input.currency_code)

      const transfer = await this.stripe_.transfers.create(
        {
          amount: settled.amount,
          currency: settled.currency,
          destination: input.account.id,
          source_transaction: sourceTransaction,
          // Stripe takes the group from the source charge and refuses a
          // second one, so it is only set when there is no charge.
          ...(sourceTransaction ? {} : { transfer_group: input.group ?? undefined }),
          metadata: {
            ...input.metadata,
            requested_amount: String(input.amount),
            requested_currency: input.currency_code,
          },
        },
        { idempotencyKey: input.context?.idempotency_key }
      )
      const landed = await landedOfTransfer(this.stripe_, transfer, input.account.id)

      return {
        id: transfer.id,
        status: PayoutStatus.PAID,
        data: {
          ...asRecord(transfer),
          requested_amount: String(input.amount),
          requested_currency: input.currency_code,
          settled_rate: settled.rate,
          ...landed,
        },
      }
    } catch (error) {
      throw toPayoutProviderError(error)
    }
  }

  // Reversals are denominated in the transfer's currency; scale the share of
  // the original request when the transfer settled in another currency.
  protected reversalAmount(input: ReversePayoutInput): number {
    const transfer = input.payout.data ?? {}
    const requestedAmount = Number(transfer.requested_amount ?? NaN)
    const settledAmount = Number(transfer.amount ?? NaN)
    return Number.isFinite(requestedAmount) &&
      Number.isFinite(settledAmount) &&
      requestedAmount > 0 &&
      String(transfer.currency ?? "").toLowerCase() !== input.currency_code.toLowerCase()
      ? Math.round((settledAmount * Number(input.amount)) / requestedAmount)
      : getSmallestUnit(input.amount, input.currency_code)
  }

  protected async findReversal(
    transferId: string,
    reversalId: string | undefined
  ): Promise<Stripe.TransferReversal | null> {
    if (!reversalId) {
      return null
    }
    for await (const reversal of this.stripe_.transfers.listReversals(transferId, { limit: 100 })) {
      if (reversal.metadata?.payout_reversal_id === reversalId) {
        return reversal
      }
    }
    return null
  }

  async reversePayout(input: ReversePayoutInput): Promise<PayoutOutput> {
    try {
      const transfer = await this.stripe_.transfers.retrieve(input.payout.id)
      const landedOnSeller = (reversal: Stripe.TransferReversal) =>
        typeof transfer.destination === "string" ? landedOfReversal(this.stripe_, reversal, transfer.destination) : null

      // A retry of a reversal that went through would see a smaller remainder
      // and resend different parameters under the same idempotency key.
      const existing = await this.findReversal(input.payout.id, input.metadata?.payout_reversal_id)
      if (existing) {
        return { id: existing.id, status: PayoutStatus.PAID, data: { ...asRecord(existing), ...(await landedOnSeller(existing)) } }
      }

      const remaining = transfer.amount - transfer.amount_reversed
      if (remaining <= 0) {
        throw new PayoutProviderError(`Transfer ${transfer.id} is already fully reversed`, { final: true })
      }

      const reversal = await this.stripe_.transfers.createReversal(
        input.payout.id,
        {
          amount: Math.min(this.reversalAmount(input), remaining),
          metadata: input.metadata,
        },
        { idempotencyKey: input.context?.idempotency_key }
      )
      return { id: reversal.id, status: PayoutStatus.PAID, data: { ...asRecord(reversal), ...(await landedOnSeller(reversal)) } }
    } catch (error) {
      throw toPayoutProviderError(error)
    }
  }

  async deleteAccount(input: DeleteAccountInput): Promise<void> {
    await this.stripe_.accounts.del(input.account.id)
  }

  async getWebhookActionAndData(payload: PayoutWebhookActionInput): Promise<PayoutWebhookResult> {
    const signature = payload.headers["stripe-signature"] as string

    const event = this.stripe_.webhooks.constructEvent(
      payload.rawData as string | Buffer,
      signature,
      this.options_.webhookSecret
    )

    switch (event.type) {
      case "account.updated": {
        const account = this.normalizeAccount(event.data.object as Stripe.Account)
        const action =
          account.status === PayoutAccountStatus.REJECTED
            ? "account.rejected"
            : account.status === PayoutAccountStatus.ACTIVE
              ? "account.activated"
              : account.details_submitted
                ? "account.restricted"
                : "account.updated"
        return { action, data: { id: account.id } }
      }
      case "transfer.created":
      case "transfer.reversed": {
        if (event.account) {
          return { action: "not_supported" }
        }
        const transfer = event.data.object as Stripe.Transfer
        return {
          action: event.type === "transfer.created" ? "payout.paid" : "payout.reversed",
          data: { id: transfer.id, payout_id: transfer.metadata?.payout_id },
        }
      }
      default:
        return { action: "not_supported" }
    }
  }
}

export { getAmountFromSmallestUnit, getSmallestUnit }
