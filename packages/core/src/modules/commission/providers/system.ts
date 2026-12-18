import {
  BigNumberInput,
  InferEntityType,
  ModulesSdkTypes,
} from "@medusajs/framework/types"
import { MathBN } from "@medusajs/framework/utils"
import {
  CommissionCalculationContext,
  CommissionCalculationItemLine,
  CommissionCalculationShippingLine,
  CommissionRateType,
  CreateCommissionLineDTO,
  ICommissionProvider,
} from "@mercurjs/types"

import { CommissionRate, CommissionRule } from "../models"

type CommissionRateEntity = InferEntityType<typeof CommissionRate>
type CommissionRuleEntity = InferEntityType<typeof CommissionRule>

type InjectedDependencies = {
  commissionRateService: ModulesSdkTypes.IMedusaInternalService<CommissionRateEntity>
}

/**
 * The built-in provider: resolves commission lines from the module's own
 * rates and rules. Registered unconditionally and used when no other
 * provider is configured as default.
 */
export class SystemCommissionProvider implements ICommissionProvider {
  static identifier = "system"

  protected readonly commissionRateService_: InjectedDependencies["commissionRateService"]

  constructor({ commissionRateService }: InjectedDependencies) {
    this.commissionRateService_ = commissionRateService
  }

  /**
   * Does a single rule match a product?
   */
  private ruleMatchesProduct(
    rule: CommissionRuleEntity,
    product?: CommissionCalculationItemLine["product"]
  ): boolean {
    if (!product) {
      return false
    }

    switch (rule.reference) {
      case "product":
        return product.id === rule.reference_id
      case "product_type":
        return product.type_id === rule.reference_id
      case "product_collection":
        return product.collection_id === rule.reference_id
      case "product_category":
        return (
          product.categories?.some((cat) => cat.id === rule.reference_id) ??
          false
        )
      case "seller":
        return product.seller?.id === rule.reference_id
      default:
        return false
    }
  }

  /**
   * A rate matches an item when **every** present dimension group (rules
   * grouped by `reference`) has at least one matching rule
   * (AND-across-dimension, OR-within-dimension). A rule-less rate is the
   * default and matches everything.
   */
  private rateMatchesItem(
    rate: CommissionRateEntity,
    item: CommissionCalculationItemLine
  ): boolean {
    const rules = (rate.rules ?? []) as CommissionRuleEntity[]
    if (rules.length === 0) {
      return true
    }

    const groups = new Map<string, CommissionRuleEntity[]>()
    for (const rule of rules) {
      const bucket = groups.get(rule.reference) ?? []
      bucket.push(rule)
      groups.set(rule.reference, bucket)
    }

    for (const groupRules of groups.values()) {
      if (!groupRules.some((rule) => this.ruleMatchesProduct(rule, item.product))) {
        return false
      }
    }

    return true
  }

  /**
   * Specificity = number of distinct dimension groups a rate scopes on.
   * More dimensions → higher specificity → wins the tie-break.
   */
  private rateSpecificity(rate: CommissionRateEntity): number {
    return new Set((rate.rules ?? []).map((rule) => rule.reference)).size
  }

  /**
   * The amount a percentage rate applies to. Under `apply_after_discounts`,
   * a line without a `total` falls back to its subtotal.
   */
  private baseAmount(
    rate: CommissionRateEntity,
    line: CommissionCalculationItemLine | CommissionCalculationShippingLine
  ): BigNumberInput {
    const taxTotal = line.tax_total ?? 0

    if (rate.apply_after_discounts && line.total !== undefined && line.total !== null) {
      return rate.include_tax ? line.total : MathBN.sub(line.total, taxTotal)
    }

    return rate.include_tax ? MathBN.add(line.subtotal, taxTotal) : line.subtotal
  }

  /**
   * Resolve the commission amount + line `rate` for a base amount.
   * Percentage uses the scalar `value`; Fixed reads the per-currency
   * `values` (falling back to the legacy single `value`).
   */
  private computeCommission(
    rate: CommissionRateEntity,
    baseAmount: CommissionCalculationItemLine["subtotal"],
    currencyCode: string
  ): { rate: number; amount: number } {
    if (rate.type === CommissionRateType.PERCENTAGE) {
      const amount = MathBN.div(MathBN.mult(baseAmount, rate.value), 100)
      return {
        rate: MathBN.convert(rate.value).toNumber(),
        amount: MathBN.convert(amount).toNumber(),
      }
    }

    const perCurrency = (rate.values ?? []).find(
      (value) => value.currency_code === currencyCode
    )
    const fixed = perCurrency ? perCurrency.amount : rate.value

    return {
      rate: MathBN.convert(fixed).toNumber(),
      amount: MathBN.convert(fixed).toNumber(),
    }
  }

