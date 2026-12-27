import { maximumSearchPrice } from "./wholesaleSearchHistory.ts";

/** Business rules that native form validation cannot express. */
export function scannerSearchIssue(city: string, state: string, minimum: number, maximum: number) {
  if (!city.trim() || city.trim().length > 100)
    return { field: "city", message: "City: enter a city (up to 100 characters)." } as const;
  if (!/^[A-Za-z]{2}$/.test(state.trim()))
    return { field: "state", message: "State: enter the two-letter state code, such as CA." } as const;
  if (!Number.isFinite(maximum) || maximum < 1 || maximum > maximumSearchPrice)
    return { field: "maximum", message: "Maximum asking price: enter a price between $1 and $100,000,000." } as const;
  if (!Number.isFinite(minimum) || minimum < 0 || minimum > maximum)
    return { field: "minimum", message: "Minimum asking price: enter a price from $0 up to your maximum asking price." } as const;
  return null;
}

/** Reveal any closed details before focusing a nested invalid field. */
export function focusScannerField(control: HTMLElement) {
  let parent = control.parentElement;
  while (parent) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
    parent = parent.parentElement;
  }
  control.focus();
}
