import { HttpTypes } from "@medusajs/types"
import useGetAllSearchParams from "@/hooks/useGetAllSearchParams"
import { getProductPrice } from "@/lib/helpers/get-product-price"
import {
  getBuyboxWinner,
  getVariantOffers,
  StoreOffer,
} from "@/lib/helpers/buybox"

const optionsAsKeymap = (
  variantOptions: HttpTypes.StoreProductVariant["options"]
) => {
  return variantOptions?.reduce(
    (
      acc: Record<string, string>,
      varopt: HttpTypes.StoreProductOptionValue
    ) => {
      acc[varopt.option?.title.toLowerCase() || ""] = varopt.value

      return acc
    },
    {}
  )
}

export const useBuyboxOffer = (
  product: HttpTypes.StoreProduct,
  offers: StoreOffer[]
) => {
  const { allSearchParams } = useGetAllSearchParams()

  const { cheapestVariant, cheapestPrice } = getProductPrice({
    product,
  })

  const hasAnyPrice = cheapestPrice !== null && cheapestVariant !== null

  const selectedVariant: Record<string, string> = hasAnyPrice
    ? {
        ...optionsAsKeymap(cheapestVariant.options ?? null),
        ...allSearchParams,
      }
    : allSearchParams

  const variantId =
    product.variants?.find(({ options }) =>
      options?.every((option) => {
        const key = option.option?.title.toLowerCase() || ""
        const selected = selectedVariant[key]
        return selected !== undefined && selected === option.value
      })
    )?.id || ""

  const variantOffers = getVariantOffers(offers, variantId)
  const winnerOffer = getBuyboxWinner(variantOffers)

  return {
    hasAnyPrice,
    selectedVariant,
    variantId,
    variantOffers,
    winnerOffer,
  }
}
