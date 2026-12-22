// SPDX-License-Identifier: Apache-2.0
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, failureCode, queryClient, request } from '../../api/client';

const KEY = ['session'];

/** The app is complete without an account; `data` stays undefined with no server. */
export const useSession = () =>
  useQuery({ queryKey: KEY, queryFn: () => request(api.GET('/auth/session')), staleTime: 60_000 });

export const useAccount = () => useSession().data?.account ?? null;

/** Everything fetched for the previous person is dropped. */
export async function sessionChanged() {
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== KEY[0] });
  await queryClient.invalidateQueries({ queryKey: KEY });
}

/** Text for a failed request. Unknown codes get a general message. */
export function useFailureText() {
  const { t, i18n } = useTranslation();
  return (error: unknown) => {
    const key = `apiError.${failureCode(error)}`;
    return i18n.exists(key) ? t(key) : t('apiError.internal');
  };
}
