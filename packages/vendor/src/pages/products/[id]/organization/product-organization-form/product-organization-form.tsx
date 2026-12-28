import { Button, toast } from "@medusajs/ui";
import { usePermissionGate } from "@mercurjs/dashboard-shared";
import { ConditionalTooltip } from "@components/common/conditional-tooltip";
import { MercurFeatureFlags } from "@mercurjs/types";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { zodResolver } from "@hookform/resolvers/zod";
import * as zod from "zod";

import { Form } from "@components/common/form";
import { Combobox } from "@components/inputs/combobox";
import { RouteDrawer, useRouteModal } from "@components/modals";
import { KeyboundForm } from "@components/utilities/keybound-form";
import { useFeatureFlags } from "@hooks/api";
import { useUpdateProduct } from "@hooks/api/products";
import { useComboboxData } from "@hooks/use-combobox-data";
import { sdk } from "@lib/client";
import { SingleCategoryCombobox } from "@pages/products/common/components/category-combobox";
import { ExtendedAdminProduct } from "@custom-types/products";

type ProductOrganizationFormProps = {
  product: ExtendedAdminProduct;
};

const ProductOrganizationSchema = zod.object({
  type_id: zod.string().nullable(),
  collection_id: zod.string().nullable(),
  category_id: zod.string().optional(),
  tag_ids: zod.array(zod.string()),
});

