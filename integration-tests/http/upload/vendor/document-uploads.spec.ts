import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { MedusaContainer } from "@medusajs/framework/types"

import { createSellerUser } from "../../../helpers/create-seller-user"

jest.setTimeout(50000)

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
    body: `${body}--${boundary}--\r\n`,
    contentType: `multipart/form-data; boundary=${boundary}`,
  }
}

const PDF_CONTENT = "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF"

medusaIntegrationTestRunner({
  testSuite: ({ getContainer, api }) => {
    describe("Vendor - Document uploads", () => {
      let appContainer: MedusaContainer
      let headers: { headers: Record<string, string> }

      beforeAll(() => {
        appContainer = getContainer()
      })

      beforeEach(async () => {
        const result = await createSellerUser(appContainer, {
          email: "documents@test.com",
          name: "Documents",
        })
        headers = result.headers
      })

      const upload = (files: UploadFile[]) => {
        const { body, contentType } = multipart(files)
        return api
          .post("/vendor/uploads/documents", body, {
            headers: { ...headers.headers, "content-type": contentType },
          })
          .catch((e: { response: unknown }) => e.response)
      }

      it("accepts a PDF and answers in the uploads shape", async () => {
        const response = await upload([
          { name: "license.pdf", type: "application/pdf", content: PDF_CONTENT },
        ])

        expect(response.status).toEqual(200)
        expect(response.data.files).toEqual([
          expect.objectContaining({
            id: expect.any(String),
            url: expect.any(String),
          }),
        ])
      })

      it.each([
        { name: "logo.svg", type: "image/svg+xml", content: "<svg/>" },
        { name: "page.html", type: "text/html", content: "<script>1</script>" },
        { name: "license.pdf", type: "application/pdf", content: "<svg/>" },
      ])("refuses $name sent as $type", async (file) => {
        const response = await upload([file])

        expect(response.status).toEqual(400)
        expect(response.data.message).toContain(file.name)
      })
    })
  },
})
