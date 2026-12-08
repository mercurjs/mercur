import { CartLineItemDTO, CartWorkflowDTO } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError, ProductStatus } from "@medusajs/framework/utils"
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { Logger } from "@medusajs/medusa"
import { resolveOrderableSellerIds } from "../../seller/utils"

type ValidateSellerCartItemsStepInput = {
    cart: Omit<CartWorkflowDTO, "items"> & {
        items: (CartLineItemDTO & {
            offer?: { id: string; seller_id?: string } | null
            variant?: { product?: { status?: string } | null } | null
        })[]
    }
}

export const validateSellerCartItemsStep = createStep(
    "validate-seller-cart-items",
    async (input: ValidateSellerCartItemsStepInput, { container }) => {
        const logger: Logger = container.resolve(ContainerRegistrationKeys.LOGGER)
        const items = input.cart.items ?? []

        const itemsWithMissingSellers = items.filter(
            (item) => {
                return !item.offer?.seller_id
            }
        )

        if (itemsWithMissingSellers.length > 0) {
            logger.warn(
                `The cart items required to be assigned to a seller but some of them are missing: ${itemsWithMissingSellers
                    .map((item) => item.id)
                    .join(", ")}`
            )

            throw new MedusaError(
                MedusaError.Types.INVALID_DATA,
                `The cart items required to be assigned to a seller but some of them are missing`
            )
        }

        const itemsOfUnpublishedProducts = items.filter(
            (item) => item.variant_id && item.variant?.product?.status !== ProductStatus.PUBLISHED
        )

        if (itemsOfUnpublishedProducts.length > 0) {
            throw new MedusaError(
                MedusaError.Types.INVALID_DATA,
                `Cart items ${itemsOfUnpublishedProducts
                    .map((item) => item.id)
                    .join(", ")} belong to a product that is not published`
            )
        }

        const cartSellerIds = [...new Set(items.map((item) => item.offer!.seller_id!))]
        const visibleSellerIds = new Set(await resolveOrderableSellerIds(container, cartSellerIds))
        const itemsOfUnavailableSellers = items.filter(
            (item) => !visibleSellerIds.has(item.offer!.seller_id!)
        )

        if (itemsOfUnavailableSellers.length > 0) {
            throw new MedusaError(
                MedusaError.Types.INVALID_DATA,
                `Some cart items belong to sellers that are not accepting orders: ${itemsOfUnavailableSellers
                    .map((item) => item.id)
                    .join(", ")}`
            )
        }

        return new StepResponse(void 0)
    }
)
