import type { ReactElement, ReactNode } from "react";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { CopyButton } from "./CopyButton";

interface SecretOnceProps {
  title: string;
  values: { label: string; value: string }[];
  onClose: () => void;
  children?: ReactNode;
}

/** Shows credentials exactly once, each with a copy button. */
export function SecretOnce({ title, values, onClose, children }: SecretOnceProps): ReactElement {
  return (
    <Modal
      title={title}
      onClose={onClose}
      initialFocus={false}
      footer={
        <Button variant="primary" onClick={onClose}>
          I have stored it
        </Button>
      }
    >
      <div className="callout callout-warn small">
        This is the only time the secret is shown. Store it in your secret manager now; it cannot be retrieved later,
        only rotated.
      </div>
      {values.map((v) => (
        <SecretValue key={v.label} label={v.label} value={v.value} />
      ))}
      {children}
    </Modal>
  );
}

function SecretValue({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className="field">
      <label>{label}</label>
      <div className="secret-box">
        <code>{value}</code>
        <CopyButton text={value} />
      </div>
    </div>
  );
}
