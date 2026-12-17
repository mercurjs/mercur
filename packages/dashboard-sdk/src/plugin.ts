import type * as Vite from "vite";
import path from "path";
import fs from "fs";
import { createRequire } from "module";
import type { Node } from "@babel/types";
import { isStringLiteral, parse, traverse } from "./babel";
import { getFileExports } from "./utils";
import {
    DEFAULT_IMAGE_FORMATS,
    LAYOUT_PREFERENCES_FILE,
    NAVIGATION_FILE,
    RESOLVED_ROUTES_MODULE,
    RESOLVED_MENU_ITEMS_MODULE,
    RESOLVED_WIDGETS_MODULE,
    RESOLVED_NAVIGATION_MODULE,
    RESOLVED_CUSTOM_FIELDS_MODULE,
    RESOLVED_LAYOUTS_MODULE,
    RESOLVED_PREFERENCES_MODULE,
    RESOLVED_I18N_MODULE,
    VIRTUAL_MODULES,
} from "./constants";
import {
    isVirtualModule,
    resolveVirtualModule,
    loadVirtualModule,
} from "./virtual-modules";
import type { MercurConfig, BuiltMercurConfig } from "./types";

function isRouteFile(file: string): boolean {
    const basename = path.basename(file, path.extname(file));
    return basename === "page";
}

function isWidgetFile(file: string): boolean {
    return normalizeSep(file).includes("/src/widgets/");
}

function isNavigationFile(file: string): boolean {
    const basename = path.basename(file, path.extname(file));
    return basename === NAVIGATION_FILE;
}

function isPreferencesFile(file: string): boolean {
    const basename = path.basename(file, path.extname(file));
    return basename === LAYOUT_PREFERENCES_FILE;
}

function isCustomFieldFile(file: string): boolean {
    return normalizeSep(file).includes("/src/custom-fields/");
}

function isLayoutFile(file: string): boolean {
    return normalizeSep(file).includes("/layouts/");
}

function isI18nFile(file: string): boolean {
    return normalizeSep(file).includes("/i18n/");
}

// Every virtual module reads every layer, so a change in one kind of file
// invalidates them all; the cost is one re-crawl per edit.
const LAYERED_MODULES = [
    RESOLVED_ROUTES_MODULE,
    RESOLVED_MENU_ITEMS_MODULE,
    RESOLVED_WIDGETS_MODULE,
    RESOLVED_NAVIGATION_MODULE,
    RESOLVED_CUSTOM_FIELDS_MODULE,
    RESOLVED_LAYOUTS_MODULE,
    RESOLVED_PREFERENCES_MODULE,
    RESOLVED_I18N_MODULE,
];

function isExtensionFile(file: string): boolean {
    return (
        isRouteFile(file) ||
        isWidgetFile(file) ||
        isNavigationFile(file) ||
        isPreferencesFile(file) ||
        isCustomFieldFile(file) ||
        isLayoutFile(file) ||
        isI18nFile(file)
    );
}

function normalizeSep(file: string): string {
    return file.replace(/\\/g, "/");
}

const UI_MODULE_KEYS = ["admin_ui", "vendor_ui"];

// Plugins Medusa's `defineConfig` loads by default whose admin extensions are
// written for Medusa's own dashboard: they read its build-time globals
// (`__AUTH_TYPE__`, `__JWT_TOKEN_STORAGE_KEY__`) and its `PermissionsProvider`
// (`usePermissions` from `@medusajs/dashboard/hooks`), neither of which a Mercur
// panel provides. `@medusajs/cloud` renders topbar and settings-sidebar widgets,
// so including it breaks every page of the panel.
const MEDUSA_DASHBOARD_ONLY_PLUGINS = new Set([
    "@medusajs/draft-order",
    "@medusajs/cloud",
]);

