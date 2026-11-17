import { useContext } from "react";
import { MeContext } from "./MeProvider";

/**
 * Whether the signed-in person shows the advanced tools (`user.show_advanced_tools`, set from the user
 * menu). When false the board folds its advanced tools into the More menu (SPEC Part 9); keys keep working.
 * True outside MeProvider, so a component rendered alone shows everything.
 */
export function useAdvancedTools(): boolean {
  return useContext(MeContext)?.me.user.show_advanced_tools ?? true;
}
