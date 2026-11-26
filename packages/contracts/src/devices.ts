import { z } from 'zod';
import { Id, IsoDateTime } from './common';
import { Platform } from './enums';

/** Contracts for the `devices` domain. Owned by apps/server/src/modules/devices. See docs/API.md. */

/** A signed-in client installation as shown in "Manage devices". */
export const Device = z.object({
  id: Id,
  name: z.string(),
  platform: Platform,
  appVersion: z.string().nullable(),
  lastSeenAt: IsoDateTime,
  lastIp: z.string().nullable(),
  /** True for the device that made the request. */
  current: z.boolean(),
  createdAt: IsoDateTime,
});
export type Device = z.infer<typeof Device>;

/** GET /devices */
export const DeviceList = z.array(Device);
export type DeviceList = z.infer<typeof DeviceList>;

export const DeviceParams = z.object({ id: Id });
export type DeviceParams = z.infer<typeof DeviceParams>;
