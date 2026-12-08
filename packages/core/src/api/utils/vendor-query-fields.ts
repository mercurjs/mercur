import {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
  validateAndTransformQuery,
} from "@medusajs/framework"
import { stringToSelectRelationObject } from "@medusajs/framework/utils"

type QueryConfig = Parameters<typeof validateAndTransformQuery>[1]
type QuerySchema = Parameters<typeof validateAndTransformQuery>[0]

/**
 * A vendor query config lists the relation chains a `fields` query may reach
 * from the route's root entity. The relations in `defaults` are allowed as
 * well. Anything else is stripped, because most entities a seller can see
 * (sales channels, products, variants, customers, ...) are shared with other
 * sellers and a free traversal from them lands in other sellers' data.
 */
export type VendorQueryConfig = QueryConfig & {
  allowedRelations?: string[]
}

const CUSTOM_FIELDS_RELATION = "custom_fields"

const isStarField = (field: string) =>
  field.startsWith("*") || field.endsWith(".*")

const stripStar = (field: string) => field.replace(/(^\*|\.\*$)/, "")

const parentPath = (path: string) => {
  const index = path.lastIndexOf(".")
  return index === -1 ? "" : path.slice(0, index)
}

const addWithAncestors = (relations: Set<string>, path: string) => {
  const segments = path.split(".")
  for (let i = 1; i <= segments.length; i++) {
    relations.add(segments.slice(0, i).join("."))
  }
}

export const buildVendorRelationAllowList = (
  defaults: string[] = [],
  allowedRelations: string[] = []
) => {
  const relations = new Set<string>()

  for (const field of defaults) {
    const path = isStarField(field) ? stripStar(field) : parentPath(field)
    if (path) {
      addWithAncestors(relations, path)
    }
  }

  for (const relation of allowedRelations) {
    addWithAncestors(relations, relation)
  }

  return relations
}

const isRelationAllowed = (path: string, relations: Set<string>) => {
  if (path === "" || relations.has(path)) {
    return true
  }

  const parent = parentPath(path)
  return (
    path.slice(parent ? parent.length + 1 : 0) === CUSTOM_FIELDS_RELATION &&
    (parent === "" || relations.has(parent))
  )
}

// Runs on the fields Medusa already resolved, so modifiers such as `+ x` or
// `+\tx` are normalised the same way the query will read them.
export const isVendorFieldAllowed = (field: string, relations: Set<string>) =>
  isRelationAllowed(
    isStarField(field) ? stripStar(field) : parentPath(field),
    relations
  )

const restrictResolvedFields = (req: MedusaRequest, relations: Set<string>) => {
  const fields = req.queryConfig?.fields
  if (!fields?.length) {
    return
  }

  const kept = fields.filter((field) => isVendorFieldAllowed(field, relations))
  if (kept.length === fields.length) {
    return
  }

  req.queryConfig.fields = kept

  const { select, relations: selectRelations } = stringToSelectRelationObject(
    kept.filter((field) => !isStarField(field))
  )
  const allRelations = [
    ...new Set([
      ...selectRelations,
      ...kept.filter(isStarField).map(stripStar),
    ]),
  ].filter(Boolean)

  if (req.listConfig) {
    req.listConfig.select = select.length ? select : undefined
    req.listConfig.relations = allRelations
  }
  if (req.retrieveConfig) {
    req.retrieveConfig.select = select.length ? select : undefined
    req.retrieveConfig.relations = allRelations
  }
}

export const validateAndTransformVendorQuery = (
  schema: QuerySchema,
  { allowedRelations, ...queryConfig }: VendorQueryConfig
) => {
  const relations = buildVendorRelationAllowList(
    queryConfig.defaults as string[] | undefined,
    allowedRelations
  )
  const validate = validateAndTransformQuery(schema, queryConfig)

  return (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) =>
    validate(req, res, (error?: unknown) => {
      if (error) {
        return next(error)
      }
      restrictResolvedFields(req, relations)
      next()
    })
}
