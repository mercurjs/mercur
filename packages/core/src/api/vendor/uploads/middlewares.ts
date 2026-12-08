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
const DOCUMENT_MAX_FILES = 10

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

const readAt = (buffer: Buffer, offset: number, length: number) =>
  buffer.toString("latin1", offset, offset + length)

const FTYP_MAX_SIZE = 256

const isIsoMedia = (buffer: Buffer, brands: readonly string[]) => {
  if (readAt(buffer, 4, 4) !== "ftyp") {
    return false
  }

  if (brands.includes(readAt(buffer, 8, 4))) {
    return true
  }

  // Encoders often write mif1/miaf as the major brand and list avif/heic only
  // among the compatible brands that follow the minor version.
  const boxEnd = Math.min(
    buffer.readUInt32BE(0) || FTYP_MAX_SIZE,
    buffer.length,
    FTYP_MAX_SIZE
  )
  for (let offset = 16; offset + 4 <= boxEnd; offset += 4) {
    if (brands.includes(readAt(buffer, offset, 4))) {
      return true
    }
  }

  return false
}

const MAGIC_NUMBERS: Record<string, (buffer: Buffer) => boolean> = {
  "application/pdf": (buffer) => readAt(buffer, 0, 5) === "%PDF-",
  "image/png": (buffer) => readAt(buffer, 0, 8) === "\x89PNG\r\n\x1a\n",
  "image/jpeg": (buffer) => readAt(buffer, 0, 3) === "\xff\xd8\xff",
  "image/gif": (buffer) => ["GIF87a", "GIF89a"].includes(readAt(buffer, 0, 6)),
  "image/webp": (buffer) =>
    readAt(buffer, 0, 4) === "RIFF" && readAt(buffer, 8, 4) === "WEBP",
  "image/avif": (buffer) => isIsoMedia(buffer, ["avif", "avis"]),
  "image/heic": (buffer) =>
    isIsoMedia(buffer, [
      "heic",
      "heix",
      "heim",
      "heis",
      "hevc",
      "hevx",
      "mif1",
      "msf1",
    ]),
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
        files: DOCUMENT_MAX_FILES,
      }),
      validateFileContents,
    ],
  },
]
