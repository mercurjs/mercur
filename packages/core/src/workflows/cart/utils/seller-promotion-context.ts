import { Query } from "@medusajs/framework"

type ContextLine = { id: string } & Record<string, unknown>

// Medusa's promotion context has no seller on its lines; the seller scope rule
// on a seller promotion reads `items.offer.seller_id`, so it is added here.
// The line ↔ offer link is the source because line metadata is writable from
// the Store API.
export const buildSellerPromotionContext = async (
  query: Query,
  items: Array<ContextLine | null | undefined> | null | undefined
): Promise<{ items?: ContextLine[] }> => {
  const lines = (items ?? []).filter((item): item is ContextLine => !!item?.id)
  if (!lines.length) {
    return {}
  }

  const { data: rows } = await query.graph({
    entity: "line_item",
    fields: ["id", "offer.seller_id"],
    filters: { id: lines.map((line) => line.id) },
  })

  const sellerOfLine = new Map<string, string | null>(
    (rows as Array<{ id: string; offer?: { seller_id?: string | null } | null }>).map(
      (row) => [row.id, row.offer?.seller_id ?? null]
    )
  )

  return {
    items: lines.map((line) => ({
      ...line,
      offer: {
        ...((line.offer as Record<string, unknown> | null | undefined) ?? {}),
        seller_id: sellerOfLine.get(line.id) ?? null,
      },
    })),
  }
}
