import { Suspense } from "react"
import { Metadata } from "next"
import { notFound } from "next/navigation"

import { RouteFallback } from "@/components/molecules/RouteFallback/RouteFallback"
import { OrderDetailsSection } from "@/components/sections/OrderDetailsSection/OrderDetailsSection"
import { retrieveOrderGroup } from "@/lib/data/orders"

type Props = {
  params: Promise<{ id: string }>
}

export const metadata: Metadata = {
  title: "Order Confirmed",
  description: "Your purchase was successful",
  robots: { index: false, follow: false },
}

export default function OrderGroupConfirmedPage(props: Props) {
  return (
    <Suspense fallback={<RouteFallback />}>
      <OrderGroupConfirmedPageContent {...props} />
    </Suspense>
  )
}

async function OrderGroupConfirmedPageContent({ params }: Props) {
  const { id } = await params
  const orderGroup = (await retrieveOrderGroup(id).catch(() => null)) as {
    display_id?: number
    orders?: { email?: string | null }[]
  } | null

  if (!orderGroup) {
    return notFound()
  }

  const email = orderGroup.orders?.find((order) => order.email)?.email

  return (
    <main className="container" data-testid="order-group-confirmed-page">
      <div className="text-center py-10">
        <h1 className="heading-md uppercase mb-4">
          Thank you! Your order was placed successfully.
        </h1>
        {email && (
          <p className="label-md text-secondary">
            We have sent the order confirmation details to{" "}
            <span className="text-primary" data-testid="order-email">
              {email}
            </span>
            .
          </p>
        )}
      </div>
      <h2 className="heading-sm uppercase mb-6">
        Order set #{orderGroup.display_id}
      </h2>
      <OrderDetailsSection orderGroup={orderGroup} />
    </main>
  )
}
