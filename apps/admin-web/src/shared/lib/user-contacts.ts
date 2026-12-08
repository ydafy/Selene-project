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

export function toContactLookup(query: {
  isError: boolean;
  data: readonly UserContact[] | undefined;
}): ContactLookup {
  const byId = new Map(query.data?.map((contact) => [contact.id, contact]));
  return (id) => {
    if (!id) return { status: 'missing' };
    if (query.isError) return { status: 'error' };
    if (!query.data) return { status: 'loading' };
    const contact = byId.get(id);
    return contact ? { status: 'ready', contact } : { status: 'missing' };
  };
}

/** The contact of an id that another read has to find first. */
export function contactThrough(
  idState: IdState,
  contactFor: ContactLookup,
): ContactState {
  return idState.status === 'ready' ? contactFor(idState.id) : idState;
}
