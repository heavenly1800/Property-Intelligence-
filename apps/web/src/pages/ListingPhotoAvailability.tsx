import { safeListingLink } from "./wholesaleAnalysisModel";
import "./ListingPhotoAvailability.css";

/** RentCast's documented listing response does not include licensed property photographs.
 * Never infer an image from the address, provider ID, or a third-party image URL. */
export default function ListingPhotoAvailability({ row, saved = false, editable = false }: {
  row: { listing_source_url?: string | null; listing_search_url?: string | null };
  saved?: boolean;
  editable?: boolean;
}) {
  const source = safeListingLink(row.listing_source_url);
  const search = safeListingLink(row.listing_search_url);
  return <div className="listing-photo-availability" aria-label="Listing photographs">
    <span className="listing-photo-icon" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="2.5" y="4.5" width="19" height="15" rx="2"/>
        <circle cx="8" cy="10" r="1.7"/><path d="m3.5 17 5-4 4 3 4-5 4 5"/>
      </svg>
    </span>
    <div><strong>Listing photos unavailable</strong>
      <p>RentCast does not include listing photos in its documented data feed.</p>
      {source ? <a href={source} target="_blank" rel="noopener noreferrer">Open supplied listing source ↗</a>
        : search ? <a href={search} target="_blank" rel="noopener noreferrer">Search for the listing and photos ↗</a>
        : <p>No direct listing link available.</p>}
      {saved && <p>{editable ? "You can upload your own photos or images you have permission to reuse in the private gallery." : "Any permitted photos shared with this workspace appear in the private gallery."}</p>}
    </div>
  </div>;
}
