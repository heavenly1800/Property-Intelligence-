# Listed-property assignment underwriting

The scanner defaults to listed assignment. The starting preferences are a 5% buyer discount and a 25% maximum preferred seller discount. The buyer discount can be set in dollars or percent. Even a configured zero requires a one-cent gap below asking. The seller discount preference determines feasibility labels and does not change the mathematical ceiling.

The existing underwriting solver computes the investor acquisition ceiling using resale proceeds, rehab, holding, the investor profit requirement, and acquisition-dependent fees and financing. Listed assignment applies the lower of that ceiling and the asking price less the required buyer discount. A proposed seller contract leaves room for the target net income plus wholesaler expenses, or a larger configured fixed assignment fee. The proposal feeds the seller price and assignment fee back into the same solver. The investor incurs acquisition costs once on the buyer total. The wholesaler earns the assignment fee less wholesale expenses.

The separate income-only seller ceiling accounts for the buyer discount and fee target while leaving investor requirements to the all-target ceiling. Negative or unattainable seller thresholds are unavailable. The conservative and central cases must both meet strategy constraints for an unflagged listing to appear in Recommended acquisitions. Central-only opportunities remain accessible in Financial restructuring and through the feasibility filter. A listed assignment with a stale, missing or invalid price observation goes to verification. A cached observation within 30 days is provisional, and any required savings or seller discount still needs independent support.

The listing's source and last-seen date or time travel with its asking price. CRM save and revision take the asking price and price provenance from the original server-side snapshot. They do not accept substituted reference prices from the browser. Historical underwriting with no strategy stays investor-value assignment. Switching strategies is an explicit draft change. There is no schema migration. No listed price provenance is retroactively invented for legacy records.

## Strategy boundaries

The strategy contract consists of a strategy identifier, scoped inputs, authoritative valuation and cost assumptions, scenario outcomes, binding constraints and provenance. Property classification remains independent. Future strategies must opt into compatible property classifications and evidence.

| Strategy | Additional required inputs | Scenario outcomes |
| --- | --- | --- |
| Assignment | Seller contract, buyer ceiling and wholesale costs | Gross assignment, net wholesale income, investor economics and negotiation constraints |
| Buy and hold for appreciation / resale | Hold period, interim cash flows, disposition and independently justified resale assumptions | Cash requirements, holding costs, net proceeds and return |
| Fix and flip | Renovation scope, schedule, financing and condition-supported resale | Project profit, return, downside and carrying risk |
| Buy and rent | Rent evidence, vacancy, operating costs, financing and reserves | Net operating income, cash flow, debt coverage and cash return |
| Rehabilitate and rent | Renovation, lease-up, stabilized rent evidence and reserves | Stabilization cash needs and operating return |
| BRRRR | Stabilized refinance valuation, loan terms, timing and lender eligibility | Refinance proceeds, retained capital, debt coverage and stabilized cash flow |

Only the two assignment modes in this milestone are exposed in wholesale discovery. The current provider queries, cached pages and V4 calibration cover single-family homes. A future internal taxonomy can distinguish other residential property, small and large multifamily, commercial buildings, residential and commercial land, industrial buildings and industrial land. Those classifications are planning categories. They do not imply provider query coverage, cached evidence or suitability for the residential calculator. Confirm each source mapping and valuation method independently before enabling discovery.

## Comparable research and buyer package

V4 retains weighted nearby sales, sale dates, proximity, eligibility decisions, source identifiers and exclusions. It yields a provisional market-value proxy. It does not isolate reliable as-is and renovated comparable groups or establish verified ARV. Asking price, rehab scope, as-is proxy, condition-supported after-repair scenarios and rental evidence should remain separate. Missing condition, renovation, concessions and rent evidence must be visible.

Next, make comparable inclusion and exclusion reviewable, record condition evidence and sources for subject and comparable properties, and require a confirmed renovation scope before labeling a scenario after-repair. Then build a buyer package that exposes the selected comps, price provenance, contract and assignment amounts, scenario cash needs, loan assumptions, downside risks and unresolved verification items.
