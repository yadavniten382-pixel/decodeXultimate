# Data layer

Authenticated application data is served by Supabase and cached in the
browser's IndexedDB database (`len-den-local`, schema version 5). Supabase
authentication sessions persist in browser local storage so an existing
account can be restored when the installed app is reopened offline. The typed
services under `src/services/` own database access; UI components should use
those services rather than access Supabase or IndexedDB directly.

Local records and the synchronization queue are isolated by authenticated user
and carry `sync_status`, `local_id`, `server_id`, retry, conflict, timestamp,
and deletion metadata. Supported offline changes are synchronized when online
or through the Sync Now control. Affected views use the local snapshot while
changes are pending. Demo records remain separate and are never queued or
uploaded. The service worker caches the app shell and static assets only; it
does not cache Supabase authentication responses.

IndexedDB is not encrypted until a local PIN is enabled in Settings. When
enabled, record payloads use AES-GCM with a key derived from the PIN using
PBKDF2; the PIN itself is never stored, and the key is held only in memory
while unlocked. IDs, account ownership, sync status, and update timestamps
remain available to IndexedDB indexes. Anyone with access to this browser
profile may inspect those metadata fields. Do not store passwords, access
tokens, or Supabase secrets in the local database.

If the PIN is forgotten, resetting it requires a live Supabase connection and
permanently deletes this device's local copy, including unsynchronized
changes, before signing out. The account data can then be downloaded again
from Supabase after signing in. Local session persistence supports offline
account restoration but does not prove that a session is still valid on
Supabase; refresh-token errors are resolved when the server can be reached.

Clearly labeled sample data remains separate under `src/data/demo.ts` and is
not persisted in the authenticated user's local database.
