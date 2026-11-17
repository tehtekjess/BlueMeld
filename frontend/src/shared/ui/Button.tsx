import type { ButtonHTMLAttributes, ReactElement, ReactNode, Ref } from "react";
import { cx } from "./cx";
import { KeyHint } from "./KeyHint";

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "danger" | "ghost" | "default";
  size?: "sm" | "md" | "lg";
  icon?: ReactNode;
  busy?: boolean;
  kbd?: string;
  /** The button element, for a caller that moves the focus to it (React 19 passes `ref` as a prop). */
  ref?: Ref<HTMLButtonElement>;
};

/** The app's button; `busy` shows a spinner and disables it, `kbd` shows its keyboard shortcut (unless the
 * person hides the advanced tools: `KeyHint`). */
export function Button({
  variant = "default",
  size = "md",
  icon,
  busy,
  kbd,
  className,
  children,
  disabled,
  ref,
  ...rest
}: BtnProps): ReactElement {
  return (
    <button
      ref={ref}
      type="button"
      className={cx(
        "btn",
        variant !== "default" && `btn-${variant}`,
        size !== "md" && `btn-${size}`,
        !children && "btn-icon",
        className,
      )}
      disabled={disabled === true || busy === true}
      {...rest}
    >
      {busy ? <span className="spinner" style={{ width: 13, height: 13 }} /> : icon}
      {children}
      {kbd && <KeyHint k={kbd} />}
    </button>
  );
}
