import { completeCartWithSplitOrdersWorkflow } from "../complete-cart-with-split-orders"

describe("completeCartWithSplitOrdersWorkflow hooks", () => {
  // The workflow declares orderGroupCreated with `let x!: Hook`, so the types
  // keep promising the hook even when its createHook call is gone.
  it("exposes the hooks its types promise", () => {
    expect(Object.keys(completeCartWithSplitOrdersWorkflow.hooks)).toEqual(
      expect.arrayContaining(["validate", "setOrderStatus", "orderGroupCreated"])
    )
  })
})
