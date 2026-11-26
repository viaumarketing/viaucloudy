import type { AdminApi, BillingApi, CatalogApi, LibraryApi } from '@viaucloudy/api-client';

// Option types of api-client methods, derived from the exported API classes (the package index only exports
// the classes and the transport types).

export type BrowseOptions = NonNullable<Parameters<CatalogApi['browse']>[0]>;
export type AdminUserListOptions = NonNullable<Parameters<AdminApi['listUsers']>[0]>;
export type AdminTitleListOptions = NonNullable<Parameters<AdminApi['listTitles']>[0]>;
export type AdminAuditListOptions = NonNullable<Parameters<AdminApi['audit']>[0]>;
export type MediaFileListOptions = NonNullable<Parameters<LibraryApi['mediaFiles']>[0]>;
export type GrantSubscriptionInput = Parameters<BillingApi['adminGrantSubscription']>[1];
