import { getAccessToken } from './auth';
import { API_BASE } from './workerApi';

/** Uploads a recorded .FIT activity file to Strava through the Worker (`/api/strava/upload`). */
export async function uploadActivityFitToStrava(params: {
  fitBytes: Uint8Array;
  filename: string;
  name?: string;
  description?: string;
}): Promise<{ id: number | null; status: string; activity_id: number | null }> {
  const token = await getAccessToken();
  if (!token) throw new Error('Session expired. Please sign in again.');

  const formData = new FormData();
  formData.append('data_type', 'fit');
  formData.append('trainer', '1');
  if (params.name) formData.append('name', params.name);
  if (params.description) formData.append('description', params.description);
  formData.append('file', new Blob([params.fitBytes], { type: 'application/octet-stream' }), params.filename);

  const res = await fetch(`${API_BASE}/api/strava/upload`, {
    method: 'POST',
    credentials: API_BASE ? 'omit' : 'same-origin',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    body: formData,
  });
  const payload = (await res.json().catch(() => ({}))) as {
    id?: number | null;
    status?: string;
    activity_id?: number | null;
    error?: string;
  };
  if (!res.ok) {
    const failure = new Error(payload.error || `Strava upload failed (HTTP ${res.status})`);
    throw Object.assign(failure, { status: payload.status, httpStatus: res.status });
  }
  return {
    id: payload.id ?? null,
    status: payload.status || 'Uploaded',
    activity_id: payload.activity_id ?? null,
  };
}
