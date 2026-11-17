// The badge beside a card's author for the roles outside the team.

/** A role's badge: its class and its label (from the organization's labels). */
export interface RoleBadge {
  cls: string;
  label: (labels: Readonly<Record<string, string>>) => string;
}

export const ROLE_BADGE: Readonly<Record<string, RoleBadge>> = {
  intel: { cls: "badge-intel", label: (l) => l.intel_cell || "Intel" },
  gold: { cls: "badge-gold", label: (l) => l.gold || "Gold" },
  coach: { cls: "badge-coach", label: () => "Coach" },
  integration: { cls: "badge-info", label: () => "Integration" },
  management: { cls: "badge-mgmt", label: (l) => l.management || "Management" },
};
