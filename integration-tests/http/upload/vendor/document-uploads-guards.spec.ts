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

type UploadFile = { name: string; type: string; content: string }

const multipart = (files: UploadFile[]) => {
  const boundary = `----mercur-${Date.now()}`
  const body = files
    .map(
      (file) =>
        `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n${file.content}\r\n`
    )
    .join("")

  return {
    body: Buffer.from(`${body}--${boundary}--\r\n`, "latin1"),
    contentType: `multipart/form-data; boundary=${boundary}`,
  }
}

const pdf = (name: string): UploadFile => ({
  name,
  type: "application/pdf",
  content: "%PDF-1.4",
})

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

      const upload = (...files: UploadFile[]) => {
        const { body, contentType } = multipart(files)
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
        const response = await upload({
          name: "large.pdf",
          type: "application/pdf",
          content: `%PDF-1.4\n${"a".repeat(10 * 1024 * 1024)}`,
        })

        expect(response.status).toEqual(400)
        expect(response.data.message).toContain("upload limit")
      })

      it("refuses more than ten files in one request", async () => {
        const files = Array.from({ length: 11 }, (_, i) => pdf(`doc-${i}.pdf`))

        const response = await upload(...files)

        expect(response.status).toEqual(400)
        expect(response.data.message).toEqual("Too many files")
      })

      it("checks image contents against the declared type", async () => {
        const accepted = await upload(
          { name: "logo.png", type: "image/png", content: "\x89PNG\r\n\x1a\n" },
          { name: "scan.gif", type: "image/gif", content: "GIF89a" }
        )

        expect(accepted.status).toEqual(200)
        expect(accepted.data.files).toHaveLength(2)

        const avif = await upload({
          name: "photo.avif",
          type: "image/avif",
          content: "\x00\x00\x00\x1cftypmif1\x00\x00\x00\x00mif1miafavif",
        })

        expect(avif.status).toEqual(200)

        const avifToEndOfFile = await upload({
          name: "photo.avif",
          type: "image/avif",
          content: "\x00\x00\x00\x00ftypmif1\x00\x00\x00\x00mif1miafavif",
        })

        expect(avifToEndOfFile.status).toEqual(200)

        const forgedBoxSize = await upload({
          name: "photo.avif",
          type: "image/avif",
          content: `\xff\xff\xff\xffftypmif1\x00\x00\x00\x00${"x".repeat(300)}avif`,
        })

        expect(forgedBoxSize.status).toEqual(400)

        const refused = await upload({
          name: "logo.png",
          type: "image/png",
          content: "%PDF-1.4",
        })

        expect(refused.status).toEqual(400)
        expect(refused.data.message).toContain("logo.png")
      })

      it("refuses a member without products or store edit rights", async () => {
        useResolver({ orders: "view" })

        const denied = await upload(pdf("license.pdf"))

        expect(denied.status).toEqual(403)
        expect(denied.data.code).toEqual("MISSING_PERMISSION")

        useResolver({ store: "edit" })

        const allowed = await upload(pdf("license.pdf"))

        expect(allowed.status).toEqual(200)
      })
    })
  },
})
