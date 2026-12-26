import { useLayoutEffect, useRef, useState } from "react";
import { displayNumber, formattedCaret, formatNumberDraft, numberInputError, parseNumberDraft } from "./numberInputModel";

/** Keep edit text separate from the numeric model so clearing a field doesn't immediately insert zero. */
export default function FormattedNumberInput({ value, onValueChange, min, max, required, disabled, placeholder, emptyWhenZero = false }: {
  value: number | null;
  onValueChange: (value: number | null) => void;
  min?: number;
  max?: number;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  emptyWhenZero?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const text = draft ?? displayNumber(value, emptyWhenZero);
  const error = numberInputError(text, { min, max, required });

  // Text inputs don't implement native numeric min/max; preserve browser form validation.
  useLayoutEffect(() => {
    inputRef.current?.setCustomValidity(error);
  }, [error]);

  return <input ref={inputRef} type="text" inputMode="decimal" value={text} required={required}
    disabled={disabled} placeholder={placeholder} aria-invalid={error ? true : undefined}
    onChange={event => {
      const input = event.currentTarget;
      const raw = input.value;
      const formatted = formatNumberDraft(raw);
      const start = formattedCaret(raw, input.selectionStart ?? raw.length, formatted);
      const end = formattedCaret(raw, input.selectionEnd ?? raw.length, formatted);
      // Browser's editing buffer may include or omit a separator. Set the caret before React commits
      // the matching controlled value, including when the formatted string hasn't actually changed.
      input.value = formatted;
      input.setSelectionRange(start, end);
      input.setCustomValidity(numberInputError(formatted, { min, max, required }));
      setDraft(formatted);
      const parsed = parseNumberDraft(formatted);
      if (formatted === "" || parsed !== null) onValueChange(parsed);
    }}
    onBlur={() => {
      // Keep malformed text visible and invalid rather than silently reusing the previous value.
      // A valid empty field is restored to the parent's chosen default (zero or null).
      if (text === "" || parseNumberDraft(text) !== null) setDraft(null);
    }}
    onKeyDown={event => {
      const input = event.currentTarget;
      const caret = input.selectionStart;
      if (caret === null || caret !== input.selectionEnd) return;
      // Skip grouping commas on a keyboard deletion so a reinserted comma can't trap the caret.
      if (event.key === "Delete" && text[caret] === ",") input.setSelectionRange(caret + 1, caret + 1);
      if (event.key === "Backspace" && text[caret - 1] === ",") input.setSelectionRange(caret - 1, caret - 1);
    }} />;
}
