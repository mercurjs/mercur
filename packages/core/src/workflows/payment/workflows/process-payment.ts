import { randomUUID } from "crypto"
import { BigNumberInput } from "@medusajs/framework/types"
import { MathBN, PaymentActions } from "@medusajs/framework/utils"
import {
    createWorkflow,
    transform,
    when,
} from "@medusajs/framework/workflows-sdk"
import {
    acquireLockStep,
    authorizePaymentSessionStep,
    capturePaymentWorkflow,
    releaseLockStep,
    useQueryGraphStep,
} from "@medusajs/medusa/core-flows"

import { completeCartWithSplitOrdersWorkflow } from "../../cart/workflows/complete-cart-with-split-orders"

export type ProcessPaymentWorkflowInput = {
    action: string
    data?: {
        session_id?: string
        amount?: BigNumberInput
    }
}

const THIRTY_SECONDS = 30
const TWO_MINUTES = 60 * 2

export const processPaymentWorkflowId = "mercur-process-payment"

/**
 * Mercur's counterpart to Medusa's `processPaymentWorkflow`. The capture and
 * authorization branches mirror the stock workflow; the difference is the
 * completion branch, which runs `completeCartWithSplitOrdersWorkflow` so a
 * webhook-driven checkout produces per-seller orders under an order group
 * rather than a single stock order.
 */
export const processPaymentWorkflow = createWorkflow(
    processPaymentWorkflowId,
    (input: ProcessPaymentWorkflowInput) => {
        const paymentData = useQueryGraphStep({
            entity: "payment",
            fields: ["id", "amount", "captures.amount", "captures.raw_amount"],
            filters: { payment_session_id: input.data?.session_id },
        }).config({ name: "payment-query" })

        const paymentSessionResult = useQueryGraphStep({
            entity: "payment_session",
            fields: ["payment_collection_id"],
            filters: { id: input.data?.session_id },
        }).config({ name: "payment-session-query" })

        const sessionExists = transform(
            { input, paymentSessionResult },
            ({ input, paymentSessionResult }) =>
                !!input.data?.session_id && paymentSessionResult.data.length > 0
        )

        // An undefined filter value matches every row, so the cart lookup only
        // runs once the webhook's session is known to exist.
        const cartPaymentCollection = when(
            "query-cart-payment-collection",
            { sessionExists },
            ({ sessionExists }) => sessionExists
        ).then(() => {
            const { data } = useQueryGraphStep({
                entity: "cart_payment_collection",
                fields: ["cart_id"],
                filters: transform(
                    { paymentSessionResult },
                    ({ paymentSessionResult }) => ({
                        payment_collection_id:
                            paymentSessionResult.data[0].payment_collection_id,
                    })
                ),
            }).config({ name: "cart-payment-query" })

            return data
        })

        const cartPaymentCollections = transform(
            { cartPaymentCollection },
            ({ cartPaymentCollection }) => cartPaymentCollection ?? []
        )

        const cartId = transform(
            { cartPaymentCollections },
            ({ cartPaymentCollections }): string | undefined =>
                cartPaymentCollections[0]?.cart_id
        )

        const { data: order } = useQueryGraphStep({
            entity: "order_cart",
            fields: ["id"],
            filters: { cart_id: cartId },
            options: { isList: false },
        }).config({ name: "cart-order-query" })

        const lock = transform({ cartId }, ({ cartId }) => ({
            key: cartId!,
            ownerId: `${processPaymentWorkflowId}:${randomUUID()}`,
        }))

        when("lock-cart-when-available", { cartId }, ({ cartId }) => {
            return !!cartId
        }).then(() => {
            acquireLockStep({
                key: lock.key,
                ownerId: lock.ownerId,
                timeout: THIRTY_SECONDS,
                ttl: TWO_MINUTES,
            })
        })

        // A partial capture leaves Medusa's payment without captured_at, so the
        // provider's confirmation of it would otherwise be recorded again.
        when({ input, paymentData, sessionExists }, ({ input, paymentData, sessionExists }) => {
            const payment = paymentData.data[0]
            if (!sessionExists || !input.data || input.action !== PaymentActions.SUCCESSFUL || !payment) {
                return false
            }
            const captured = (payment.captures ?? []).reduce(
                (sum: BigNumberInput, capture) =>
                    MathBN.add(sum, capture?.raw_amount ?? capture?.amount ?? 0),
                0
            )
            return MathBN.lt(captured, input.data.amount ?? payment.amount)
        }).then(() => {
            capturePaymentWorkflow
                .runAsStep({
                    input: {
                        payment_id: paymentData.data[0].id,
                        amount: input.data?.amount,
                    },
                })
                .config({ name: "capture-payment" })
        })

        // Captured with the provider but no payment record yet, meaning
        // authorize was never called — the autocapture flow.
        when({ input, paymentData, sessionExists }, ({ input, paymentData, sessionExists }) => {
            return (
                sessionExists &&
                input.action === PaymentActions.SUCCESSFUL &&
                !paymentData.data.length
            )
        }).then(() => {
            const payment = authorizePaymentSessionStep({
                id: input.data!.session_id!,
                context: {},
            }).config({ name: "authorize-payment-session-autocapture" })

            capturePaymentWorkflow
                .runAsStep({
                    input: {
                        payment_id: payment.id,
                        amount: input.data?.amount,
                    },
                })
                .config({ name: "capture-payment-autocapture" })
        })

        // No cart is linked to the payment, so nothing will authorize the
        // session later on our behalf.
        when(
            { input, cartPaymentCollections, sessionExists },
            ({ input, cartPaymentCollections, sessionExists }) => {
                return (
                    sessionExists &&
                    !cartPaymentCollections.length &&
                    input.action === PaymentActions.AUTHORIZED
                )
            }
        ).then(() => {
            authorizePaymentSessionStep({
                id: input.data!.session_id!,
                context: {},
            }).config({ name: "authorize-payment-session" })
        })

        // The orders already exist (placed with pending_authorization) and the
        // payment has now been authorized, so create the Payment record.
        when(
            "authorize-existing-order",
            { input, paymentData, cartId, order },
            ({ input, paymentData, cartId, order }) => {
                return (
                    !!cartId &&
                    !!order &&
                    !paymentData.data.length &&
                    input.action === PaymentActions.AUTHORIZED
                )
            }
        ).then(() => {
            authorizePaymentSessionStep({
                id: input.data!.session_id!,
                context: {},
            }).config({ name: "authorize-payment-session-deferred" })
        })

        // Released before completion to prevent a deadlock: the split-order
        // workflow takes the same cart lock.
        when("release-lock-cart-when-available", { cartId }, ({ cartId }) => {
            return !!cartId
        }).then(() => {
            releaseLockStep({ key: lock.key, ownerId: lock.ownerId })
        })

        when({ cartId, order }, ({ cartId, order }) => {
            return !!cartId && !order
        }).then(() => {
            completeCartWithSplitOrdersWorkflow
                .runAsStep({
                    input: transform({ cartId }, ({ cartId }) => ({
                        cart_id: cartId!,
                    })),
                })
                .config({
                    name: "complete-cart-with-split-orders",
                    // Payment processing must continue even if completion fails.
                    continueOnPermanentFailure: true,
                })
        })
    }
)
