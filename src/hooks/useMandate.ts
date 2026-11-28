import { useQuery } from "@tanstack/react-query";
import { getMyMandate } from "@/services/mandate";

export const MANDATE_QUERY_KEY = ["my-mandate"] as const;

export function useMandate() {
  return useQuery({
    queryKey: MANDATE_QUERY_KEY,
    queryFn: getMyMandate,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}
