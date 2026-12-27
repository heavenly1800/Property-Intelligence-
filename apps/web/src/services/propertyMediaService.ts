import type { AnalyzeAllResult, PhotoAnalysisCapability, PropertyConditionSummary, PropertyMedia, PropertyMediaAnalysis, PropertyMediaUpdate } from "../types/propertyMedia";
import { publicConfig } from "../lib/config";
import { getSelectedOrganization, getSession } from "./authStorage";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const session = getSession();
  const organization = getSelectedOrganization();
  if (!session?.access_token || !organization) throw new Error("Sign in and select an organization to access property photos.");
  if (!publicConfig?.apiUrl) throw new Error("The property workspace API is not configured.");
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${session.access_token}`);
  headers.set("X-Organization-ID", organization);
  // Multipart boundaries must be supplied by the browser. In particular,
  // never set Content-Type: application/json on a FormData photo upload.
  let response: Response;
  try {
    response = await fetch(`${publicConfig.apiUrl}${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    throw new Error("Unable to reach the property workspace. Please try again.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: string; message?: string } | null;
    const fallback = response.status === 403 ? "You do not have permission for this photo action." :
      response.status === 401 ? "Your session expired. Please sign in again." : response.statusText || "Photo request failed.";
    throw new Error(body?.message || body?.detail || fallback);
  }
  return response.status === 204 ? undefined as T : response.json();
}

const mediaRoot = (propertyId: string) => `/properties/${encodeURIComponent(propertyId)}/media`;
const mediaPath = (propertyId: string, mediaId: string) => `${mediaRoot(propertyId)}/${encodeURIComponent(mediaId)}`;

export const listPropertyMedia = (propertyId: string) => request<PropertyMedia[]>(mediaRoot(propertyId));
export const uploadPropertyMedia = (propertyId: string, file: File) => {
  const form = new FormData();
  form.append("file", file);
  return request<PropertyMedia>(mediaRoot(propertyId), { method: "POST", body: form });
};
export const updatePropertyMedia = (propertyId: string, mediaId: string, data: Partial<PropertyMediaUpdate>) => request<PropertyMedia>(mediaPath(propertyId, mediaId), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
export const deletePropertyMedia = (propertyId: string, mediaId: string) => request<void>(mediaPath(propertyId, mediaId), { method: "DELETE" });
export const setPrimaryPropertyMedia = (propertyId: string, mediaId: string) => request<PropertyMedia>(`${mediaPath(propertyId, mediaId)}/primary`, { method: "POST" });
export const getPropertyMediaImageUrl = (propertyId: string, mediaId: string) => request<{ image_url: string; image_url_expires_in: number }>(`${mediaPath(propertyId, mediaId)}/image-url`);
export const analyzePropertyMedia = (propertyId: string, mediaId: string, reanalyze = false) => request<PropertyMediaAnalysis>(`${mediaPath(propertyId, mediaId)}/analyze?reanalyze=${reanalyze}`, { method: "POST" });
export const analyzeAllPropertyMedia = (propertyId: string, reanalyze = false) => request<AnalyzeAllResult>(`${mediaRoot(propertyId)}/analyze-all?reanalyze=${reanalyze}`, { method: "POST" });
export const getPropertyMediaAnalysis = (propertyId: string, mediaId: string) => request<PropertyMediaAnalysis>(`${mediaPath(propertyId, mediaId)}/analysis`);
export const getPropertyConditionSummary = (propertyId: string) => request<PropertyConditionSummary | null>(`${mediaRoot(propertyId)}/analysis-summary`);

export const getPhotoAnalysisCapability = (propertyId: string) => request<PhotoAnalysisCapability>(`${mediaRoot(propertyId)}/analysis-capability`);