// `@medusajs/dashboard` declares `virtual:medusa/*` imports that are resolved
// upstream by `@medusajs/admin-vite-plugin`. Mercur replaces those modules at
// bundle time, so the runtime never actually loads them — but esbuild's
// dependency scanner still walks `@medusajs/dashboard/dist/app.mjs` and fails
// on the unresolved specifiers. Stubbing them keeps the scan happy.
const MEDUSA_VIRTUAL_MODULES = [
    "virtual:medusa/displays",
    "virtual:medusa/forms",
    "virtual:medusa/i18n",
    "virtual:medusa/layouts",
    "virtual:medusa/cell-renderers",
    "virtual:medusa/menu-items",
    "virtual:medusa/routes",
    "virtual:medusa/widgets",
    "virtual:medusa/links",
    "virtual:medusa/search-entities",
];

function isMedusaVirtualModule(id: string): boolean {
    return MEDUSA_VIRTUAL_MODULES.includes(id);
}

function packageName(specifier: string): string {
    const parts = specifier.split("/");
    return specifier.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
}

// Walks node_modules the way Node does, without going through `exports`:
// packages such as `@mercurjs/dashboard-shared` only export an `import`
// condition, so `require.resolve` rejects them even though Vite resolves them.
function findPackageDir(specifier: string, fromDir: string): string | null {
    const name = packageName(specifier);
    let dir = fromDir;
    while (true) {
        const candidate = path.join(dir, "node_modules", name, "package.json");
        if (fs.existsSync(candidate)) return fs.realpathSync(path.dirname(candidate));
        if (dir === path.dirname(dir)) return null;
        dir = path.dirname(dir);
    }
}

type ExportsTarget = string | null | ExportsTarget[] | { [key: string]: ExportsTarget };

const EXPORT_CONDITIONS = ["browser", "import", "module", "development", "default"];

function hasImportTarget(target: ExportsTarget | undefined): boolean {
    if (typeof target === "string") return true;
    if (!target) return false;
    if (Array.isArray(target)) return target.some(hasImportTarget);
    return EXPORT_CONDITIONS.some((condition) => hasImportTarget(target[condition]));
}

function findExportsTarget(
    exportsField: ExportsTarget,
    subpath: string,
): ExportsTarget | undefined {
    const isSubpathMap =
        typeof exportsField === "object" &&
        exportsField !== null &&
        !Array.isArray(exportsField) &&
        Object.keys(exportsField).some((key) => key.startsWith("."));

    if (!isSubpathMap) return subpath === "." ? exportsField : undefined;

    const map = exportsField as { [key: string]: ExportsTarget };
    if (subpath in map) return map[subpath];

    for (const [key, target] of Object.entries(map)) {
        const star = key.indexOf("*");
        if (star === -1) continue;
        const prefix = key.slice(0, star);
        const suffix = key.slice(star + 1);
        if (
            subpath.length > key.length - 1 &&
            subpath.startsWith(prefix) &&
            subpath.endsWith(suffix)
        ) {
            return target;
        }
    }
    return undefined;
}

function isFile(file: string): boolean {
    try {
        return fs.statSync(file).isFile();
    } catch {
        return false;
    }
}

function hasLegacySubpath(pkgDir: string, subpath: string): boolean {
    const base = path.join(pkgDir, subpath);
    return ["", ".js", ".mjs", ".cjs", ".json", "/index.js", "/index.mjs"].some((ext) =>
        isFile(base + ext),
    ) || isFile(path.join(base, "package.json"));
}

function isExportedFrom(pkgDir: string, specifier: string): boolean {
    const name = packageName(specifier);
    const subpath = specifier === name ? "." : `.${specifier.slice(name.length)}`;

    let exportsField: ExportsTarget | undefined;
    try {
        exportsField = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf-8")).exports;
    } catch {
        return false;
    }

    if (exportsField === undefined) {
        return subpath === "." || hasLegacySubpath(pkgDir, subpath);
    }
    return hasImportTarget(findExportsTarget(exportsField, subpath));
}

function isResolvableFrom(specifier: string, fromDir: string): boolean {
    try {
        createRequire(path.join(fromDir, "noop.js")).resolve(specifier);
        return true;
    } catch {
        const pkgDir = findPackageDir(specifier, fromDir);
        return pkgDir !== null && isExportedFrom(pkgDir, specifier);
    }
}

