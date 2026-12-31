import {
  IProductModuleService,
  ProductTypes,
} from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"

export type UpdateMirroredOptionValuesStepInput = {
  id: string
  value: string
}[]

export const updateMirroredOptionValuesStepId =
  "pa-update-mirrored-option-values"

export const updateMirroredOptionValuesStep = createStep(
  updateMirroredOptionValuesStepId,
  async (updates: UpdateMirroredOptionValuesStepInput, { container }) => {
    if (!updates.length) {
      return new StepResponse<void, ProductTypes.ProductOptionValueDTO[]>(
        void 0,
        [],
      )
    }
    const service = container.resolve<IProductModuleService>(Modules.PRODUCT)
    const previous = await service.listProductOptionValues(
      { id: updates.map((u) => u.id) },
      { select: ["id", "value"] },
    )
    for (const update of updates) {
      await service.updateProductOptionValues(update.id, {
        value: update.value,
      })
    }
    return new StepResponse<void, ProductTypes.ProductOptionValueDTO[]>(
      void 0,
      previous,
    )
  },
  async (
    previous: ProductTypes.ProductOptionValueDTO[] | undefined,
    { container },
  ) => {
    if (!previous?.length) {
      return
    }
    const service = container.resolve<IProductModuleService>(Modules.PRODUCT)
    for (const value of previous) {
      await service.updateProductOptionValues(value.id, {
        value: value.value,
      })
    }
  },
)
