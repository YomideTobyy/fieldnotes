/**
 * The pages are made on the server, which can't see the browser's time zone.
 * So the browser writes it in this cookie (see components/device-time-zone.tsx).
 * It holds only a name like "Africa/Johannesburg", and is used for nothing else.
 */
export const DEVICE_TIME_ZONE_COOKIE = 'fieldnotes_tz';
