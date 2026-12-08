/**
 * Who the admin contacts from a queue card (#919): name and email of a buyer or
 * seller, read from `admin_user_directory_view` by id. A missing or failed
 * contact never hides the card; it only changes what the contact line says.
 */

export interface UserContact {
  id: string;
  name: string | null;
  email: string | null;
}

export type ContactState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'missing' }
  | { status: 'ready'; contact: UserContact };

/** The contact of one user id; `null` or `undefined` ids have no contact. */
export type ContactLookup = (id: string | null | undefined) => ContactState;

/** A user id found through another read (for example an order's buyer). */
export type IdState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; id: string | null };

/** Non-empty ids, without duplicates and sorted, so the query key is stable. */
export function uniqueIds(
  ids: readonly (string | null | undefined)[],
): string[] {
  return [...new Set(ids.filter((id): id is string => Boolean(id)))].sort();
}

/**
 * Loaded data wins over a later failed refetch, so a contact on screen never
 * flips to an error. While the list's ids change, the previous read is kept as
 * placeholder: its contacts stay, and an id it did not ask for shows loading.
 */
export function toContactLookup(query: {
  isError: boolean;
  data: readonly UserContact[] | undefined;
  isPlaceholderData?: boolean;
}): ContactLookup {
  const byId = new Map(query.data?.map((contact) => [contact.id, contact]));
  return (id) => {
    if (!id) return { status: 'missing' };
    const contact = byId.get(id);
    if (contact) return { status: 'ready', contact };
    if (query.data && !query.isPlaceholderData) return { status: 'missing' };
    if (query.isError) return { status: 'error' };
    return { status: 'loading' };
  };
}

/** The contact of an id that another read has to find first. */
export function contactThrough(
  idState: IdState,
  contactFor: ContactLookup,
): ContactState {
  return idState.status === 'ready' ? contactFor(idState.id) : idState;
}
