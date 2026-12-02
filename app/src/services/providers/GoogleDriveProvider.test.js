import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GoogleDriveProvider } from './GoogleDriveProvider.js';
import { Utils } from '../../utils/Utils.js';

describe('GoogleDriveProvider', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        document.head.innerHTML = '';
        delete window.google;
        delete window.gapi;
        GoogleDriveProvider._token = { access_token: 'test-token', expiry: Date.now() + 3600_000 };
        GoogleDriveProvider._fileId = null;
        GoogleDriveProvider._gsiLoadPromise = null;
        GoogleDriveProvider._gapiLoadPromise = null;
        GoogleDriveProvider._needsReconnect = false;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('write() invalide un _fileId périmé après HTTP 404, ré-acquiert le fichier et réussit au second PATCH', async () => {
        GoogleDriveProvider._fileId = 'stale-file-id';

        const ensureSpy = vi.spyOn(GoogleDriveProvider, '_ensureFile').mockImplementation(async () => {
            if (!GoogleDriveProvider._fileId) {
                GoogleDriveProvider._fileId = 'fresh-file-id';
            }
            return GoogleDriveProvider._fileId;
        });

        const fetchSpy = vi.spyOn(Utils, 'fetchWithTimeout')
            .mockResolvedValueOnce({
                ok: false,
                status: 404,
                json: async () => ({ error: { message: 'File not found' } })
            })
            .mockResolvedValueOnce({
                ok: true,
                status: 200
            });

        await GoogleDriveProvider.write({ generatedResults: [] });

        expect(ensureSpy).toHaveBeenCalledTimes(2);
        expect(ensureSpy).toHaveBeenNthCalledWith(2, { createIfMissing: true });
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect(fetchSpy.mock.calls[0][0]).toContain('stale-file-id');
        expect(fetchSpy.mock.calls[1][0]).toContain('fresh-file-id');
        expect(GoogleDriveProvider._fileId).toBe('fresh-file-id');
    });

    it('déduplique les chargements concurrents de _ensureGapiLoaded() et permet un réessai après erreur', async () => {
        const p1 = GoogleDriveProvider._ensureGapiLoaded();
        const p2 = GoogleDriveProvider._ensureGapiLoaded();

        const scriptsAfterConcurrent = document.head.querySelectorAll('script[src*="accounts.google.com/gsi/client"]');
        expect(scriptsAfterConcurrent).toHaveLength(1);

        // Simuler un échec réseau sur le script
        scriptsAfterConcurrent[0].onerror(new Event('error'));
        await expect(p1).rejects.toThrow('Failed to load Google API');
        await expect(p2).rejects.toThrow('Failed to load Google API');
        expect(document.head.querySelectorAll('script[src*="accounts.google.com/gsi/client"]')).toHaveLength(0);
        expect(GoogleDriveProvider._gsiLoadPromise).toBeNull();

        // Réessai : réinjecte 1 script et résout sur onload
        const p3 = GoogleDriveProvider._ensureGapiLoaded();
        const retryScripts = document.head.querySelectorAll('script[src*="accounts.google.com/gsi/client"]');
        expect(retryScripts).toHaveLength(1);
        window.google = { accounts: { oauth2: {} } };
        retryScripts[0].onload(new Event('load'));
        await expect(p3).resolves.toBeUndefined();
    });
});
