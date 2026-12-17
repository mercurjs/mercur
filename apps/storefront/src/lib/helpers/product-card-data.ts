import { HttpTypes } from '@medusajs/types';

import { getProductPrice } from './get-product-price';

/**
 * The fields a product card renders. ProductCard is a client component, so its props are
 * serialized into the page; passing a whole StoreProduct would ship every variant, option,
 * price set and attribute value of each listed product to the browser.
 */
export type ProductCardData = {
  handle: string;
  title: string;
  thumbnail: string | null;
  price: { calculated: string; original: string } | null;
};

export const toProductCardData = (product: HttpTypes.StoreProduct): ProductCardData => {
  const { cheapestPrice } = getProductPrice({ product });

  return {
    handle: product.handle,
    title: product.title,
    thumbnail: product.thumbnail,
    price: cheapestPrice
      ? { calculated: cheapestPrice.calculated_price, original: cheapestPrice.original_price }
      : null
  };
};
