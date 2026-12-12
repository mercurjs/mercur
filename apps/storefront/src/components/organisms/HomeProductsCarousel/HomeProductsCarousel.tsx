import { CustomCarousel as Carousel } from '@/components/cells/Carousel/Carousel';
import { ProductCard } from "../ProductCard/ProductCard"
import { listProducts } from "@/lib/data/products"
import { toProductCardData } from "@/lib/helpers/product-card-data"
import { Product } from "@/types/product"

export const HomeProductsCarousel = async ({
  locale,
  sellerProducts,
  home,
}: {
  locale: string
  sellerProducts: Product[]
  home: boolean
}) => {
  const {
    response: { products },
  } = await listProducts({
    countryCode: locale,
    queryParams: {
      limit: home ? 4 : undefined,
      order: "created_at",
      handle: home
        ? undefined
        : sellerProducts.map((product) => product.handle),
    },
  })

  if (!products.length) return null

  // With `sellerProducts`, `products` holds those same products, fetched by handle above with
  // the region's prices.
  return (
    <div className="flex justify-center w-full">
      <Carousel
        align="start"
        items={products.map((product) => (
          <ProductCard
            key={product.id}
            product={toProductCardData(product)}
          />
        ))}
      />
    </div>
  )
}
