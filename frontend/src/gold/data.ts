import { useMemo } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { ApiError, api } from "@shared/api";
import { useMe } from "@shared/auth";
import type { ActionRequest, AssistanceRequest, BoardHeader, Card, TimelineEvent } from "@shared/types";

const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

/** Every assistance request Gold can see, whatever its status. Off for executors without the Gold role. */
export function useAssistance(enabled = true): UseQueryResult<AssistanceRequest[]> {
  return useQuery({
    queryKey: ["gold", "assistance"],
    queryFn: () => api.get<AssistanceRequest[]>("/gold/assistance?status=all"),
    enabled,
  });
}

/** The approved, executed and failed action requests routed to the user's executor groups. */
export function useTasks(): UseQueryResult<ActionRequest[]> {
  return useQuery({ queryKey: ["gold", "tasks"], queryFn: () => api.get<ActionRequest[]>("/gold/tasks?status=all") });
}

/** A board's header, readable while Gold has an open question or task on it. Not retried: a refusal is final. */
export function useBoard(id: string | undefined): UseQueryResult<BoardHeader> {
  return useQuery({
    queryKey: ["gold", "board", id],
    queryFn: () => api.get<BoardHeader>(`/investigations/${id}`),
    enabled: !!id,
    retry: false,
  });
}

/** A board's cards (the stream). */
export function useCards(id: string | undefined): UseQueryResult<Card[]> {
  return useQuery({
    queryKey: ["gold", "board", id, "cards"],
    queryFn: () => api.get<Card[]>(`/investigations/${id}/cards`),
    enabled: !!id,
    retry: false,
  });
}

/** A board's timeline events. */
export function useEvents(id: string | undefined): UseQueryResult<TimelineEvent[]> {
  return useQuery({
    queryKey: ["gold", "board", id, "events"],
    queryFn: () => api.get<TimelineEvent[]>(`/investigations/${id}/events`),
    enabled: !!id,
    retry: false,
  });
}

/** Gold's open questions and approved tasks on one investigation: the reasons Gold may read it. */
export interface OpenItems {
  assistance: AssistanceRequest[];
  tasks: ActionRequest[];
}

/** The open questions (Gold role only) and approved tasks on one investigation. */
export function useOpenItems(investigationId: string | undefined): OpenItems {
  const me = useMe();
  const assistance = useAssistance(me.org_roles.includes("gold"));
  const tasks = useTasks();
  return {
    assistance: (assistance.data ?? []).filter(
      (a) => a.investigation?.id === investigationId && a.status !== "resolved",
    ),
    tasks: (tasks.data ?? []).filter((t) => t.investigation?.id === investigationId && t.status === "approved"),
  };
}

/** Lookups for rendering a board's cards: cards and timeline events by ID. */
export interface BoardMaps {
  cardById: ReadonlyMap<string, Card>;
  eventById: ReadonlyMap<string, TimelineEvent>;
}

/** Index a board's cards and events by ID, recomputed only when either list changes. */
export function useBoardMaps(cards: Card[] | undefined, events: TimelineEvent[] | undefined): BoardMaps {
  const eventById = useMemo(() => new Map((events ?? []).map((e) => [e.id, e] as [string, TimelineEvent])), [events]);
  const cardById = useMemo(() => new Map((cards ?? []).map((c) => [c.id, c] as [string, Card])), [cards]);
  return { cardById, eventById };
}

/** The card a card replies to: undefined when it is not loaded, null when the card is not a reply. */
export function replyTargetOf(card: Card, maps: BoardMaps): Card | null | undefined {
  return card.reply_to_id ? maps.cardById.get(card.reply_to_id) : null;
}

/** The timeline event a card records, if any. */
export function eventOf(card: Card, maps: BoardMaps): TimelineEvent | undefined {
  return maps.eventById.get(card.event_id || "");
}

/** The server refused the item as not found or not readable (rather than failing to load it). */
export const isNotFound = (e: unknown): boolean => e instanceof ApiError && e.status === HTTP_NOT_FOUND;

/** A refusal: not found (404), or forbidden (403, an executor without the Gold role). */
export const isRefused = (e: unknown): boolean =>
  isNotFound(e) || (e instanceof ApiError && e.status === HTTP_FORBIDDEN);

/** A task's target as a plain name: the system's label, or the requested value. */
export const targetName = (t: ActionRequest): string => t.target_system?.label || t.target;

export const ASSIST_STATUS: Record<string, { label: string; cls: string }> = {
  open: { label: "Open", cls: "badge-warn" },
  answered: { label: "Answered", cls: "badge-accent" },
  resolved: { label: "Resolved", cls: "badge-ok" },
};
