import { activityGrid, type SaleActivity } from "../../pages/investorActivityModel";

export default function InvestorActivityMap({activity,selectedZip,onChooseZip}:{
  activity:SaleActivity;selectedZip:string;onChooseZip:(zip:string)=>void;
}) {
  const grid=activityGrid(activity);
  // Fixed-size cells make counts legible and preserve north/south/east/west.
  // This is a schematic, not an externally sourced basemap.
  const cellSize=56, padding=15;
  const width=grid?Math.max(grid.cols*cellSize+padding*2,160):160;
  const height=grid?Math.max(grid.rows*cellSize+padding*2,85):85;
  return <section className="investor-activity" aria-label="Cached comparable sale activity">
    <h4>Where similar homes sold</h4>
    <p>Cached sale records from the same search criteria, grouped by area. Current business ownership is a promising research signal, not proof that an investor bought the property.</p>
    {grid?<figure className="investor-map">
      <figcaption><strong>Approximate sale activity map</strong> · north ↑ · east →</figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Approximate area grid with ${activity.mapped_records} sale records in ${grid.cells.length} geographic areas; more solid cells have more sales. No individual property locations.`}>
        {grid.cells.map(cell=><g key={cell.north_index+":"+cell.east_index}>
          <title>{cell.sale_records} comparable sale records · {cell.business_owner_records} with eligible current business owner{cell.area_zip_codes.length?` · includes ZIP ${cell.area_zip_codes.join(", ")}`:" · ZIP areas mixed or unavailable"}</title>
          <rect x={cell.col*cellSize+padding} y={cell.row*cellSize+padding} width={cellSize-2} height={cellSize-2} rx={5}
            className="investor-map-cell" fillOpacity={.3+.7*cell.intensity}/>
          <text x={cell.col*cellSize+padding+(cellSize-2)/2} y={cell.row*cellSize+padding+23}
            className="investor-map-count" textAnchor="middle">{cell.sale_records}</text>
          {cell.area_zip_codes.length>0&&<text x={cell.col*cellSize+padding+(cellSize-2)/2}
            y={cell.row*cellSize+padding+40} className="investor-map-zip" textAnchor="middle">
              {cell.area_zip_codes[0]}{cell.area_zip_codes.length>1?" +":""}
            </text>}
        </g>)}
      </svg>
      <p className="scanner-muted">Each square is an approximate {activity.cell_degrees}° area, roughly a few miles across. Numbers count similar recorded sales; ZIP labels appear only where at least three records share a ZIP. This is not a street map or a complete picture of local demand.</p>
    </figure>:<p className="scanner-muted">An area map is unavailable for these records because there are too few grouped locations or the available locations cover too wide an area. ZIP results below remain useful.</p>}
    <p className="scanner-muted">{activity.mapped_records} records have map coverage; {activity.missing_or_conflicting_coordinates} lack a usable location; {activity.sparse_cell_records} are omitted from locations with fewer than {activity.minimum_records_per_cell} records.</p>
    <h4>Compare ZIP areas</h4>
    {activity.zip_activity.length?<div className="investor-zip-scroll">
      <table className="investor-zip-table">
        <caption className="scanner-muted">Choose a ZIP to see up to 30 matching current business owners, ranked from cached results.</caption>
        <thead><tr><th scope="col">Area</th><th scope="col">Recent sales</th><th scope="col">Business-owned records</th><th scope="col">Distinct businesses</th></tr></thead>
        <tbody>{activity.zip_activity.map(zip=><tr key={zip.zip_code}>
          <th scope="row"><button className="wholesale-button" type="button" aria-pressed={selectedZip===zip.zip_code} onClick={()=>onChooseZip(selectedZip===zip.zip_code?"":zip.zip_code)}>
            {zip.zip_code}{zip.zip_code===activity.subject_zip?" · subject ZIP":""}
          </button></th>
          <td>{zip.sale_records}</td><td>{zip.business_owner_records}</td><td>{zip.distinct_current_business_owners}</td>
        </tr>)}</tbody>
      </table>
    </div>:<p>No usable ZIP codes in this snapshot.</p>}
    {activity.unknown_zip_records>0&&<p className="scanner-muted">{activity.unknown_zip_records} qualifying records have no reliable ZIP listed.</p>}
    {selectedZip&&<button className="wholesale-button" type="button" onClick={()=>onChooseZip("")}>Show all business candidates</button>}
  </section>;
}
