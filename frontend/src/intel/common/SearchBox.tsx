import type { ReactElement } from "react";
import { Search } from "lucide-react";

interface SearchBoxProps {
  value: string;
  onChange: (v: string) => void;
  /** Also the box's accessible name. */
  placeholder: string;
}

/** A filter box with a search icon. */
export function SearchBox({ value, onChange, placeholder }: SearchBoxProps): ReactElement {
  return (
    <div className="intel-search">
      <Search size={14} />
      <input
        className="input"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={placeholder}
      />
    </div>
  );
}
