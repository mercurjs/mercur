import { Buildings, PencilSquare, Trash } from "@medusajs/icons";
import { Container, StatusBadge, Text, toast, usePrompt } from "@medusajs/ui";
import { useTranslation } from "react-i18next";

import { ActionMenu } from "@components/common/action-menu";
// import { BadgeListSummary } from "@components/common/badge-list-summary"
import { LinkButton } from "@components/common/link-button";
import { useDeleteStockLocation } from "@hooks/api/stock-locations";
import { getFormattedAddress } from "@lib/addresses";
import { WidgetZone } from "@mercurjs/dashboard-shared";
import { FulfillmentSetType } from "@pages/settings/locations/_common/constants";
import { HttpTypes } from "@mercurjs/types";

// type SalesChannelsProps = {
//   salesChannels?: HttpTypes.AdminSalesChannel[] | null
// }

// function SalesChannels(props: SalesChannelsProps) {
//   const { t } = useTranslation()
//   const { salesChannels } = props

//   return (
//     <div className="flex flex-col px-6 py-4">
//       <div className="flex items-center justify-between">
//         <Text
//           size="small"
//           weight="plus"
//           className="text-ui-fg-subtle flex-1"
//           as="div"
//         >
//           {t(`stockLocations.salesChannels.label`)}
//         </Text>
//         <div className="flex-1 text-left">
//           {salesChannels?.length ? (
//             <BadgeListSummary
//               rounded-sm
//               inline
//               n={3}
//               list={salesChannels.map((s) => s.name)}
//             />
//           ) : (
//             "-"
//           )}
//         </div>
//       </div>
//     </div>
//   )
// }

type FulfillmentSetProps = {
  fulfillmentSet?: HttpTypes.VendorFulfillmentSetResponse["fulfillment_set"];
  type: FulfillmentSetType;
};

function FulfillmentSet(props: FulfillmentSetProps) {
  const { t } = useTranslation();
  const { fulfillmentSet, type } = props;

  const fulfillmentSetExists = !!fulfillmentSet;

  return (
    <div className="flex flex-col px-6 py-4">
      <div className="flex items-center justify-between">
        <Text
          size="small"
          weight="plus"
          className="text-ui-fg-subtle flex-1"
          as="div"
        >
          {t(`stockLocations.fulfillmentSets.${type}.header`)}
        </Text>
        <div className="flex-1 text-left">
          <StatusBadge color={fulfillmentSetExists ? "green" : "grey"}>
            {t(fulfillmentSetExists ? "statuses.enabled" : "statuses.disabled")}
          </StatusBadge>
        </div>
      </div>
    </div>
  );
}

type LocationProps = {
  location: HttpTypes.VendorStockLocationResponse["stock_location"];
};

function LocationListItem(props: LocationProps) {
  const { location } = props;
  const { t } = useTranslation();
  const prompt = usePrompt();

  const { mutateAsync: deleteLocation } = useDeleteStockLocation(location.id);

  const handleDelete = async () => {
    const result = await prompt({
      title: t("general.areYouSure"),
      description: t("stockLocations.delete.confirmation", {
        name: location.name,
      }),
      confirmText: t("actions.remove"),
      cancelText: t("actions.cancel"),
    });

    if (!result) {
      return;
    }

    await deleteLocation(undefined, {
      onSuccess: () => {
        toast.success(
          t("shippingProfile.delete.successToast", {
            name: location.name,
          }),
        );
      },
      onError: (e) => {
        toast.error(e.message);
      },
    });
  };

  return (
    <Container className="flex flex-col divide-y p-0">
      <div className="px-6 py-4">
        <div className="flex flex-row items-center justify-between gap-x-4">
          <div className="shadow-borders-base flex size-7 items-center justify-center rounded-md">
            <div className="bg-ui-bg-field flex size-6 items-center justify-center rounded-[4px]">
              <Buildings className="text-ui-fg-subtle" />
            </div>
          </div>

          <div className="grow-1 flex flex-1 flex-col">
            <Text weight="plus">{location.name}</Text>
            <Text className="text-ui-fg-subtle txt-small">
              {getFormattedAddress({
                address: {
                  company: location.address?.company,
                  address_1: location.address?.address_1,
                  address_2: location.address?.address_2,
                  city: location.address?.city,
                  postal_code: location.address?.postal_code,
                  province: location.address?.province,
                  country_code: location.address?.country_code,
                },
              }).join(", ")}
            </Text>
          </div>

          <div className="flex grow-0 items-center gap-4">
            <ActionMenu
              groups={[
                {
                  actions: [
                    {
                      permission: "stock_locations:edit",
                      label: t("actions.edit"),
                      icon: <PencilSquare />,
                      to: `/settings/locations/${location.id}/edit`,
                    },
                  ],
                },
                {
                  actions: [
                    {
                      permission: "stock_locations:manage",
                      label: t("actions.delete"),
                      icon: <Trash />,
                      onClick: handleDelete,
                    },
                  ],
                },
              ]}
            />
            <div className="bg-ui-border-strong h-[12px] w-[1px]" />
            <LinkButton to={`/settings/locations/${location.id}`}>
              {t("actions.viewDetails")}
            </LinkButton>
          </div>
        </div>
      </div>

      {/* <SalesChannels salesChannels={location.sales_channels} /> */}

      <WidgetZone id="locations.list.item" data={location}>
        <FulfillmentSet
          type={FulfillmentSetType.Pickup}
          fulfillmentSet={location.fulfillment_sets?.find(
            (f) => f.type === FulfillmentSetType.Pickup,
          )}
        />
        <FulfillmentSet
          type={FulfillmentSetType.Shipping}
          fulfillmentSet={location.fulfillment_sets?.find(
            (f) => f.type === FulfillmentSetType.Shipping,
          )}
        />
      </WidgetZone>
    </Container>
  );
}

export default LocationListItem;
