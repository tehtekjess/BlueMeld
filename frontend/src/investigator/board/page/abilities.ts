// What the signed-in user may do on the board: one answer for the quick bar, the menus and the
// keyboard, so a shortcut never does more than its button.
import type { BoardHeader } from "@shared/types";

export interface Abilities {
  /** V: write a card. */
  post: boolean;
  /** S: attach a screenshot or file (the team). */
  attach: boolean;
  /** E, I: events and tags (the team, while the board is open). */
  edit: boolean;
  /** Shift+T: report a TTP. */
  reportTtp: boolean;
  /** N: adjacent boards (the team or the Intel cell). */
  adjacency: boolean;
  /** L: link the board to another. */
  link: boolean;
  /** H, G: the hypothesis and Ask Gold (the team, while it can post). */
  teamPost: boolean;
  /** C: ask the coach (unless the Intel cell paused it). */
  coach: boolean;
  /** A: request an action. */
  raiseAction: boolean;
}

const NONE: Abilities = {
  post: false,
  attach: false,
  edit: false,
  reportTtp: false,
  adjacency: false,
  link: false,
  teamPost: false,
  coach: false,
  raiseAction: false,
};

/** What the user may do on board `b`; nothing while it loads. */
export function abilitiesOn(b: BoardHeader | undefined): Abilities {
  if (!b) return NONE;
  const p = b.permissions;
  const edit = p.team && p.can_edit;
  const teamPost = p.team && p.can_post;
  return {
    post: p.can_post,
    attach: p.can_post && p.team,
    edit,
    reportTtp: edit && p.can_report_ttp,
    adjacency: p.team || p.intel,
    link: p.can_link,
    teamPost,
    coach: teamPost && !b.coach.paused,
    raiseAction: p.can_raise_action,
  };
}