export const ProductOrganizationForm = ({
  product,
}: ProductOrganizationFormProps) => {
  const { t } = useTranslation();
  const { handleSuccess } = useRouteModal();

  const { feature_flags } = useFeatureFlags();
  const isProductRequestEnabled =
    !!feature_flags?.[MercurFeatureFlags.PRODUCT_REQUEST];

  const collectionsGate = usePermissionGate("product_collections:view");
  const typesGate = usePermissionGate("product_types:view");
  const tagsGate = usePermissionGate("product_tags:view");

  const collections = useComboboxData({
    queryKey: ["product_collections"],
    queryFn: (params) => sdk.vendor.collections.query(params as any),
    getOptions: (data) =>
      data.collections.map((collection: any) => ({
        label: collection.title!,
        value: collection.id!,
      })),
    enabled: collectionsGate.allowed,
  });

  const types = useComboboxData({
    queryKey: ["product_types"],
    queryFn: (params) => sdk.vendor.productTypes.query(params as any),
    getOptions: (data) =>
      data.product_types.map((type: any) => ({
        label: type.value,
        value: type.id,
      })),
    enabled: typesGate.allowed,
  });

  const tags = useComboboxData({
    queryKey: ["product_tags"],
    queryFn: (params) => sdk.vendor.productTags.query(params as any),
    getOptions: (data) =>
      data.product_tags.map((tag: any) => ({
        label: tag.value,
        value: tag.id,
      })),
    enabled: tagsGate.allowed,
  });

  const form = useForm({
    defaultValues: {
      type_id: product.type_id ?? "",
      collection_id: product.collection_id ?? "",
      category_id: product.categories?.[0]?.id ?? "",
      tag_ids: product.tags?.map((t: { id: string }) => t.id) || [],
    },
    resolver: zodResolver(ProductOrganizationSchema),
  });

  const { mutateAsync, isPending } = useUpdateProduct(product.id);

  const handleSubmit = form.handleSubmit(async (data) => {
    await mutateAsync(
      {
        type_id: data.type_id || null,
        collection_id: data.collection_id || null,
        categories: data.category_id ? [{ id: data.category_id }] : [],
        tags: data.tag_ids?.map((t) => ({ id: t })),
      } as any,
      {
        onSuccess: () => {
          toast.success(
            isProductRequestEnabled
              ? t("products.edit.requestSuccessToast")
              : t("products.organization.edit.toasts.success", {
                  title: product.title,
                }),
          );
          handleSuccess();
        },
        onError: (error: any) => {
          toast.error(error.message);
        },
      },
    );
  });

  return (
    <RouteDrawer.Form form={form} data-testid="product-organization-form">
      <KeyboundForm
        onSubmit={handleSubmit}
        className="flex h-full flex-col"
        data-testid="product-organization-keybound-form"
      >
        <RouteDrawer.Body data-testid="product-organization-form-body">
          <div
            className="flex h-full flex-col gap-y-4"
            data-testid="product-organization-form-fields"
          >
            <Form.Field
              control={form.control}
              name="category_id"
              render={({ field }) => {
                return (
                  <Form.Item data-testid="product-organization-form-category-item">
                    <Form.Label
                      tooltip={t("products.fields.primaryCategory.tooltip")}
                      data-testid="product-organization-form-category-label"
                    >
                      {t("fields.category")}
                    </Form.Label>
                    <Form.Control data-testid="product-organization-form-categories-control">
                      <SingleCategoryCombobox
                        {...field}
                        data-testid="product-organization-form-categories-combobox"
                      />
                    </Form.Control>
                    <Form.ErrorMessage data-testid="product-organization-form-categories-error" />
                  </Form.Item>
                );
              }}
            />
            <Form.Field
              control={form.control}
              name="collection_id"
              render={({ field }) => {
                return (
                  <Form.Item data-testid="product-organization-form-collection-item">
                    <Form.Label
                      optional
                      data-testid="product-organization-form-collection-label"
                    >
                      {t("products.fields.collection.label")}
                    </Form.Label>
                    <ConditionalTooltip
                      showTooltip={collectionsGate.denied}
                      content={collectionsGate.tooltip}
                    >
                      <div>
                        <Form.Control data-testid="product-organization-form-collection-control">
                          <Combobox
                            {...field}
                            value={field.value ?? ""}
                            onChange={(value) => field.onChange(value ?? "")}
                            multiple={false}
                            allowClear
                            disabled={collectionsGate.denied}
                            options={collections.options}
                            onSearchValueChange={collections.onSearchValueChange}
                            searchValue={collections.searchValue}
                            data-testid="product-organization-form-collection-combobox"
                          />
                        </Form.Control>
                      </div>
                    </ConditionalTooltip>
                    <Form.ErrorMessage data-testid="product-organization-form-collection-error" />
                  </Form.Item>
                );
              }}
            />
            <Form.Field
              control={form.control}
              name="tag_ids"
              render={({ field }) => {
                return (
                  <Form.Item data-testid="product-organization-form-tags-item">
                    <Form.Label
                      optional
                      data-testid="product-organization-form-tags-label"
                    >
                      {t("products.fields.tags.label")}
                    </Form.Label>
                    <ConditionalTooltip
                      showTooltip={tagsGate.denied}
                      content={tagsGate.tooltip}
                    >
                      <div>
                        <Form.Control data-testid="product-organization-form-tags-control">
                          <Combobox
                            {...field}
                            multiple
                            disabled={tagsGate.denied}
                            options={tags.options}
                            onSearchValueChange={tags.onSearchValueChange}
                            searchValue={tags.searchValue}
                            data-testid="product-organization-form-tags-combobox"
                          />
                        </Form.Control>
                      </div>
                    </ConditionalTooltip>
                    <Form.ErrorMessage data-testid="product-organization-form-tags-error" />
                  </Form.Item>
                );
              }}
            />
            <Form.Field
              control={form.control}
              name="type_id"
              render={({ field }) => {
                return (
                  <Form.Item data-testid="product-organization-form-type-item">
                    <Form.Label
                      optional
                      data-testid="product-organization-form-type-label"
                    >
                      {t("products.fields.type.label")}
                    </Form.Label>
                    <ConditionalTooltip
                      showTooltip={typesGate.denied}
                      content={typesGate.tooltip}
                    >
                      <div>
                        <Form.Control data-testid="product-organization-form-type-control">
                          <Combobox
                            {...field}
                            disabled={typesGate.denied}
                            options={types.options}
                            searchValue={types.searchValue}
                            onSearchValueChange={types.onSearchValueChange}
                            fetchNextPage={types.fetchNextPage}
                            data-testid="product-organization-form-type-combobox"
                          />
                        </Form.Control>
                      </div>
                    </ConditionalTooltip>
                    <Form.ErrorMessage data-testid="product-organization-form-type-error" />
                  </Form.Item>
                );
              }}
            />
          </div>
        </RouteDrawer.Body>
        <RouteDrawer.Footer data-testid="product-organization-form-footer">
          <div
            className="flex items-center justify-end gap-x-2"
            data-testid="product-organization-form-footer-actions"
          >
            <RouteDrawer.Close
              asChild
              data-testid="product-organization-form-cancel-button-wrapper"
            >
              <Button
                size="small"
                variant="secondary"
                data-testid="product-organization-form-cancel-button"
              >
                {t("actions.cancel")}
              </Button>
            </RouteDrawer.Close>
            <Button
              size="small"
              type="submit"
              isLoading={isPending}
              data-testid="product-organization-form-save-button"
            >
              {t("actions.save")}
            </Button>
          </div>
        </RouteDrawer.Footer>
      </KeyboundForm>
    </RouteDrawer.Form>
  );
};
