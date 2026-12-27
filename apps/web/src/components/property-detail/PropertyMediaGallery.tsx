import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import {
  analyzeAllPropertyMedia, analyzePropertyMedia, deletePropertyMedia, getPropertyMediaAnalysis, getPhotoAnalysisCapability,
  listPropertyMedia, setPrimaryPropertyMedia, updatePropertyMedia, uploadPropertyMedia,
} from "../../services/propertyMediaService";
import type { PropertyMedia, PropertyMediaAnalysis, PhotoAnalysisCapability } from "../../types/propertyMedia";

const money = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value)
  ? value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }) : "Unavailable";

export default function PropertyMediaGallery({ propertyId, editable = true, compact = false, onConditionBusyChange }: {
  propertyId: string; editable?: boolean; compact?: boolean; onConditionBusyChange?: (busy: boolean) => void;
}) {
  const { role, organizationId } = useAuth();
  const canEdit = editable && ["owner", "admin", "acquisitions_manager"].includes(role ?? "");
  const canAnalyze = editable && ["owner", "admin", "acquisitions_manager", "analyst"].includes(role ?? "");
  const scope = `${organizationId ?? ""}:${propertyId}`;
  const generation = useRef(0);
  const inFlight = useRef(false);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [loadedScope, setLoadedScope] = useState("");
  const [media, setMedia] = useState<PropertyMedia[]>([]);
  const [selected, setSelected] = useState<PropertyMedia | null>(null);
  const [analysis, setAnalysis] = useState<PropertyMediaAnalysis | null>(null);
  const [modal, setModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [batchProgress, setBatchProgress] = useState("");
  const [error, setError] = useState("");
  const [capability, setCapability] = useState<PhotoAnalysisCapability | null>(null);
  const [uploadNotice, setUploadNotice] = useState("");
  const [capabilityError, setCapabilityError] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [capabilityScope, setCapabilityScope] = useState("");

  const refresh = useCallback(async () => {
    if (scopeRef.current !== scope) return;
    const currentGeneration = ++generation.current;
    setLoading(true);
    try {
      const items = await listPropertyMedia(propertyId);
      if (generation.current !== currentGeneration) return;
      setMedia(items);
      setSelected((current) => items.find((item) => item.media_id === current?.media_id) ?? items.find((item) => item.is_primary) ?? items[0] ?? null);
      setError("");
    } catch (err) {
      if (generation.current === currentGeneration) {
        setMedia([]);
        setSelected(null);
        setError(err instanceof Error ? err.message : "Unable to load photos.");
      }
    } finally {
      if (generation.current === currentGeneration) {
        setLoadedScope(scope);
        setLoading(false);
      }
    }
  }, [propertyId, scope]);

  useEffect(() => {
    setModal(false);
    setBatchProgress("");
    setUploadProgress("");
    setUploadNotice("");
    void refresh();
    return () => { ++generation.current; };
  }, [refresh]);
  useEffect(() => {
    let active = true;
    setCapability(null); setCapabilityError(false); setCapabilityScope("");
    if (canAnalyze) void getPhotoAnalysisCapability(propertyId).then(
      next => { if (active) { setCapability(next); setCapabilityScope(scope); } },
      () => { if (active) setCapabilityError(true); },
    );
    return () => { active = false; };
  }, [canAnalyze, scope, propertyId]);
  useEffect(() => {
    let active = true;
    setAnalysis(null);
    if (loadedScope === scope && selected?.analysis_status === "completed") {
      void getPropertyMediaAnalysis(propertyId, selected.media_id).then((result) => {
        if (active) setAnalysis(result);
      }).catch(() => undefined);
    }
    return () => { active = false; };
  }, [loadedScope, scope, propertyId, selected?.media_id, selected?.analysis_status]);

  const mutate = async (action: () => Promise<unknown>) => {
    if (!canEdit || inFlight.current) return;
    inFlight.current = true;
    setMutating(true); onConditionBusyChange?.(true);
    try { await action(); if (scopeRef.current === scope) await refresh(); }
    catch (err) { if (scopeRef.current === scope) setError(err instanceof Error ? err.message : "Photo update failed."); }
    finally { inFlight.current = false; setMutating(false); onConditionBusyChange?.(false); }
  };

  const ready = canAnalyze && capabilityScope === scope && capability?.enabled === true;
  const pendingCount = media.filter(item => item.analysis_status !== "completed").length;
  const batchAllowed = ready && capability !== null && media.length <= capability.max_batch_size;

  async function uploadFiles(files: File[]) {
    if (!canEdit || inFlight.current || !files.length) return;
    inFlight.current = true;
    setMutating(true); onConditionBusyChange?.(true); setError(""); setUploadNotice("");
    let uploaded = 0;
    const failures: string[] = [];
    try {
      for (const file of files) {
        if (scopeRef.current !== scope) break;
        setUploadProgress(`Uploading ${uploaded + failures.length + 1} of ${files.length} photos…`);
        try { await uploadPropertyMedia(propertyId, file); uploaded++; }
        catch (err) { failures.push(`${file.name}: ${err instanceof Error ? err.message : "Upload failed."}`); }
      }
      if (scopeRef.current === scope) {
        await refresh();
        setUploadNotice(`${uploaded} of ${files.length} photo${files.length === 1 ? "" : "s"} uploaded. No AI analysis was started.`);
        if (failures.length) setError(failures.join(" · "));
      }
    } finally { inFlight.current = false; setMutating(false); setUploadProgress(""); onConditionBusyChange?.(false); }
  }

  async function analyzeSelected(reanalyze: boolean) {
    if (!selected || !ready || inFlight.current) return;
    if (!window.confirm(`${reanalyze ? "Reanalyze" : "Analyze"} this photo? This sends the image to the AI provider and may use paid AI credits. Only continue if you have permission to use the image. It will not change your repair budget until you apply the resulting estimate.`)) return;
    inFlight.current = true;
    setAnalyzing(true); onConditionBusyChange?.(true); setError("");
    try {
      const result = await analyzePropertyMedia(propertyId, selected.media_id, reanalyze);
      if (scopeRef.current === scope) { setAnalysis(result); await refresh(); window.dispatchEvent(new Event("condition-analysis-updated")); }
    } catch (err) { if (scopeRef.current === scope) {
      await refresh(); window.dispatchEvent(new Event("condition-analysis-updated"));
      setError(err instanceof Error ? err.message : "Photo analysis failed.");
    } }
    finally { inFlight.current = false; setAnalyzing(false); onConditionBusyChange?.(false); }
  }

  async function analyzeAll() {
    if (!batchAllowed || inFlight.current || !pendingCount) return;
    if (!window.confirm(`Analyze up to ${media.length} photos? Unanalyzed photos are sent to the AI provider and may use paid AI credits. Existing successful analyses are normally reused. Only continue if you have permission to use these images. Your repair budget changes only when you apply the estimate.`)) return;
    inFlight.current = true;
    setAnalyzing(true); onConditionBusyChange?.(true); setError(""); setBatchProgress(`Analyzing up to ${media.length} photos…`);
    try {
      const result = await analyzeAllPropertyMedia(propertyId);
      if (scopeRef.current === scope) {
        setBatchProgress(`${result.completed} photos with completed or reused analysis${result.failed ? `, ${result.failed} failed` : ""}.`);
        await refresh(); window.dispatchEvent(new Event("condition-analysis-updated"));
        const failures = result.results?.filter(item => item.status === "failed").map(item => {
          const name = media.find(photo => photo.media_id === item.media_id)?.original_filename || "Photo";
          return `${name}: ${item.error || "Analysis failed."}`;
        });
        if (failures?.length) setError(failures.join(" · "));
      }
    } catch (err) { if (scopeRef.current === scope) {
      await refresh(); window.dispatchEvent(new Event("condition-analysis-updated"));
      setError(err instanceof Error ? err.message : "Batch analysis failed."); setBatchProgress("");
    } }
    finally { inFlight.current = false; setAnalyzing(false); onConditionBusyChange?.(false); }
  }

  if (loading || loadedScope !== scope) return <section className="command-card overview-section"><h2>Property Photos</h2><p>Loading photos…</p></section>;
  return <section className="command-card overview-section media-gallery">
    <h2>Property photos</h2>
    <p><small>New uploads use private storage and viewing links expire. Uploading alone does not start AI analysis or spend AI credits.</small></p>
    {canEdit && <label className="photo-upload-label"><strong>1. Upload authorized property photos</strong>
      <input aria-label="Upload property photo" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple disabled={mutating || analyzing}
        onChange={event => { const files = Array.from(event.target.files ?? []); event.currentTarget.value = ""; void uploadFiles(files); }} />
      <small>Choose one or more JPEG, PNG, WebP, or GIF images, up to 10 MB and 25 megapixels each.</small>
    </label>}
    {uploadProgress && <p role="status">{uploadProgress}</p>}{uploadNotice && <p role="status">{uploadNotice}</p>}
    {canAnalyze && <div className="photo-analyze-status"><strong>2. Analyze visible condition</strong>
      <p>{capabilityError ? "Could not check AI availability. Reload before starting analysis." : capabilityScope !== scope || !capability ? "Checking AI availability…" : !capability.enabled ? "AI photo analysis is not configured for this workspace. You can still upload and review photos." : "Choose an individual photo or analyze the gallery. This sends authorized images to the AI provider and may use paid AI credits."}</p>
      {ready && media.length > 0 && <p>{media.length - pendingCount} of {media.length} photos analyzed. {pendingCount ? `${pendingCount} need analysis.` : "Select a photo if you need to reanalyze it."}</p>}
      {ready && capability && media.length > capability.max_batch_size && <p>Gallery exceeds the {capability.max_batch_size}-photo batch limit. Analyze individual photos instead.</p>}
    </div>}
    <div className="media-actions">
      {media.length > 0 && <button type="button" onClick={() => void refresh()} disabled={analyzing || mutating}>Refresh photo links</button>}
      {canAnalyze && media.length > 0 && <button onClick={() => void analyzeAll()} disabled={!batchAllowed || pendingCount === 0 || analyzing || mutating}>Analyze all photos</button>}
    </div>
    {batchProgress && <p role="status">{batchProgress}</p>}{error && <p className="media-error" role="alert">{error}</p>}
    {selected ? <>
      {selected.image_url
        ? <button className="media-primary" onClick={() => setModal(true)}><img src={selected.image_url} referrerPolicy="no-referrer" alt={selected.caption || selected.original_filename} /></button>
        : <p className="media-empty">This stored photo is unavailable. Try refreshing the photo links.</p>}
      {(canEdit || canAnalyze) && <div className="media-actions">
        {canAnalyze && <button onClick={() => void analyzeSelected(selected.analysis_status === "completed")} disabled={!ready || analyzing || mutating || !selected.image_url}>{analyzing ? "Analyzing…" : selected.analysis_status === "completed" ? "Reanalyze photo" : "Analyze photo"}</button>}
        {canEdit && <button disabled={analyzing || mutating} onClick={() => void mutate(() => setPrimaryPropertyMedia(propertyId, selected.media_id))}>Set primary</button>}
        {canEdit && <button disabled={analyzing || mutating} onClick={() => { if (confirm("Delete this photo?")) void mutate(async () => { await deletePropertyMedia(propertyId, selected.media_id); window.dispatchEvent(new Event("condition-analysis-updated")); }); }}>Delete</button>}
      </div>}
      {canEdit ? <details open={!compact}><summary>Photo details (optional)</summary>
        <label>Caption<input disabled={mutating || analyzing} value={selected.caption ?? ""} onChange={(event) => setSelected({ ...selected, caption: event.target.value })} onBlur={() => { if ((selected.caption ?? "") !== (media.find(item => item.media_id === selected.media_id)?.caption ?? "")) void mutate(() => updatePropertyMedia(propertyId, selected.media_id, { caption: selected.caption })); }} /></label>
        <label>Room category<input disabled={mutating || analyzing} value={selected.room_category ?? ""} onChange={(event) => setSelected({ ...selected, room_category: event.target.value })} onBlur={() => { if ((selected.room_category ?? "") !== (media.find(item => item.media_id === selected.media_id)?.room_category ?? "")) void mutate(() => updatePropertyMedia(propertyId, selected.media_id, { room_category: selected.room_category })); }} /></label>
      </details> : <>{selected.caption && <p>Caption: {selected.caption}</p>}{selected.room_category && <p>Room: {selected.room_category}</p>}</>}
      {analysis && (compact ? <details><summary>Individual photo findings</summary><PhotoAnalysis analysis={analysis} /></details> : <PhotoAnalysis analysis={analysis} />)}
      <div className="media-thumbnails">{media.map((item) => <button key={item.media_id} className={item.media_id === selected.media_id ? "active" : ""} aria-pressed={item.media_id === selected.media_id} disabled={analyzing || mutating} onClick={() => setSelected(item)}>{item.image_url ? <img src={item.image_url} referrerPolicy="no-referrer" loading="lazy" alt={item.caption || item.original_filename} /> : <span>{item.caption || item.original_filename}</span>}</button>)}</div>
      {modal && selected.image_url && <div className="media-modal" role="dialog" aria-modal="true" onClick={() => setModal(false)}><img src={selected.image_url} referrerPolicy="no-referrer" alt={selected.caption || selected.original_filename} /></div>}
    </> : <p className="media-empty">{canEdit ? "No property photos yet. Upload an exterior, interior, or condition photo to begin." : "No property photos have been shared with this workspace yet."}</p>}
  </section>;
}

function PhotoAnalysis({ analysis }: { analysis: PropertyMediaAnalysis }) {
  return <div className="media-analysis" style={{ textAlign: "left", marginTop: 16 }}>
    <h3>AI Visible Condition: {analysis.condition_rating}</h3><p>{analysis.visible_condition_summary}</p>
    <p><strong>Rent ready:</strong> {(analysis.rent_ready_status ?? "unknown").replaceAll("_", " ")}</p>
    <p><strong>Visible repair estimate:</strong> {money(analysis.estimated_repair_cost_low)}–{money(analysis.estimated_repair_cost_high)}</p>
    <h4>Observed issues</h4>{(analysis.observed_issues ?? []).length ? <ul>{(analysis.observed_issues ?? []).map((issue, index) => <li key={`${issue.category}-${index}`}><strong>{issue.severity}: {issue.description}</strong> — {issue.visible_evidence} ({Math.round(issue.confidence * 100)}% confidence). {issue.recommended_action}</li>)}</ul> : <p>None identified.</p>}
    <h4>Inferred — unconfirmed</h4>{(analysis.inferred_issues ?? []).length ? <ul>{(analysis.inferred_issues ?? []).map((issue, index) => <li key={`${issue.category}-${index}`}>{issue.description}. Inspection: {issue.recommended_inspection}</li>)}</ul> : <p>None.</p>}
    <h4>Physical inspection required</h4>{(analysis.unknown_inspection_items ?? []).length ? <ul>{(analysis.unknown_inspection_items ?? []).map((item, index) => <li key={`${item.category}-${index}`}>{item.description}: {item.reason}</li>)}</ul> : <p>None specifically identified.</p>}
    {(analysis.safety_concerns ?? []).length > 0 && <><h4>Safety concerns</h4><ul>{(analysis.safety_concerns ?? []).map((item) => <li key={item}>{item}</li>)}</ul></>}
    <h4>Limitations</h4><ul>{(analysis.limitations ?? []).map((item) => <li key={item}>{item}</li>)}</ul>
    <small>{Math.round((analysis.analysis_confidence ?? 0) * 100)}% confidence · {new Date(analysis.analyzed_at).toLocaleString()} · review pending</small>
  </div>;
}