// Only force-prebundle deps that actually resolve from the app. Consuming apps
// (e.g. templates) may not declare optional deps like `i18next` or
// `@medusajs/dashboard` directly, and Vite warns for every unresolved entry in
// `optimizeDeps.include`.
function filterResolvableDeps(specifiers: string[], fromDir: string): string[] {
    return specifiers.filter((specifier) => isResolvableFrom(specifier, fromDir));
}

function readImportSpecifiers(file: string): string[] {
    let ast: ReturnType<typeof parse>;
    try {
        ast = parse(fs.readFileSync(file, "utf-8"), { sourceType: "module", plugins: ["jsx"] });
    } catch {
        return [];
    }

    const specifiers: string[] = [];
    const addSource = (source: Node | null | undefined) => {
        if (source && isStringLiteral(source)) specifiers.push(source.value);
    };

    traverse(ast, {
        ImportDeclaration: (p) => addSource(p.node.source),
        ExportNamedDeclaration: (p) => addSource(p.node.source),
        ExportAllDeclaration: (p) => addSource(p.node.source),
        ImportExpression: (p) => addSource(p.node.source),
        CallExpression: (p) => {
            if (p.node.callee.type === "Import") addSource(p.node.arguments[0]);
        },
    });

    return specifiers;
}

function collectBareImports(entryFile: string): string[] {
    const bare = new Set<string>();
    const visited = new Set<string>();
    const queue = [entryFile];

    while (queue.length) {
        const file = queue.pop()!;
        if (visited.has(file) || !isFile(file)) continue;
        visited.add(file);

        for (const specifier of readImportSpecifiers(file)) {
            if (specifier.startsWith(".")) {
                queue.push(path.resolve(path.dirname(file), specifier));
            } else if (!specifier.startsWith("/") && !specifier.includes(":")) {
                bare.add(specifier);
            }
        }
    }

    return [...bare];
}

type ExtensionDeps = {
    optimizeDeps: string[];
    aliases: Map<string, string>;
};

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Vite only pre-bundles bare imports whose importer sits outside node_modules,
// so a prebuilt plugin entry loaded from node_modules would ship its imports
// (and their CommonJS dependencies) to the browser untransformed. Prefer the
// app's copy so singletons stay shared with the panel; otherwise point Vite at
// the plugin's own copy with the nested `plugin > dep` syntax. When the plugin
// is only installed next to the Medusa config (e.g. `packages/api` beside
// `apps/admin`), the nested syntax can't reach it from the app root, so alias
// the dependency to the plugin's copy: Vite's pre-alias step pre-bundles an
// aliased bare import whatever its importer.
function resolveExtensionDeps(
    extFile: string,
    pluginName: string | null,
    pluginRoot: string,
    root: string,
): ExtensionDeps {
    const pluginReachable =
        pluginName !== null && findPackageDir(pluginName, root) === pluginRoot;

    const optimizeDeps: string[] = [];
    const aliases = new Map<string, string>();

    for (const specifier of collectBareImports(extFile)) {
        if (isResolvableFrom(specifier, root)) {
            optimizeDeps.push(specifier);
            continue;
        }
        if (!isResolvableFrom(specifier, pluginRoot)) continue;

        if (pluginReachable) {
            optimizeDeps.push(`${pluginName} > ${specifier}`);
            continue;
        }

        const pkgDir = findPackageDir(specifier, pluginRoot);
        if (!pkgDir) continue;
        aliases.set(packageName(specifier), pkgDir);
        optimizeDeps.push(specifier);
    }

    return { optimizeDeps, aliases };
}

function resolveMedusaVirtualModule(id: string): string {
    return "\0" + id;
}

function isResolvedMedusaVirtualModule(id: string): boolean {
    return id.startsWith("\0virtual:medusa/");
}

function findNodeModulesRoot(configDir: string): string {
    // Walk up from configDir to find the nearest node_modules
    let dir = configDir;
    while (dir !== path.dirname(dir)) {
        const candidate = path.join(dir, "node_modules");
        if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
            return candidate;
        }
        dir = path.dirname(dir);
    }
    return path.join(configDir, "node_modules");
}

