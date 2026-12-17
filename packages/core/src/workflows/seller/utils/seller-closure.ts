export const sellerNotClosedFilter = (now: Date) => ({
  $or: [
    { $and: [{ closed_from: { $eq: null } }, { closed_to: { $eq: null } }] },
    { closed_from: { $gt: now } },
    { closed_to: { $lte: now } },
  ],
})

export const isSellerClosed = (
  seller: {
    closed_from?: string | Date | null
    closed_to?: string | Date | null
  },
  now: Date
) => {
  const closedFrom = seller.closed_from ? new Date(seller.closed_from) : null
  const closedTo = seller.closed_to ? new Date(seller.closed_to) : null

  if (!closedFrom && !closedTo) {
    return false
  }

  return (!closedFrom || closedFrom <= now) && (!closedTo || closedTo > now)
}
