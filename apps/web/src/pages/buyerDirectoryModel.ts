export const canManageBuyers = (role: string | null) => ["owner","admin","acquisitions_manager"].includes(role ?? "");
export function parseMarkets(input: string): {city: string | null; state: string}[] {
  return input.split(/[;\n]/).map(value => value.trim()).filter(Boolean).map(value => {
    const parts = value.split(",").map(part => part.trim());
    if (parts.length > 2 || !/^[a-zA-Z]{2}$/.test(parts.at(-1) ?? "") || (parts.length === 2 && !parts[0]))
      throw new Error("Use City, ST or ST for each market, separated by semicolons.");
    return {city: parts.length === 2 ? parts[0] : null, state: parts.at(-1)!.toUpperCase()};
  });
}
