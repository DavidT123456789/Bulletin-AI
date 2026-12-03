/**
 * @fileoverview Google Drive provider for cloud sync.
 * Uses Google Drive API with AppData folder (hidden from user).
 * 
 * @module services/providers/GoogleDriveProvider
 */

import { SafeStorage, STORAGE_KEYS } from '../../utils/SafeStorage.js';
import { Utils } from '../../utils/Utils.js';

const DRIVE_REQUEST_TIMEOUT_MS = 20000;
const DRIVE_UPLOAD_TIMEOUT_MS = 120000;
const DRIVE_PROFILE_TIMEOUT_MS = 10000;
const GAPI_LOAD_TIMEOUT_MS = 15000;

// Google API configuration
const GOOGLE_CLIENT_ID = '685675322524-qgc51t16ebv68ljcoi5re8mhfmkh1094.apps.googleusercontent.com';
const GOOGLE_API_KEY = ''; // Optional: for additional API calls
const GOOGLE_SCOPES = 'https://www.googleapis.com/auth/drive.appdata';
const SYNC_FILENAME = 'bulletin-ai-sync.json';
/** 403 reasons that really mean the session must be renewed (others: rate limit, quota…) */
const AUTH_ERROR_REASONS = ['authError', 'insufficientPermissions'];

/** @type {boolean} Enable debug logs (set to false for production) */
const DEBUG = false;

/**
 * Google Drive sync provider.
 * Stores data in the hidden AppData folder (only this app can access).
 */
