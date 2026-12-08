import { Modules } from "@medusajs/framework/utils"
import { MercurModules } from "@mercurjs/types"

const mockQueryGraph = jest.fn()
const mockDismiss = jest.fn()
const mockLinkCreate = jest.fn()
const mockSoftDeleteValues = jest.fn()
const mockRestoreValues = jest.fn()
const mockEmit = jest.fn()
const mockUpdateProductOptions = jest.fn()

jest.mock("@medusajs/medusa/core-flows", () => {
  const { createStep, StepResponse } = jest.requireActual(
    "@medusajs/framework/workflows-sdk",
  )

  return {
    useQueryGraphStep: jest.fn((input: any) =>
      createStep("mock-use-query-graph", async () => {
        const result = await mockQueryGraph(input)
        return new StepResponse(result)
      })(),
    ),
    dismissRemoteLinkStep: jest.fn((links: any) =>
      createStep(
        "mock-dismiss-remote-link",
        async (data: any) => {
          await mockDismiss(data)
          return new StepResponse(data, data)
        },
        async (data: any) => {
          await mockLinkCreate(data)
        },
      )(links),
    ),
    emitEventStep: jest.fn((input: any) =>
      createStep("mock-emit-event", async () => {
        await mockEmit(input)
        return new StepResponse(void 0)
      })(),
    ),
    updateProductOptionsStep: jest.fn((input: any) =>
      createStep("mock-update-product-options", async () => {
        await mockUpdateProductOptions(input)
        return new StepResponse(void 0)
      })(),
    ),
  }
})

jest.mock("../../steps", () => {
  const { createStep, StepResponse } = jest.requireActual(
    "@medusajs/framework/workflows-sdk",
  )

  return {
    deleteProductAttributeValuesStep: jest.fn((ids: string[]) =>
      createStep(
        "mock-delete-pa-values",
        async (valueIds: string[]) => {
          await mockSoftDeleteValues(valueIds)
          return new StepResponse(void 0, valueIds)
        },
        async (valueIds: string[] | undefined) => {
          if (valueIds?.length) {
            await mockRestoreValues(valueIds)
          }
        },
      )(ids),
    ),
  }
})

import { deleteProductAttributeValuesWorkflow } from "../delete-product-attribute-values"

describe("deleteProductAttributeValuesWorkflow", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("dismisses product links for deleted attribute values before deleting them", async () => {
    mockQueryGraph.mockImplementation(async ({ entity }: { entity: string }) => {
      if (entity === "product_attribute_value") {
        return {
          data: [
            {
              id: "pattrval_cotton",
              attribute_id: "pattr_material",
              products: [{ id: "prod_1" }, { id: "prod_2" }],
            },
          ],
        }
      }
      if (entity === "product_attribute") {
        return {
          data: [
            {
              id: "pattr_material",
              type: "single_select",
              is_variant_axis: false,
              product_option_id: null,
              values: [{ name: "Linen" }],
            },
          ],
        }
      }
      return { data: [] }
    })

    await deleteProductAttributeValuesWorkflow().run({
      input: { ids: ["pattrval_cotton"] },
    })

    expect(mockDismiss).toHaveBeenCalledTimes(1)
    expect(mockDismiss).toHaveBeenCalledWith([
      {
        [Modules.PRODUCT]: { product_id: "prod_1" },
        [MercurModules.PRODUCT_ATTRIBUTE]: {
          product_attribute_value_id: "pattrval_cotton",
        },
      },
      {
        [Modules.PRODUCT]: { product_id: "prod_2" },
        [MercurModules.PRODUCT_ATTRIBUTE]: {
          product_attribute_value_id: "pattrval_cotton",
        },
      },
    ])
    expect(mockSoftDeleteValues).toHaveBeenCalledWith(["pattrval_cotton"])
    expect(mockUpdateProductOptions).not.toHaveBeenCalled()
    expect(mockEmit).toHaveBeenCalledTimes(1)
  })

  it("skips link dismissal when deleted values are not linked to any product", async () => {
    mockQueryGraph.mockImplementation(async ({ entity }: { entity: string }) => {
      if (entity === "product_attribute_value") {
        return {
          data: [
            {
              id: "pattrval_unused",
              attribute_id: "pattr_material",
              products: [],
            },
          ],
        }
      }
      return { data: [] }
    })

    await deleteProductAttributeValuesWorkflow().run({
      input: { ids: ["pattrval_unused"] },
    })

    expect(mockDismiss).not.toHaveBeenCalled()
    expect(mockSoftDeleteValues).toHaveBeenCalledWith(["pattrval_unused"])
  })
})
