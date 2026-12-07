import { MedusaContainer } from "@medusajs/framework"
import {
  ContainerRegistrationKeys,
  MedusaError,
} from "@medusajs/framework/utils"

export const validateSellerCustomer = async (
  scope: MedusaContainer,
  sellerId: string,
  customerId: string | string[]
) => {
  const ids = Array.isArray(customerId) ? customerId : [customerId]

  if (ids.length === 0) {
    return
  }

  const query = scope.resolve(ContainerRegistrationKeys.QUERY)

  const { data: sellerCustomers } = await query.graph({
    entity: "seller_customer",
    filters: {
      seller_id: sellerId,
      customer_id: ids,
    },
    fields: ["customer_id"],
  })

  const ownedIds = new Set(sellerCustomers.map((row) => row.customer_id))
  const missingId = ids.find((id) => !ownedIds.has(id))

  if (missingId) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `Customer with id: ${missingId} was not found`
    )
  }
}

type CustomerWithGroups = {
  groups?: ({ id: string } | null)[] | null
}

export const filterSellerCustomerGroups = async <T extends CustomerWithGroups>(
  scope: MedusaContainer,
  sellerId: string,
  customers: T[]
): Promise<T[]> => {
  const groupIds = [
    ...new Set(
      customers.flatMap((customer) =>
        (customer.groups ?? []).flatMap((group) => (group ? [group.id] : []))
      )
    ),
  ]

  if (groupIds.length === 0) {
    return customers
  }

  const query = scope.resolve(ContainerRegistrationKeys.QUERY)

  const { data: ownedLinks } = await query.graph({
    entity: "customer_group_seller",
    fields: ["customer_group_id"],
    filters: {
      seller_id: sellerId,
      customer_group_id: groupIds,
    },
  })

  const ownedGroupIds = new Set(
    ownedLinks.map((link) => link.customer_group_id)
  )

  return customers.map((customer) =>
    customer.groups
      ? {
          ...customer,
          groups: customer.groups.filter(
            (group) => !!group && ownedGroupIds.has(group.id)
          ),
        }
      : customer
  )
}
