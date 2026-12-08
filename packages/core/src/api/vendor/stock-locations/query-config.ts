export const vendorStockLocationAllowedRelations = [
  "sales_channels",
  "fulfillment_providers",
  "fulfillment_sets.service_zones.geo_zones",
  "fulfillment_sets.service_zones.shipping_options.rules",
  "fulfillment_sets.service_zones.shipping_options.shipping_profile",
]

export const vendorStockLocationFields = [
  "id",
  "name",
  "metadata",
  "created_at",
  "updated_at",
  "address.id",
  "address.address_1",
  "address.address_2",
  "address.city",
  "address.country_code",
  "address.phone",
  "address.province",
  "address.postal_code",
  "address.metadata",
]

export const vendorStockLocationQueryConfig = {
  list: {
    defaults: vendorStockLocationFields,
    allowedRelations: vendorStockLocationAllowedRelations,
    isList: true,
  },
  retrieve: {
    defaults: vendorStockLocationFields,
    allowedRelations: vendorStockLocationAllowedRelations,
    isList: false,
  },
}
