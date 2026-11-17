// An identifier's type, guessed from what is typed until the user picks one.
import { useState } from "react";
import { guessIdType } from "./kinds";

export interface GuessedType {
  type: string;
  /** The user picked a type by hand: stop guessing. */
  pick: (type: string) => void;
  /** The value changed: guess its type, unless the user picked one. */
  guess: (value: string) => void;
  /** Start guessing again (after the identifier was added). */
  reset: () => void;
}

/** An identifier's type, guessed from the value until someone picks it by hand. */
export function useGuessedType(initialType: string, initiallyPicked: boolean): GuessedType {
  const [type, setType] = useState(initialType);
  const [picked, setPicked] = useState(initiallyPicked);
  return {
    type,
    pick: (t) => {
      setType(t);
      setPicked(true);
    },
    guess: (value) => {
      if (!picked) setType(guessIdType(value));
    },
    reset: () => setPicked(false),
  };
}
