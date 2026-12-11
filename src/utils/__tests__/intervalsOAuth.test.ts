import { afterEach, describe, expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({ callBackend: vi.fn() }));
vi.mock('../../services/workerApi', () => backend);

import { getIntervalsAuthorizeUrl } from '../../services/intervals/oauth';

afterEach(() => backend.callBackend.mockReset());

describe('getIntervalsAuthorizeUrl', () => {
  it('returns the Intervals.icu consent URL', async () => {
    backend.callBackend.mockResolvedValueOnce({ url: 'https://intervals.icu/oauth/authorize?client_id=77&state=s' });
    expect(await getIntervalsAuthorizeUrl()).toBe('https://intervals.icu/oauth/authorize?client_id=77&state=s');
    expect(backend.callBackend).toHaveBeenCalledWith('intervals/authorize');
  });

  it('returns null when the deployment has no OAuth app (503)', async () => {
    backend.callBackend.mockRejectedValueOnce(Object.assign(new Error('not configured'), { httpStatus: 503 }));
    expect(await getIntervalsAuthorizeUrl()).toBeNull();
  });

  it('refuses a consent URL on another site, and passes other errors on', async () => {
    backend.callBackend.mockResolvedValueOnce({ url: 'https://evil.example/oauth/authorize' });
    await expect(getIntervalsAuthorizeUrl()).rejects.toThrow('Unexpected');
    backend.callBackend.mockRejectedValueOnce(Object.assign(new Error('Invalid session.'), { httpStatus: 401 }));
    await expect(getIntervalsAuthorizeUrl()).rejects.toThrow('Invalid session.');
  });
});
