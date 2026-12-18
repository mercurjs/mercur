import { BigNumberInput } from "@medusajs/types"

export enum CommissionRateType {
  FIXED = "fixed",
  PERCENTAGE = "percentage",
}

export type CommissionRuleDTO = {
  id: string
  reference: string
  reference_id: string
  commission_rate_id: string
  created_at: Date
  updated_at: Date
  deleted_at: Date | null
}

export type CommissionRateValueDTO = {
  id: string
  currency_code: string
  amount: number
  commission_rate_id: string
  created_at: Date
  updated_at: Date
  deleted_at: Date | null
}

export type CommissionLineDTO = {
  id: string
  item_id: string | null
  shipping_method_id: string | null
  commission_rate_id: string | null
  provider_id: string
  code: string
  rate: number
  amount: number
  description: string | null
  data: Record<string, unknown> | null
  created_at: Date
  updated_at: Date
  deleted_at: Date | null
}

export type CommissionRateDTO = {
  id: string
  name: string
  code: string
  type: CommissionRateType
  value: number
  currency_code: string | null
  include_tax: boolean
  include_shipping: boolean
  apply_after_discounts: boolean
  is_enabled: boolean
  is_default: boolean
  rules?: CommissionRuleDTO[]
  values?: CommissionRateValueDTO[]
  created_at: Date
  updated_at: Date
  deleted_at: Date | null
}

export interface CommissionCalculationItemLine {
  /**
   * The ID of the item line.
   */
  id: string

  /**
   * The subtotal of the line item (base amount for commission calculation).
   */
  subtotal: BigNumberInput

  /**
   * The tax total of the line item (used when include_tax is true).
   */
  tax_total?: BigNumberInput

  /**
   * Line total after discounts — the ceiling a provider must not exceed, and
   * the base when the matched rate has apply_after_discounts.
   */
  total?: BigNumberInput

  /**
   * The part of the line's promotion discounts the marketplace funds, per the
   * promotions' cost bearer. The system provider deducts it from the line's
   * commission so the seller is not charged for it.
   */
  marketplace_discount_total?: BigNumberInput

  /**
   * The marketplace-funded percentage (0-100) of each promotion applied to the
   * line, keyed by promotion ID. Kept on the commission line so a refresh of
   * an order already placed keeps the split it was placed with.
   */
  marketplace_percentage_by_promotion?: Record<string, number>

  /**
   * The product of the line item.
   */
  product?: {
    id: string
    collection_id?: string
    tags?: { id: string }[]
    categories?: { id: string }[]
    type_id?: string
    seller?: { id: string }
    attribute_value_ids?: string[]
  }
}

export interface CommissionCalculationShippingLine {
  /**
   * The ID of the shipping method.
   */
  id: string

  /**
   * The subtotal of the shipping method.
   */
  subtotal: BigNumberInput

  /**
   * The tax total of the shipping method (used when include_tax is true).
   */
  tax_total?: BigNumberInput

  /**
   * Shipping total after discounts (the base when the global rate has
   * apply_after_discounts).
   */
  total?: BigNumberInput
}

export interface CommissionCalculationContext {
  /**
   * The cart's currency
   */
  currency_code: string

  /**
   * The order the lines are computed for, when known.
   */
  order_id?: string

  /**
   * The seller the order belongs to, when known.
   */
  seller_id?: string

  /**
   * The cart's line items.
   */
  items?: CommissionCalculationItemLine[]

  /**
   * The cart's shipping methods.
   */
  shipping_methods?: CommissionCalculationShippingLine[]

  /**
   * Data for the active provider that the framework fields do not carry,
   * populated by the `setCommissionContext` hook of
   * `refreshOrderCommissionLinesWorkflow`.
   */
  additional_context?: Record<string, unknown>
}

export interface CreateCommissionLineDTO {
  item_id?: string | null
  shipping_method_id?: string | null
  commission_rate_id?: string | null
  provider_id?: string
  code: string
  rate: number
  amount: number
  description?: string | null
  data?: Record<string, unknown> | null
}

export interface UpdateCommissionLineDTO extends Partial<CreateCommissionLineDTO> {
  id: string
}
