"use client"

import { HttpTypes } from "@medusajs/types"
import { SellerInfo } from '@/components/molecules/SellerInfo/SellerInfo';
import { useBuyboxOffer } from "@/hooks/useBuyboxOffer"
import { StoreOffer } from "@/lib/helpers/buybox"
import { SellerDTO } from "@mercurjs/types"

export const ProductDetailsSeller = ({ seller }: { seller?: SellerDTO }) => {
  if (!seller) return null

  return (
    <div className="border rounded-sm">
      <div>
          <div className="flex justify-between">
            <SellerInfo seller={seller} showArrow bottomBorder showReviews={false} />
          </div>
      </div>
    </div>
  )
}

export const ProductDetailsBuyboxSeller = ({
  product,
  offers,
}: {
  product: HttpTypes.StoreProduct
  offers: StoreOffer[]
}) => {
  const { winnerOffer } = useBuyboxOffer(product, offers)

  return <ProductDetailsSeller seller={winnerOffer?.seller} />
}
