import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { StripeConnectorPaymentProviderService } from "../../../../packages/plugins/stripe-connector/src/providers/payment-stripe/service"

jest.setTimeout(120000)

type IntentRequest = {
  capture_method?: string
  payment_method_options?: Record<string, { capture_method?: string }>
}

type ProviderOptions = {
  apiKey: string
  webhookSecret: string
  capture?: boolean
  manualCapturePaymentMethods?: string[]
}

const buildProvider = (options: ProviderOptions) => {
  const requests: IntentRequest[] = []
  const provider = new StripeConnectorPaymentProviderService(
    {},
    options as ConstructorParameters<typeof StripeConnectorPaymentProviderService>[1]
  )
  Object.assign(provider, {
    stripe_: {
      paymentIntents: {
        create: async (request: IntentRequest) => {
          requests.push(request)
          return {
            id: "pi_test",
            status: "requires_payment_method",
            amount: 1000,
            currency: "pln",
          }
        },
      },
    },
  })
  return { provider, requests }
}

const initiate = (provider: StripeConnectorPaymentProviderService) =>
  provider.initiatePayment({
    amount: 10,
    currency_code: "pln",
    data: { session_id: "payses_test", cart_id: "cart_test" },
    context: {},
  })

medusaIntegrationTestRunner({
  testSuite: () => {
    describe("Store - Stripe connector PaymentIntent capture mode", () => {
      it("keeps manual capture by default", async () => {
        const { provider, requests } = buildProvider({
          apiKey: "sk_test",
          webhookSecret: "whsec_test",
        })

        await initiate(provider)

        expect(requests[0].capture_method).toBe("manual")
      })

      it("creates an automatic-capture intent when the provider is configured with capture, keeping listed methods manual", async () => {
        const { provider, requests } = buildProvider({
          apiKey: "sk_test",
          webhookSecret: "whsec_test",
          capture: true,
          manualCapturePaymentMethods: ["card"],
        })

        await initiate(provider)

        expect(requests[0].capture_method).toBe("automatic")
        expect(requests[0].payment_method_options?.card?.capture_method).toBe("manual")
      })
    })
  },
})
