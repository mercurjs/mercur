import {
  CreatePromotionRuleDTO,
  IPromotionModuleService,
} from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  Modules,
  PromotionRuleOperator,
} from "@medusajs/framework/utils"
import { StepResponse, createStep } from "@medusajs/framework/workflows-sdk"

import { isSellerScopeAttribute, sellerScopeAttributeFor } from "../utils"

export type SyncSellerPromotionScopeStepInput = {
  promotion_ids: string[]
}

type TargetRule = {
  id: string
  attribute: string
  operator: string
  values?: Array<{ value: string }> | null
}

type ScopedPromotion = {
  id: string
  seller?: { id: string } | null
  application_method?: {
    target_type?: string | null
    target_rules?: TargetRule[] | null
  } | null
}

type Compensation = {
  added: Array<{ promotion_id: string; rule_ids: string[] }>
  removed: Array<{ promotion_id: string; rules: CreatePromotionRuleDTO[] }>
}

const isRuleFor = (rule: TargetRule, attribute: string, sellerId: string) =>
  rule.attribute === attribute &&
  rule.operator === PromotionRuleOperator.EQ &&
  rule.values?.length === 1 &&
  rule.values[0].value === sellerId

export const syncSellerPromotionScopeStepId = "sync-seller-promotion-scope"

export const syncSellerPromotionScopeStep = createStep(
  syncSellerPromotionScopeStepId,
  async (input: SyncSellerPromotionScopeStepInput, { container }) => {
    const compensation: Compensation = { added: [], removed: [] }

    if (!input.promotion_ids.length) {
      return new StepResponse(void 0, compensation)
    }

    const query = container.resolve(ContainerRegistrationKeys.QUERY)
    const promotionService = container.resolve<IPromotionModuleService>(
      Modules.PROMOTION
    )

    const { data: promotions } = await query.graph({
      entity: "promotion",
      fields: [
        "id",
        "seller.id",
        "application_method.target_type",
        "application_method.target_rules.id",
        "application_method.target_rules.attribute",
        "application_method.target_rules.operator",
        "application_method.target_rules.values.value",
      ],
      filters: { id: input.promotion_ids },
    })

    for (const promotion of promotions as ScopedPromotion[]) {
      const sellerId = promotion.seller?.id
      // A platform promotion may target a seller on purpose; only seller
      // promotions are forced into their own scope.
      if (!sellerId || !promotion.application_method) {
        continue
      }

      const attribute = sellerScopeAttributeFor(
        promotion.application_method.target_type
      )
      const scopeRules = (promotion.application_method.target_rules ?? []).filter(
        (rule) => isSellerScopeAttribute(rule.attribute)
      )
      const current = scopeRules.find((rule) =>
        isRuleFor(rule, attribute, sellerId)
      )
      const stale = scopeRules.filter((rule) => rule !== current)

      if (stale.length) {
        await promotionService.removePromotionTargetRules(
          promotion.id,
          stale.map((rule) => rule.id)
        )
        compensation.removed.push({
          promotion_id: promotion.id,
          rules: stale.map((rule) => ({
            attribute: rule.attribute,
            operator: rule.operator as PromotionRuleOperator,
            values: (rule.values ?? []).map((value) => value.value),
          })),
        })
      }

      if (!current) {
        const created = await promotionService.addPromotionTargetRules(
          promotion.id,
          [
            {
              attribute,
              operator: PromotionRuleOperator.EQ,
              values: [sellerId],
            },
          ]
        )
        compensation.added.push({
          promotion_id: promotion.id,
          rule_ids: created.map((rule) => rule.id),
        })
      }
    }

    return new StepResponse(void 0, compensation)
  },
  async (compensation, { container }) => {
    if (!compensation) {
      return
    }

    const promotionService = container.resolve<IPromotionModuleService>(
      Modules.PROMOTION
    )

    for (const { promotion_id, rule_ids } of compensation.added) {
      await promotionService.removePromotionTargetRules(promotion_id, rule_ids)
    }
    for (const { promotion_id, rules } of compensation.removed) {
      await promotionService.addPromotionTargetRules(promotion_id, rules)
    }
  }
)
