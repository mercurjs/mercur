import { requireAnyPermission } from "../../utils"
import multer from "multer"
import { extname } from "path"

import {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
  MiddlewareRoute,
} from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"

type AllowedUploads = Record<string, readonly string[]>

const ALLOWED_UPLOADS: AllowedUploads = {
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/gif": [".gif"],
  "image/webp": [".webp"],
  "image/avif": [".avif"],
  "image/heic": [".heic"],
}

const ALLOWED_DOCUMENT_UPLOADS: AllowedUploads = {
  "application/pdf": [".pdf"],
  ...ALLOWED_UPLOADS,
}

const DOCUMENT_MAX_FILE_SIZE = 10 * 1024 * 1024

const normalizeMimeType = (mimeType: string | undefined) =>
  mimeType?.split(";")[0].trim().toLowerCase() ?? ""

const notAllowed = (filename: string) =>
  new MedusaError(
    MedusaError.Types.INVALID_DATA,
    `File "${filename}" is not an allowed upload type`
  )

const createUploadMiddleware = (
  allowed: AllowedUploads,
  limits?: multer.Options["limits"]
) => {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits,
    fileFilter: (_req, file, callback) => {
      const extension = extname(file.originalname ?? "").toLowerCase()
      const extensions = allowed[normalizeMimeType(file.mimetype)]

      if (!extensions || !extensions.includes(extension)) {
        return callback(notAllowed(file.originalname))
      }

      callback(null, true)
    },
  }).array("files")

  return (...[req, res, next]: Parameters<typeof upload>) =>
    upload(req, res, (error?: unknown) => {
      if (error instanceof multer.MulterError) {
        const message =
          error.code === "LIMIT_FILE_SIZE"
            ? `File exceeds the upload limit of ${limits?.fileSize} bytes`
            : error.message
        return next(new MedusaError(MedusaError.Types.INVALID_DATA, message))
      }

      next(error)
    })
}

const startsWith = (buffer: Buffer, signature: number[], offset = 0) =>
  signature.every((byte, index) => buffer[offset + index] === byte)

const ascii = (value: string) => [...value].map((char) => char.charCodeAt(0))

const MAGIC_NUMBERS: Record<string, (buffer: Buffer) => boolean> = {
  "application/pdf": (buffer) => startsWith(buffer, ascii("%PDF-")),
  "image/png": (buffer) =>
    startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  "image/jpeg": (buffer) => startsWith(buffer, [0xff, 0xd8, 0xff]),
  "image/gif": (buffer) =>
    startsWith(buffer, ascii("GIF87a")) || startsWith(buffer, ascii("GIF89a")),
  "image/webp": (buffer) =>
    startsWith(buffer, ascii("RIFF")) && startsWith(buffer, ascii("WEBP"), 8),
  "image/avif": (buffer) =>
    startsWith(buffer, ascii("ftyp"), 4) &&
    ["avif", "avis"].some((brand) => startsWith(buffer, ascii(brand), 8)),
  "image/heic": (buffer) =>
    startsWith(buffer, ascii("ftyp"), 4) &&
    ["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"].some(
      (brand) => startsWith(buffer, ascii(brand), 8)
    ),
}

const validateFileContents = (
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) => {
  const files = (req.files ?? []) as Express.Multer.File[]

  const invalid = files.find(
    (file) => !MAGIC_NUMBERS[normalizeMimeType(file.mimetype)]?.(file.buffer)
  )

  if (invalid) {
    return next(notAllowed(invalid.originalname))
  }

  next()
}

const requireUploadPermission = requireAnyPermission([
  { key: "products", right: "edit" },
  { key: "store", right: "edit" },
])

export const vendorUploadsMiddlewares: MiddlewareRoute[] = [
  {
    method: ["POST"],
    matcher: "/vendor/uploads",
    middlewares: [
      // Product media and the store logo/banner both upload through here.
      requireUploadPermission,
      createUploadMiddleware(ALLOWED_UPLOADS),
    ],
  },
  {
    method: ["POST"],
    matcher: "/vendor/uploads/documents",
    middlewares: [
      requireUploadPermission,
      createUploadMiddleware(ALLOWED_DOCUMENT_UPLOADS, {
        fileSize: DOCUMENT_MAX_FILE_SIZE,
      }),
      validateFileContents,
    ],
  },
]
