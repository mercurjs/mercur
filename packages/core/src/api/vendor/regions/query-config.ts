export const vendorRegionAllowedRelations = [
  "payment_providers",
]

export const vendorRegionFields = [
  "id",
  "name",
  "currency_code",
  "automatic_taxes",
  "metadata",
  "created_at",
  "updated_at",
  "*countries",
]

export const vendorRegionQueryConfig = {
  list: {
    defaults: vendorRegionFields,
    allowedRelations: vendorRegionAllowedRelations,
    isList: true,
  },
  retrieve: {
    defaults: vendorRegionFields,
    allowedRelations: vendorRegionAllowedRelations,
    isList: false,
  },
}
