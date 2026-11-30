import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { get } from "./api";

type Query = Record<string, string | number | boolean | undefined | null>;

/** GET wrapper: cached, cancelled on unmount through the AbortSignal, typed. */
export function useApiQuery<T>(
  path: string,
  query?: Query,
  options: { enabled?: boolean; staleTime?: number; keepPrevious?: boolean } = {},
) {
  return useQuery<T>({
    queryKey: [path, query ?? {}],
    queryFn: ({ signal }) => get<T>(path, query, signal),
    enabled: options.enabled,
    staleTime: options.staleTime ?? 30_000,
    placeholderData: options.keepPrevious ? keepPreviousData : undefined,
    retry: (count, err) => {
      const status = (err as { status?: number }).status ?? 0;
      return status === 0 || status >= 500 ? count < 2 : false;
    },
  });
}
