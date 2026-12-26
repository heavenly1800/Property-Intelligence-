const numericDraft = /^-?\d*(?:\.\d*)?$/;
const completeNumber = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;

/** Group integer digits, leaving an in-progress decimal or sign untouched. */
export function formatNumberDraft(raw: string): string {
  const plain = raw.replaceAll(",", "");
  if (!numericDraft.test(plain)) return raw;
  const [whole, fraction] = plain.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : grouped + "." + fraction;
}

export function displayNumber(value: number | null, emptyWhenZero = false): string {
  if (value === null || (emptyWhenZero && value === 0)) return "";
  return Number.isFinite(value)
    ? value.toLocaleString("en-US", { maximumSignificantDigits: 21 })
    : String(value);
}

export function parseNumberDraft(text: string): number | null {
  const plain = text.replaceAll(",", "");
  if (!completeNumber.test(plain)) return null;
  const value = Number(plain);
  return Number.isFinite(value) ? value : null;
}

export function numberInputError(text: string, { required, min, max }: { required?: boolean; min?: number; max?: number }): string {
  if (text === "") return required ? "Enter a value." : "";
  const value = parseNumberDraft(text);
  if (value === null) return "Enter a valid number.";
  if (min !== undefined && value < min) return "Enter a value of at least " + displayNumber(min) + ".";
  if (max !== undefined && value > max) return "Enter a value no greater than " + displayNumber(max) + ".";
  return "";
}

/** Reposition the caret after grouping, based on the number of non-separator characters. */
export function formattedCaret(raw: string, caret: number, formatted: string): number {
  const logical = raw.slice(0, caret).replaceAll(",", "").length;
  let position = 0;
  let count = 0;
  while (position < formatted.length && count < logical) {
    if (formatted[position] !== ",") count++;
    position++;
  }
  return position;
}
