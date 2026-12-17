import { ProductCard } from "../ProductCard/ProductCard"
import { HttpTypes } from "@medusajs/types"
import { toProductCardData } from "@/lib/helpers/product-card-data"

export const ProductsList = ({
  products,
}: {
  products: HttpTypes.StoreProduct[]
}) => {
  return (
    <>
      {products.map((product) => (
        <ProductCard key={product.id} product={toProductCardData(product)} />
      ))}
    </>
  )
}