  /**
   * Enabled rates with their rules and per-currency values, oldest first so
   * created_at is the deterministic tie-break.
   */
  private async loadEnabledRates(): Promise<CommissionRateEntity[]> {
    return (await this.commissionRateService_.list(
      { is_enabled: true },
      { relations: ["rules", "values"], order: { created_at: "ASC" } }
    )) as CommissionRateEntity[]
  }

  async getCommissionLines(
    context: CommissionCalculationContext
  ): Promise<CreateCommissionLineDTO[]> {
    const commissionRates = await this.loadEnabledRates()
    return this.resolveCommissionLines(context, commissionRates)
  }

  async getCommissionLinesBatch(
    contexts: CommissionCalculationContext[]
  ): Promise<CreateCommissionLineDTO[][]> {
    if (!contexts.length) {
      return []
    }
    const commissionRates = await this.loadEnabledRates()
    return contexts.map((context) =>
      this.resolveCommissionLines(context, commissionRates)
    )
  }

  private resolveCommissionLines(
    context: CommissionCalculationContext,
    commissionRates: CommissionRateEntity[]
  ): CreateCommissionLineDTO[] {
    const commissionLines: CreateCommissionLineDTO[] = []
    const { items = [], shipping_methods = [], currency_code } = context

    // Legacy single-currency rates only apply to their currency; rates
    // without a currency_code apply to any currency.
    const applicableRates = commissionRates.filter(
      (rate) => !rate.currency_code || rate.currency_code === currency_code
    )

    // The Global Commission: the is_default rate (fallback: any rule-less rate).
    const defaultRate =
      applicableRates.find((rate) => rate.is_default) ??
      applicableRates.find((rate) => (rate.rules ?? []).length === 0)

    // Item lines — match per item, most-specific rate wins.
    for (const item of items) {
      const candidates = applicableRates.filter((rate) =>
        this.rateMatchesItem(rate, item)
      )

      const marketplaceDiscount = item.marketplace_discount_total ?? 0
      const promotionCostData = item.marketplace_percentage_by_promotion
        ? {
            marketplace_discount_total:
              MathBN.convert(marketplaceDiscount).toNumber(),
            marketplace_percentage_by_promotion:
              item.marketplace_percentage_by_promotion,
          }
        : null

      if (!candidates.length) {
        if (MathBN.gt(marketplaceDiscount, 0)) {
          commissionLines.push({
            item_id: item.id,
            shipping_method_id: null,
            code: "marketplace_discount",
            rate: 0,
            amount: MathBN.convert(
              MathBN.mult(marketplaceDiscount, -1)
            ).toNumber(),
            commission_rate_id: null,
            provider_id: SystemCommissionProvider.identifier,
            description: "Marketplace-funded discount",
            data: promotionCostData,
          })
        }
        continue
      }

      candidates.sort((a, b) => {
        const specificityDiff = this.rateSpecificity(b) - this.rateSpecificity(a)
        if (specificityDiff !== 0) {
          return specificityDiff
        }
        return (
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        )
      })

      const matchedRate = candidates[0]

      const { rate, amount } = this.computeCommission(
        matchedRate,
        this.baseAmount(matchedRate, item),
        currency_code
      )

      commissionLines.push({
        item_id: item.id,
        shipping_method_id: null,
        code: matchedRate.code,
        rate,
        amount: MathBN.convert(
          MathBN.sub(amount, marketplaceDiscount)
        ).toNumber(),
        commission_rate_id: matchedRate.id,
        provider_id: SystemCommissionProvider.identifier,
        data: promotionCostData,
      })
    }

    // Shipping lines — one per shipping method, governed by the global
    // rate, only when its include_shipping is on (resolved independently
    // of the items the method ships).
    if (defaultRate?.include_shipping) {
      for (const shippingMethod of shipping_methods as CommissionCalculationShippingLine[]) {
        const { rate, amount } = this.computeCommission(
          defaultRate,
          this.baseAmount(defaultRate, shippingMethod),
          currency_code
        )

        commissionLines.push({
          item_id: null,
          shipping_method_id: shippingMethod.id,
          code: defaultRate.code,
          rate,
          amount,
          commission_rate_id: defaultRate.id,
          provider_id: SystemCommissionProvider.identifier,
          description: "Shipping Commission",
        })
      }
    }

    return commissionLines
  }

}
