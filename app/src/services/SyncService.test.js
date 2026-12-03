import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SyncService } from './SyncService.js';
import { GoogleDriveProvider } from './providers/GoogleDriveProvider.js';

vi.mock('../managers/StorageManager.js', () => ({
    StorageManager: {
        savePreRestoreSnapshot: vi.fn(),
        mergeRemoteData: vi.fn(() => Promise.resolve({ success: true, stats: { addedStudents: 1 } })),
        importBackup: vi.fn(() => Promise.resolve({ success: true, stats: { imported: 2 } })),
        getPreRestoreSnapshot: vi.fn(),
        clearPreRestoreSnapshot: vi.fn(),
        computeCurrentDataHash: vi.fn(() => 'mock-hash'),
        getExportableSettings: vi.fn(() => ({ googleApiKey: 'synced-key', theme: 'dark' })),
        getDeviceId: vi.fn(() => 'device_test')
    }
}));

describe('SyncService & GoogleDriveProvider Authentication & Connection State', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
        sessionStorage.clear();
        SyncService._provider = null;
        SyncService.currentProviderName = null;
        SyncService._statusCheck = null;
        GoogleDriveProvider._token = null;
        GoogleDriveProvider._needsReconnect = false;
    });

    describe('Roster Snapshot & Diff (shared group students vs unique headcount)', () => {
        const classes = [
            { id: 'c-31', name: '3°1', isGroup: false, isDemo: false },
            { id: 'c-32', name: '3°2', isGroup: false, isDemo: false },
            { id: 'g-papd', name: 'PAPD', isGroup: true, isDemo: false }
        ];

        it('should count unique students and report group enrollment additions without false +N new students', () => {
            const baseResults = [
                { id: '1', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'c-31' },
                { id: '2', nom: 'BARE', prenom: 'Timéo', classId: 'c-32' }
            ];
            const targetResults = [
                ...baseResults,
                // Existing students copied to group PAPD
                { id: '3', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'g-papd' },
                { id: '4', nom: 'BARE', prenom: 'Timéo', classId: 'g-papd' }
            ];

            const baseSnap = SyncService.buildRosterSnapshot(baseResults, classes);
            const targetSnap = SyncService.buildRosterSnapshot(targetResults, classes);

            expect(SyncService.countRosterUniqueStudents(baseSnap)).toBe(2);
            expect(SyncService.countRosterUniqueStudents(targetSnap)).toBe(2);

            const diff = SyncService.diffRoster(baseSnap, targetSnap);
            expect(diff.newStudents).toBe(0);
            expect(diff.removedStudents).toBe(0);
            expect(diff.addedEnrollments).toEqual([
                { classId: 'g-papd', className: 'PAPD', isGroup: true, count: 2 }
            ]);
            expect(diff.changedResultIds).toEqual(['3', '4']);
            expect(diff.hasAnyChange).toBe(true);
        });

        it('should report group removal without false removedStudents shrinkage, and detect moves and real deletions', () => {
            const baseSnap = SyncService.buildRosterSnapshot([
                { id: '1', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'c-31' },
                { id: '2', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'g-papd' },
                { id: '3', nom: 'BARE', prenom: 'Timéo', classId: 'c-31' },
                { id: '4', nom: 'GONE', prenom: 'Paul', classId: 'c-32' }
            ], classes);

            const targetSnap = SyncService.buildRosterSnapshot([
                // MIRZAI removed from PAPD, kept in 3°1
                { id: '1', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'c-31' },
                // BARE moved from 3°1 to 3°2
                { id: '3', nom: 'BARE', prenom: 'Timéo', classId: 'c-32' },
                // NEW student added (while GONE Paul was permanently deleted)
                { id: '5', nom: 'NOUVEAU', prenom: 'Léa', classId: 'c-31' }
            ], classes);

            const diff = SyncService.diffRoster(baseSnap, targetSnap);
            expect(diff.newStudents).toBe(1);
            expect(diff.removedStudents).toBe(1);
            expect(diff.removedEnrollments).toEqual([
                { classId: 'g-papd', className: 'PAPD', isGroup: true, count: 1 }
            ]);
            expect(diff.movedEnrollments).toEqual([
                { toClassId: 'c-32', toClassName: '3°2', isGroup: false, count: 1 }
            ]);
            expect(diff.movedEnrollments).toHaveLength(1);
            // Only newly assigned records (moved BARE, new NOUVEAU), not MIRZAI whose remaining record is untouched
            expect(diff.changedResultIds).toEqual(['3', '5']);
        });

        it('should ignore demo class eviction when real students exist and handle null/invalid inputs safely', () => {
            const demoClasses = [{ id: 'demo', name: 'Classe Exemple', isDemo: true }];
            const baseSnap = SyncService.buildRosterSnapshot([
                { id: 'd1', nom: 'DEMO', prenom: 'Un', classId: 'demo' }
            ], demoClasses);
            const targetSnap = SyncService.buildRosterSnapshot([
                { id: 'r1', nom: 'REEL', prenom: 'Élève', classId: 'c-31' }
            ], classes);

            const diff = SyncService.diffRoster(baseSnap, targetSnap);
            expect(diff.removedStudents).toBe(0);
            expect(diff.removedClasses).toEqual([]);
            expect(diff.newStudents).toBe(1);

            expect(SyncService.diffRoster(null, targetSnap)).toBeNull();
            expect(SyncService.diffRoster({}, {})).toBeNull();
            expect(SyncService.countRosterUniqueStudents(null)).toBe(0);
        });

        it('should persist unique student count and roster snapshot on forceUpload and getRemoteBackupSummary', async () => {
            const { runtimeState, userSettings } = await import('../state/State.js');
            userSettings.academic.classes = classes;
            runtimeState.data.generatedResults = [
                { id: '1', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'c-31' },
                { id: '2', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'g-papd' }
            ];
            SyncService._provider = {
                write: vi.fn(() => Promise.resolve()),
                read: vi.fn(() => Promise.resolve({
                    classes,
                    generatedResults: runtimeState.data.generatedResults
                }))
            };
            vi.spyOn(SyncService, '_updateCloudIndicator').mockImplementation(() => {});

            await SyncService.forceUpload();
            expect(SyncService.getLastSyncStudentCount()).toBe(1);
            expect(SyncService.getLastSyncClassCount()).toBe(3);
            expect(SyncService.getLastSyncRoster()?.entries).toHaveLength(2);

            const summary = await SyncService.getRemoteBackupSummary();
            expect(summary.studentCount).toBe(1);
            expect(summary.classCount).toBe(3);
            expect(summary.remoteRoster?.entries).toHaveLength(2);
        });
    });

    describe('SyncService.isConnected()', () => {
        it('should return false if no provider is set', () => {
            expect(SyncService.isConnected()).toBe(false);
        });

        it('should return false if provider is set but provider.isConnected() returns false', () => {
            SyncService.currentProviderName = 'google';
            SyncService._provider = {
                isConnected: vi.fn(() => false)
            };
            expect(SyncService.isConnected()).toBe(false);
            expect(SyncService._provider.isConnected).toHaveBeenCalled();
        });

        it('should return true if provider is set and provider.isConnected() returns true', () => {
            SyncService.currentProviderName = 'google';
            SyncService._provider = {
                isConnected: vi.fn(() => true)
            };
            expect(SyncService.isConnected()).toBe(true);
        });
    });

    describe('GoogleDriveProvider.isConnected()', () => {
        it('should return false when no token exists', () => {
            expect(GoogleDriveProvider.isConnected()).toBe(false);
        });

        it('should return false when token expiry is in the past', () => {
            GoogleDriveProvider._token = {
                access_token: 'fake-token',
                expiry: Date.now() - 5000 // Expired 5 seconds ago
            };
            expect(GoogleDriveProvider.isConnected()).toBe(false);
        });

        it('should return false when token expires within 60-second safety buffer', () => {
            GoogleDriveProvider._token = {
                access_token: 'fake-token',
                expiry: Date.now() + 30000 // Expires in 30 seconds
            };
            expect(GoogleDriveProvider.isConnected()).toBe(false);
        });

        it('should return true when token is valid well beyond buffer', () => {
            GoogleDriveProvider._token = {
                access_token: 'fake-token',
                expiry: Date.now() + 3600000 // Valid for 1 hour
            };
            expect(GoogleDriveProvider.isConnected()).toBe(true);
        });

        it('should restore token from sessionStorage and check its expiry', () => {
            const validToken = {
                access_token: 'stored-token',
                expiry: Date.now() + 1800000
            };
            sessionStorage.setItem('bulletin_google_token', JSON.stringify(validToken));
            expect(GoogleDriveProvider.isConnected()).toBe(true);
            expect(GoogleDriveProvider._token).toEqual(validToken);
        });

        it('authorize({ silent: true }) should handle tab reopen (empty sessionStorage + known account) without loading scripts and mark needsReconnect', async () => {
            const gapiSpy = vi.spyOn(GoogleDriveProvider, '_ensureGapiLoaded');
            localStorage.setItem('bulletin_sync_provider', 'google');
            localStorage.setItem('bulletin_google_user', JSON.stringify({ email: 'prof@ac-paris.fr' }));
            localStorage.setItem('bulletin_google_token', JSON.stringify({ access_token: 'legacy-token', expiry: Date.now() + 3600000 }));

            const result = await GoogleDriveProvider.authorize({ silent: true });

            expect(result).toBe(false);
            expect(GoogleDriveProvider.needsReconnect()).toBe(true);
            expect(localStorage.getItem('bulletin_google_token')).toBeNull();
            expect(gapiSpy).not.toHaveBeenCalled();

            vi.spyOn(GoogleDriveProvider, '_ensureGapiLoaded').mockResolvedValue();
            vi.spyOn(GoogleDriveProvider, '_loadGapiClient').mockResolvedValue();
            vi.spyOn(GoogleDriveProvider, 'getUserInfo').mockResolvedValue(null);
            const initTokenClient = vi.fn((cfg) => ({
                requestAccessToken: () => cfg.callback({ access_token: 'reopened-token', expires_in: 3600 })
            }));
            window.google = { accounts: { oauth2: { initTokenClient } } };
            window.gapi = { client: { setToken: vi.fn() } };

            const reconnected = await GoogleDriveProvider.authorize();
            expect(reconnected).toBe(true);
            expect(initTokenClient.mock.calls[0][0].login_hint).toBe('prof@ac-paris.fr');
            expect(JSON.parse(sessionStorage.getItem('bulletin_google_token')).access_token).toBe('reopened-token');
            expect(localStorage.getItem('bulletin_google_token')).toBeNull();
        });

        it('authorize({ silent: true }) should immediately return false without loading external Google scripts when token is expired', async () => {
            const gapiSpy = vi.spyOn(GoogleDriveProvider, '_ensureGapiLoaded');
            sessionStorage.setItem('bulletin_google_token', JSON.stringify({
                access_token: 'expired-token',
                expiry: Date.now() - 10000
            }));

            const result = await GoogleDriveProvider.authorize({ silent: true });

            expect(result).toBe(false);
            expect(GoogleDriveProvider.needsReconnect()).toBe(true);
            expect(gapiSpy).not.toHaveBeenCalled();
        });

        it('authorize() should trigger requestAccessToken immediately after GSI loads without waiting for _loadGapiClient()', async () => {
            let resolveGapiClient;
            let gapiClientResolved = false;
            vi.spyOn(GoogleDriveProvider, '_ensureGapiLoaded').mockResolvedValue();
            vi.spyOn(GoogleDriveProvider, '_loadGapiClient').mockImplementation(() => new Promise((r) => {
                resolveGapiClient = () => {
                    gapiClientResolved = true;
                    r();
                };
            }));
            vi.spyOn(GoogleDriveProvider, 'getUserInfo').mockResolvedValue(null);

            let tokenCallback;
            const requestAccessToken = vi.fn(() => {
                // At the moment the OAuth popup is requested, _loadGapiClient has not resolved yet
                expect(gapiClientResolved).toBe(false);
                tokenCallback({ access_token: 'fresh-token', expires_in: 3600 });
                resolveGapiClient();
            });
            const setToken = vi.fn();
            window.google = {
                accounts: {
                    oauth2: {
                        initTokenClient: vi.fn((cfg) => {
                            tokenCallback = cfg.callback;
                            return { requestAccessToken };
                        })
                    }
                }
            };
            window.gapi = { client: { setToken } };

            const result = await GoogleDriveProvider.authorize();

            expect(result).toBe(true);
            expect(requestAccessToken).toHaveBeenCalledWith({ prompt: 'select_account' });
            expect(setToken).toHaveBeenCalledWith({ access_token: 'fresh-token' });
        });
    });

    describe('GoogleDriveProvider.authorize() login_hint & prompt', () => {
        it('should use select_account without cached profile, empty prompt with login_hint when known, and consent on forcePrompt', async () => {
            vi.spyOn(GoogleDriveProvider, '_ensureGapiLoaded').mockResolvedValue();
            vi.spyOn(GoogleDriveProvider, '_loadGapiClient').mockResolvedValue();
            vi.spyOn(GoogleDriveProvider, 'getUserInfo').mockResolvedValue(null);
            const requestAccessToken = vi.fn();
            const initTokenClient = vi.fn((cfg) => ({
                requestAccessToken: (opts) => {
                    requestAccessToken(opts);
                    cfg.callback({ access_token: 'fresh-token', expires_in: 3600 });
                }
            }));
            window.google = { accounts: { oauth2: { initTokenClient } } };
            window.gapi = { client: { setToken: vi.fn() } };
            const authorizeWithoutSavedToken = (options) => {
                sessionStorage.removeItem('bulletin_google_token');
                localStorage.removeItem('bulletin_google_token');
                return GoogleDriveProvider.authorize(options);
            };

            await authorizeWithoutSavedToken();
            expect(initTokenClient.mock.calls[0][0]).not.toHaveProperty('login_hint');
            expect(requestAccessToken).toHaveBeenNthCalledWith(1, { prompt: 'select_account' });

            localStorage.setItem('bulletin_google_user', JSON.stringify({ email: 'prof@ac-paris.fr' }));
            await authorizeWithoutSavedToken();
            expect(initTokenClient.mock.calls[1][0].login_hint).toBe('prof@ac-paris.fr');
            expect(requestAccessToken).toHaveBeenNthCalledWith(2, { prompt: '' });

            await authorizeWithoutSavedToken({ forcePrompt: true });
            expect(requestAccessToken).toHaveBeenNthCalledWith(3, { prompt: 'consent' });

            localStorage.setItem('bulletin_google_user', '{corrupted');
            await authorizeWithoutSavedToken();
            expect(initTokenClient.mock.calls[3][0]).not.toHaveProperty('login_hint');
            expect(requestAccessToken).toHaveBeenNthCalledWith(4, { prompt: 'select_account' });
            expect(localStorage.getItem('bulletin_google_user')).toBeNull();
        });
    });

    describe('Account switch: disconnect baseline purge & empty Drive metadata', () => {
        it('GoogleDriveProvider.disconnect() should also reset _needsReconnect', async () => {
            GoogleDriveProvider._needsReconnect = true;
            sessionStorage.setItem('bulletin_google_token', JSON.stringify({ access_token: 'abc' }));
            localStorage.setItem('bulletin_google_user', JSON.stringify({ displayName: 'Test' }));

            await GoogleDriveProvider.disconnect();

            expect(GoogleDriveProvider.needsReconnect()).toBe(false);
            expect(localStorage.getItem('bulletin_google_user')).toBeNull();
            expect(sessionStorage.getItem('bulletin_google_token')).toBeNull();
        });

        it('SyncService.disconnect() should purge cloud sync baseline while preserving local modification timestamp', async () => {
            const providerDisconnect = vi.fn().mockResolvedValue();
            SyncService._provider = { disconnect: providerDisconnect };
            SyncService.currentProviderName = 'google';
            SyncService._wasConfigured = true;
            SyncService.lastSyncTime = 1700000000000;
            SyncService.remoteSyncTime = 1700000005000;
            SyncService._lastSyncState = 'in-sync';
            localStorage.setItem('bulletin_sync_provider', 'google');
            localStorage.setItem('bulletin_last_sync', '1700000000000');
            localStorage.setItem('bulletin_last_sync_hash', 'hash-account-a');
            localStorage.setItem('bulletin_last_sync_students', '28');
            localStorage.setItem('bulletin_last_sync_classes', '2');
            localStorage.setItem('bulletin_last_sync_roster', JSON.stringify({ v: 1, classes: {}, entries: [] }));
            localStorage.setItem('bulletin_last_modified', '1700000010000');

            await SyncService.disconnect();

            expect(providerDisconnect).toHaveBeenCalledTimes(1);
            expect(SyncService.lastSyncTime).toBeNull();
            expect(SyncService.remoteSyncTime).toBeNull();
            expect(SyncService._lastSyncState).toBeNull();
            expect(localStorage.getItem('bulletin_sync_provider')).toBeNull();
            expect(localStorage.getItem('bulletin_last_sync')).toBeNull();
            expect(localStorage.getItem('bulletin_last_sync_hash')).toBeNull();
            expect(localStorage.getItem('bulletin_last_sync_students')).toBeNull();
            expect(localStorage.getItem('bulletin_last_sync_classes')).toBeNull();
            expect(localStorage.getItem('bulletin_last_sync_roster')).toBeNull();
            expect(localStorage.getItem('bulletin_last_modified')).toBe('1700000010000');
        });

        it('GoogleDriveProvider.getMetadata() and read() should return null without creating a ghost file on an empty Drive', async () => {
            const list = vi.fn().mockResolvedValue({ result: { files: [] } });
            const create = vi.fn();
            const get = vi.fn();
            window.gapi = { client: { drive: { files: { list, create, get } } } };

            expect(await GoogleDriveProvider.getMetadata()).toBeNull();
            expect(await GoogleDriveProvider.read()).toBeNull();
            expect(create).not.toHaveBeenCalled();
            expect(get).not.toHaveBeenCalled();
        });

        it('GoogleDriveProvider.getMetadata() should ignore 0-byte ghost files and return metadata when file has content', async () => {
            const list = vi.fn().mockResolvedValue({ result: { files: [{ id: 'file-1' }] } });
            const get = vi.fn()
                .mockResolvedValueOnce({ result: { modifiedTime: '2026-10-29T12:00:00Z', size: '0' } })
                .mockResolvedValueOnce({ result: { modifiedTime: '2026-10-29T13:04:00Z', size: '2048' } });
            window.gapi = { client: { drive: { files: { list, get, create: vi.fn() } } } };

            expect(await GoogleDriveProvider.getMetadata()).toBeNull();
            expect(await GoogleDriveProvider.getMetadata()).toEqual({
                lastModified: '2026-10-29T13:04:00Z',
                size: 2048
            });
            GoogleDriveProvider._fileId = null;
        });

        it('SyncService.refreshStatus() should clear remoteSyncTime when getMetadata() returns null', async () => {
            SyncService._wasConfigured = true;
            SyncService._isOnline = true;
            SyncService.currentProviderName = 'google';
            SyncService.remoteSyncTime = 1700000000000;
            SyncService._provider = {
                isConnected: () => true,
                getMetadata: vi.fn().mockResolvedValue(null)
            };

            await SyncService.refreshStatus();

            expect(SyncService.remoteSyncTime).toBeNull();
            SyncService._wasConfigured = false;
        });
    });

    describe('GoogleDriveProvider._handleApiError()', () => {
        const apiError = (code, reason, message = 'Google error') => ({
            status: code,
            result: { error: { code, message, errors: [{ reason }] } }
        });

        beforeEach(() => {
            GoogleDriveProvider._token = { access_token: 'valid-token', expiry: Date.now() + 3600000 };
            sessionStorage.setItem('bulletin_google_token', JSON.stringify(GoogleDriveProvider._token));
            localStorage.setItem('bulletin_google_user', JSON.stringify({ email: 'prof@ac-paris.fr' }));
        });

        it.each([
            ['403 rate limit', apiError(403, 'userRateLimitExceeded', 'User Rate Limit Exceeded')],
            ['403 storage quota', apiError(403, 'storageQuotaExceeded')],
            ['500 with "auth" in message', apiError(500, 'backendError', 'OAuth backend unavailable')],
            ['network failure', new TypeError('Failed to fetch')]
        ])('should keep the session on transient error (%s)', (_label, error) => {
            const err = GoogleDriveProvider._handleApiError(error);
            expect(err.isAuthError).toBe(false);
            expect(GoogleDriveProvider._needsReconnect).toBe(false);
            expect(GoogleDriveProvider.isConnected()).toBe(true);
            expect(sessionStorage.getItem('bulletin_google_token')).not.toBeNull();
        });

        it('should treat 403 insufficientPermissions as auth error but keep the cached profile for login_hint', () => {
            const err = GoogleDriveProvider._handleApiError(apiError(403, 'insufficientPermissions'));
            expect(err.isAuthError).toBe(true);
            expect(GoogleDriveProvider._token).toBeNull();
            expect(sessionStorage.getItem('bulletin_google_token')).toBeNull();
            expect(localStorage.getItem('bulletin_google_token')).toBeNull();
            expect(JSON.parse(localStorage.getItem('bulletin_google_user')).email).toBe('prof@ac-paris.fr');
        });

        it('write() should not log out on a 403 rate limit returned by fetch', async () => {
            GoogleDriveProvider._fileId = 'file-1';
            vi.spyOn(globalThis, 'fetch').mockResolvedValue({
                ok: false,
                status: 403,
                json: () => Promise.resolve(apiError(403, 'rateLimitExceeded', 'Rate Limit Exceeded').result)
            });
            vi.spyOn(console, 'error').mockImplementation(() => {});

            await expect(GoogleDriveProvider.write({})).rejects.toMatchObject({ status: 403, isAuthError: false });
            expect(GoogleDriveProvider.isConnected()).toBe(true);
            GoogleDriveProvider._fileId = null;
        });

        it('write() should flag a 401 returned by fetch as auth error', async () => {
            GoogleDriveProvider._fileId = 'file-1';
            vi.spyOn(globalThis, 'fetch').mockResolvedValue({
                ok: false,
                status: 401,
                json: () => Promise.resolve(apiError(401, 'authError', 'Invalid Credentials').result)
            });
            vi.spyOn(console, 'error').mockImplementation(() => {});

            await expect(GoogleDriveProvider.write({})).rejects.toMatchObject({ status: 401, isAuthError: true });
            expect(GoogleDriveProvider.isConnected()).toBe(false);
            GoogleDriveProvider._fileId = null;
        });

        it('should detect 401 error, mark needsReconnect, remove token, and return Error with message', () => {
            GoogleDriveProvider._token = { access_token: 'old-token' };
            sessionStorage.setItem('bulletin_google_token', 'old-token');

            const gapiError = {
                status: 401,
                result: {
                    error: {
                        code: 401,
                        message: 'Request had invalid authentication credentials.',
                        status: 'UNAUTHENTICATED'
                    }
                }
            };

            const err = GoogleDriveProvider._handleApiError(gapiError);
            expect(err).toBeInstanceOf(Error);
            expect(err.message).toBe('Request had invalid authentication credentials.');
            expect(err.isAuthError).toBe(true);
            expect(GoogleDriveProvider._needsReconnect).toBe(true);
            expect(GoogleDriveProvider._token).toBeNull();
            expect(sessionStorage.getItem('bulletin_google_token')).toBeNull();
            expect(localStorage.getItem('bulletin_google_token')).toBeNull();
        });

        it('should provide default session expired message if raw error has no message', () => {
            const gapiError = { status: 401 };
            const err = GoogleDriveProvider._handleApiError(gapiError);
            expect(err.message).toBe('Session Google Drive expirée. Veuillez vous reconnecter.');
            expect(err.isAuthError).toBe(true);
        });
    });

    describe('SyncService.mergeAndSync()', () => {
        it('should throw an error if no provider is connected', async () => {
            await expect(SyncService.mergeAndSync()).rejects.toThrow('Aucun provider connecté');
        });

        it('should take a pre-restore snapshot, merge remote data, and forceUpload', async () => {
            const { StorageManager } = await import('../managers/StorageManager.js');
            const mockRemoteData = { generatedResults: [{ id: 's1' }] };

            SyncService._provider = {
                read: vi.fn().mockResolvedValue(mockRemoteData),
                write: vi.fn().mockResolvedValue({ success: true })
            };
            vi.spyOn(SyncService, 'forceUpload').mockResolvedValue({ success: true });
            vi.spyOn(SyncService, '_updateCloudIndicator').mockImplementation(() => {});

            const res = await SyncService.mergeAndSync();

            expect(StorageManager.savePreRestoreSnapshot).toHaveBeenCalled();
            expect(StorageManager.mergeRemoteData).toHaveBeenCalledWith(mockRemoteData, { skipSnapshot: true });
            expect(SyncService.forceUpload).toHaveBeenCalled();
            expect(res.success).toBe(true);
            expect(res.stats.addedStudents).toBe(1);
        });
    });

    describe('SyncService.getUserInfo() & GoogleDriveProvider.getUserInfo()', () => {
        it('should return null when not connected', async () => {
            expect(await SyncService.getUserInfo()).toBeNull();
            expect(await GoogleDriveProvider.getUserInfo()).toBeNull();
        });

        it('should return cached user from localStorage even when provider is instantiated with an expired session', async () => {
            const userProfile = { displayName: 'Professeur Test', email: 'prof@ac-paris.fr', photo: 'https://photo.jpg' };
            localStorage.setItem('bulletin_google_user', JSON.stringify(userProfile));
            SyncService._provider = GoogleDriveProvider;
            GoogleDriveProvider._token = null;

            expect(await GoogleDriveProvider.getUserInfo()).toEqual(userProfile);
            expect(await SyncService.getUserInfo()).toEqual(userProfile);
        });

        it('getConnectionState() should distinguish connected, expired, local (offline) and disconnected', () => {
            expect(SyncService.getConnectionState()).toBe('disconnected');

            SyncService._wasConfigured = true;
            SyncService._isOnline = true;
            expect(SyncService.getConnectionState()).toBe('expired');

            SyncService._isOnline = false;
            expect(SyncService.getConnectionState()).toBe('local');
        });

        it('GoogleDriveProvider.disconnect() should clear bulletin_google_user and session token', async () => {
            sessionStorage.setItem('bulletin_google_token', JSON.stringify({ access_token: 'abc' }));
            localStorage.setItem('bulletin_google_token', JSON.stringify({ access_token: 'legacy' }));
            localStorage.setItem('bulletin_google_user', JSON.stringify({ displayName: 'Test' }));

            await GoogleDriveProvider.disconnect();

            expect(sessionStorage.getItem('bulletin_google_token')).toBeNull();
            expect(localStorage.getItem('bulletin_google_token')).toBeNull();
            expect(localStorage.getItem('bulletin_google_user')).toBeNull();
        });
    });

    describe('SyncService.getRemoteBackupSummary() and loadFromCloud()', () => {
        it('should update remoteSyncTime and _lastSyncState when reading remote backup summary', async () => {
            const mockRemote = {
                _meta: { exportedAt: '2026-09-23T14:30:00.000Z' },
                generatedResults: [{ id: 1 }, { id: 2 }],
                classes: [{ id: 'c1' }]
            };
            SyncService.lastSyncTime = new Date('2026-09-22T10:00:00.000Z').getTime();
            localStorage.setItem('bulletin_last_sync', String(SyncService.lastSyncTime));
            localStorage.setItem('bulletin_last_modified', String(SyncService.lastSyncTime));
            localStorage.setItem('bulletin_last_sync_hash', 'mock-hash');
            SyncService.currentProviderName = 'google';
            SyncService._provider = {
                read: vi.fn().mockResolvedValue(mockRemote)
            };

            const summary = await SyncService.getRemoteBackupSummary();
            expect(summary.success).toBe(true);
            expect(SyncService.remoteSyncTime).toBe(new Date('2026-09-23T14:30:00.000Z').getTime());
            expect(SyncService._lastSyncState).toBe('cloud-changes');
        });
        it('should return backup summary without applying it', async () => {
            const mockRemote = {
                _meta: { exportedAt: '2026-09-23T14:30:00.000Z' },
                generatedResults: [{ id: 1 }, { id: 2 }],
                classes: [{ id: 'c1' }]
            };
            SyncService.currentProviderName = 'google';
            SyncService._provider = {
                read: vi.fn().mockResolvedValue(mockRemote)
            };

            const summary = await SyncService.getRemoteBackupSummary();
            expect(summary.success).toBe(true);
            expect(summary.studentCount).toBe(2);
            expect(summary.classCount).toBe(1);
            expect(summary.providerLabel).toBe('Google Drive');
            expect(summary.remoteData).toBe(mockRemote);
        });

        it('should return success false if remote has no valid data', async () => {
            SyncService.currentProviderName = 'google';
            SyncService._provider = {
                read: vi.fn().mockResolvedValue(null)
            };

            const summary = await SyncService.getRemoteBackupSummary();
            expect(summary.success).toBe(false);
        });

        it('loadFromCloud should use prefetchedRemoteData without calling read()', async () => {
            const prefetched = {
                generatedResults: [{ id: 1 }],
                classes: []
            };
            const readSpy = vi.fn();
            SyncService._provider = { read: readSpy };
            vi.spyOn(SyncService, 'forceDownload').mockResolvedValue({ count: 1 });

            const res = await SyncService.loadFromCloud(prefetched);
            expect(readSpy).not.toHaveBeenCalled();
            expect(SyncService.forceDownload).toHaveBeenCalledWith(prefetched);
            expect(res.success).toBe(true);
        });
    });

    describe('SyncService._updateCloudIndicator() & Header Menu Button State', () => {
        let menuBtn, saveBtn, loadBtn;

        beforeEach(() => {
            document.body.innerHTML = `
                <button id="headerMenuBtn"></button>
                <button id="cloudSaveMenuBtn"><iconify-icon></iconify-icon><span class="cloud-save-label"></span><span id="cloudSaveHint"></span></button>
                <button id="cloudLoadMenuBtn"><span id="cloudLoadHint"></span></button>
                <button id="cloudConnectBtn"></button>
                <div id="cloudSeparator"></div>
            `;
            menuBtn = document.getElementById('headerMenuBtn');
            saveBtn = document.getElementById('cloudSaveMenuBtn');
            loadBtn = document.getElementById('cloudLoadMenuBtn');
            SyncService.remoteSyncTime = null;
        });

        it('should show single "Reconnecter" item (hiding Restore) with "Session expirée" hint when session is expired and data is in-sync', () => {
            SyncService._wasConfigured = true;
            SyncService.currentProviderName = 'google';
            SyncService.lastSyncTime = 1000;
            localStorage.setItem('bulletin_last_sync', '1000');
            localStorage.setItem('bulletin_last_modified', '1000');
            localStorage.setItem('bulletin_last_sync_hash', 'mock-hash');

            SyncService._updateCloudIndicator('expired');

            const saveHint = document.getElementById('cloudSaveHint');
            expect(menuBtn.classList.contains('has-cloud-warning')).toBe(false);
            expect(menuBtn.classList.contains('has-cloud-reminder')).toBe(false);
            expect(saveBtn.classList.contains('disabled')).toBe(false);
            expect(saveBtn.dataset.cloudMode).toBe('reconnect');
            expect(saveBtn.querySelector('iconify-icon').getAttribute('icon')).toBe('logos:google-drive');
            expect(saveBtn.querySelector('.cloud-save-label').textContent).toBe('Reconnecter');
            expect(loadBtn.style.display).toBe('none');
            expect(saveHint.style.display).toBe('block');
            expect(saveHint.textContent).toBe('Session expirée');
            expect(saveHint.classList.contains('hint-warning')).toBe(true);
        });

        it('should apply has-cloud-warning and keep logos:google-drive icon when session is expired and local changes exist', () => {
            SyncService._wasConfigured = true;
            SyncService.currentProviderName = 'google';
            SyncService.lastSyncTime = 1000;
            localStorage.setItem('bulletin_last_sync', '1000');
            localStorage.setItem('bulletin_last_modified', '2000');
            localStorage.setItem('bulletin_last_sync_hash', 'old-synced-hash');

            SyncService._updateCloudIndicator('expired');

            const saveHint = document.getElementById('cloudSaveHint');
            expect(menuBtn.classList.contains('has-cloud-warning')).toBe(true);
            expect(menuBtn.classList.contains('has-cloud-reminder')).toBe(false);
            expect(saveBtn.classList.contains('cloud-action-recommended')).toBe(false);
            expect(saveBtn.querySelector('iconify-icon').getAttribute('icon')).toBe('logos:google-drive');
            expect(saveHint.textContent).toBe('Non sauvegardé');
            expect(saveHint.classList.contains('hint-warning')).toBe(true);
        });

        it('should mount a single unified spinner while syncing and restore icon when returning to connected', () => {
            SyncService._wasConfigured = true;
            SyncService.currentProviderName = 'google';

            SyncService._updateCloudIndicator('syncing');
            SyncService._updateCloudIndicator('syncing');

            expect(saveBtn.querySelectorAll(':scope > .ui-spinner')).toHaveLength(1);
            expect(saveBtn.querySelector('iconify-icon').hidden).toBe(true);

            SyncService._updateCloudIndicator('connected');

            expect(saveBtn.querySelector(':scope > .ui-spinner')).toBeNull();
            expect(saveBtn.querySelector('iconify-icon').hidden).toBe(false);
            expect(saveBtn.querySelector('iconify-icon').getAttribute('icon')).toBe('lucide:cloud-upload');
        });

        it('should dynamically toggle has-cloud-warning via refreshLocalIndicator when data changes or reverts while expired', () => {
            SyncService._wasConfigured = true;
            SyncService._isOnline = true;
            SyncService.currentProviderName = 'google';
            SyncService.lastSyncTime = 1000;
            localStorage.setItem('bulletin_last_sync', '1000');
            localStorage.setItem('bulletin_last_modified', '1000');
            localStorage.setItem('bulletin_last_sync_hash', 'mock-hash');

            SyncService._updateCloudIndicator('expired');
            expect(menuBtn.classList.contains('has-cloud-warning')).toBe(false);

            // Simulate a local data change (hash differs from sync hash)
            localStorage.setItem('bulletin_last_sync_hash', 'old-hash');
            localStorage.setItem('bulletin_last_modified', '2000');
            SyncService.refreshLocalIndicator();
            expect(menuBtn.classList.contains('has-cloud-warning')).toBe(true);

            // Simulate reverting local data back to synced state
            localStorage.setItem('bulletin_last_sync_hash', 'mock-hash');
            SyncService.refreshLocalIndicator();
            expect(menuBtn.classList.contains('has-cloud-warning')).toBe(false);
        });

        it('should disable Save/Restore (with aria-disabled) only when offline with a configured provider', () => {
            SyncService._wasConfigured = true;
            SyncService.currentProviderName = 'google';

            SyncService._updateCloudIndicator('local');

            const saveHint = document.getElementById('cloudSaveHint');
            expect(menuBtn.classList.contains('has-cloud-warning')).toBe(false);
            expect(saveBtn.classList.contains('disabled')).toBe(true);
            expect(loadBtn.classList.contains('disabled')).toBe(true);
            expect(saveBtn.getAttribute('aria-disabled')).toBe('true');
            expect(loadBtn.getAttribute('data-tooltip')).toBe('Mode hors-ligne');
            expect(saveHint.style.display).toBe('block');
            expect(saveHint.textContent).toBe('Mode hors-ligne');
        });

        it('should show actionable "Non sauvegardé" hint and accent Save when connected with local changes', () => {
            SyncService._wasConfigured = true;
            SyncService.currentProviderName = 'google';
            SyncService.lastSyncTime = 1000;
            localStorage.setItem('bulletin_last_sync', '1000');
            localStorage.setItem('bulletin_last_modified', '2000');

            SyncService._updateCloudIndicator('connected');

            expect(document.getElementById('cloudSaveHint').textContent).toBe('Non sauvegardé');
            expect(saveBtn.classList.contains('cloud-action-recommended')).toBe(true);
            expect(document.getElementById('cloudLoadHint').style.display).toBe('none');
        });

        it('should show amber hints on both items when connected in conflict', () => {
            SyncService._wasConfigured = true;
            SyncService.currentProviderName = 'google';
            SyncService.lastSyncTime = 1000;
            SyncService.remoteSyncTime = 100000;
            localStorage.setItem('bulletin_last_sync', '1000');
            localStorage.setItem('bulletin_last_modified', '2000');

            SyncService._updateCloudIndicator('connected');

            const saveHint = document.getElementById('cloudSaveHint');
            const loadHint = document.getElementById('cloudLoadHint');
            expect(saveHint.textContent).toBe('Non sauvegardé');
            expect(loadHint.textContent).toBe('Cloud plus récent');
            expect(saveHint.classList.contains('hint-warning')).toBe(true);
            expect(loadHint.classList.contains('hint-warning')).toBe(true);
            expect(menuBtn.classList.contains('has-cloud-conflict')).toBe(true);
        });

        it('should return local immediately in refreshStatus when offline', async () => {
            SyncService._isOnline = false;
            SyncService._wasConfigured = true;
            localStorage.setItem('bulletin_sync_provider', 'google');
            const connectSpy = vi.spyOn(SyncService, 'connect');

            const res = await SyncService.refreshStatus({ showChecking: true });

            expect(res).toBe('local');
            expect(connectSpy).not.toHaveBeenCalled();
            expect(document.getElementById('cloudSaveHint').textContent).toBe('Mode hors-ligne');
        });

        it('should share a single in-flight remote check between concurrent refreshStatus callers', async () => {
            SyncService._wasConfigured = true;
            SyncService._isOnline = true;
            SyncService.currentProviderName = 'google';
            let resolveMeta;
            const getMetadata = vi.fn(() => new Promise((resolve) => { resolveMeta = resolve; }));
            SyncService._provider = { isConnected: () => true, getMetadata };

            const first = SyncService.refreshStatus({ showChecking: true });
            const second = SyncService.refreshStatus();
            expect(second).toBe(first);

            resolveMeta({ lastModified: new Date(5000).toISOString() });
            await Promise.all([first, second]);

            expect(getMetadata).toHaveBeenCalledTimes(1);
            expect(SyncService._statusCheck).toBeNull();
        });

        it('should display the "Vérification…" spinner in refreshStatus when showChecking is true (including on concurrent calls)', async () => {
            SyncService._wasConfigured = true;
            SyncService._isOnline = true;
            SyncService.currentProviderName = 'google';
            SyncService.lastSyncTime = 1000;
            let resolveMeta;
            SyncService._provider = { isConnected: () => true, getMetadata: () => new Promise((resolve) => { resolveMeta = resolve; }) };
            const saveHint = document.getElementById('cloudSaveHint');
            saveHint.textContent = 'Non sauvegardé';

            // 1. Background refresh without showChecking, followed by menu open with showChecking: true
            const bgPending = SyncService.refreshStatus();
            await Promise.resolve();
            expect(saveHint.textContent).toBe('Non sauvegardé');

            const menuPending = SyncService.refreshStatus({ showChecking: true });
            expect(saveHint.textContent).toBe('Vérification…');
            expect(saveHint.querySelector('.ui-spinner')).not.toBeNull();
            resolveMeta(null);
            await Promise.all([bgPending, menuPending]);
            expect(saveHint.textContent).toBe('✓ À jour');
        });

        it('should trigger refreshStatus when coming back online if provider was not initialized while offline', () => {
            SyncService._isOnline = false;
            SyncService._wasConfigured = true;
            SyncService._provider = null;
            const refreshSpy = vi.spyOn(SyncService, 'refreshStatus').mockResolvedValue('in-sync');

            SyncService._handleNetworkChange(true);

            expect(SyncService._isOnline).toBe(true);
            expect(refreshSpy).toHaveBeenCalled();
        });

        it('should remove has-cloud-warning and apply has-cloud-reminder when connected with local changes', () => {
            SyncService._wasConfigured = true;
            SyncService.currentProviderName = 'google';
            SyncService.lastSyncTime = 1000;
            localStorage.setItem('bulletin_last_sync', '1000');
            localStorage.setItem('bulletin_last_modified', '2000');

            SyncService._updateCloudIndicator('connected');

            expect(menuBtn.classList.contains('has-cloud-warning')).toBe(false);
            expect(menuBtn.classList.contains('has-cloud-reminder')).toBe(true);
        });

        it('should detect local changes when data hash differs from sync hash even if lMod <= lSync', () => {
            SyncService._wasConfigured = true;
            SyncService.currentProviderName = 'google';
            SyncService.lastSyncTime = 2000;
            localStorage.setItem('bulletin_last_sync', '2000');
            localStorage.setItem('bulletin_last_modified', '2000'); // same as sync time
            localStorage.setItem('bulletin_last_sync_hash', 'old-synced-hash');

            // StorageManager.computeCurrentDataHash returns 'mock-hash' (different from 'old-synced-hash')
            const state = SyncService._computeSyncState();
            expect(state).toBe('local-changes');
        });

        it('should clear all cloud indicators on disconnected or unconfigured local', () => {
            SyncService._wasConfigured = false;
            menuBtn.classList.add('has-cloud-warning', 'has-cloud-reminder');

            SyncService._updateCloudIndicator('local');

            expect(menuBtn.classList.contains('has-cloud-warning')).toBe(false);
            expect(menuBtn.classList.contains('has-cloud-reminder')).toBe(false);
        });

        it('should return cloud-changes instead of in-sync when local students are 0 but bulletin_last_sync_students > 0', async () => {
            const { runtimeState } = await import('../state/State.js');
            runtimeState.data.generatedResults = [];
            runtimeState._dataPurgeDetected = false;

            SyncService.lastSyncTime = 2000;
            localStorage.setItem('bulletin_last_sync', '2000');
            localStorage.setItem('bulletin_last_modified', '2000');
            localStorage.setItem('bulletin_last_sync_hash', 'mock-hash');
            localStorage.setItem('bulletin_last_sync_students', '307');

            expect(SyncService._computeSyncState()).toBe('cloud-changes');
        });

        it('_getLocalData should request exportable settings with includeApiKeys: true for Cloud sync and exclude currentClassId', async () => {
            const { StorageManager } = await import('../managers/StorageManager.js');
            const { userSettings } = await import('../state/State.js');
            userSettings.academic.currentClassId = 'class-3a';
            StorageManager.getExportableSettings.mockReturnValue({ currentAIModel: 'albert-openweight-medium', theme: 'dark' });
            const payload = await SyncService._getLocalData();

            expect(StorageManager.getExportableSettings).toHaveBeenCalledWith({ includeApiKeys: true });
            expect(payload.settings).toEqual({ currentAIModel: 'albert-openweight-medium', theme: 'dark' });
            expect(payload.currentClassId).toBeUndefined();
        });

        it('forceDownload should pass remoteData object directly to importBackup with includeApiKeys: true', async () => {
            const { StorageManager } = await import('../managers/StorageManager.js');
            SyncService._provider = {
                read: vi.fn()
            };
            vi.spyOn(SyncService, '_updateCloudIndicator').mockImplementation(() => {});

            const remoteData = {
                settings: {
                    albertApiKey: 'sk-albert-test-123456',
                    currentAIModel: 'albert-openweight-medium',
                    subjects: { Français: {} }
                },
                classes: [{ id: 'c1', name: '3A' }],
                generatedResults: [{ id: 's1', nom: 'Dupont', prenom: 'Alice' }]
            };

            const res = await SyncService.forceDownload(remoteData);

            expect(StorageManager.importBackup).toHaveBeenCalledWith(remoteData, {
                mergeData: false,
                includeApiKeys: true,
                silent: true,
                skipSnapshot: true
            });
            expect(res).toEqual({ success: true, count: 2 });
        });

        it('forceUpload et forceDownload réinitialisent toujours SyncService.status à idle en cas d\'erreur', async () => {
            SyncService._provider = {
                write: vi.fn().mockRejectedValue(new Error('Timeout upload')),
                read: vi.fn().mockRejectedValue(new Error('Timeout read'))
            };

            await expect(SyncService.forceUpload()).rejects.toThrow('Timeout upload');
            expect(SyncService.status).toBe('idle');

            await expect(SyncService.forceDownload()).rejects.toThrow('Timeout read');
            expect(SyncService.status).toBe('idle');
        });

        it('connect() should not expose _provider or isConnected() before authorize() resolves', async () => {
            let resolveAuth;
            const authorizeSpy = vi.spyOn(GoogleDriveProvider, 'authorize').mockImplementation(() => new Promise((resolve) => {
                resolveAuth = resolve;
            }));
            vi.spyOn(GoogleDriveProvider, 'isConnected').mockReturnValue(true);
            vi.spyOn(SyncService, 'checkRemoteStatus').mockResolvedValue('in-sync');

            const pending = SyncService.connect('google', { silent: true });

            await vi.waitFor(() => expect(authorizeSpy).toHaveBeenCalledTimes(1));
            expect(SyncService._provider).toBeNull();
            expect(SyncService.isConnected()).toBe(false);

            resolveAuth(true);
            await expect(pending).resolves.toBe(true);
            expect(SyncService._provider).toBe(GoogleDriveProvider);
            expect(SyncService.isConnected()).toBe(true);
        });

        it('refreshStatus({ strict: true }) should throw on remote error without clearing remoteSyncTime, while passive refreshStatus degrades gracefully', async () => {
            SyncService._wasConfigured = true;
            SyncService._isOnline = true;
            SyncService.currentProviderName = 'google';
            SyncService.remoteSyncTime = 1700000000000;
            SyncService._lastSyncState = 'local-changes';
            SyncService._provider = {
                isConnected: () => true,
                getMetadata: vi.fn().mockRejectedValue(new Error('Network down'))
            };
            vi.spyOn(console, 'warn').mockImplementation(() => {});

            // Passive check degrades gracefully without erasing remoteSyncTime
            await expect(SyncService.refreshStatus()).resolves.toBe('cloud-changes');
            expect(SyncService.remoteSyncTime).toBe(1700000000000);

            // Strict check throws so save is blocked instead of silently bypassing conflict detection
            await expect(SyncService.refreshStatus({ strict: true })).rejects.toThrow('Impossible de vérifier l\'état Cloud avant sauvegarde : Network down');
            expect(SyncService.remoteSyncTime).toBe(1700000000000);
        });

        it('refreshStatus({ strict: true }) should never reuse an in-flight passive check', async () => {
            SyncService._wasConfigured = true;
            SyncService._isOnline = true;
            SyncService.currentProviderName = 'google';
            let resolvePassive;
            const getMetadata = vi.fn()
                .mockImplementationOnce(() => new Promise((resolve) => { resolvePassive = resolve; }))
                .mockResolvedValueOnce({ lastModified: new Date(9000).toISOString() });
            SyncService._provider = {
                isConnected: () => true,
                getMetadata
            };

            const passive = SyncService.refreshStatus();
            await vi.waitFor(() => expect(getMetadata).toHaveBeenCalledTimes(1));

            const strict = SyncService.refreshStatus({ strict: true });
            expect(strict).not.toBe(passive);

            await expect(strict).resolves.toBeDefined();
            expect(getMetadata).toHaveBeenCalledTimes(2);
            expect(SyncService.remoteSyncTime).toBe(9000);

            resolvePassive({ lastModified: new Date(9000).toISOString() });
            await expect(passive).resolves.toBeDefined();
        });
    });
});