export const GoogleDriveProvider = {
    name: 'google',
    displayName: 'Google Drive',
    icon: 'logos:google-drive',

    /** @type {Object|null} Google token */
    _token: null,

    /** @type {string|null} File ID of the sync file */
    _fileId: null,

    /** @type {Promise<void>|null} In-flight GSI script load promise */
    _gsiLoadPromise: null,

    /** @type {Promise<void>|null} In-flight GAPI client load promise */
    _gapiLoadPromise: null,

    // =========================================================================
    // AUTHENTICATION
    // =========================================================================

    /**
     * Check if Google API script is loaded.
     * @private
     */
    _ensureGapiLoaded() {
        if (window.google?.accounts?.oauth2) {
            return Promise.resolve();
        }
        if (this._gsiLoadPromise) {
            return this._gsiLoadPromise;
        }

        this._gsiLoadPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            const cleanupFailure = (err) => {
                clearTimeout(timeout);
                this._gsiLoadPromise = null;
                script.remove?.();
                reject(err);
            };
            const timeout = setTimeout(() => cleanupFailure(new Error('Google API load timeout')), 8000);

            // Load Google Identity Services
            script.src = 'https://accounts.google.com/gsi/client';
            script.onload = () => {
                clearTimeout(timeout);
                this._gsiLoadPromise = null;
                resolve();
            };
            script.onerror = () => cleanupFailure(new Error('Failed to load Google API'));
            document.head.appendChild(script);
        });

        return this._gsiLoadPromise;
    },

    /**
     * Load the GAPI client library for Drive API.
     * @private
     */
    async _loadGapiClient() {
        if (window.gapi?.client?.drive) {
            return;
        }
        if (this._gapiLoadPromise) {
            return this._gapiLoadPromise;
        }

        this._gapiLoadPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            const cleanupFailure = (err) => {
                clearTimeout(timeout);
                this._gapiLoadPromise = null;
                script.remove?.();
                reject(err);
            };
            const timeout = setTimeout(() => cleanupFailure(new Error('GAPI client load timeout')), GAPI_LOAD_TIMEOUT_MS);

            script.src = 'https://apis.google.com/js/api.js';
            script.onload = () => {
                window.gapi.load('client', async () => {
                    try {
                        await window.gapi.client.init({
                            apiKey: GOOGLE_API_KEY,
                            discoveryDocs: ['https://www.googleapis.com/discovery/v1/apis/drive/v3/rest'],
                        });
                        clearTimeout(timeout);
                        this._gapiLoadPromise = null;
                        resolve();
                    } catch (e) {
                        cleanupFailure(e);
                    }
                });
            };
            script.onerror = () => cleanupFailure(new Error('Failed to load GAPI'));
            document.head.appendChild(script);
        });

        return this._gapiLoadPromise;
    },

    /**
     * Purge any legacy OAuth access token previously persisted in localStorage.
     * @private
     */
    _purgeLegacyLocalToken() {
        SafeStorage.remove(STORAGE_KEYS.GOOGLE_TOKEN);
    },

    /**
     * Authorize with Google.
     * @param {Object} options - { silent: boolean, forcePrompt: boolean }
     * @returns {Promise<boolean>} Success
     */
    async authorize(options = {}) {
        try {
            this._purgeLegacyLocalToken();

            // Check for saved session token first (avoids loading external Google scripts at boot if token is missing or expired)
            const savedToken = SafeStorage.getSession(STORAGE_KEYS.GOOGLE_TOKEN);
            let hasValidSavedToken = false;
            if (savedToken) {
                const parsedToken = SafeStorage.getSessionJSON(STORAGE_KEYS.GOOGLE_TOKEN, null, { removeOnCorrupt: true });
                if (parsedToken) {
                    this._token = parsedToken;
                    if (this._token.expiry && (Date.now() + 60000) < this._token.expiry) {
                        hasValidSavedToken = true;
                    } else {
                        this._needsReconnect = true;
                    }
                } else {
                    this._token = null;
                }
            }

            // In silent mode, never try to open OAuth popup and skip loading GAPI/GSI if token is missing or expired
            if (options.silent && !hasValidSavedToken) {
                const hasKnownAccount = Boolean(
                    savedToken ||
                    this._readCachedUser() ||
                    SafeStorage.get(STORAGE_KEYS.SYNC_PROVIDER) === 'google'
                );
                if (hasKnownAccount) {
                    this._needsReconnect = true;
                }
                return false;
            }

            const gapiClientPromise = this._loadGapiClient();
            gapiClientPromise.catch(() => {});
            await this._ensureGapiLoaded();

            if (hasValidSavedToken) {
                await gapiClientPromise;
                window.gapi.client.setToken({ access_token: this._token.access_token });
                return true;
            }

            // Request new authorization (or refresh expired token)
            // login_hint targets the known account so Google skips the account chooser and closes the popup by itself
            const knownEmail = this._readCachedUser()?.email;
            return new Promise((resolve) => {
                const tokenClient = window.google.accounts.oauth2.initTokenClient({
                    client_id: GOOGLE_CLIENT_ID,
                    scope: GOOGLE_SCOPES,
                    ...(knownEmail && { login_hint: knownEmail }),
                    callback: async (tokenResponse) => {
                        if (tokenResponse.error) {
                            // If silent refresh failed and we had a saved token, try with consent
                            if (options.silent && savedToken && tokenResponse.error === 'interaction_required') {

                                // Mark that reconnection is needed
                                this._needsReconnect = true;
                            } else {
                                console.error('[GoogleDrive] Auth error:', tokenResponse.error);
                            }
                            resolve(false);
                            return;
                        }

                        try {
                            await gapiClientPromise;
                        } catch (error) {
                            console.error('[GoogleDrive] GAPI client load failed:', error);
                            resolve(false);
                            return;
                        }

                        this._token = {
                            access_token: tokenResponse.access_token,
                            expiry: Date.now() + (tokenResponse.expires_in * 1000)
                        };

                        SafeStorage.setSessionJSON(STORAGE_KEYS.GOOGLE_TOKEN, this._token);
                        this._purgeLegacyLocalToken();
                        window.gapi.client.setToken({ access_token: this._token.access_token });
                        this._needsReconnect = false;
                        this.getUserInfo().catch(() => {});
                        resolve(true);
                    },
                    error_callback: () => {
                        // Called when user closes popup OR access is denied
                        resolve(false);
                    },
                });

                // If forcePrompt is requested, ask for consent; if silent, use 'none';
                // if no account is cached (first connect or after disconnect), force Google's account chooser;
                // otherwise '' re-authenticates the known account without re-prompting.
                const prompt = options.forcePrompt
                    ? 'consent'
                    : (options.silent ? 'none' : (knownEmail ? '' : 'select_account'));
                tokenClient.requestAccessToken({ prompt });
            });

        } catch (error) {
            console.error('[GoogleDrive] Authorization failed:', error);
            return false;
        }
    },

    /**
     * Check if reconnection is needed (token expired).
     * @returns {boolean}
     */
    needsReconnect() {
        return this._needsReconnect === true;
    },

    /**
     * Check if currently connected with a valid token.
     * Includes a 60-second safety buffer before expiry.
     * @returns {boolean}
     */
    isConnected() {
        if (!this._token) {
            this._token = SafeStorage.getSessionJSON(STORAGE_KEYS.GOOGLE_TOKEN, null);
        }
        return this._token !== null && (Date.now() + 60000) < (this._token.expiry || 0);
    },

    /**
     * Read the cached Google profile (survives token expiry, cleared on disconnect).
     * @private
     * @returns {{displayName: string, email: string, photo: string}|null}
     */
    _readCachedUser() {
        return SafeStorage.getJSON(STORAGE_KEYS.GOOGLE_USER, null, { removeOnCorrupt: true });
    },

    /**
     * Get user info (display name, email, photo) for the connected Google account.
     * Uses cached profile in localStorage if available, or fetches from Drive API about endpoint.
     * @returns {Promise<{displayName: string, email: string, photo: string}|null>}
     */
    async getUserInfo() {
        const cached = this._readCachedUser();
        if (cached) return cached;

        if (!this.isConnected()) {
            return null;
        }

        try {
            const token = this._token?.access_token;
            if (!token) return null;

            const res = await Utils.fetchWithTimeout('https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)', {
                headers: {
                    Authorization: `Bearer ${token}`
                }
            }, DRIVE_PROFILE_TIMEOUT_MS);

            if (res.ok) {
                const data = await res.json();
                if (data?.user) {
                    const info = {
                        displayName: data.user.displayName || '',
                        email: data.user.emailAddress || '',
                        photo: data.user.photoLink || ''
                    };
                    SafeStorage.setJSON(STORAGE_KEYS.GOOGLE_USER, info);
                    return info;
                }
            }
        } catch (e) {
            console.warn('[GoogleDrive] Could not fetch user profile:', e);
        }

        return null;
    },

    /**
     * Disconnect and clear tokens.
     */
    async disconnect() {
        if (this._token?.access_token && window.google?.accounts?.oauth2?.revoke) {
            window.google.accounts.oauth2.revoke(this._token.access_token);
        }
        this._token = null;
        this._fileId = null;
        this._needsReconnect = false;
        SafeStorage.removeSession(STORAGE_KEYS.GOOGLE_TOKEN);
        this._purgeLegacyLocalToken();
        SafeStorage.remove(STORAGE_KEYS.GOOGLE_USER);
    },

    // =========================================================================
    // ERROR HANDLING & HELPERS
    // =========================================================================

    /**
     * Normalize and handle Google API errors.
     * Only genuine session failures (401, or 403 with an auth reason) drop the token:
     * rate limits, quotas or network errors must not log the user out.
     * The cached profile is kept so the next authorization can target the same account.
     * @private
     * @param {*} error - Error caught from gapi or fetch (fetch errors carry the JSON body in .result)
     * @param {string} [defaultMsg='Erreur Google Drive'] - Default message
     * @returns {Error} Normalized error with .status and .isAuthError
     */
    _handleApiError(error, defaultMsg = 'Erreur Google Drive') {
        const apiError = error?.result?.error;
        const status = error?.status || apiError?.code;
        const reason = apiError?.errors?.[0]?.reason;
        const rawMsg = apiError?.message || error?.message;

        const isAuthError = status === 401 ||
                            apiError?.status === 'UNAUTHENTICATED' ||
                            (status === 403 && AUTH_ERROR_REASONS.includes(reason));

        if (isAuthError) {
            this._needsReconnect = true;
            this._token = null;
            SafeStorage.removeSession(STORAGE_KEYS.GOOGLE_TOKEN);
            this._purgeLegacyLocalToken();
        }

        const message = rawMsg || (isAuthError ? 'Session Google Drive expirée. Veuillez vous reconnecter.' : defaultMsg);
        const err = error instanceof Error ? error : new Error(message);
        err.message = message;
        err.status = status;
        err.isAuthError = isAuthError;
        return err;
    },

    // =========================================================================
    // FILE OPERATIONS
    // =========================================================================

    /**
     * Ensure GAPI Drive client is loaded and configured with the active access token.
     * @private
     */
    async _ensureGapiDriveReady() {
        if (!window.gapi?.client?.drive) {
            await this._loadGapiClient();
        }
        if (this._token?.access_token && typeof window.gapi?.client?.setToken === 'function') {
            const currentToken = window.gapi.client.getToken?.()?.access_token;
            if (currentToken !== this._token.access_token) {
                window.gapi.client.setToken({ access_token: this._token.access_token });
            }
        }
    },

    /**
     * Find (and optionally create) the sync file in AppData.
     * @param {Object} [options]
     * @param {boolean} [options.createIfMissing=true] - Create an empty file when absent (write path only)
     * @returns {Promise<string|null>}
     * @private
     */
    async _ensureFile({ createIfMissing = true } = {}) {
        if (this._fileId) return this._fileId;

        try {
            await this._ensureGapiDriveReady();

            // Search for existing file - sort by modifiedTime desc to ALWAYS get the newest file
            const response = await Utils.withTimeout(
                window.gapi.client.drive.files.list({
                    spaces: 'appDataFolder',
                    q: `name='${SYNC_FILENAME}' and trashed = false`,
                    fields: 'files(id, name, modifiedTime)',
                    orderBy: 'modifiedTime desc',
                    pageSize: 10
                }),
                DRIVE_REQUEST_TIMEOUT_MS,
                'Délai dépassé lors de la recherche sur Google Drive.'
            );

            const files = response.result.files || [];
            if (files.length > 0) {
                this._fileId = files[0].id;

                // Clean up any stale duplicate files if multiple exist in AppData
                if (files.length > 1) {
                    for (let i = 1; i < files.length; i++) {
                        try {
                            await window.gapi.client.drive.files.delete({ fileId: files[i].id });
                        } catch { /* best-effort cleanup */ }
                    }
                }

                return this._fileId;
            }

            if (!createIfMissing) {
                return null;
            }

            // Create new file
            const createResponse = await Utils.withTimeout(
                window.gapi.client.drive.files.create({
                    resource: {
                        name: SYNC_FILENAME,
                        parents: ['appDataFolder']
                    },
                    fields: 'id'
                }),
                DRIVE_REQUEST_TIMEOUT_MS,
                'Délai dépassé lors de la création du fichier sur Google Drive.'
            );

            this._fileId = createResponse.result.id;
            return this._fileId;

        } catch (error) {
            console.error('[GoogleDrive] File operation failed:', error);
            throw this._handleApiError(error, 'Impossible d\'accéder au fichier sur Google Drive');
        }
    },

    /**
     * Read sync data from Google Drive.
     * @returns {Promise<Object|null>}
     */
    async read() {
        try {
            // Invalidate cached fileId to ensure we always pick the newest file from Drive
            this._fileId = null;
            const fileId = await this._ensureFile({ createIfMissing: false });
            if (!fileId) return null;

            const response = await Utils.withTimeout(
                window.gapi.client.drive.files.get({
                    fileId: fileId,
                    alt: 'media'
                }),
                DRIVE_REQUEST_TIMEOUT_MS,
                'Délai dépassé lors de la lecture sur Google Drive.'
            );

            if (response.result && typeof response.result === 'object') {
                return response.result;
            }
            if (response.body) {
                return typeof response.body === 'string' ? JSON.parse(response.body) : response.body;
            }
            return null;

        } catch (error) {
            if (error?.status === 404) {
                return null; // File doesn't exist yet
            }
            console.error('[GoogleDrive] Read failed:', error);
            throw this._handleApiError(error, 'Impossible de lire les données sur Google Drive');
        }
    },

    /**
     * Write sync data to Google Drive.
     * @param {Object} data - Data to write
     */
    async write(data) {
        try {
            const usedCachedFileId = Boolean(this._fileId);
            let fileId = await this._ensureFile();
            const content = JSON.stringify(data);

            // Use multipart upload
            const boundary = '-------bulletin_sync_boundary';
            const metadata = {
                name: SYNC_FILENAME,
                mimeType: 'application/json'
            };

            const body = [
                `--${boundary}`,
                'Content-Type: application/json; charset=UTF-8',
                '',
                JSON.stringify(metadata),
                `--${boundary}`,
                'Content-Type: application/json',
                '',
                content,
                `--${boundary}--`
            ].join('\r\n');

            const upload = (targetFileId) => Utils.fetchWithTimeout(`https://www.googleapis.com/upload/drive/v3/files/${targetFileId}?uploadType=multipart`, {
                method: 'PATCH',
                headers: {
                    'Authorization': `Bearer ${this._token?.access_token}`,
                    'Content-Type': `multipart/related; boundary=${boundary}`
                },
                body: body
            }, DRIVE_UPLOAD_TIMEOUT_MS);

            let response = await upload(fileId);

            // If cached _fileId no longer exists on Drive (404), invalidate cache, re-acquire fileId, and retry once
            if (!response.ok && response.status === 404 && usedCachedFileId) {
                this._fileId = null;
                fileId = await this._ensureFile({ createIfMissing: true });
                response = await upload(fileId);
            }

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                const err = new Error(errorData?.error?.message || `Erreur Google Drive: HTTP ${response.status}`);
                err.status = response.status;
                err.result = errorData;
                throw err;
            }

        } catch (error) {
            console.error('[GoogleDrive] Write failed:', error);
            throw this._handleApiError(error, 'Impossible d\'enregistrer les données sur Google Drive');
        }
    },

    /**
     * Get metadata of the sync file.
     * @returns {Promise<{lastModified: string, size: number}|null>}
     */
    async getMetadata() {
        try {
            this._fileId = null;
            const fileId = await this._ensureFile({ createIfMissing: false });
            if (!fileId) return null;

            const response = await Utils.withTimeout(
                window.gapi.client.drive.files.get({
                    fileId: fileId,
                    fields: 'modifiedTime, size'
                }),
                DRIVE_REQUEST_TIMEOUT_MS,
                'Délai dépassé lors de la vérification sur Google Drive.'
            );

            const size = parseInt(response.result.size, 10) || 0;
            if (size === 0) return null;

            return {
                lastModified: response.result.modifiedTime,
                size
            };

        } catch (error) {
            if (error?.status === 404 || error?.result?.error?.code === 404) {
                return null;
            }
            console.error('[GoogleDrive] Metadata fetch failed:', error);
            throw this._handleApiError(error, 'Impossible de vérifier l\'état sur Google Drive');
        }
    }
};
