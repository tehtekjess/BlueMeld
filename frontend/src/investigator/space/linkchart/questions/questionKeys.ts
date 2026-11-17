// Query keys for the team's questions on the mind map.

export const questionKeys = {
  list: (ws: string) => ["questions", ws] as const,
  people: (ws: string) => ["question-people", ws] as const,
  returned: (ws: string) => ["questions-returned", ws] as const,
};
