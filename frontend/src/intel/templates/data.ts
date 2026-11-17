// TTP template queries and writes (backend: ttp/router.py, /ttp-templates and /intel/ttp-templates).
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@shared/api";
import type { ResolvedTemplate, Technique } from "@shared/types";
import { ik } from "../keys";
import type { RawField, TemplateRow } from "./fields";

/** Characters typed before the technique search runs. */
export const TECHNIQUE_SEARCH_MIN_CHARS = 2;

/** Every stored level: the base template and the technique overrides. */
export function useTemplates(): UseQueryResult<TemplateRow[]> {
  return useQuery({ queryKey: ik.templates, queryFn: () => api.get<TemplateRow[]>("/ttp-templates") });
}

/** The resolved template for a technique (or the base, for null or undefined). */
export function useResolvedTemplate(
  attackId: string | null | undefined,
  { enabled = true }: { enabled?: boolean } = {},
): UseQueryResult<ResolvedTemplate> {
  return useQuery({
    queryKey: ik.templateResolve(attackId ?? "base"),
    queryFn: () =>
      api.get<ResolvedTemplate>(
        `/ttp-templates/resolve${attackId ? `?attack_id=${encodeURIComponent(attackId)}` : ""}`,
      ),
    enabled,
  });
}

/** ATT&CK techniques matching a search; nothing runs below two characters. */
export function useTechniqueSearch(search: string): UseQueryResult<Technique[]> {
  return useQuery({
    queryKey: ik.techniques(search),
    queryFn: () => api.get<Technique[]>(`/techniques?q=${encodeURIComponent(search)}`),
    enabled: search.length >= TECHNIQUE_SEARCH_MIN_CHARS,
  });
}

/** Save one level (PUT /intel/ttp-templates/{attack_id | "base"}); returns the stored fields. */
export function saveTemplate(
  attackId: string | null,
  fields: RawField[],
): Promise<{ attack_id: string | null; fields: RawField[] }> {
  return api.put(`/intel/ttp-templates/${attackId || "base"}`, { fields });
}

/** Delete a technique override; its reports fall back to the parent level. */
export function deleteTemplate(attackId: string): Promise<unknown> {
  return api.del(`/intel/ttp-templates/${attackId}`);
}
