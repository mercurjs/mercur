import { buildOrderCommissionContexts } from "../build-order-commission-contexts"

const cartItem = (id: string, sellerId: string, subtotal: number) => ({
    id,
    product_id: `prod_${id}`,
    subtotal,
    tax_total: subtotal / 10,
    total: subtotal + subtotal / 10,
    variant: {
        product: {
            id: `prod_${id}`,
            type: { id: "ptyp_1" },
            collection: { id: "pcol_1" },
            categories: [{ id: "pcat_1" }],
            tags: [{ id: "ptag_1" }],
            attribute_values: [{ id: "attrval_1" }],
        },
    },
    offer: { seller_id: sellerId },
})

describe("buildOrderCommissionContexts", () => {
    it("builds one context per seller order with order line and shipping method ids", () => {
        const contexts = buildOrderCommissionContexts({
            currency_code: "usd",
            items: [cartItem("cali_a", "sel_a", 2000), cartItem("cali_b", "sel_b", 3000)],
            shipping_methods: [
                { shipping_option_id: "so_a", subtotal: 500, tax_total: 50, total: 550 },
                { shipping_option_id: "so_b", subtotal: 700 },
            ],
            orders: [
                {
                    id: "order_a",
                    currency_code: "usd",
                    shipping_methods: [{ id: "ordsm_a", shipping_option_id: "so_a" }],
                },
                {
                    id: "order_b",
                    currency_code: "usd",
                    shipping_methods: [{ id: "ordsm_b", shipping_option_id: "so_b" }],
                },
            ],
            seller_orders: { sel_a: "order_a", sel_b: "order_b" },
            order_line_id_by_cart_item_id: { cali_a: "ordli_a", cali_b: "ordli_b" },
        })

        expect(contexts).toEqual([
            {
                currency_code: "usd",
                order_id: "order_a",
                seller_id: "sel_a",
                items: [
                    {
                        id: "ordli_a",
                        subtotal: 2000,
                        tax_total: 200,
                        total: 2200,
                        product: {
                            id: "prod_cali_a",
                            collection_id: "pcol_1",
                            categories: [{ id: "pcat_1" }],
                            tags: [{ id: "ptag_1" }],
                            type_id: "ptyp_1",
                            seller: { id: "sel_a" },
                            attribute_value_ids: ["attrval_1"],
                        },
                    },
                ],
                shipping_methods: [
                    { id: "ordsm_a", subtotal: 500, tax_total: 50, total: 550 },
                ],
            },
            expect.objectContaining({
                order_id: "order_b",
                seller_id: "sel_b",
                items: [expect.objectContaining({ id: "ordli_b", subtotal: 3000 })],
                shipping_methods: [{ id: "ordsm_b", subtotal: 700, tax_total: undefined }],
            }),
        ])
    })

    it("pairs each order shipping method with a distinct cart method", () => {
        const [context] = buildOrderCommissionContexts({
            currency_code: "usd",
            items: [],
            shipping_methods: [
                { shipping_option_id: "so_a", subtotal: 500 },
                { shipping_option_id: "so_a", subtotal: 900 },
            ],
            orders: [
                {
                    id: "order_a",
                    currency_code: "usd",
                    shipping_methods: [
                        { id: "ordsm_1", shipping_option_id: "so_a" },
                        { id: "ordsm_2", shipping_option_id: "so_a" },
                    ],
                },
            ],
            seller_orders: { sel_a: "order_a" },
            order_line_id_by_cart_item_id: {},
        })

        expect(context.shipping_methods).toEqual([
            { id: "ordsm_1", subtotal: 500, tax_total: undefined },
            { id: "ordsm_2", subtotal: 900, tax_total: undefined },
        ])
    })
})
