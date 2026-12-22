import { completeCartWithSplitOrdersWorkflow } from "../../workflows"

const { hooks } = completeCartWithSplitOrdersWorkflow

hooks.validate(({ input }) => {
  input.cart_id satisfies string
})

hooks.setOrderStatus(() => {})

hooks.beforePaymentAuthorization(({ input }) => {
  input.cart_id satisfies string
})

hooks.orderGroupCreated(({ order_group_id, cart_id }) => {
  order_group_id satisfies string
  cart_id satisfies string
})

hooks.orderGroupCreated(({ order_group_id, cart_id }) => {
  // @ts-expect-error `any` would satisfy this
  order_group_id satisfies number
  // @ts-expect-error `any` would satisfy this
  cart_id satisfies number
})