function resolvePluginRoot(
    resolve: string,
    configDir: string,
    nodeModulesRoot: string,
): string | null {
    if (resolve.startsWith(".")) {
        try {
            const resolved = path.resolve(configDir, resolve);
            return fs.existsSync(resolved) ? fs.realpathSync(resolved) : null;
        } catch {
            return null;
        }
    }

    // Ask Node how it would resolve the specifier rather than guessing a single
    // directory. `findNodeModulesRoot` returns the *nearest* node_modules, which
    // in a monorepo is the app's own — holding only that app's dependencies —
    // while workspace symlinks live at the repo root. Node walks every level.
    const require = createRequire(path.join(configDir, "noop.js"));

    try {
        return fs.realpathSync(
            path.dirname(require.resolve(`${resolve}/package.json`)),
        );
    } catch {
        // `exports` may not expose package.json; fall back to the entry point
        // and walk up to the directory that owns it.
    }

    try {
        let dir = path.dirname(require.resolve(resolve));
        while (dir !== path.dirname(dir)) {
            if (fs.existsSync(path.join(dir, "package.json"))) {
                return fs.realpathSync(dir);
            }
            dir = path.dirname(dir);
        }
    } catch {
        // Not resolvable from the app — fall through to the directory probe.
    }

    try {
        const packagePath = path.join(nodeModulesRoot, resolve);
        return fs.existsSync(packagePath) ? fs.realpathSync(packagePath) : null;
    } catch {
        return null;
    }
}

function resolvePluginExtensions(
    plugins: Array<string | { resolve?: unknown } | null | undefined>,
    configDir: string,
    appType: "admin" | "vendor",
    root: string,
): { extensions: string[]; optimizeDeps: string[]; aliases: Map<string, string> } {
    const nodeModulesRoot = findNodeModulesRoot(configDir);
    const extensions: string[] = [];
    const optimizeDeps: string[] = [];
    const aliases = new Map<string, string>();

    for (const plugin of plugins) {
        const resolve = typeof plugin === "string" ? plugin : plugin?.resolve;

        if (!resolve || typeof resolve !== "string") continue;

        const pluginRoot = resolvePluginRoot(resolve, configDir, nodeModulesRoot);
        if (!pluginRoot) {
            // Silently skipping leaves the dashboard missing whatever the plugin
            // contributes, with a build that still looks clean.
            console.warn(
                `[@mercurjs/dashboard-sdk] Could not resolve plugin "${resolve}" from ${configDir}. ` +
                    `Its ${appType} extensions will be missing from the build.`,
            );
            continue;
        }

        const extFile = path.join(
            pluginRoot,
            ".medusa/server/src",
            appType,
            "index.mjs",
        );
        if (fs.existsSync(extFile)) {
            extensions.push(extFile);
            const deps = resolveExtensionDeps(
                extFile,
                resolve.startsWith(".") ? null : resolve,
                pluginRoot,
                root,
            );
            optimizeDeps.push(...deps.optimizeDeps);
            for (const [name, dir] of deps.aliases) {
                if (!aliases.has(name)) aliases.set(name, dir);
            }
        }
    }

    return { extensions, optimizeDeps, aliases };
}

function trimTrailingSlashes(value: string): string {
    let end = value.length;

    while (end > 0 && value.charCodeAt(end - 1) === 47) {
        end -= 1;
    }

    return end === value.length ? value : value.slice(0, end);
}

const isTruthy = (value: string | undefined) =>
    value !== undefined && ["1", "true", "yes"].includes(value.toLowerCase());

