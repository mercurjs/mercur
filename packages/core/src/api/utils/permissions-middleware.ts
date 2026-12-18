import {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaResponse,
} from "@medusajs/framework"
import { ConfigModule } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import {
  IPermissionResolver,
  MISSING_PERMISSION_CODE,
  PERMISSIONS_MODULE,
  PermissionActor,
  PermissionMap,
  PermissionRequirement,
  PermissionRight,
  PermissionSurface,
} from "@mercurjs/types"

import {
  getPermissionCatalog,
  grantAll,
  registerPermissionRequirement,
  satisfiesRight,
  validatePermissions,
} from "../../permissions"

declare module "express" {
  interface Request {
    permissions?: PermissionMap
    permissions_enforced?: boolean
    required_permissions?: PermissionRequirement[]
  }
}

export function isPermissionsModuleEnabled(config: ConfigModule): boolean {
  const modules = config.modules as Record<string, unknown> | undefined
  const entry = modules?.[PERMISSIONS_MODULE]

  if (!entry) {
    return false
  }

  return !(typeof entry === "object" && "disable" in entry && entry.disable)
}

function getResolver(
  req: AuthenticatedMedusaRequest
): IPermissionResolver | undefined {
  const config = req.scope.resolve<ConfigModule>(
    ContainerRegistrationKeys.CONFIG_MODULE
  )

  if (!isPermissionsModuleEnabled(config)) {
    return undefined
  }

  return req.scope.resolve<IPermissionResolver>(PERMISSIONS_MODULE)
}

let catalogValidated = false

export function resolvePermissionsMiddleware(surface: PermissionSurface) {
  return async (
    req: AuthenticatedMedusaRequest,
    _res: MedusaResponse,
    next: MedusaNextFunction
  ) => {
    if (!catalogValidated) {
      validatePermissions()
      catalogValidated = true
    }
    const catalog = getPermissionCatalog()
    const resolver = getResolver(req)
    const actorId = req.auth_context?.actor_id

    if (!resolver || !actorId) {
      req.permissions = grantAll(catalog)
      req.permissions_enforced = false
      return next()
    }

    const actor: PermissionActor = {
      actor_type: req.auth_context.actor_type,
      actor_id: actorId,
      surface,
      seller_id: req.seller_context?.seller_id,
      seller_member_id: req.seller_context?.seller_member?.id,
    }

    try {
      req.permissions = await resolver.resolvePermissions(actor, catalog)
      req.permissions_enforced = true
      next()
    } catch (error) {
      next(error)
    }
  }
}

export const REQUIRED_PERMISSION = Symbol.for("mercur:required-permission")

function callSite(): string | undefined {
  const frame = new Error().stack
    ?.split("\n")
    .slice(1)
    .find((line) => !/permissions-middleware\.[cm]?[jt]s:/.test(line))

  if (!frame) {
    return undefined
  }

  return frame.match(/\((.+)\)\s*$/)?.[1] ?? frame.trim().replace(/^at\s+/, "")
}

export function requirePermission(key: string, right: PermissionRight) {
  registerPermissionRequirement({ key, right }, callSite())

  const middleware = (
    req: AuthenticatedMedusaRequest,
    res: MedusaResponse,
    next: MedusaNextFunction
  ) => {
    req.required_permissions ??= []
    req.required_permissions.push({ key, right })

    // Routes reached before the resolving middleware (public or pre-seller
    // routes) have nothing to enforce against.
    if (!req.permissions_enforced) {
      return next()
    }

    if (satisfiesRight(req.permissions?.[key], right)) {
      return next()
    }

    res.status(403).json({
      type: "not_allowed",
      code: MISSING_PERMISSION_CODE,
      message: `Missing required permission: ${key}:${right}`,
      permission: key,
      right,
    })
  }

  return Object.assign(middleware, {
    [REQUIRED_PERMISSION]: { key, right } as PermissionRequirement,
  })
}

/**
 * Passes when the actor holds any one of the requirements. For routes shared
 * by several domains, e.g. uploads used by both products and the store profile.
 */
export function requireAnyPermission(requirements: PermissionRequirement[]) {
  const source = callSite()
  for (const requirement of requirements) {
    registerPermissionRequirement(requirement, source)
  }

  const middleware = (
    req: AuthenticatedMedusaRequest,
    res: MedusaResponse,
    next: MedusaNextFunction
  ) => {
    req.required_permissions ??= []
    req.required_permissions.push(...requirements)

    if (!req.permissions_enforced) {
      return next()
    }

    if (
      requirements.some(({ key, right }) =>
        satisfiesRight(req.permissions?.[key], right)
      )
    ) {
      return next()
    }

    const [{ key, right }] = requirements

    res.status(403).json({
      type: "not_allowed",
      code: MISSING_PERMISSION_CODE,
      message: `Missing required permission: ${requirements
        .map((requirement) => `${requirement.key}:${requirement.right}`)
        .join(" or ")}`,
      permission: key,
      right,
    })
  }

  return Object.assign(middleware, {
    [REQUIRED_PERMISSION]: requirements[0],
  })
}

export const PERMISSIONS_FIELD = "permissions"

/**
 * `permissions` is a virtual field: pull it out of the query config before it
 * reaches `query.graph`, and report whether the client asked for it.
 */
export function takePermissionsField(req: AuthenticatedMedusaRequest): boolean {
  const fields = req.queryConfig?.fields ?? []
  const requested = fields.includes(PERMISSIONS_FIELD)

  if (requested) {
    req.queryConfig.fields = fields.filter((field) => field !== PERMISSIONS_FIELD)
  }

  return requested
}

export function attachPermissions<T extends object>(
  req: AuthenticatedMedusaRequest,
  entity: T,
  requested: boolean
): T & { permissions?: PermissionMap } {
  if (!requested || !req.permissions_enforced || !req.permissions) {
    return entity
  }
  return { ...entity, permissions: req.permissions }
}
