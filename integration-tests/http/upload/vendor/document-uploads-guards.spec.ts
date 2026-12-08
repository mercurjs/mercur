import { asValue } from "@medusajs/framework/awilix"
import { ConfigModule, MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
  IPermissionResolver,
  PERMISSIONS_MODULE,
  PermissionMap,
} from "@mercurjs/types"

import { createSellerUser } from "../../../helpers/create-seller-user"

jest.setTimeout(90000)

const multipart = (name: string, type: string, content: string) => {
  const boundary = `----mercur-${Date.now()}`
  return {
    body: `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n${content}\r\n--${boundary}--\r\n`,
    contentType: `multipart/form-data; boundary=${boundary}`,
  }
}

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("Vendor - Document upload guards", () => {
      let container: MedusaContainer
      let headers: Record<string, string>
      let granted: PermissionMap = {}

      const resolver: IPermissionResolver = {
        resolvePermissions: async () => granted,
      }

      const modulesConfig = () => {
        const config = container.resolve<ConfigModule>(
          ContainerRegistrationKeys.CONFIG_MODULE
        )
        config.modules ??= {}
        return config.modules as Record<string, unknown>
      }

      const useResolver = (permissions: PermissionMap) => {
        granted = permissions
        modulesConfig()[PERMISSIONS_MODULE] = { resolve: "test-permissions" }
        container.register(PERMISSIONS_MODULE, asValue(resolver))
      }

      const upload = (name: string, type: string, content: string) => {
        const { body, contentType } = multipart(name, type, content)
        return api
          .post("/vendor/uploads/documents", body, {
            headers: { ...headers, "content-type": contentType },
            maxBodyLength: Infinity,
            maxContentLength: Infinity,
          })
          .catch((e: { response: unknown }) => e.response)
      }

      beforeAll(() => {
        container = getContainer()
      })

      beforeEach(async () => {
        const result = await createSellerUser(container, {
          email: "document-guards@test.com",
          name: "Document Guards",
        })
        headers = result.headers.headers
      })

      afterEach(() => {
        delete modulesConfig()[PERMISSIONS_MODULE]
      })

      it("refuses a file over the size limit with 400", async () => {
        const response = await upload(
          "large.pdf",
          "application/pdf",
          `%PDF-1.4\n${"a".repeat(10 * 1024 * 1024)}`
        )

        expect(response.status).toEqual(400)
      })

      it("refuses a member without products or store edit rights", async () => {
        useResolver({ orders: "view" })

        const denied = await upload("license.pdf", "application/pdf", "%PDF-1.4")

        expect(denied.status).toEqual(403)
        expect(denied.data.code).toEqual("MISSING_PERMISSION")

        useResolver({ store: "edit" })

        const allowed = await upload("license.pdf", "application/pdf", "%PDF-1.4")

        expect(allowed.status).toEqual(200)
      })
    })
  },
})