async function loadMedusaConfig(
    medusaConfigPath: string,
    root: string,
    options: {
        isDevelopment: boolean;
        vendorUrl?: string;
    },
): Promise<{
    base?: string;
    pluginExtensions: string[];
    pluginOptimizeDeps: string[];
    pluginAliases: Map<string, string>;
    projectDir?: string;
    vendorAppUrl?: string;
    telemetryEnabled: boolean;
}> {
    const configDir = path.dirname(medusaConfigPath);

    try {
        // Medusa configs assume they execute from their own directory — `medusa` itself
        // runs them that way (loadEnv(process.cwd()), cwd-relative module resolution).
        // We load the config from a panel's directory, so emulate Medusa's cwd for the
        // duration of the import.
        const previousCwd = process.cwd();
        let mod: Awaited<ReturnType<typeof getFileExports>>;
        process.chdir(configDir);
        try {
            mod = await getFileExports(medusaConfigPath);
        } finally {
            process.chdir(previousCwd);
        }
        const medusaConfig = mod.default ?? mod;

        const modules = medusaConfig?.modules ?? {};

        let base: string | undefined;
        let appType: "admin" | "vendor" = "admin";
        let vendorAppUrl: string | undefined;

        const vendorModule = modules.vendor_ui;
        const vendorPath = vendorModule?.options?.path ?? "/seller";

        if (options.vendorUrl) {
            vendorAppUrl = trimTrailingSlashes(options.vendorUrl);
        } else if (options.isDevelopment) {
            const vendorHost =
                vendorModule?.options?.viteDevServerHost ?? "localhost";
            const vendorPort =
                vendorModule?.options?.viteDevServerPort ?? 7001;

            vendorAppUrl = `http://${vendorHost}:${vendorPort}${vendorPath}`;
        } else {
            vendorAppUrl = vendorPath;
        }

        for (const key of UI_MODULE_KEYS) {
            const value = modules[key];
            if (!value || typeof value !== "object" || !value.options?.appDir)
                continue;

            const appDir = path.resolve(configDir, value.options.appDir);

            if (appDir === root) {
                base = value.options.path;
                appType = key === "vendor_ui" ? "vendor" : "admin";
                break;
            }
        }

        const plugins =
            medusaConfig?.plugins?.filter(
                (plugin: { resolve: string }) =>
                    !MEDUSA_DASHBOARD_ONLY_PLUGINS.has(plugin.resolve),
            ) ?? [];
        const {
            extensions: pluginExtensions,
            optimizeDeps: pluginOptimizeDeps,
            aliases: pluginAliases,
        } = resolvePluginExtensions(plugins, configDir, appType, root);

        // The Medusa project's own panel extensions live beside its backend code,
        // as `src/admin` does for Medusa's admin.
        const projectCandidate = path.join(configDir, "src", appType);
        const projectDir =
            fs.existsSync(projectCandidate) && fs.realpathSync(projectCandidate) !== root
                ? projectCandidate
                : undefined;

        const telemetryEnabled =
            medusaConfig?.projectConfig?.mercur?.telemetry !== false;

        return {
            base,
            pluginExtensions,
            pluginOptimizeDeps,
            pluginAliases,
            projectDir,
            vendorAppUrl,
            telemetryEnabled,
        };
    } catch (error) {
        // Don't fail the build — but never fail silently either: without the Medusa config
        // the panel is built with base "/" and no plugin extensions, and a panel served
        // under a sub-path (e.g. /dashboard) would then request assets that 404.
        console.warn(
            `[@mercurjs/dashboard-sdk] Could not load the Medusa config from "${medusaConfigPath}": ` +
                `${error instanceof Error ? error.message : String(error)}. ` +
                `Building with base "/" and no plugin extensions — if this panel is served ` +
                `under a sub-path (e.g. /dashboard), its assets will not resolve.`,
        );
        return {
            pluginExtensions: [],
            pluginOptimizeDeps: [],
            pluginAliases: new Map(),
            telemetryEnabled: true,
        };
    }
}

