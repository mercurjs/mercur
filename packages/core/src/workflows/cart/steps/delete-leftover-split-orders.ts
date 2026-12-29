import { Query } from "@medusajs/framework"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { StepResponse, createStep } from "@medusajs/framework/workflows-sdk"
import { MercurModules } from "@mercurjs/types"

import CommissionModuleService from "../../../modules/commission/service"

export type DeleteLeftoverSplitOrdersStepInput = {
    order_ids: string[]
}

export const deleteLeftoverSplitOrdersStep = createStep(
    "delete-leftover-split-orders",
    async ({ order_ids }: DeleteLeftoverSplitOrdersStepInput, { container }) => {
        const query = container.resolve<Query>(ContainerRegistrationKeys.QUERY)
        const { data: leftovers } = await query.graph({
            entity: "order",
            fields: ["id", "items.id", "shipping_methods.id"],
            filters: { id: order_ids },
        })

        if (!leftovers.length) {
            return new StepResponse(undefined)
        }

        const idsOf = (rows: ({ id: string } | null)[] | null | undefined) =>
            (rows ?? []).flatMap((row) => (row ? [row.id] : []))
        const itemIds = leftovers.flatMap((order) => idsOf(order.items))
        const shippingMethodIds = leftovers.flatMap((order) => idsOf(order.shipping_methods))
        const anchors = [
            ...(itemIds.length ? [{ item_id: itemIds }] : []),
            ...(shippingMethodIds.length ? [{ shipping_method_id: shippingMethodIds }] : []),
        ]
        if (anchors.length) {
            const commission = container.resolve<CommissionModuleService>(MercurModules.COMMISSION)
            const lines = await commission.listCommissionLines({ $or: anchors }, { select: ["id"] })
            if (lines.length) {
                await commission.deleteCommissionLines(lines.map((line) => line.id))
            }
        }

        if (itemIds.length) {
            await container.resolve(Modules.INVENTORY).deleteReservationItemsByLineItem(itemIds)
        }

        await container.resolve(Modules.ORDER).deleteOrders(leftovers.map((order) => order.id))

        return new StepResponse(undefined)
    }
)
