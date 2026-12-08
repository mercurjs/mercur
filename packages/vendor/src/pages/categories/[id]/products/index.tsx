// Route: /categories/:id/products
import { useParams } from "react-router-dom";
import { RouteFocusModal } from "@components/modals";
import { useProducts } from "@hooks/api";
import { EditCategoryProductsForm } from "./edit-category-products-form";

// A category is shared between sellers, so its products are read through the
// seller-scoped products list rather than the category's `products` relation.
export const Component = () => {
  const { id } = useParams();
  const { products, isLoading, isError, error } = useProducts({
    category_id: [id!],
    fields: "id",
    limit: 9999,
  });

  if (isError) {
    throw error;
  }

  return (
    <RouteFocusModal>
      {!isLoading && products && (
        <EditCategoryProductsForm categoryId={id!} products={products} />
      )}
    </RouteFocusModal>
  );
};
