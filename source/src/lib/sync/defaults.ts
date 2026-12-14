/* Where LOAD syncs by default, so a new device has a way in without being set up.
 *
 * These two values are public by design and are the pair every client of the project
 * carries: the project URL and its publishable key. The publishable key is the only
 * key that may ever be here. It is not a secret, and it grants nothing on its own:
 * row level security is what decides who reads what, and it decides that from the
 * signed-in person's token, not from this key (supabase/migrations).
 *
 * It is a default, not a setting:
 *
 * - Nothing is written to storage to apply it. A device that has never been set up
 *   reads it and shows the way in; the moment a person sets a server of their own,
 *   their record is what is read and this is not consulted again.
 * - A device that already has its own record keeps it, byte for byte, and keeps its
 *   records. There is no migration here and nothing to migrate: the default is a
 *   fallback read, not a write.
 * - Using the app with no account stays exactly as it was. A default address is not
 *   a sign-in: without a session the app is local-only, its data stays on the device,
 *   and nothing is uploaded.
 */
import type { AuthEndpoint } from './auth';
import { DB_SUFFIX } from '../features';

/** The LOAD project. Public URL, publishable key. No other key belongs in a client. */
export const DEFAULT_ENDPOINT: AuthEndpoint | null = DB_SUFFIX ? null : {
    url: 'https://eisvsqrlouuejznakckk.supabase.co',
    anonKey: 'sb_publishable_9GiHUCah8As2W-PBKzbDiw_NSytENzl',
    env: 'prod',
};
