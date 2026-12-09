import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { supabase } from '@/shared/lib/supabase';
import {
  toContactLookup,
  uniqueIds,
  type ContactLookup,
  type UserContact,
} from '@/shared/lib/user-contacts';

/**
 * Names and emails of the users a queue list has to contact, in one read per list.
 * `admin_user_directory_view` is security_invoker: an admin reads every email
 * through the `profiles_private` admin policy, any other user only their own.
 */
export function useUserContacts(
  ids: readonly (string | null | undefined)[],
): ContactLookup {
  const unique = uniqueIds(ids);
  const query = useQuery({
    queryKey: ['user-contacts', unique],
    enabled: unique.length > 0,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<UserContact[]> => {
      const { data, error } = await supabase
        .from('admin_user_directory_view')
        .select('id, username, email')
        .in('id', unique);
      if (error) throw error;
      return data.map((row) => ({
        id: row.id,
        name: row.username,
        email: row.email,
      }));
    },
  });
  return toContactLookup(query);
}
