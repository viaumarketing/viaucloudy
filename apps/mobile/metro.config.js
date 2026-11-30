// Metro for the pnpm monorepo (node-linker=hoisted): watch the workspace so the TypeScript sources of
// @viaucloudy/* packages are bundled, resolve from the root node_modules (one React / React Native copy, shared
// with apps/tv), and map `@brand` to the brand chosen with APP_BRAND (white-label builds, see docs/APPS.md).
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const brandId = (process.env.APP_BRAND || 'viaucloudy').trim() || 'viaucloudy';
const brandEntry = path.join(projectRoot, 'brands', brandId, 'index.ts');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [...new Set([...(config.watchFolders ?? []), workspaceRoot])];
config.resolver.nodeModulesPaths = [
  path.join(projectRoot, 'node_modules'),
  path.join(workspaceRoot, 'node_modules'),
];

// Other apps of the monorepo (and build output) are never part of this bundle: keep Metro from crawling them.
const escape = (p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const blocked = [
  new RegExp(`^${escape(path.join(workspaceRoot, 'apps'))}[\\\\/](?!mobile[\\\\/]).*`),
  new RegExp(`^${escape(projectRoot)}[\\\\/](dist-[^\\\\/]+|\\.expo|ios|android)[\\\\/].*`),
];
const existing = config.resolver.blockList;
config.resolver.blockList = [
  ...(Array.isArray(existing) ? existing : existing ? [existing] : []),
  ...blocked,
];

const upstreamResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@brand') return { type: 'sourceFile', filePath: brandEntry };
  return (upstreamResolve ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