export function mercurDashboardPlugin(pluginConfig: MercurConfig): Vite.Plugin {
    let root: string;
    let config: BuiltMercurConfig;

    return {
        name: "@mercurjs/dashboard-sdk",
        async config(viteConfig) {
            root = viteConfig.root || process.cwd();
            const isDevelopment =
                (viteConfig.mode || process.env.NODE_ENV || "development") !==
                "production";

            const medusaConfigPath = path.resolve(
                root,
                pluginConfig.medusaConfigPath,
            );
            const {
                base,
                pluginExtensions,
                pluginOptimizeDeps,
                pluginAliases,
                projectDir,
                vendorAppUrl,
                telemetryEnabled,
            } = await loadMedusaConfig(
                medusaConfigPath,
                root,
                {
                    isDevelopment,
                    vendorUrl: pluginConfig.vendorUrl,
                },
            );

            const srcDir = path.join(root, "src");
            const backendUrl = pluginConfig.backendUrl ?? "http://localhost:9000";
            const imageLimit = pluginConfig.imageLimit ?? 2 * 1024 * 1024;
            const envTelemetryDisabled =
                isTruthy(process.env.MERCUR_DISABLE_TELEMETRY) ||
                isTruthy(process.env.DO_NOT_TRACK);
            const topbar = {
                feedback:
                    pluginConfig.topbar?.feedback ??
                    (telemetryEnabled && !envTelemetryDisabled),
                version: pluginConfig.topbar?.version ?? true,
            };

            config = {
                ...pluginConfig,
                backendUrl,
                base,
                root,
                srcDir,
                projectDir,
                pluginExtensions,
                imageLimit,
                imageFormats: pluginConfig.imageFormats ?? DEFAULT_IMAGE_FORMATS,
                topbar,
            };

            return {
                base: config.base,
                define: {
                    __BACKEND_URL__: JSON.stringify(config.backendUrl),
                    __BASE__: JSON.stringify(config.base || "/"),
                    __VENDOR_URL__: JSON.stringify(vendorAppUrl || ""),
                    __AUTH_TYPE__: JSON.stringify(process.env.ADMIN_AUTH_TYPE || "session"),
                    __JWT_TOKEN_STORAGE_KEY__: JSON.stringify(
                        process.env.ADMIN_JWT_TOKEN_STORAGE_KEY || "",
                    ),
                },
                resolve: {
                    dedupe: ["i18next", "react-i18next", "react", "react-dom"],
                    alias: [...pluginAliases].map(([name, dir]) => ({
                        find: new RegExp(`^${escapeRegExp(name)}(?=/|$)`),
                        replacement: dir,
                    })),
                },
                optimizeDeps: {
                    exclude: [...VIRTUAL_MODULES, ...MEDUSA_VIRTUAL_MODULES],
                    include: [
                        ...new Set([
                            ...filterResolvableDeps(
                                [
                                    "react",
                                    "react/jsx-runtime",
                                    "react-dom/client",
                                    "react-router-dom",
                                    "react-i18next",
                                    "i18next",
                                    "@medusajs/ui",
                                    "@medusajs/icons",
                                    "@medusajs/dashboard",
                                    "@mercurjs/client",
                                    "@mercurjs/dashboard-shared",
                                    "@mercurjs/dashboard-sdk",
                                    "@tanstack/react-query",
                                    "@tanstack/react-table",
                                    "react-hook-form",
                                ],
                                root,
                            ),
                            ...pluginOptimizeDeps,
                        ]),
                    ],
                },
            };
        },
        configResolved(resolvedConfig) {
            root = resolvedConfig.root;
        },
        resolveId(id) {
            if (isVirtualModule(id)) {
                return resolveVirtualModule(id);
            }
            if (isMedusaVirtualModule(id)) {
                return resolveMedusaVirtualModule(id);
            }
            return null;
        },
        load(id) {
            if (isResolvedMedusaVirtualModule(id)) {
                return "export default {}";
            }
            return loadVirtualModule({ id, mercurConfig: config });
        },
        configureServer(server) {
            const invalidate = (moduleId: string, reload: boolean) => {
                const mod = server.moduleGraph.getModuleById(moduleId);
                if (mod) {
                    server.moduleGraph.invalidateModule(mod);
                    if (reload) server.ws.send({ type: "full-reload" });
                }
            };

            const handleChange = (file: string) => {
                if (!isExtensionFile(file)) return;
                for (const moduleId of LAYERED_MODULES) invalidate(moduleId, false);
                server.ws.send({ type: "full-reload" });
            };

            server.watcher.on("add", handleChange);
            server.watcher.on("unlink", handleChange);
        },
        handleHotUpdate({ file, server }) {
            const invalidate = (moduleId: string) => {
                const mod = server.moduleGraph.getModuleById(moduleId);
                if (mod) server.moduleGraph.invalidateModule(mod);
            };

            if (!isExtensionFile(file)) return;
            for (const moduleId of LAYERED_MODULES) invalidate(moduleId);
        },
    };
}
