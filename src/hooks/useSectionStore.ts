import { useMemo } from 'react';
import { useAuth } from '../context/AppContext';
import type { SearchContext, SectionStore } from '../services/savedSections';

/** With an account the sections follow the user to every device; otherwise they stay on this one. */
export function useSectionStore(): { store: SectionStore; search: SearchContext } {
  const { isSupabaseMode, authUser, credentials } = useAuth();
  const withAccount = Boolean(isSupabaseMode && authUser && !credentials?.isDemo);
  return useMemo(
    () => ({
      store: withAccount && authUser ? { kind: 'account', userId: authUser.id } : { kind: 'device' },
      search: { credentials, withAccount, userId: withAccount ? authUser?.id : undefined },
    }),
    [withAccount, authUser, credentials]
  );
}
