import { completeCartWithSplitOrdersWorkflow } from "../complete-cart-with-split-orders"

describe("completeCartWithSplitOrdersWorkflow hooks", () => {
  // The workflow declares its conditional hooks with `let x!: Hook`, so the
  // types keep promising a hook even when its createHook call is gone.
  it("exposes exactly the hooks its types promise", () => {
    expect(Object.keys(completeCartWithSplitOrdersWorkflow.hooks).sort()).toEqual([
      "beforePaymentAuthorization",
      "orderGroupCreated",
      "setOrderStatus",
      "validate",
    ])
  })
})
