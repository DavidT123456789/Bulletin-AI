/**
 * @fileoverview Gestionnaire de stockage local (LocalStorage, IndexedDB) et de synchronisation Cloud.
 * 
 * Contrat de cycle de vie et rôles des clés LocalStorage utilisées pour la synchronisation :
 * 
 * 1. bulletin_sync_provider :
 *    - Rôle : Identifiant du fournisseur Cloud actif (ex: 'google').
 *    - Cycle de vie : Configuré à la connexion, persisté, supprimé lors d'une déconnexion/factory reset.
 * 
 * 2. bulletin_last_sync :
 *    - Rôle : Horodatage (timestamp MS) de la dernière action de synchronisation réussie (Push/Pull).
 *    - Cycle de vie : Mis à jour après chaque forceUpload ou forceDownload. Supprimé lors d'un factory reset.
 * 
 * 3. bulletin_last_modified :
 *    - Rôle : Horodatage (timestamp MS) de la dernière modification locale effectuée par l'utilisateur.
 *    - Cycle de vie : Mis à jour lors de modifications de données (via saveAppState). Alignée avec bulletin_last_sync après synchro.
 * 
 * 4. bulletin_last_sync_hash :
 *    - Rôle : Empreinte de données (hash JSON) de la configuration (hors DATA_HASH_IGNORED_KEYS) + des élèves au moment de la synchro.
 *    - Cycle de vie : Permet la détection de retour à l'état initial (modify -> cancel -> back to "À jour").
 *      Ré-alignée au premier chargement si aucune modification n'a été enregistrée depuis la synchro
 *      (migrations de format ou évolution de la composition de l'empreinte : pas de fausse alerte "Non sauvegardé").
 * 
 * 5. bulletin_device_id :
 *    - Rôle : Identifiant unique de l'appareil généré au premier démarrage.
 *    - Cycle de vie : Persisté indéfiniment pour la résolution de conflits de synchro, supprimé au factory reset.
 * 
 * @module managers/StorageManager
 */

import { appState, userSettings, runtimeState } from '../state/State.js';
import { CONFIG, APP_VERSION, DEFAULT_PROMPT_TEMPLATES, DEFAULT_IA_CONFIG, DEFAULT_EVOLUTION_THRESHOLDS, DEFAULT_PRIVACY_SETTINGS, DEFAULT_SEATING_STATUS_DOTS, PROVIDER_DEFAULT_MODELS, migrateLegacyModelId } from '../config/Config.js';
import { API_KEY_PROVIDER_IDS, getProviderForModel, hasValidApiKey } from '../config/providers.js';
import { OLLAMA_CONFIG } from '../config/aiRegistry.js';
import { DBService } from '../services/DBService.js';
import { Utils } from '../utils/Utils.js';
import { SafeStorage, STORAGE_KEYS } from '../utils/SafeStorage.js';
import { bus, EVENTS } from '../core/EventBus.js';
import { ClassManager } from './ClassManager.js';
import { ModalUI as ModalUIManager } from './ModalUIManager.js';
import { RestoreTransitionManager } from './RestoreTransitionManager.js';

let UI;
let App;

/** @const {string[]} Clés de paramètres correspondant aux clés API des fournisseurs Cloud */
const API_KEY_SETTINGS_KEYS = API_KEY_PROVIDER_IDS.map(id => `${id}ApiKey`);

/** @const {string[]} Clés propres à l'appareil (navigation, statut des clés API, Ollama) : jamais exportées ni envoyées au Cloud */
const DEVICE_ONLY_SETTINGS_KEYS = [
    'currentClassId',
    'currentPeriod',
    'currentSubject',
    'currentInputMode',
    'activeStatFilter',
    'apiKeyStatus',
    'validatedApiKeys',
    'ollamaBaseUrl',
    'ollamaInstalledModels',
    'ollamaEnabled'
];

/**
 * @const {string[]} Clés exclues de l'empreinte de données : clés propres à l'appareil + préférences d'affichage (thème, états de vue) restaurées
 * avec la sauvegarde sans compter comme une modification. Les autres préférences synchronisées (couleur
 * d'accentuation, pastilles du plan de classe…) font partie de l'empreinte.
 */
const DATA_HASH_IGNORED_KEYS = [...DEVICE_ONLY_SETTINGS_KEYS, 'theme', 'activeView', 'isAppreciationFullView'];

/**
 * Normalise `tokenUsage` au format canonique `{ appreciation, analysis }` de manière idempotente :
 * enveloppe l'ancien format (usage brut), répare l'imbrication produite par l'ancienne migration
 * et purge les anciennes clés obsolètes `sw` / `ns`.
 * @param {*} tokenUsage
 * @returns {{ appreciation: *, analysis: *, [key: string]: * }}
 */
const normalizeTokenUsage = (tokenUsage) => {
    const isWrapper = (v) => Boolean(v) && typeof v === 'object' && ('appreciation' in v || 'analysis' in v || 'sw' in v || 'ns' in v);
    if (!tokenUsage || typeof tokenUsage !== 'object') return { appreciation: null, analysis: null };
    if (!isWrapper(tokenUsage)) return { appreciation: tokenUsage, analysis: null };
    let appreciation = tokenUsage.appreciation ?? null;
    while (isWrapper(appreciation)) appreciation = appreciation.appreciation ?? null;
    const { sw: _sw, ns: _ns, ...rest } = tokenUsage;
    return { ...rest, appreciation, analysis: tokenUsage.analysis ?? null };
};

export const StorageManager = {
    TAB_SYNC_CHANNEL_NAME: 'bulletin_ai_state_sync',
    LOCAL_BACKUP_REMINDER_DAYS: 14,
    LOCAL_BACKUP_REMINDER_MS: 14 * 24 * 60 * 60 * 1000,
    _tabId: `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    _broadcastChannel: null,
    _boundOnStorageEvent: null,
    _isReloadingFromTabSync: false,
    _lastSavedTimestamp: 0,
    _savePromise: null,
    _saveQueue: Promise.resolve(),
    _lastSaveHash: null,
    _lastResultsSaveHash: null,
    _lastClassesSaveHash: null,
    _lastDataHash: null,
    _isFirstLoadSave: false,

    init(ui, app) {
        UI = ui;
        App = app;
        this._savePromise = null;
        this._saveQueue = Promise.resolve();
        this._lastSaveHash = null;
        this._lastResultsSaveHash = null;
        this._lastClassesSaveHash = null;
        this._lastDataHash = null;
        this._isReloadingFromTabSync = false;
        this._initTabSync();
        try {
            Promise.resolve(DBService.open?.()).catch(() => {});
        } catch (_) {}
    },

    /**
     * Initialise la synchronisation inter-onglets via BroadcastChannel
     * avec repli sur window.addEventListener('storage').
     */
    _initTabSync() {
        this.closeTabSync();

        if (typeof BroadcastChannel !== 'undefined') {
            try {
                const channel = new BroadcastChannel(this.TAB_SYNC_CHANNEL_NAME);
                channel.onmessage = (event) => {
                    this._handleTabSyncMessage(event?.data);
                };
                if (typeof channel.unref === 'function') {
                    channel.unref();
                }
                this._broadcastChannel = channel;
            } catch (_) {
                this._broadcastChannel = null;
            }
        }

        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            this._boundOnStorageEvent = (event) => this._handleStorageEvent(event);
            window.addEventListener('storage', this._boundOnStorageEvent);
        }
    },

    /**
     * Ferme proprement le canal BroadcastChannel et retire l'écouteur storage.
     */
    closeTabSync() {
        if (this._broadcastChannel) {
            try {
                this._broadcastChannel.onmessage = null;
                this._broadcastChannel.close();
            } catch (_) { /* ignore */ }
            this._broadcastChannel = null;
        }
        if (this._boundOnStorageEvent && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('storage', this._boundOnStorageEvent);
            this._boundOnStorageEvent = null;
        }
    },

    /**
     * Traite une notification de mise à jour d'état reçue d'un autre onglet.
     * @param {Object} data
     */
    async _handleTabSyncMessage(data) {
        if (!data || data.type !== 'STATE_UPDATED') return;
        const senderTabId = data.sourceTabId || data.tabId || null;
        if (senderTabId && senderTabId === this._tabId) return;
        if (this._isReloadingFromTabSync) return;
        if (data.saveHash && this._lastSaveHash && data.saveHash === this._lastSaveHash) return;
        if (data.timestamp && this._lastSavedTimestamp && data.timestamp < this._lastSavedTimestamp) return;

        this._isReloadingFromTabSync = true;
        try {
            if (data.timestamp) {
                this._lastSavedTimestamp = data.timestamp;
            }
            await this.loadAppState({ fromTabSync: true });
            if (App?.updateUIOnLoad) {
                App.updateUIOnLoad();
            }
            App?.syncOpenViewsOnTabSync?.();
            if (window.SeatingChartManager?._isActive) {
                window.SeatingChartManager.restoreActiveView?.();
            }
            window.SyncService?.refreshLocalIndicator?.();
            bus.emit(EVENTS.TAB_SYNC_RECEIVED, {
                type: 'STATE_UPDATED',
                timestamp: data.timestamp || Date.now(),
                sourceTabId: senderTabId,
                tabId: senderTabId,
                deviceId: data.deviceId || null,
                dataHash: data.dataHash || null
            });
        } finally {
            this._isReloadingFromTabSync = false;
        }
    },

    /**
     * Fallback via l'événement DOM 'storage' lorsque BroadcastChannel est indisponible.
     * @param {StorageEvent} event
     */
    async _handleStorageEvent(event) {
        if (!event || event.key !== CONFIG.LS_APP_STATE_KEY || !event.newValue) return;
        if (this._isReloadingFromTabSync) return;

        try {
            const parsed = JSON.parse(event.newValue);
            if (parsed?.sourceTabId && parsed.sourceTabId === this._tabId) return;
            const remoteUpdatedAt = parsed?.updatedAt || 0;
            if (remoteUpdatedAt && this._lastSavedTimestamp && remoteUpdatedAt <= this._lastSavedTimestamp) {
                return;
            }
            const settingsOnlyHash = (parsed?.version !== undefined && parsed?.settings !== undefined)
                ? this._hashString(JSON.stringify({ version: parsed.version, settings: parsed.settings }))
                : this._hashString(event.newValue);
            const resultsSaveHash = parsed?.resultsHash || this._computeResultsSaveHash(runtimeState.data.generatedResults);
            const candidateSaveHash = `${settingsOnlyHash}:${resultsSaveHash}`;
            if (this._lastSaveHash && candidateSaveHash === this._lastSaveHash) {
                return;
            }

            await this._handleTabSyncMessage({
                type: 'STATE_UPDATED',
                timestamp: remoteUpdatedAt || Date.now(),
                sourceTabId: parsed?.sourceTabId || 'storage_event',
                deviceId: parsed?.deviceId || null,
                saveHash: candidateSaveHash
            });
        } catch (_) {
            /* ignore malformed storage payload */
        }
    },

    _ensureStudentId(student) {
        if (student && typeof student.id === 'string' && student.id.trim() !== '') {
            return student;
        }
        return {
            ...student,
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 11)
        };
    },

    _isValidLocalOllamaUrl(url) {
        return Boolean(Utils.normalizeLocalOllamaUrl(url));
    },

    _hashString(str) {
        let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
        for (let i = 0, ch; i < str.length; i++) {
            ch = str.charCodeAt(i);
            h1 = Math.imul(h1 ^ ch, 2654435761);
            h2 = Math.imul(h2 ^ ch, 1597334677);
        }
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
        h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
        h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
        return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
    },

    /**
     * Applique un objet settings (issu de localStorage ou d'IndexedDB appData)
     * sur userSettings et runtimeState.
     * @private
     * @param {Object} settings
     * @param {Object} [options]
     * @param {boolean} [options.skipNavigation=false] - Conserver la navigation propre à l'onglet
     *   (classe active, vue, période, matière, mode de saisie, filtre) lors d'une synchro inter-onglets
     */
    _applyLoadedSettings(settings, { skipNavigation = false } = {}) {
        if (!settings || typeof settings !== 'object') return;

        // UI Settings
        if (settings.theme !== undefined) userSettings.ui.theme = settings.theme;
        if (settings.accentColor !== undefined) {
            const explicitAccent = SafeStorage.get(STORAGE_KEYS.ACCENT, '');
            userSettings.ui.accentColor = (settings.accentColor === 'blue' && explicitAccent !== 'blue') ? 'anthracite' : settings.accentColor;
        }
        if (settings.isAppreciationFullView !== undefined) userSettings.ui.isAppreciationFullView = settings.isAppreciationFullView;
        if (settings.seatingStatusDots !== undefined && settings.seatingStatusDots && typeof settings.seatingStatusDots === 'object') {
            userSettings.ui.seatingStatusDots = {
                ...DEFAULT_SEATING_STATUS_DOTS,
                ...settings.seatingStatusDots
            };
        }

        // Academic Settings
        if (settings.periodSystem !== undefined) userSettings.academic.periodSystem = settings.periodSystem;
        if (settings.useSubjectPersonalization !== undefined) userSettings.academic.useSubjectPersonalization = settings.useSubjectPersonalization;
        if (settings.evolutionThresholds !== undefined) userSettings.academic.evolutionThresholds = settings.evolutionThresholds;
        if (settings.subjects !== undefined) userSettings.academic.subjects = settings.subjects;
        // Multi-class support
        if (settings.classes !== undefined) userSettings.academic.classes = settings.classes;
        if (settings.classesCustomOrder !== undefined) userSettings.academic.classesCustomOrder = Boolean(settings.classesCustomOrder);
        if (settings.classesSortDirection === 'asc' || settings.classesSortDirection === 'desc') {
            userSettings.academic.classesSortDirection = settings.classesSortDirection;
        }
        if (settings.seatingGrid !== undefined) userSettings.academic.seatingGrid = settings.seatingGrid;
        if (settings.seatingActivityGrid !== undefined) userSettings.academic.seatingActivityGrid = settings.seatingActivityGrid;
        if (settings.virtualClassAnalyses && typeof settings.virtualClassAnalyses === 'object') {
            userSettings.academic.virtualClassAnalyses = settings.virtualClassAnalyses;
        }

        // Journal AI transmission channels (with migration from legacy journalIncludeInAI)
        if (settings.journalIncludeNotes !== undefined) {
            userSettings.academic.journalIncludeNotes = settings.journalIncludeNotes !== false;
        } else if (settings.journalIncludeInAI !== undefined) {
            userSettings.academic.journalIncludeNotes = settings.journalIncludeInAI !== false;
        }
        if (settings.journalIncludeTags !== undefined) {
            userSettings.academic.journalIncludeTags = settings.journalIncludeTags !== false;
        } else if (settings.journalIncludeInAI !== undefined) {
            userSettings.academic.journalIncludeTags = settings.journalIncludeInAI !== false;
        }

        if (settings.currentAIModel !== undefined) {
            userSettings.api.currentAIModel = migrateLegacyModelId(settings.currentAIModel);
        }
        if (settings.enableApiFallback !== undefined) userSettings.api.enableApiFallback = settings.enableApiFallback;
        if (settings.openaiApiKey !== undefined) userSettings.api.openaiApiKey = settings.openaiApiKey;
        if (settings.googleApiKey !== undefined) userSettings.api.googleApiKey = settings.googleApiKey;
        if (settings.albertApiKey !== undefined) userSettings.api.albertApiKey = settings.albertApiKey;
        if (settings.groqApiKey !== undefined) userSettings.api.groqApiKey = settings.groqApiKey;
        if (settings.openrouterApiKey !== undefined) userSettings.api.openrouterApiKey = settings.openrouterApiKey;
        if (settings.anthropicApiKey !== undefined) userSettings.api.anthropicApiKey = settings.anthropicApiKey;
        if (settings.mistralApiKey !== undefined) userSettings.api.mistralApiKey = settings.mistralApiKey;
        if (settings.apiKeyStatus !== undefined) runtimeState.apiStatus = settings.apiKeyStatus;
        if (settings.validatedApiKeys !== undefined) runtimeState.validatedApiKeys = settings.validatedApiKeys;

        // Ollama Settings (restricted to local loopback port 11434)
        if (settings.ollamaEnabled !== undefined) userSettings.api.ollamaEnabled = settings.ollamaEnabled;
        const normalizedOllamaUrl = Utils.normalizeLocalOllamaUrl(settings.ollamaBaseUrl);
        if (normalizedOllamaUrl) userSettings.api.ollamaBaseUrl = normalizedOllamaUrl;
        if (settings.ollamaInstalledModels !== undefined) userSettings.api.ollamaInstalledModels = settings.ollamaInstalledModels;

        // Import Settings
        if (settings.massImportFormats !== undefined) userSettings.import.massImportFormats = settings.massImportFormats;

        // Privacy Settings
        if (settings.privacy !== undefined) userSettings.privacy = settings.privacy;
        if (settings.anonymizeData !== undefined && !settings.privacy) userSettings.privacy = { anonymizeData: settings.anonymizeData };

        // Navigation State (propre à chaque onglet : ignorée lors d'une synchro inter-onglets)
        if (!skipNavigation) {
            if (settings.currentClassId !== undefined) userSettings.academic.currentClassId = settings.currentClassId;
            if (settings.activeView !== undefined) userSettings.ui.activeView = settings.activeView;
            if (settings.currentPeriod !== undefined) runtimeState.navigation.currentPeriod = settings.currentPeriod;
            if (settings.currentSubject !== undefined) runtimeState.navigation.currentSubject = settings.currentSubject;
            if (settings.currentInputMode !== undefined) runtimeState.navigation.currentInputMode = settings.currentInputMode;
            if (settings.activeStatFilter !== undefined) runtimeState.navigation.activeStatFilter = settings.activeStatFilter;
        }

        // Data Settings
        if (settings.deletedItems !== undefined && settings.deletedItems && typeof settings.deletedItems === 'object') {
            runtimeState.data.deletedItems = {
                students: Array.isArray(settings.deletedItems.students) ? settings.deletedItems.students : [],
                classes: Array.isArray(settings.deletedItems.classes) ? settings.deletedItems.classes : []
            };
        }

        // Fallback thème si non défini - respecte bulletin_theme ou 'light' par défaut
        if (!userSettings.ui.theme) {
            userSettings.ui.theme = SafeStorage.get(STORAGE_KEYS.THEME) || 'light';
        }
    },

    async loadAppState({ fromTabSync = false } = {}) {
        let loadFailed = false;
        try {
            try {
                const lastSyncHash = SafeStorage.get(STORAGE_KEYS.LAST_SYNC_HASH);
                if (lastSyncHash && (lastSyncHash.length > 64 || lastSyncHash.startsWith('{'))) {
                    SafeStorage.set(STORAGE_KEYS.LAST_SYNC_HASH, this._hashString(lastSyncHash));
                }
            } catch (e) {
                console.warn('[StorageManager] Failed to migrate old sync hash:', e);
                SafeStorage.remove(STORAGE_KEYS.LAST_SYNC_HASH);
            }

            const savedState = SafeStorage.get(CONFIG.LS_APP_STATE_KEY);
            let hasLoadedSettingsFromLS = false;
            if (savedState) {
                const parsedState = JSON.parse(savedState);

                if (parsedState.settings) {
                    this._applyLoadedSettings(parsedState.settings, { skipNavigation: fromTabSync });
                    hasLoadedSettingsFromLS = true;
                }

                // MIGRATION: LocalStorage -> IndexedDB
                if (parsedState.generatedResults && parsedState.generatedResults.length > 0) {
                    let migratedResults = this.migrateData(parsedState.generatedResults);
                    migratedResults = Utils.deduplicateResults(migratedResults);
                    await DBService.putAll('generatedResults', migratedResults);
                    runtimeState.data.generatedResults = migratedResults;

                    delete parsedState.generatedResults;
                    SafeStorage.setJSON(CONFIG.LS_APP_STATE_KEY, parsedState);
                }
            } else {
                userSettings.academic.subjects = JSON.parse(JSON.stringify(DEFAULT_PROMPT_TEMPLATES));
                userSettings.ui.theme = SafeStorage.get(STORAGE_KEYS.THEME) || 'light';
            }

            // 1. Chargement des élèves depuis le store 'generatedResults' (toujours en premier)
            const dbResults = await DBService.getAll('generatedResults');
            if (dbResults && dbResults.length > 0) {
                runtimeState.data.generatedResults = dbResults;
                runtimeState.data.generatedResults = this.migrateData(runtimeState.data.generatedResults);
                const originalCount = runtimeState.data.generatedResults.length;
                runtimeState.data.generatedResults = Utils.deduplicateResults(runtimeState.data.generatedResults);

                if (runtimeState.data.generatedResults.length < originalCount) {
                    if (typeof DBService.replaceAll === 'function') {
                        await DBService.replaceAll('generatedResults', runtimeState.data.generatedResults);
                    } else {
                        await DBService.clear('generatedResults');
                        await DBService.putAll('generatedResults', runtimeState.data.generatedResults);
                    }
                } else if (this._lastMigrationChanged) {
                    await DBService.putAll('generatedResults', runtimeState.data.generatedResults);
                }
            } else if (!runtimeState.data.generatedResults || runtimeState.data.generatedResults.length === 0) {
                runtimeState.data.generatedResults = [];
            }

            // 2. Chargement / Migration transparente v2 des stores 'classes' et 'appData'
            try {
                if (!hasLoadedSettingsFromLS && typeof DBService.get === 'function') {
                    const dbSettingsRecord = await DBService.get('appData', 'userSettings');
                    if (dbSettingsRecord?.value && typeof dbSettingsRecord.value === 'object') {
                        this._applyLoadedSettings(dbSettingsRecord.value.settings || dbSettingsRecord.value, { skipNavigation: fromTabSync });
                    }
                }

                if (typeof DBService.get === 'function') {
                    const dbDeletedRecord = await DBService.get('appData', 'deletedItems');
                    if (dbDeletedRecord?.value && typeof dbDeletedRecord.value === 'object') {
                        const hasLocalDeleted = (runtimeState.data?.deletedItems?.students?.length || 0) > 0 ||
                            (runtimeState.data?.deletedItems?.classes?.length || 0) > 0;
                        if (fromTabSync || !hasLocalDeleted) {
                            runtimeState.data.deletedItems = {
                                students: Array.isArray(dbDeletedRecord.value.students) ? dbDeletedRecord.value.students : [],
                                classes: Array.isArray(dbDeletedRecord.value.classes) ? dbDeletedRecord.value.classes : []
                            };
                        }
                    }
                }

                if (typeof DBService.getAll === 'function') {
                    const dbClasses = await DBService.getAll('classes');
                    const validDbClasses = Array.isArray(dbClasses)
                        ? dbClasses.filter(c => c && typeof c.id === 'string' && typeof c.name === 'string')
                        : [];
                    if (validDbClasses.length > 0 && ((!hasLoadedSettingsFromLS && fromTabSync) || !userSettings.academic.classes || userSettings.academic.classes.length === 0)) {
                        userSettings.academic.classes = validDbClasses;
                    } else if (!fromTabSync && userSettings.academic.classes?.length > 0 && validDbClasses.length === 0 && typeof DBService.replaceAll === 'function') {
                        // Migration ascendante transparente v1 -> v2 : persiste les classes existantes dans le store 'classes'
                        await DBService.replaceAll('classes', userSettings.academic.classes);
                        this._lastClassesSaveHash = this._hashString(JSON.stringify(userSettings.academic.classes));
                    }
                }
            } catch (_) {
                /* tolérance aux mocks partiels de DBService dans certains tests */
            }

            // Purge detection: classes or previous sync student count exist, but IndexedDB was evicted
            const classes = userSettings.academic.classes || [];
            const hasClasses = classes.length > 0;
            const hasNoStudents = runtimeState.data.generatedResults.length === 0;
            const hadSyncBefore = Boolean(SafeStorage.get(STORAGE_KEYS.SYNC_PROVIDER));
            const lastSyncStudents = parseInt(SafeStorage.get(STORAGE_KEYS.LAST_SYNC_STUDENTS, '0') || '0', 10);

            if (hasNoStudents && ((hasClasses && hadSyncBefore) || lastSyncStudents > 0)) {
                runtimeState._dataPurgeDetected = true;
                setTimeout(() => {
                    UI?.showNotification(
                        'Données élèves manquantes — Ouvrez le menu puis « Restaurer depuis le Cloud »',
                        'warning',
                        8000
                    );
                }, 1500);
            } else {
                runtimeState._dataPurgeDetected = false;
            }

            this._ensureValidActiveClass();
            this._updateFilteredResultsForCurrentClass();

        } catch (e) {
            loadFailed = true;
            console.error("Erreur chargement données (StorageManager):", e);
            if (UI) UI.showNotification("Erreur au chargement des données.", 'error');
        }

        this._ensureDefaultState();
        this._ensureConfigUpgrades();

        if (!loadFailed) {
            if (fromTabSync) {
                const settings = this._buildSettingsSnapshot();
                const stringifiedSettings = JSON.stringify({ version: APP_VERSION, settings });
                const resultsSaveHash = this._computeResultsSaveHash(runtimeState.data.generatedResults);
                this._lastResultsSaveHash = resultsSaveHash;
                this._lastClassesSaveHash = this._hashString(JSON.stringify(userSettings.academic.classes || []));
                this._lastDataHash = this.computeCurrentDataHash();
                this._lastSaveHash = `${this._hashString(stringifiedSettings)}:${resultsSaveHash}`;
            } else {
                this._isFirstLoadSave = true;
                await this.saveAppState();
            }
            bus.emit(EVENTS.STATE_LOADED, {
                fromTabSync,
                studentCount: Utils.countUniqueStudents(runtimeState.data.generatedResults, userSettings.academic.classes),
                classCount: (userSettings.academic.classes || []).length
            });
        }

        this._requestPersistentStorage();
    },

    async _requestPersistentStorage() {
        if (!navigator.storage?.persist) return;
        try {
            const alreadyPersisted = await navigator.storage.persisted();
            if (alreadyPersisted) return;
            await navigator.storage.persist();
        } catch { /* non-critical */ }
    },

    /**
     * Garantit que la classe active existe toujours (classe physique ou virtuelle reconstituée).
     * À appeler une fois `classes` ET `generatedResults` à jour (les classes virtuelles dérivent des élèves).
     * - Conserve la classe active si elle existe (sauf démo quand `preferRealClass` et qu'une vraie classe existe).
     * - Sinon, sélectionne la première classe réelle, à défaut la première classe de la liste.
     * @private
     * @param {Object} [options]
     * @param {boolean} [options.preferRealClass=false] - Quitter la « Classe exemple » au profit d'une vraie classe (après import)
     */
    _ensureValidActiveClass({ preferRealClass = false } = {}) {
        const classes = ClassManager.getAllClasses();
        const currentId = userSettings.academic.currentClassId;
        const realClass = classes.find(c => !ClassManager.isDemoClass(c.id));
        const currentExists = Boolean(ClassManager.getClassById(currentId));
        const leaveDemo = preferRealClass && Boolean(realClass) && ClassManager.isDemoClass(currentId);

        const nextId = currentExists && !leaveDemo
            ? currentId
            : ((realClass || classes[0])?.id ?? null);
        userSettings.academic.currentClassId = nextId;
        appState.currentClassId = nextId;
    },

    /**
     * Met à jour `runtimeState.data.filteredResults` en fonction de la classe active courante.
     * @private
     */
    _updateFilteredResultsForCurrentClass() {
        runtimeState.data.filteredResults = ClassManager.getStudentsForClass(
            userSettings.academic.currentClassId,
            runtimeState.data.generatedResults || []
        );
    },

    /**
     * Crée une copie de secours locale avant une restauration ou une fusion.
     * @returns {Promise<boolean>} true si une copie a été enregistrée
     */
    async savePreRestoreSnapshot() {
        try {
            const results = runtimeState.data.generatedResults || [];
            if (results.length === 0) return false;

            const snapshot = {
                key: 'pre_restore_backup',
                createdAt: Date.now(),
                settings: this.getExportableSettings({ includeApiKeys: false }),
                classes: userSettings.academic.classes || [],
                deletedItems: runtimeState.data?.deletedItems || { students: [], classes: [] },
                generatedResults: results
            };
            await DBService.put('appData', snapshot);
            return true;
        } catch {
            return false;
        }
    },

    async getPreRestoreSnapshot() {
        try {
            const backup = await DBService.get('appData', 'pre_restore_backup');
            if (backup && backup.generatedResults && backup.generatedResults.length > 0) {
                // Expire après 24h
                if (Date.now() - (backup.createdAt || 0) > 86400000) {
                    await this.clearPreRestoreSnapshot();
                    return null;
                }
                return backup;
            }
            return null;
        } catch {
            return null;
        }
    },

    async clearPreRestoreSnapshot() {
        try {
            await DBService.delete('appData', 'pre_restore_backup');
        } catch { /* best-effort */ }
    },

    async restorePreRestoreSnapshot() {
        const backup = await this.getPreRestoreSnapshot();
        if (!backup) return false;
        const res = await this.importBackup(backup, { mergeData: false, includeApiKeys: false, silent: true, skipSnapshot: true });
        if (res?.success) {
            await this.clearPreRestoreSnapshot();
            return true;
        }
        return false;
    },

    _ensureDefaultState() {
        const subjects = userSettings.academic.subjects;
        if (!subjects || typeof subjects !== 'object') {
            userSettings.academic.subjects = {};
        }
        for (const subjectName in DEFAULT_PROMPT_TEMPLATES) {
            if (!userSettings.academic.subjects[subjectName]) {
                userSettings.academic.subjects[subjectName] = JSON.parse(JSON.stringify(DEFAULT_PROMPT_TEMPLATES[subjectName]));
            }
        }
    },

    _ensureConfigUpgrades() {
        const subjects = userSettings.academic.subjects;
        for (const subjectName in subjects) {
            if (!subjects[subjectName].iaConfig) {
                subjects[subjectName].iaConfig = JSON.parse(JSON.stringify(DEFAULT_IA_CONFIG));
            } else {
                const config = subjects[subjectName].iaConfig;
                if (config.instructions) {
                    config.styleInstructions = config.instructions;
                    delete config.instructions;
                }
                const lengthMap = { 1: 20, 2: 35, 3: 60, 4: 80, 5: 100 };
                if (typeof config.length === 'number' && config.length <= 5) {
                    config.length = lengthMap[config.length] || 60;
                }

                for (const configKey in DEFAULT_IA_CONFIG) {
                    if (config[configKey] === undefined) {
                        config[configKey] = JSON.parse(JSON.stringify(DEFAULT_IA_CONFIG[configKey]));
                    }
                }

            }


        }

        // Nettoyer les anciennes propriétés obsolètes
        if (!userSettings.import.massImportFormats) {
            userSettings.import.massImportFormats = { trimestres: {}, semestres: {} };
        }

        if (!subjects[runtimeState.navigation.currentSubject]) {
            runtimeState.navigation.currentSubject = 'MonStyle';
        }

        const validPeriods = userSettings.academic.periodSystem === 'semestres' ? ['S1', 'S2'] : ['T1', 'T2', 'T3'];
        if (!validPeriods.includes(runtimeState.navigation.currentPeriod)) {
            runtimeState.navigation.currentPeriod = validPeriods[0];
        }

        // Migration déclarative des modèles obsolètes ou retirés via le registre central (aiRegistry.js)
        userSettings.api.currentAIModel = migrateLegacyModelId(userSettings.api.currentAIModel);
    },


    migrateData(results) {
        if (!Array.isArray(results)) return [];
        let migrationNeeded = false;
        const migratedResults = results.map(result => {
            const sd = result.studentData || {};
            if (sd.moyT1 !== undefined || sd.appT1 !== undefined || !sd.periods) {
                migrationNeeded = true;
                sd.periods = {
                    'T1': { grade: sd.moyT1 ?? null, appreciation: sd.appT1 ?? '' },
                    'T2': { grade: sd.moyT2 ?? null, appreciation: sd.appT2 ?? '' },
                    'T3': { grade: sd.moyT3 ?? null, appreciation: '' }
                };
                delete sd.moyT1; delete sd.appT1; delete sd.moyT2; delete sd.appT2; delete sd.moyT3;
            }

            if (sd.quarterMode) { sd.currentPeriod = sd.quarterMode; delete sd.quarterMode; }
            if (result.strengthsWeaknesses === undefined) result.strengthsWeaknesses = null;
            if (result.nextSteps === undefined) result.nextSteps = null;
            result.tokenUsage = normalizeTokenUsage(result.tokenUsage);
            // Migration: negativeInstructions → periods[].context
            if (sd.negativeInstructions) {
                const hasAnyPeriodContext = Object.values(sd.periods || {}).some(p => p?.context);
                if (!hasAnyPeriodContext) {
                    const targetPeriod = sd.currentPeriod || Object.keys(sd.periods || {})[0];
                    if (targetPeriod && sd.periods?.[targetPeriod]) {
                        sd.periods[targetPeriod].context = sd.negativeInstructions;
                        migrationNeeded = true;
                    }
                }
            }
            delete sd.negativeInstructions;
            if (sd.prompts === undefined) { sd.prompts = { appreciation: sd.promptUsed || null, analysis: null }; delete sd.promptUsed; }
            if (result.copied === undefined) result.copied = false;

            // MIGRATION : champs plats (strengthsWeaknesses / nextSteps) -> analysisPerPeriod[period]
            const hasFlatAnalysis = Boolean(result.strengthsWeaknesses || (Array.isArray(result.nextSteps) && result.nextSteps.length > 0));
            const explicitAnalysisPeriod = result.analysisGenerationPeriod || result.analysisSnapshot?.period || null;
            if (hasFlatAnalysis && explicitAnalysisPeriod && !result.analysisPerPeriod?.[explicitAnalysisPeriod]) {
                if (!result.analysisPerPeriod || typeof result.analysisPerPeriod !== 'object') {
                    result.analysisPerPeriod = {};
                }
                const legacyLastModified = this._resolveLegacyLastModified(result);
                result.analysisPerPeriod[explicitAnalysisPeriod] = {
                    strengths: Utils.normalizeAnalysisItems(Utils.extractAnalysisItems(result.strengthsWeaknesses, 'forces')),
                    weaknesses: Utils.normalizeAnalysisItems(Utils.extractAnalysisItems(result.strengthsWeaknesses, 'weaknesses')),
                    nextSteps: Utils.normalizeAnalysisItems(Array.isArray(result.nextSteps) ? result.nextSteps : []),
                    source: 'legacy',
                    timestamp: result.timestamp || null,
                    _lastModified: legacyLastModified,
                    snapshot: result.analysisSnapshot ? Utils.deepClone(result.analysisSnapshot) : null,
                    sourceAppreciation: result.analysisSourceAppreciation || '',
                    model: result.studentData?.currentAIModel || null
                };
                migrationNeeded = true;
            }

            if (sd.statut !== undefined) {
                migrationNeeded = true;
                sd.statuses = sd.statut ? [sd.statut] : [];
                delete sd.statut;
            } else if (sd.statuses === undefined) {
                sd.statuses = [];
            }

            if (sd.generationMode) {
                delete sd.generationMode;
                migrationNeeded = true;
            }

            if (result.wasGenerated === undefined) {
                // Heuristic: If there is an appreciation and it's not pending, assume it was generated
                result.wasGenerated = !!(result.appreciation && result.appreciation.trim());
            }

            // MIGRATION: historyState → historyPerPeriod (period-scoped history)
            // CRITICAL: Only use generationPeriod (immutable) — never sd.currentPeriod
            // because currentPeriod changes as the user navigates, causing S1 history
            // to be incorrectly assigned to S2.
            if (result.historyState?.versions?.length > 0) {
                if (!result.historyPerPeriod) result.historyPerPeriod = {};
                const historyPeriod = result.generationPeriod;
                if (historyPeriod && !result.historyPerPeriod[historyPeriod]) {
                    result.historyPerPeriod[historyPeriod] = result.historyState;
                }
                result.historyState = null;
                migrationNeeded = true;
            }

            // MIGRATION: Clean orphaned historyPerPeriod entries
            // If a period has history but no appreciation, it's orphaned — reset it.
            // NOTE: We do NOT exempt generationPeriod because it was contaminated
            // by the original bug (S1 data written with generationPeriod='S2').
            if (result.historyPerPeriod) {
                for (const [period, state] of Object.entries(result.historyPerPeriod)) {
                    const hasAppreciation = sd.periods?.[period]?.appreciation?.trim();
                    if (!hasAppreciation && state?.versions?.length > 0) {
                        result.historyPerPeriod[period] = { versions: [], currentIndex: -1 };
                        migrationNeeded = true;
                    }
                }
            }

            return result;
        });
        this._lastMigrationChanged = migrationNeeded;
        return migratedResults;
    },

    /**
     * Construit un snapshot complet des préférences de l'utilisateur et de l'état de navigation.
     * @private
     * @returns {Object} Un objet contenant tous les réglages structurés
     */
    _buildSettingsSnapshot() {
        return {
            theme: userSettings.ui.theme,
            accentColor: userSettings.ui.accentColor || 'anthracite',
            isAppreciationFullView: userSettings.ui.isAppreciationFullView,
            activeView: userSettings.ui.activeView || 'list',
            seatingStatusDots: userSettings.ui.seatingStatusDots || { ...DEFAULT_SEATING_STATUS_DOTS },

            useSubjectPersonalization: userSettings.academic.useSubjectPersonalization,
            periodSystem: userSettings.academic.periodSystem,
            subjects: userSettings.academic.subjects,
            evolutionThresholds: userSettings.academic.evolutionThresholds,
            classes: userSettings.academic.classes || [],
            currentClassId: userSettings.academic.currentClassId || null,
            classesCustomOrder: Boolean(userSettings.academic.classesCustomOrder),
            classesSortDirection: userSettings.academic.classesSortDirection || 'asc',
            seatingGrid: userSettings.academic.seatingGrid || null,
            seatingActivityGrid: userSettings.academic.seatingActivityGrid || null,
            virtualClassAnalyses: userSettings.academic.virtualClassAnalyses || {},

            currentAIModel: userSettings.api.currentAIModel,
            enableApiFallback: userSettings.api.enableApiFallback,
            openaiApiKey: userSettings.api.openaiApiKey,
            googleApiKey: userSettings.api.googleApiKey,
            albertApiKey: userSettings.api.albertApiKey,
            groqApiKey: userSettings.api.groqApiKey,
            openrouterApiKey: userSettings.api.openrouterApiKey,
            anthropicApiKey: userSettings.api.anthropicApiKey,
            mistralApiKey: userSettings.api.mistralApiKey,
            apiKeyStatus: runtimeState.apiStatus || {},
            validatedApiKeys: runtimeState.validatedApiKeys || {},

            ollamaEnabled: userSettings.api.ollamaEnabled,
            ollamaBaseUrl: userSettings.api.ollamaBaseUrl,
            ollamaInstalledModels: userSettings.api.ollamaInstalledModels,

            massImportFormats: userSettings.import.massImportFormats,

            privacy: userSettings.privacy,

            currentPeriod: runtimeState.navigation.currentPeriod,
            currentSubject: runtimeState.navigation.currentSubject,

            currentInputMode: runtimeState.navigation.currentInputMode,
            activeStatFilter: runtimeState.navigation.activeStatFilter,

            deletedItems: runtimeState.data?.deletedItems || { students: [], classes: [] },

            journalIncludeNotes: userSettings.academic.journalIncludeNotes,
            journalIncludeTags: userSettings.academic.journalIncludeTags,
        };
    },

    /**
     * Génère une empreinte légère d'une photo élève afin d'éviter de sérialiser
     * plusieurs mégaoctets de chaînes base64 lors des calculs de hash.
     * @private
     * @param {Object|null|undefined} photo
     * @returns {Object|null}
     */
    _getPhotoFingerprint(photo) {
        if (!photo || typeof photo !== 'object') return photo ?? null;
        const data = typeof photo.data === 'string' ? photo.data : '';
        const mid = data.length >> 1;
        return {
            source: photo.source || null,
            uploadedAt: photo.uploadedAt || null,
            dataRef: data ? `${data.length}:${data.slice(0, 32)}:${data.slice(mid, mid + 32)}:${data.slice(-32)}` : null
        };
    },

    /**
     * Calcule un hash rapide de generatedResults pour détecter si une écriture IndexedDB est nécessaire.
     * @private
     * @param {Array<Object>} results
     * @returns {string}
     */
    _computeResultsSaveHash(results) {
        if (!Array.isArray(results) || results.length === 0) return 'empty';
        const lightResults = results.map(r => {
            if (!r?.studentPhoto?.data) return r;
            return {
                ...r,
                studentPhoto: this._getPhotoFingerprint(r.studentPhoto)
            };
        });
        lightResults.sort((a, b) => {
            const idA = String(a?.id ?? '');
            const idB = String(b?.id ?? '');
            return idA < idB ? -1 : (idA > idB ? 1 : 0);
        });
        return this._hashString(JSON.stringify(lightResults));
    },

    computeCurrentDataHash() {
        const settings = this._buildSettingsSnapshot();
        const dataSettings = { ...settings };
        DATA_HASH_IGNORED_KEYS.forEach(k => delete dataSettings[k]);

        // Exclure les horodatages transitoires et l'historique de versions des classes
        const stripAnalysisHistory = (analysesMap) => {
            if (!analysesMap || typeof analysesMap !== 'object') return analysesMap;
            const cleaned = {};
            for (const [period, entry] of Object.entries(analysesMap)) {
                if (entry && typeof entry === 'object') {
                    const { introHistory, ...entryRest } = entry;
                    cleaned[period] = entryRest;
                } else {
                    cleaned[period] = entry;
                }
            }
            return cleaned;
        };
        if (Array.isArray(dataSettings.classes)) {
            dataSettings.classes = dataSettings.classes.map(c => {
                const { seatingUpdatedAt, seatingValidatedAt, seatingActivityUpdatedAt, seatingActivityValidatedAt, classNoteUpdatedAt, journalSettingsUpdatedAt, updatedAt, ...rest } = c;
                if (rest.analyses) {
                    rest.analyses = stripAnalysisHistory(rest.analyses);
                }
                return rest;
            });
        }
        if (dataSettings.virtualClassAnalyses && typeof dataSettings.virtualClassAnalyses === 'object') {
            const cleanVirtual = {};
            for (const [vId, periodsMap] of Object.entries(dataSettings.virtualClassAnalyses)) {
                cleanVirtual[vId] = stripAnalysisHistory(periodsMap);
            }
            dataSettings.virtualClassAnalyses = cleanVirtual;
        }

        // Exclure le verrouillage transitoire de seatingGrid (géré individuellement par classe via seatingLocked)
        if (dataSettings.seatingGrid) {
            const { locked, ...gridRest } = dataSettings.seatingGrid;
            dataSettings.seatingGrid = gridRest;
        }
        if (dataSettings.seatingActivityGrid) {
            const { locked, ...actGridRest } = dataSettings.seatingActivityGrid;
            dataSettings.seatingActivityGrid = actGridRest;
        }

        // Nettoyer generatedResults pour exclure les horodatages transitoires (_lastModified), états UI éphémères et base64 lourds.
        // Tri déterministe par ID pour garantir l'invariance du hash après rechargement IndexedDB (DBService.getAll trie par clé primaire id).
        const cleanResults = (runtimeState.data.generatedResults || []).map(r => {
            const clean = { ...r };
            delete clean._lastModified;
            delete clean.copied;
            delete clean.isPending;
            delete clean.errorMessage;
            delete clean.errorPeriod;
            delete clean.historyPerPeriod;
            delete clean.historyState;
            delete clean.tokenUsage;
            if (clean.studentPhoto?.data) {
                clean.studentPhoto = this._getPhotoFingerprint(clean.studentPhoto);
            }
            if (clean.analysisPerPeriod && typeof clean.analysisPerPeriod === 'object') {
                const cleanAnalyses = {};
                for (const [p, entry] of Object.entries(clean.analysisPerPeriod)) {
                    if (entry && typeof entry === 'object') {
                        const { _lastModified, ...entryRest } = entry;
                        cleanAnalyses[p] = entryRest;
                    }
                }
                clean.analysisPerPeriod = cleanAnalyses;
            }
            if (clean.studentData?.periods) {
                const cleanPeriods = {};
                for (const [p, pData] of Object.entries(clean.studentData.periods)) {
                    if (pData) {
                        const { _lastModified, copied, ...pRest } = pData;
                        cleanPeriods[p] = pRest;
                    }
                }
                clean.studentData = { ...clean.studentData, periods: cleanPeriods };
            }
            return clean;
        }).sort((a, b) => {
            const idA = String(a?.id ?? '');
            const idB = String(b?.id ?? '');
            return idA < idB ? -1 : (idA > idB ? 1 : 0);
        });

        const rawData = JSON.stringify(dataSettings) + JSON.stringify(cleanResults);
        return this._hashString(rawData);
    },

    /**
     * Retourne un snapshot des paramètres utilisateur expurgé des états de navigation transitoires,
     * de la configuration matérielle locale (Ollama), des classes, des tombstones (transportés à la
     * racine des exports via `classes` et `deletedItems`) et, par défaut, des clés API (exclues des
     * exports JSON locaux mais incluses sur demande pour la synchronisation Cloud privée `appDataFolder`).
     * @param {Object} [options]
     * @param {boolean} [options.includeApiKeys=false] - Inclure explicitement les clés API dans le snapshot
     * @returns {Object} Paramètres expurgés
     */
    getExportableSettings({ includeApiKeys = false } = {}) {
        const settings = this._buildSettingsSnapshot();
        const keysToRemove = [...DEVICE_ONLY_SETTINGS_KEYS, 'classes', 'deletedItems'];
        if (!includeApiKeys) {
            keysToRemove.push(...API_KEY_SETTINGS_KEYS);
        }
        keysToRemove.forEach(k => delete settings[k]);
        return settings;
    },

    async saveAppState() {
        const prevQueue = this._saveQueue || Promise.resolve();
        const nextSave = prevQueue
            .catch(() => {})
            .then(() => this._doSaveAppState());
        this._savePromise = nextSave;
        this._saveQueue = nextSave;
        try {
            await nextSave;
        } finally {
            if (this._savePromise === nextSave) {
                this._savePromise = null;
            }
        }
    },

    async _doSaveAppState() {
        if (this._lastSaveHash === null) {
            this._lastResultsSaveHash = null;
            this._lastClassesSaveHash = null;
        }

        const settings = this._buildSettingsSnapshot();
        const lsData = { version: APP_VERSION, settings: settings };
        const stringifiedSettings = JSON.stringify(lsData);
        const resultsSaveHash = this._computeResultsSaveHash(runtimeState.data.generatedResults);
        const classesList = Array.isArray(userSettings.academic.classes) ? userSettings.academic.classes : [];
        const classesSaveHash = this._hashString(JSON.stringify(classesList));
        const currentHash = `${this._hashString(stringifiedSettings)}:${resultsSaveHash}`;

        // Optimization: prevent writing to disk if state hasn't changed at all
        if (this._lastSaveHash === currentHash) {
            this._isFirstLoadSave = false;
            return;
        }

        const resultsChanged = this._lastResultsSaveHash !== resultsSaveHash;
        const classesChanged = this._lastClassesSaveHash !== classesSaveHash;

        // Use computeCurrentDataHash to check only structural/data settings changes
        const currentDataHash = this.computeCurrentDataHash();
        const lastSyncHash = SafeStorage.get(STORAGE_KEYS.LAST_SYNC_HASH);

        const isFirstLoad = this._isFirstLoadSave;
        const prevDataHash = this._lastDataHash;
        if (!isFirstLoad) {
            const hasChangedSinceLastSave = (prevDataHash && prevDataHash !== currentDataHash) ||
                (!prevDataHash && lastSyncHash && lastSyncHash !== currentDataHash);
            if (lastSyncHash && currentDataHash === lastSyncHash) {
                // If we reverted back to the exact cloud version, clear local changes
                const lastSync = parseInt(SafeStorage.get(STORAGE_KEYS.LAST_SYNC, '0') || '0', 10);
                SafeStorage.set(STORAGE_KEYS.LAST_MODIFIED, lastSync.toString());
            } else if (hasChangedSinceLastSave) {
                // If data has changed since our last save, update modified timestamp
                SafeStorage.set(STORAGE_KEYS.LAST_MODIFIED, Date.now().toString());
            }
            this._lastDataHash = currentDataHash;
            this._trackLocalBackupDirtyState(currentDataHash, hasChangedSinceLastSave);
            if (hasChangedSinceLastSave || (lastSyncHash && currentDataHash === lastSyncHash)) {
                window.SyncService?.refreshLocalIndicator?.();
            }
        } else {
            this._lastDataHash = currentDataHash;
            // Premier chargement : toute modification utilisateur persistée fait avancer bulletin_last_modified.
            // Si rien n'a été enregistré depuis la synchro, un écart d'empreinte ne peut venir que des migrations
            // de chargement (format, composition de l'empreinte) : on ré-aligne l'empreinte de synchro.
            const lastSync = parseInt(SafeStorage.get(STORAGE_KEYS.LAST_SYNC, '0') || '0', 10);
            const lastMod = parseInt(SafeStorage.get(STORAGE_KEYS.LAST_MODIFIED, '0') || '0', 10);
            if (lastSyncHash !== currentDataHash && !runtimeState._dataPurgeDetected && lastSync > 0 && lastMod <= lastSync) {
                SafeStorage.set(STORAGE_KEYS.LAST_SYNC_HASH, currentDataHash);
            }
        }
        this._isFirstLoadSave = false;

        const saveTimestamp = Date.now();
        const persistedPayload = JSON.stringify({
            ...lsData,
            updatedAt: saveTimestamp,
            sourceTabId: this._tabId,
            deviceId: this.getDeviceId(),
            resultsHash: resultsSaveHash
        });
        const lsSaved = SafeStorage.set(CONFIG.LS_APP_STATE_KEY, persistedPayload);
        if (lsSaved) {
            this._lsQuotaNotified = false;
        } else if (!this._lsQuotaNotified && UI?.showNotification) {
            this._lsQuotaNotified = true;
            UI.showNotification(
                'Espace de stockage local saturé. Les données élèves restent sauvegardées dans IndexedDB.',
                'warning',
                5000,
                { group: 'storage-quota' }
            );
        }

        let idbSaved = true;
        if (!isFirstLoad && resultsChanged && runtimeState.data.generatedResults) {
            try {
                await DBService.putAll('generatedResults', runtimeState.data.generatedResults);
                this._lastResultsSaveHash = resultsSaveHash;
            } catch (error) {
                idbSaved = false;
                console.error('[StorageManager] Échec écriture IndexedDB:', error);
            }
        } else {
            this._lastResultsSaveHash = resultsSaveHash;
        }

        // Persistance v2 des stores 'classes' et 'appData' ('userSettings', 'deletedItems')
        if (!isFirstLoad) {
            try {
                if (classesChanged && typeof DBService.replaceAll === 'function') {
                    await DBService.replaceAll('classes', classesList);
                    this._lastClassesSaveHash = classesSaveHash;
                }
                if (typeof DBService.put === 'function') {
                    const nowTs = Date.now();
                    await DBService.put('appData', { key: 'userSettings', value: settings, updatedAt: nowTs });
                    await DBService.put('appData', {
                        key: 'deletedItems',
                        value: runtimeState.data?.deletedItems || { students: [], classes: [] },
                        updatedAt: nowTs
                    });
                }
            } catch (error) {
                idbSaved = false;
                console.error('[StorageManager] Échec écriture IndexedDB (classes/appData):', error);
            }
        } else {
            this._lastClassesSaveHash = classesSaveHash;
        }

        if (lsSaved && idbSaved) {
            const now = Date.now();
            this._lastSaveHash = currentHash;
            this._lastSavedTimestamp = now;

            if (!isFirstLoad && !this._isReloadingFromTabSync) {
                const syncPayload = {
                    type: 'STATE_UPDATED',
                    timestamp: now,
                    dataHash: currentDataHash,
                    saveHash: currentHash,
                    deviceId: this.getDeviceId(),
                    sourceTabId: this._tabId
                };
                bus.emit(EVENTS.STATE_SAVED, syncPayload);
                try {
                    this._broadcastChannel?.postMessage(syncPayload);
                } catch (_) { /* ignore closed channel */ }
            }
        }

    },

    /**
     * Reset settings with granular choices via showChoicesModal.
     * Preserves user data (classes, students, appreciations).
     */
    async resetAllSettings() {
        const apiKeyCount = API_KEY_SETTINGS_KEYS.filter(k => Boolean(appState[k])).length;
        const hasOllamaConfig = Boolean(
            appState.ollamaEnabled ||
            (appState.ollamaBaseUrl && appState.ollamaBaseUrl !== OLLAMA_CONFIG.defaultBaseUrl) ||
            (Array.isArray(appState.ollamaInstalledModels) && appState.ollamaInstalledModels.length > 0)
        );

        const subjectCount = appState.subjects ? Object.keys(appState.subjects).length : 0;

        const choices = [
            {
                id: 'apiKeys',
                label: 'Clés API',
                sublabel: apiKeyCount > 0
                    ? `Efface les ${apiKeyCount} clé${apiKeyCount > 1 ? 's' : ''} configurée${apiKeyCount > 1 ? 's' : ''} (Google, OpenAI…).`
                    : (hasOllamaConfig ? 'Réinitialise la configuration locale Ollama.' : 'Aucune clé configurée.'),
                checked: false,
                disabled: apiKeyCount === 0 && !hasOllamaConfig
            },
            {
                id: 'subjects',
                label: 'Matières & prompts',
                sublabel: subjectCount > 0
                    ? `Restaure les ${subjectCount} matière${subjectCount > 1 ? 's' : ''} par défaut (styles de rédaction, modèles de prompt).`
                    : 'Configuration par défaut.',
                checked: true,
                disabled: false
            },
            {
                id: 'thresholds',
                label: 'Seuils d\'évolution',
                sublabel: 'Remet les seuils progression/régression aux valeurs par défaut.',
                checked: true,
                disabled: false
            },
            {
                id: 'preferences',
                label: 'Préférences visuelles',
                sublabel: 'Remet le thème, le modèle IA et le système de périodes par défaut.',
                checked: false,
                disabled: false
            }
        ];

        const { confirmed, values } = await ModalUIManager.showChoicesModal(
            'Réinitialiser les paramètres',
            'Choisissez les paramètres à restaurer par défaut. <strong>Vos classes et élèves seront conservés.</strong>',
            choices,
            {
                confirmText: 'Réinitialiser',
                cancelText: 'Annuler',
                isDanger: true,
                iconClass: 'solar:restart-circle-bold'
            }
        );

        if (!confirmed) return;

        const resetApiKeys = values.apiKeys;
        const resetSubjects = values.subjects;
        const resetThresholds = values.thresholds;
        const resetPreferences = values.preferences;

        if (!resetApiKeys && !resetSubjects && !resetThresholds && !resetPreferences) return;

        const closeBtn = document.getElementById('closeSettingsModalBtn');
        if (closeBtn) closeBtn.disabled = true;

        try {
            const parts = [];

            if (resetApiKeys) {
                API_KEY_SETTINGS_KEYS.forEach(k => {
                    userSettings.api[k] = '';
                    appState[k] = '';
                });
                userSettings.api.ollamaEnabled = false;
                appState.ollamaEnabled = false;
                userSettings.api.ollamaBaseUrl = OLLAMA_CONFIG.defaultBaseUrl;
                appState.ollamaBaseUrl = OLLAMA_CONFIG.defaultBaseUrl;
                userSettings.api.ollamaInstalledModels = [];
                appState.ollamaInstalledModels = [];
                [...API_KEY_PROVIDER_IDS, 'ollama'].forEach(provider => {
                    if (runtimeState.validatedApiKeys) runtimeState.validatedApiKeys[provider] = false;
                    if (appState.validatedApiKeys) appState.validatedApiKeys[provider] = false;
                    if (runtimeState.apiStatus) runtimeState.apiStatus[provider] = null;
                    if (appState.apiKeyStatus) appState.apiKeyStatus[provider] = null;
                    if (runtimeState.apiKeyErrorDetails) delete runtimeState.apiKeyErrorDetails[provider];
                    if (appState.apiKeyErrorDetails) delete appState.apiKeyErrorDetails[provider];
                });
                parts.push('clés API');
            }

            if (resetSubjects) {
                appState.subjects = JSON.parse(JSON.stringify(DEFAULT_PROMPT_TEMPLATES));
                appState.useSubjectPersonalization = true;
                appState.currentSubject = 'MonStyle';
                appState.massImportFormats = { trimestres: {}, semestres: {} };
                appState.privacy = { ...DEFAULT_PRIVACY_SETTINGS };
                parts.push('matières');
            }

            if (resetThresholds) {
                appState.evolutionThresholds = { ...DEFAULT_EVOLUTION_THRESHOLDS };
                parts.push('seuils');
            }

            if (resetPreferences) {
                appState.periodSystem = 'trimestres';
                appState.currentAIModel = PROVIDER_DEFAULT_MODELS.albert;
                appState.seatingStatusDots = { ...DEFAULT_SEATING_STATUS_DOTS };
                parts.push('préférences');
            }

            await this.saveAppState();

            UI.updatePeriodSystemUI();
            UI.updateSettingsPromptFields();
            UI.updateSettingsFields();
            if (App?.updateUIOnLoad) App.updateUIOnLoad();
            UI.showNotification(`Réinitialisé : ${parts.join(', ')} (données conservées).`, 'success');
        } catch (e) {
            UI.showNotification('Erreur lors de la réinitialisation.', 'error');
        } finally {
            if (closeBtn) closeBtn.disabled = false;
        }
    },

    /**
     * Factory reset — Erases EVERYTHING.
     * Uses Hard Confirm modal (user must type SUPPRIMER).
     */
    async factoryReset() {
        const studentCount = Utils.countUniqueStudents(appState.generatedResults, appState.classes);
        const classCount = appState.classes?.length || 0;

        const confirmed = await ModalUIManager.showHardConfirmModal({
            title: 'Remise à zéro totale',
            message: `
                <p>Cette action est <strong>irréversible</strong> et supprimera :</p>
                <ul style="margin: 12px 0 12px 20px; line-height: 1.8; color: var(--text-primary);">
                    <li><strong>${classCount}</strong> classe${classCount > 1 ? 's' : ''}</li>
                    <li><strong>${studentCount}</strong> élève${studentCount > 1 ? 's' : ''} et leurs appréciations</li>
                    <li>Tous les paramètres, clés API et prompts</li>
                    <li>La synchronisation cloud</li>
                </ul>
                <p>L'application sera rechargée à son état initial.</p>
            `,
            confirmWord: 'SUPPRIMER',
            confirmText: 'Tout supprimer',
            cancelText: 'Annuler'
        });

        if (!confirmed) return;

        const closeBtn = document.getElementById('closeSettingsModalBtn');
        const modalFunctions = document.querySelectorAll('.settings-modal button, .settings-modal input, .settings-modal select');

        if (closeBtn) closeBtn.disabled = true;
        modalFunctions.forEach(el => el.disabled = true);

        try {
            await DBService.clear('generatedResults');
            try {
                await DBService.clear?.('classes');
                await DBService.clear?.('appData');
            } catch (_) { /* ignore if mocked */ }
            SafeStorage.removeMatching({
                prefixes: ['bulletin', 'appState', 'appreciation'],
                contains: ['Generator'],
                explicitKeys: [
                    CONFIG.LS_APP_STATE_KEY,
                    STORAGE_KEYS.DEVICE_ID,
                    STORAGE_KEYS.SYNC_PROVIDER,
                    STORAGE_KEYS.SYNC_AUTO,
                    STORAGE_KEYS.LAST_SYNC,
                    STORAGE_KEYS.GOOGLE_TOKEN,
                    STORAGE_KEYS.LAB_PREVIEW_TAB,
                    STORAGE_KEYS.PWA_INSTALL_DISMISSED
                ]
            });
            SafeStorage.removeSession(STORAGE_KEYS.GOOGLE_TOKEN);

            await RestoreTransitionManager.performReloadTransition({
                title: 'Réinitialisation',
                subtitle: 'Remise à zéro de l\'application...'
            });

        } catch (error) {
            UI.showNotification('Erreur lors de la réinitialisation: ' + error.message, 'error');

            if (closeBtn) closeBtn.disabled = false;
            modalFunctions.forEach(el => el.disabled = false);
        }
    },

    parseBackupFile(fileContent) {
        const backup = JSON.parse(fileContent);
        if (!backup._meta && !backup.appVersion && !backup.settings) {
            throw new Error('Format de fichier invalide.');
        }

        const settings = backup.settings || backup;
        const results = backup.generatedResults || [];
        const classes = backup.classes || [];
        const journalCount = results.reduce((n, r) => n + (r.journal?.length || 0), 0);
        const photoCount = Utils.countUniqueStudents(results.filter(r => r.studentPhoto?.data), classes);
        const classNoteCount = classes.filter(c => typeof c?.classNote === 'string' && c.classNote.trim()).length;

        const apiKeyCount = API_KEY_SETTINGS_KEYS.filter(k => Boolean(settings[k])).length;
        const hasApiKeys = apiKeyCount > 0;
        const subjectCount = settings.subjects ? Object.keys(settings.subjects).length : 0;

        return {
            raw: backup,
            meta: backup._meta || {},
            categories: {
                settings: { available: !!settings.subjects, count: subjectCount, label: 'Paramètres', description: 'Matières, thème, seuils, modèle IA' },
                classes: { available: classes.length > 0, count: classes.length, label: 'Classes', description: `Structure des classes et listes d'élèves${classNoteCount > 0 ? `, ${classNoteCount} mémo${classNoteCount > 1 ? 's' : ''}` : ''}` },
                students: { available: results.length > 0, count: Utils.countUniqueStudents(results, classes), label: 'Données élèves', description: `Notes, appréciations, statuts, contexte${photoCount > 0 ? `, ${photoCount} photo${photoCount > 1 ? 's' : ''}` : ''}` },
                journal: { available: journalCount > 0, count: journalCount, label: 'Journal de bord', description: 'Observations et notes de suivi', parent: 'students' },
                apiKeys: { available: hasApiKeys, count: apiKeyCount, label: 'Clés API', description: 'Clés d\'accès aux services IA' }
            }
        };
    },

    exportToJson() {
        const dataToExport = {
            // Sync metadata for future cloud sync
            _meta: {
                exportType: 'full_backup',
                appVersion: APP_VERSION,
                exportedAt: new Date().toISOString(),
                exportedAtTimestamp: Date.now(),
                deviceId: this.getDeviceId()
            },
            settings: this.getExportableSettings(),
            // Classes & Tombstones
            classes: userSettings.academic.classes || [],
            deletedItems: runtimeState.data?.deletedItems || { students: [], classes: [] },
            // Student data with per-item timestamps
            generatedResults: (runtimeState.data.generatedResults || []).map(result => ({
                ...result,
                _lastModified: this._resolveLegacyLastModified(result)
            }))
        };
        const count = Utils.countUniqueStudents(dataToExport.generatedResults, dataToExport.classes);
        this._downloadFile(JSON.stringify(dataToExport, null, 2), `bulletin-ai_backup_${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
        this.markLocalBackupCompleted();
        UI.showNotification(`Sauvegarde exportée (${count} élève${count > 1 ? 's' : ''}).`, 'success');
    },

    /**
     * Indique si l'utilisateur dispose de données réelles (au moins une classe ou un élève hors « Classe exemple »).
     * @returns {boolean}
     */
    hasRealUserData() {
        const classes = Array.isArray(userSettings.academic?.classes) ? userSettings.academic.classes : [];
        const demoClassIds = new Set();
        let hasRealClass = false;

        for (const cls of classes) {
            if (!cls) continue;
            const isDemo = typeof Utils.isDemoClassObject === 'function'
                ? Utils.isDemoClassObject(cls)
                : Boolean(ClassManager.isDemoClass?.(cls.id));
            if (isDemo) {
                if (cls.id) demoClassIds.add(cls.id);
            } else {
                hasRealClass = true;
            }
        }
        if (hasRealClass) return true;

        const results = Array.isArray(runtimeState.data?.generatedResults) ? runtimeState.data.generatedResults : [];
        return results.some(r => r && (!r.classId || !demoClassIds.has(r.classId)));
    },

    /**
     * Retourne l'horodatage (ms) de la dernière sauvegarde JSON complète locale, ou null si aucune.
     * @returns {number|null}
     */
    getLastLocalBackupTime() {
        const raw = SafeStorage.get(STORAGE_KEYS.LAST_LOCAL_BACKUP);
        const ts = raw ? parseInt(raw, 10) : NaN;
        return Number.isFinite(ts) && ts > 0 ? ts : null;
    },

    /**
     * Enregistre l'état courant comme sauvegardé localement (appelé après export JSON complet ou import manuel).
     * @param {number} [now=Date.now()]
     * @param {Object} [options={}]
     * @param {boolean} [options.recordTimestamp=true] - Met à jour la date de dernier export JSON
     */
    markLocalBackupCompleted(now = Date.now(), { recordTimestamp = true } = {}) {
        if (recordTimestamp) {
            SafeStorage.set(STORAGE_KEYS.LAST_LOCAL_BACKUP, String(now));
        }
        SafeStorage.set(STORAGE_KEYS.LAST_LOCAL_BACKUP_HASH, this.computeCurrentDataHash());
        SafeStorage.remove(STORAGE_KEYS.LOCAL_BACKUP_DIRTY_SINCE);
        bus.emit(EVENTS.LOCAL_BACKUP_UPDATED, {
            timestamp: recordTimestamp ? now : this.getLastLocalBackupTime()
        });
    },

    /**
     * Suit la date de première modification réelle non sauvegardée en JSON local.
     * @param {string} currentDataHash
     * @param {boolean} hasChangedSinceLastSave
     * @param {number} [now=Date.now()]
     * @private
     */
    _trackLocalBackupDirtyState(currentDataHash, hasChangedSinceLastSave, now = Date.now()) {
        if (!this.hasRealUserData()) {
            SafeStorage.remove(STORAGE_KEYS.LOCAL_BACKUP_DIRTY_SINCE);
            return;
        }
        const lastBackupHash = SafeStorage.get(STORAGE_KEYS.LAST_LOCAL_BACKUP_HASH);
        if (lastBackupHash && currentDataHash === lastBackupHash) {
            SafeStorage.remove(STORAGE_KEYS.LOCAL_BACKUP_DIRTY_SINCE);
        } else if (hasChangedSinceLastSave && !SafeStorage.get(STORAGE_KEYS.LOCAL_BACKUP_DIRTY_SINCE)) {
            SafeStorage.set(STORAGE_KEYS.LOCAL_BACKUP_DIRTY_SINCE, String(now));
        }
    },

    /**
     * Évalue s'il convient d'afficher le rappel discret de sauvegarde JSON locale
     * (uniquement sans fournisseur Cloud, avec données réelles modifiées depuis ≥ 14 jours et cooldown de 14 jours).
     * @param {number} [now=Date.now()]
     * @returns {{ shouldRemind: boolean, reason: string, daysSince: number, hasPreviousBackup: boolean }}
     */
    evaluateLocalBackupReminder(now = Date.now()) {
        const lastBackupAt = this.getLastLocalBackupTime();
        const hasPreviousBackup = Boolean(lastBackupAt);

        if (SafeStorage.get(STORAGE_KEYS.SYNC_PROVIDER)) {
            return { shouldRemind: false, reason: 'cloud-configured', daysSince: 0, hasPreviousBackup };
        }
        if (!this.hasRealUserData()) {
            return { shouldRemind: false, reason: 'no-real-data', daysSince: 0, hasPreviousBackup };
        }

        const currentHash = this.computeCurrentDataHash();
        const lastBackupHash = SafeStorage.get(STORAGE_KEYS.LAST_LOCAL_BACKUP_HASH);
        if (lastBackupHash && currentHash === lastBackupHash) {
            SafeStorage.remove(STORAGE_KEYS.LOCAL_BACKUP_DIRTY_SINCE);
            return { shouldRemind: false, reason: 'up-to-date', daysSince: 0, hasPreviousBackup };
        }

        const lastReminderAt = parseInt(SafeStorage.get(STORAGE_KEYS.LOCAL_BACKUP_REMINDER_AT, '0') || '0', 10) || 0;
        if (lastReminderAt > 0 && (now - lastReminderAt) < this.LOCAL_BACKUP_REMINDER_MS) {
            return { shouldRemind: false, reason: 'cooldown', daysSince: 0, hasPreviousBackup };
        }

        let dirtySince = parseInt(SafeStorage.get(STORAGE_KEYS.LOCAL_BACKUP_DIRTY_SINCE, '0') || '0', 10) || 0;
        if (!dirtySince) {
            const lastMod = parseInt(SafeStorage.get(STORAGE_KEYS.LAST_MODIFIED, '0') || '0', 10) || 0;
            dirtySince = (lastMod > 0 && lastMod <= now) ? lastMod : now;
            SafeStorage.set(STORAGE_KEYS.LOCAL_BACKUP_DIRTY_SINCE, String(dirtySince));
        }

        const elapsed = Math.max(0, now - dirtySince);
        if (elapsed < this.LOCAL_BACKUP_REMINDER_MS) {
            return {
                shouldRemind: false,
                reason: 'too-recent',
                daysSince: Math.floor(elapsed / 86400000),
                hasPreviousBackup
            };
        }

        const referenceSince = (lastBackupAt && lastBackupAt <= dirtySince) ? lastBackupAt : dirtySince;
        const daysSince = Math.max(
            this.LOCAL_BACKUP_REMINDER_DAYS,
            Math.floor(Math.max(0, now - referenceSince) / 86400000)
        );
        return { shouldRemind: true, reason: 'overdue', daysSince, hasPreviousBackup };
    },

    /**
     * Mémorise l'affichage du rappel de sauvegarde locale pour appliquer le délai de grâce (14 jours).
     * @param {number} [now=Date.now()]
     */
    recordLocalBackupReminderShown(now = Date.now()) {
        SafeStorage.set(STORAGE_KEYS.LOCAL_BACKUP_REMINDER_AT, String(now));
    },

    /**
     * Get or create a unique device ID for sync conflict resolution.
     * @returns {string} Unique device identifier
     */
    getDeviceId() {
        let deviceId = SafeStorage.get(STORAGE_KEYS.DEVICE_ID);
        if (!deviceId) {
            deviceId = `device_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
            SafeStorage.set(STORAGE_KEYS.DEVICE_ID, deviceId);
        }
        return deviceId;
    },

    exportSettings() {
        const settingsToExport = {
            appVersion: APP_VERSION,
            _meta: {
                exportType: 'settings_only',
                exportedAt: new Date().toISOString()
            },
            settings: this.getExportableSettings()
        };
        this._downloadFile(JSON.stringify(settingsToExport, null, 2), `bulletin-ai_settings_${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
        UI.showNotification('Paramètres exportés avec succès !', 'success');
    },

    /**
     * Persiste la liste complète des résultats élèves dans IndexedDB.
     * @private
     * @param {Array<Object>} results
     */
    async _persistGeneratedResults(results) {
        if (typeof DBService.replaceAll === 'function') {
            await DBService.replaceAll('generatedResults', results);
        } else {
            await DBService.clear('generatedResults');
            await DBService.putAll('generatedResults', results);
        }
    },

    /**
     * Consolide les tombstones (deletedItems) locaux et entrants (racine ou fallback legacy settings.deletedItems).
     * @private
     * @param {Object} incomingData - Payload entrant (backup JSON ou données Cloud)
     * @param {Object} [options]
     * @param {boolean} [options.applyToState=true] - Mettre à jour runtimeState.data.deletedItems
     * @returns {{ deletedStudentsMap: Map<string, Object>, deletedClassesMap: Map<string, Object> }}
     */
    _consolidateTombstones(incomingData, { applyToState = true } = {}) {
        const localDeletedStudents = Array.isArray(runtimeState.data?.deletedItems?.students)
            ? runtimeState.data.deletedItems.students
            : [];
        const incomingDeletedStudents = Array.isArray(incomingData?.deletedItems?.students)
            ? incomingData.deletedItems.students
            : (Array.isArray(incomingData?.settings?.deletedItems?.students) ? incomingData.settings.deletedItems.students : []);
        const deletedStudentsMap = new Map();
        [...localDeletedStudents, ...incomingDeletedStudents].forEach(item => {
            if (!item?.id) return;
            const existing = deletedStudentsMap.get(item.id);
            if (!existing || (item.deletedAt || 0) > (existing.deletedAt || 0)) {
                deletedStudentsMap.set(item.id, item);
            }
        });

        const localDeletedClasses = Array.isArray(runtimeState.data?.deletedItems?.classes)
            ? runtimeState.data.deletedItems.classes
            : [];
        const incomingDeletedClasses = Array.isArray(incomingData?.deletedItems?.classes)
            ? incomingData.deletedItems.classes
            : (Array.isArray(incomingData?.settings?.deletedItems?.classes) ? incomingData.settings.deletedItems.classes : []);
        const deletedClassesMap = new Map();
        [...localDeletedClasses, ...incomingDeletedClasses].forEach(item => {
            if (!item?.id) return;
            const existing = deletedClassesMap.get(item.id);
            if (!existing || (item.deletedAt || 0) > (existing.deletedAt || 0)) {
                deletedClassesMap.set(item.id, item);
            }
        });

        if (applyToState && runtimeState.data) {
            runtimeState.data.deletedItems = {
                students: Array.from(deletedStudentsMap.values()),
                classes: Array.from(deletedClassesMap.values())
            };
        }

        return { deletedStudentsMap, deletedClassesMap };
    },

    /**
     * Fusionne la liste des classes entrantes avec les classes locales :
     * - Filtre selon les tombstones `deletedClassesMap`
     * - Écarte la « Classe exemple » locale d'accueil uniquement si l'appareil local ne contient
     *   que cette classe d'exemple par défaut et que les données entrantes apportent d'autres classes
     * - Fusionne les horodatages de plan de classe et les synthèses IA `analyses[period]` par `timestamp`
     * @private
     * @param {Array<Object>} incomingClasses
     * @param {Map<string, Object>} deletedClassesMap
     * @returns {{ addedClasses: number, evictedDemoClassIds: Set<string> }}
     */
    _mergeClassesList(incomingClasses, deletedClassesMap) {
        const currentLocalClasses = userSettings.academic.classes || [];
        const safeIncoming = Array.isArray(incomingClasses) ? incomingClasses : [];
        const incomingClassIds = new Set(safeIncoming.map(c => c?.id).filter(Boolean));
        const localHasOnlyDemo = currentLocalClasses.length > 0 && currentLocalClasses.every(c => ClassManager.isDemoClass(c.id));
        const evictedDemoClassIds = new Set();

        if (localHasOnlyDemo && incomingClassIds.size > 0) {
            currentLocalClasses.forEach(c => {
                if (c?.id && ClassManager.isDemoClass(c.id) && !incomingClassIds.has(c.id)) {
                    evictedDemoClassIds.add(c.id);
                }
            });
        }

        // Éviter les doublons de « Classe exemple » lors d'une fusion inter-appareils après réinitialisation :
        // si la source entrante apporte une classe démo non tombstonée d'un ID différent, conserver uniquement la plus récente.
        const incomingLiveDemos = safeIncoming.filter(rClass => {
            if (!rClass?.id || !Utils.isDemoClassObject(rClass)) return false;
            const tombstone = deletedClassesMap.get(rClass.id);
            const remoteTime = rClass.updatedAt || rClass.createdAt || 0;
            return !(tombstone && (tombstone.deletedAt || Infinity) >= remoteTime);
        });
        if (incomingLiveDemos.length > 0) {
            const newestIncomingDemo = incomingLiveDemos.reduce((best, cls) => {
                const bestTs = best.updatedAt || best.createdAt || 0;
                const clsTs = cls.updatedAt || cls.createdAt || 0;
                return clsTs > bestTs ? cls : best;
            });
            const newestIncomingTs = newestIncomingDemo.updatedAt || newestIncomingDemo.createdAt || 0;
            // S'il existe plusieurs classes démo entrantes, écarter les plus anciennes
            for (const incomingDemo of incomingLiveDemos) {
                if (incomingDemo.id !== newestIncomingDemo.id) {
                    evictedDemoClassIds.add(incomingDemo.id);
                }
            }
            const localLiveDemos = currentLocalClasses.filter(c => c?.id && ClassManager.isDemoClass(c.id) && !evictedDemoClassIds.has(c.id));

            for (const localDemo of localLiveDemos) {
                if (localDemo.id === newestIncomingDemo.id) continue;
                const localTs = localDemo.updatedAt || localDemo.createdAt || 0;
                if (newestIncomingTs >= localTs) {
                    evictedDemoClassIds.add(localDemo.id);
                } else {
                    evictedDemoClassIds.add(newestIncomingDemo.id);
                }
            }
        }

        const localClasses = currentLocalClasses.filter(lClass => {
            if (!lClass?.id || evictedDemoClassIds.has(lClass.id)) return false;
            const tombstone = deletedClassesMap.get(lClass.id);
            if (!tombstone) return true;
            const localTime = lClass.updatedAt || lClass.createdAt || 0;
            return localTime > (tombstone.deletedAt || 0);
        });

        const localClassIds = new Set(localClasses.map(c => c.id));
        let addedClasses = 0;

        safeIncoming.forEach(rClass => {
            if (!rClass?.id || evictedDemoClassIds.has(rClass.id)) return;
            const tombstone = deletedClassesMap.get(rClass.id);
            const remoteClassTime = rClass.updatedAt || rClass.createdAt || 0;
            if (tombstone && (tombstone.deletedAt || Infinity) >= remoteClassTime) {
                return;
            }
            if (!localClassIds.has(rClass.id)) {
                localClasses.push(rClass);
                localClassIds.add(rClass.id);
                addedClasses++;
            } else {
                const localC = localClasses.find(c => c.id === rClass.id);
                if (!localC) return;

                if (rClass.seatingUpdatedAt && (!localC.seatingUpdatedAt || rClass.seatingUpdatedAt > localC.seatingUpdatedAt)) {
                    localC.seatingUpdatedAt = rClass.seatingUpdatedAt;
                    if (rClass.seatingLocked !== undefined) localC.seatingLocked = rClass.seatingLocked;
                    if (rClass.seatingSpecialLayout !== undefined) localC.seatingSpecialLayout = rClass.seatingSpecialLayout;
                }
                if (rClass.seatingActivityUpdatedAt && (!localC.seatingActivityUpdatedAt || rClass.seatingActivityUpdatedAt > localC.seatingActivityUpdatedAt)) {
                    localC.seatingActivityUpdatedAt = rClass.seatingActivityUpdatedAt;
                    if (rClass.seatingActivityLocked !== undefined) localC.seatingActivityLocked = rClass.seatingActivityLocked;
                    if (rClass.seatingActivitySpecialLayout !== undefined) localC.seatingActivitySpecialLayout = rClass.seatingActivitySpecialLayout;
                }
                const rNoteTs = rClass.classNoteUpdatedAt || 0;
                const lNoteTs = localC.classNoteUpdatedAt || 0;
                if (rClass.classNote !== undefined && (rNoteTs > lNoteTs || (!localC.classNote && rClass.classNote && lNoteTs === 0))) {
                    localC.classNote = rClass.classNote;
                    if (rClass.classNoteUpdatedAt) localC.classNoteUpdatedAt = rClass.classNoteUpdatedAt;
                }
                const rJournalTs = rClass.journalSettingsUpdatedAt || 0;
                const lJournalTs = localC.journalSettingsUpdatedAt || 0;
                const hasRemoteJournalSettings =
                    rClass.journalIncludeNotes !== undefined ||
                    rClass.journalIncludeTags !== undefined ||
                    rClass.journalIncludeInAI !== undefined;
                const hasLocalJournalSettings =
                    localC.journalIncludeNotes !== undefined ||
                    localC.journalIncludeTags !== undefined ||
                    localC.journalIncludeInAI !== undefined;
                if (hasRemoteJournalSettings && (rJournalTs > lJournalTs || (!hasLocalJournalSettings && lJournalTs === 0))) {
                    if (rClass.journalIncludeNotes !== undefined) {
                        localC.journalIncludeNotes = rClass.journalIncludeNotes !== false;
                    } else if (rClass.journalIncludeInAI !== undefined) {
                        localC.journalIncludeNotes = rClass.journalIncludeInAI !== false;
                    }
                    if (rClass.journalIncludeTags !== undefined) {
                        localC.journalIncludeTags = rClass.journalIncludeTags !== false;
                    } else if (rClass.journalIncludeInAI !== undefined) {
                        localC.journalIncludeTags = rClass.journalIncludeInAI !== false;
                    }
                    delete localC.journalIncludeInAI;
                    delete localC.journalThreshold;
                    if (rClass.journalSettingsUpdatedAt) localC.journalSettingsUpdatedAt = rClass.journalSettingsUpdatedAt;
                }
                if (rClass.analyses && typeof rClass.analyses === 'object') {
                    if (!localC.analyses || typeof localC.analyses !== 'object') {
                        localC.analyses = {};
                    }
                    for (const [period, rAnalysis] of Object.entries(rClass.analyses)) {
                        if (!rAnalysis || typeof rAnalysis !== 'object') continue;
                        const lAnalysis = localC.analyses[period];
                        if (!lAnalysis || (rAnalysis.timestamp || 0) > (lAnalysis.timestamp || 0)) {
                            localC.analyses[period] = { ...rAnalysis };
                        }
                    }
                }
            }
        });

        userSettings.academic.classes = localClasses;
        return { addedClasses, evictedDemoClassIds };
    },

    /**
     * Fusion granulaire non-destructive des dossiers élèves (utilisée par `mergeRemoteData` et `importBackup({ mergeData: true })`).
     * @private
     * @param {Array<Object>} incomingResults
     * @param {Object} [options]
     * @param {Map<string, Object>} [options.deletedStudentsMap]
     * @param {Map<string, Object>} [options.deletedClassesMap]
     * @param {Set<string>} [options.evictedDemoClassIds]
     * @param {Array<Object>} [options.incomingClasses]
     * @returns {Promise<{ addedStudents: number, updatedStudents: number, skippedStudents: number, addedJournalEntries: number }>}
     */
    _resolveLegacyLastModified(record) {
        if (typeof record?._lastModified === 'number' && Number.isFinite(record._lastModified)) {
            return record._lastModified;
        }
        const parsedTs = record?.timestamp ? new Date(record.timestamp).getTime() : 0;
        return Number.isFinite(parsedTs) ? parsedTs : 0;
    },

    _mergeVirtualClassAnalyses(incomingMap) {
        if (!incomingMap || typeof incomingMap !== 'object') return;
        if (!userSettings.academic.virtualClassAnalyses || typeof userSettings.academic.virtualClassAnalyses !== 'object') {
            userSettings.academic.virtualClassAnalyses = {};
        }
        const localMap = userSettings.academic.virtualClassAnalyses;
        for (const [virtualId, periodsMap] of Object.entries(incomingMap)) {
            if (!periodsMap || typeof periodsMap !== 'object') continue;
            if (!localMap[virtualId] || typeof localMap[virtualId] !== 'object') {
                localMap[virtualId] = {};
            }
            for (const [period, rAnalysis] of Object.entries(periodsMap)) {
                if (!rAnalysis || typeof rAnalysis !== 'object') continue;
                const lAnalysis = localMap[virtualId][period];
                if (!lAnalysis || (rAnalysis.timestamp || 0) > (lAnalysis.timestamp || 0)) {
                    localMap[virtualId][period] = { ...rAnalysis };
                }
            }
        }
    },

    async _mergeStudentRecords(
        incomingResults,
        {
            deletedStudentsMap = new Map(),
            deletedClassesMap = new Map(),
            evictedDemoClassIds = new Set(),
            incomingClasses = []
        } = {}
    ) {
        let addedStudents = 0;
        let addedEnrollments = 0;
        let updatedStudents = 0;
        let skippedStudents = 0;
        let addedJournalEntries = 0;

        const localResults = (runtimeState.data.generatedResults || []).filter(localStudent => {
            if (localStudent.classId && evictedDemoClassIds.has(localStudent.classId)) return false;
            const studentTombstone = deletedStudentsMap.get(localStudent.id);
            const classTombstone = localStudent.classId ? deletedClassesMap.get(localStudent.classId) : null;
            const localTime = localStudent._lastModified || (localStudent.timestamp ? new Date(localStudent.timestamp).getTime() : 0) || 0;
            if (studentTombstone && (studentTombstone.deletedAt || Infinity) >= localTime) return false;
            if (classTombstone && (classTombstone.deletedAt || Infinity) >= localTime) return false;
            return true;
        });

        const safeIncoming = Array.isArray(incomingResults) ? incomingResults : [];
        const localMap = new Map(localResults.map(r => [r.id, r]));

        const demoClassIds = new Set();
        for (const c of [...(userSettings.academic?.classes || []), ...incomingClasses]) {
            if (c?.id && Utils.isDemoClassObject(c)) {
                demoClassIds.add(c.id);
            }
        }
        const resolveIdentityKey = (r) => {
            const ik = Utils.getStudentIdentityKey(r?.nom, r?.prenom);
            if (!ik) return `id:${r?.id || ''}`;
            const scope = (r?.classId && demoClassIds.has(r.classId)) ? 'demo' : 'real';
            return `${scope}:${ik}`;
        };
        const knownStudentKeys = new Set();
        const knownClassStudentPairs = new Set();
        const updatedStudentKeys = new Set();
        for (const r of localResults) {
            const sKey = resolveIdentityKey(r);
            knownStudentKeys.add(sKey);
            knownClassStudentPairs.add(`${r.classId || ''}\0${sKey}`);
        }

        safeIncoming.forEach(rawRemoteStudent => {
            const remoteStudent = this._ensureStudentId(rawRemoteStudent);
            if (remoteStudent.classId && evictedDemoClassIds.has(remoteStudent.classId)) return;
            const studentTombstone = deletedStudentsMap.get(remoteStudent.id);
            const classTombstone = remoteStudent.classId ? deletedClassesMap.get(remoteStudent.classId) : null;
            const remoteTime = remoteStudent._lastModified || (remoteStudent.timestamp ? new Date(remoteStudent.timestamp).getTime() : 0) || 0;
            if (studentTombstone && (studentTombstone.deletedAt || Infinity) >= remoteTime) {
                return;
            }
            if (classTombstone && (classTombstone.deletedAt || Infinity) >= remoteTime) {
                return;
            }

            const localStudent = localMap.get(remoteStudent.id);

            if (!localStudent) {
                localResults.push({
                    ...remoteStudent,
                    _lastModified: remoteTime
                });
                const sKey = resolveIdentityKey(remoteStudent);
                const pairKey = `${remoteStudent.classId || ''}\0${sKey}`;
                if (!knownStudentKeys.has(sKey)) {
                    knownStudentKeys.add(sKey);
                    knownClassStudentPairs.add(pairKey);
                    addedStudents++;
                } else if (!knownClassStudentPairs.has(pairKey)) {
                    knownClassStudentPairs.add(pairKey);
                    addedEnrollments++;
                }
            } else {
                let hasStudentUpdates = false;
                const localTime = localStudent._lastModified || (localStudent.timestamp ? new Date(localStudent.timestamp).getTime() : 0) || 0;
                const isRemoteRecordNewer = remoteTime > localTime;

                // Champs de fiche : complétés si absents en local, remplacés si la fiche entrante est plus récente
                const adoptField = (target, source, field) => {
                    if (!source[field]) return;
                    if (target[field] && (!isRemoteRecordNewer || Utils.isEqual(target[field], source[field]))) return;
                    target[field] = source[field];
                    hasStudentUpdates = true;
                };
                ['nom', 'prenom', 'classe', 'classId'].forEach(field => adoptField(localStudent, remoteStudent, field));
                if (Utils.mergeAnalysisPerPeriod(localStudent, remoteStudent)) {
                    Utils.syncStudentAnalysisRootCache(localStudent);
                    hasStudentUpdates = true;
                } else if (!remoteStudent.analysisPerPeriod) {
                    ['strengthsWeaknesses', 'nextSteps', 'analysisGenerationPeriod'].forEach(field => adoptField(localStudent, remoteStudent, field));
                }
                if (remoteStudent.wasGenerated && !localStudent.wasGenerated) {
                    localStudent.wasGenerated = true;
                    hasStudentUpdates = true;
                }
                if (remoteStudent.studentData) {
                    if (!localStudent.studentData) localStudent.studentData = {};
                    ['nom', 'prenom', 'classe'].forEach(field => adoptField(localStudent.studentData, remoteStudent.studentData, field));
                }

                // Adopte l'historique de la période et rafraîchit le cache racine `appreciation` si la période est la période courante de l'élève
                const adoptRemotePeriodExtras = (period, appreciation) => {
                    if (remoteStudent.historyPerPeriod?.[period]) {
                        if (!localStudent.historyPerPeriod) localStudent.historyPerPeriod = {};
                        localStudent.historyPerPeriod[period] = remoteStudent.historyPerPeriod[period];
                    }
                    if (appreciation && localStudent.studentData?.currentPeriod === period) {
                        localStudent.appreciation = appreciation;
                    }
                };

                // A. Fusion additive du Journal de bord (aucune note perdue)
                const localJournal = Array.isArray(localStudent.journal) ? localStudent.journal : [];
                const remoteJournal = Array.isArray(remoteStudent.journal) ? remoteStudent.journal : [];

                if (remoteJournal.length > 0) {
                    const localEntryKeys = new Set(localJournal.map(e => e.id || `${e.date}_${(e.note || '').slice(0, 20)}`));
                    remoteJournal.forEach(remoteEntry => {
                        const entryKey = remoteEntry.id || `${remoteEntry.date}_${(remoteEntry.note || '').slice(0, 20)}`;
                        if (!localEntryKeys.has(entryKey)) {
                            localJournal.push(remoteEntry);
                            localEntryKeys.add(entryKey);
                            addedJournalEntries++;
                            hasStudentUpdates = true;
                        } else {
                            const localEntry = localJournal.find(e => (e.id && e.id === remoteEntry.id) || `${e.date}_${(e.note || '').slice(0, 20)}` === entryKey);
                            if (localEntry && remoteEntry._lastModified && (!localEntry._lastModified || remoteEntry._lastModified > localEntry._lastModified)) {
                                Object.assign(localEntry, remoteEntry);
                                hasStudentUpdates = true;
                            }
                        }
                    });
                    localJournal.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());
                    localStudent.journal = localJournal;
                }

                // B. Fusion des photos d'élèves
                if (remoteStudent.studentPhoto?.data) {
                    const localPhotoTime = localStudent.studentPhoto?.uploadedAt ? new Date(localStudent.studentPhoto.uploadedAt).getTime() : 0;
                    const remotePhotoTime = remoteStudent.studentPhoto.uploadedAt ? new Date(remoteStudent.studentPhoto.uploadedAt).getTime() : 0;
                    if (!localStudent.studentPhoto?.data || remotePhotoTime > localPhotoTime) {
                        localStudent.studentPhoto = remoteStudent.studentPhoto;
                        hasStudentUpdates = true;
                    }
                }

                // C. Fusion des périodes (notes, appréciations, contexte et historique de période)
                if (remoteStudent.studentData?.periods) {
                    if (!localStudent.studentData) localStudent.studentData = {};
                    if (!localStudent.studentData.periods) localStudent.studentData.periods = {};

                    const localPeriods = localStudent.studentData.periods;
                    const remotePeriods = remoteStudent.studentData.periods;

                    for (const period of Object.keys(remotePeriods)) {
                        const rPeriodData = remotePeriods[period];
                        const lPeriodData = localPeriods[period];

                        if (!lPeriodData) {
                            localPeriods[period] = { ...rPeriodData };
                            adoptRemotePeriodExtras(period, rPeriodData?.appreciation);
                            hasStudentUpdates = true;
                        } else {
                            const hasPeriodTimestamps = Boolean(rPeriodData._lastModified || lPeriodData._lastModified);
                            const rTime = hasPeriodTimestamps ? (rPeriodData._lastModified || 0) : remoteTime;
                            const lTime = hasPeriodTimestamps ? (lPeriodData._lastModified || 0) : localTime;

                            const rApp = (rPeriodData.appreciation || '').trim();
                            const lApp = (lPeriodData.appreciation || '').trim();

                            if (rApp && (!lApp || rTime > lTime)) {
                                lPeriodData.appreciation = rPeriodData.appreciation;
                                lPeriodData._lastModified = rPeriodData._lastModified || rTime || Date.now();
                                adoptRemotePeriodExtras(period, rPeriodData.appreciation);
                                hasStudentUpdates = true;
                            }

                            if (rPeriodData.grade !== undefined && rPeriodData.grade !== null) {
                                if (lPeriodData.grade === undefined || lPeriodData.grade === null || rTime > lTime) {
                                    lPeriodData.grade = rPeriodData.grade;
                                    hasStudentUpdates = true;
                                }
                            }

                            if (rPeriodData.context && (!lPeriodData.context || rTime > lTime)) {
                                lPeriodData.context = rPeriodData.context;
                                hasStudentUpdates = true;
                            }
                        }
                    }
                }

                // D. Fusion des statuts (tags)
                const lStatuses = Array.isArray(localStudent.studentData?.statuses) ? localStudent.studentData.statuses : [];
                const rStatuses = Array.isArray(remoteStudent.studentData?.statuses) ? remoteStudent.studentData.statuses : [];
                if (rStatuses.length > 0) {
                    const combined = Array.from(new Set([...lStatuses, ...rStatuses]));
                    if (combined.length !== lStatuses.length) {
                        if (!localStudent.studentData) localStudent.studentData = {};
                        localStudent.studentData.statuses = combined;
                        hasStudentUpdates = true;
                    }
                }

                // E. Fusion du placement du plan de classe (seatingPosition & seatingActivityPosition)
                if (remoteStudent.seatingPosition) {
                    const localClasses = userSettings.academic.classes || [];
                    const rClass = Array.isArray(incomingClasses) ? incomingClasses.find(c => c.id === remoteStudent.classId) : null;
                    const lClass = localClasses.find(c => c.id === localStudent.classId);
                    const isRemoteSeatingNewer = rClass?.seatingUpdatedAt && (!lClass?.seatingUpdatedAt || rClass.seatingUpdatedAt >= lClass.seatingUpdatedAt);
                    if (!localStudent.seatingPosition || isRemoteSeatingNewer) {
                        const lPos = localStudent.seatingPosition;
                        const rPos = remoteStudent.seatingPosition;
                        if (!lPos || lPos.row !== rPos.row || lPos.col !== rPos.col || (lPos.pinned || false) !== (rPos.pinned || false)) {
                            localStudent.seatingPosition = { ...rPos };
                            hasStudentUpdates = true;
                        }
                    }
                }
                if (remoteStudent.seatingActivityPosition) {
                    const localClasses = userSettings.academic.classes || [];
                    const rClass = Array.isArray(incomingClasses) ? incomingClasses.find(c => c.id === remoteStudent.classId) : null;
                    const lClass = localClasses.find(c => c.id === localStudent.classId);
                    const isRemoteActNewer = rClass?.seatingActivityUpdatedAt && (!lClass?.seatingActivityUpdatedAt || rClass.seatingActivityUpdatedAt >= lClass.seatingActivityUpdatedAt);
                    if (!localStudent.seatingActivityPosition || isRemoteActNewer) {
                        const lPos = localStudent.seatingActivityPosition;
                        const rPos = remoteStudent.seatingActivityPosition;
                        if (!lPos || lPos.row !== rPos.row || lPos.col !== rPos.col || (lPos.pinned || false) !== (rPos.pinned || false) || (lPos.order ?? 0) !== (rPos.order ?? 0)) {
                            localStudent.seatingActivityPosition = { ...rPos };
                            hasStudentUpdates = true;
                        }
                    }
                }

                if (hasStudentUpdates) {
                    localStudent._lastModified = Date.now();
                    const sKey = resolveIdentityKey(localStudent);
                    if (!updatedStudentKeys.has(sKey)) {
                        updatedStudentKeys.add(sKey);
                        updatedStudents++;
                    }
                } else {
                    skippedStudents++;
                }
            }
        });

        let cleanResults = this.migrateData(localResults);
        cleanResults = Utils.deduplicateResults(cleanResults);
        runtimeState.data.generatedResults = cleanResults;
        await this._persistGeneratedResults(cleanResults);

        return { addedStudents, addedEnrollments, updatedStudents, skippedStudents, addedJournalEntries };
    },

    /**
     * Import a backup file or object with merge support.
     * @param {string|Object} fileContent - JSON content or parsed backup object
     * @param {Object} options - { mergeData: boolean, categories?: Object|null, includeApiKeys?: boolean, silent?: boolean, skipSnapshot?: boolean }
     */
    async importBackup(fileContent, options = { mergeData: true, categories: null, silent: false }) {
        try {
            const backup = typeof fileContent === 'string' ? JSON.parse(fileContent) : fileContent;

            if (!backup || typeof backup !== 'object' || (!backup._meta && !backup.appVersion && !backup.settings && !backup.generatedResults && !backup.classes)) {
                throw new Error('Format de fichier invalide.');
            }

            if (!options.skipSnapshot) {
                await this.savePreRestoreSnapshot();
            }

            const stats = { imported: 0, updated: 0, skipped: 0, settingsImported: false, classesAdded: 0, apiKeysImported: 0, journalEntries: 0 };
            const settings = backup.settings || backup;
            const cats = options.categories;
            const shouldImport = (cat) => !cats || cats[cat] === true;

            // Consolidate or restore tombstones (deletedItems)
            let deletedStudentsMap = new Map();
            let deletedClassesMap = new Map();
            if (options.mergeData) {
                ({ deletedStudentsMap, deletedClassesMap } = this._consolidateTombstones(backup));
            } else if (runtimeState.data && (shouldImport('classes') || shouldImport('students'))) {
                const incomingDeleted = backup.deletedItems || backup.settings?.deletedItems;
                runtimeState.data.deletedItems = {
                    students: Array.isArray(incomingDeleted?.students) ? incomingDeleted.students : [],
                    classes: Array.isArray(incomingDeleted?.classes) ? incomingDeleted.classes : []
                };
            }

            // Import settings
            if (shouldImport('settings') && settings && typeof settings === 'object') {
                const canAdoptModel = (model) => Boolean(
                    model && (!model.startsWith('ollama') || appState.ollamaEnabled || options.importOllamaConfig)
                );
                if (settings.subjects) {
                    const isMerge = Boolean(options.mergeData);
                    const rawAccent = settings.accentColor || appState.accentColor || 'anthracite';
                    const normalizedAccent = (typeof rawAccent === 'string' && /^#[0-9a-fA-F]{6}$/.test(rawAccent.trim()))
                        ? rawAccent.trim().toLowerCase()
                        : rawAccent;
                    Object.assign(appState, {
                        theme: settings.theme || appState.theme,
                        accentColor: normalizedAccent,
                        isAppreciationFullView: settings.isAppreciationFullView ?? appState.isAppreciationFullView,
                        seatingStatusDots: settings.seatingStatusDots || appState.seatingStatusDots || { ...DEFAULT_SEATING_STATUS_DOTS },
                        useSubjectPersonalization: settings.useSubjectPersonalization ?? true,
                        periodSystem: settings.periodSystem || appState.periodSystem,
                        currentPeriod: settings.currentPeriod || appState.currentPeriod,
                        subjects: settings.subjects,
                        evolutionThresholds: settings.evolutionThresholds || appState.evolutionThresholds,
                        massImportFormats: settings.massImportFormats || { trimestres: {}, semestres: {} },
                        currentAIModel: canAdoptModel(settings.currentAIModel) ? migrateLegacyModelId(settings.currentAIModel) : appState.currentAIModel,
                        enableApiFallback: settings.enableApiFallback ?? appState.enableApiFallback,
                        privacy: settings.privacy || appState.privacy || { ...DEFAULT_PRIVACY_SETTINGS },
                        seatingGrid: isMerge ? (settings.seatingGrid || appState.seatingGrid) : (settings.seatingGrid ?? null),
                        seatingActivityGrid: isMerge ? (settings.seatingActivityGrid || appState.seatingActivityGrid) : (settings.seatingActivityGrid ?? null),
                        journalIncludeNotes: settings.journalIncludeNotes ?? (settings.journalIncludeInAI !== undefined ? settings.journalIncludeInAI !== false : appState.journalIncludeNotes),
                        journalIncludeTags: settings.journalIncludeTags ?? (settings.journalIncludeInAI !== undefined ? settings.journalIncludeInAI !== false : appState.journalIncludeTags),
                        activeView: settings.activeView || backup.activeView || appState.activeView || 'list'
                    });
                    userSettings.api.currentAIModel = appState.currentAIModel;
                    userSettings.api.enableApiFallback = appState.enableApiFallback;
                    if (appState.theme) SafeStorage.set(STORAGE_KEYS.THEME, appState.theme);
                    if (appState.accentColor) SafeStorage.set(STORAGE_KEYS.ACCENT, appState.accentColor);
                    if (typeof appState.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(appState.accentColor)) {
                        SafeStorage.set(STORAGE_KEYS.CUSTOM_ACCENT, appState.accentColor);
                    }
                    stats.settingsImported = true;
                } else {
                    if (canAdoptModel(settings.currentAIModel)) {
                        const migratedModel = migrateLegacyModelId(settings.currentAIModel);
                        appState.currentAIModel = migratedModel;
                        userSettings.api.currentAIModel = migratedModel;
                        stats.settingsImported = true;
                    }
                    if (settings.enableApiFallback !== undefined) {
                        appState.enableApiFallback = settings.enableApiFallback;
                        userSettings.api.enableApiFallback = settings.enableApiFallback;
                        stats.settingsImported = true;
                    }
                }
            }

            // Import API keys (only when explicitly selected; in merge mode never silently overwrite an existing valid key)
            const shouldImportApiKeys = Boolean(cats?.apiKeys === true || options.includeApiKeys === true);
            if (shouldImportApiKeys && settings) {
                API_KEY_SETTINGS_KEYS.forEach(k => {
                    const importedKey = typeof settings[k] === 'string' ? settings[k].trim() : '';
                    if (!importedKey) return;
                    if (options.mergeData && !options.overwriteExistingApiKeys) {
                        const localKey = (userSettings.api[k] || appState[k] || '').trim();
                        const provider = k.replace('ApiKey', '');
                        const localStatus = runtimeState.apiStatus?.[provider] ?? appState.apiKeyStatus?.[provider];
                        if (localKey && localStatus !== 'invalid') return;
                    }
                    this._applyImportedApiKey(k, importedKey);
                    stats.apiKeysImported++;
                });
            }

            // Never overwrite ollamaBaseUrl by default; if explicitly requested, restrict to local loopback port 11434
            const normalizedImportedOllama = options.importOllamaConfig === true
                ? Utils.normalizeLocalOllamaUrl(settings?.ollamaBaseUrl)
                : null;
            if (normalizedImportedOllama) {
                userSettings.api.ollamaBaseUrl = normalizedImportedOllama;
                appState.ollamaBaseUrl = normalizedImportedOllama;
            }

            // Import classes if present
            let evictedDemoClassIds = new Set();
            if (shouldImport('classes') && (Array.isArray(backup.classes) || (options.mergeData && deletedClassesMap.size > 0))) {
                if (options.mergeData) {
                    const mergeClassRes = this._mergeClassesList(backup.classes || [], deletedClassesMap);
                    stats.classesAdded = mergeClassRes.addedClasses;
                    evictedDemoClassIds = mergeClassRes.evictedDemoClassIds;
                } else if (Array.isArray(backup.classes)) {
                    userSettings.academic.classes = backup.classes;
                    if (settings?.classesCustomOrder !== undefined) {
                        userSettings.academic.classesCustomOrder = Boolean(settings.classesCustomOrder);
                    }
                    if (settings?.classesSortDirection === 'asc' || settings?.classesSortDirection === 'desc') {
                        userSettings.academic.classesSortDirection = settings.classesSortDirection;
                    }
                    stats.classesAdded = backup.classes.length;
                }
            }

            if (shouldImport('classes') && settings?.virtualClassAnalyses && typeof settings.virtualClassAnalyses === 'object') {
                if (options.mergeData) {
                    this._mergeVirtualClassAnalyses(settings.virtualClassAnalyses);
                } else {
                    userSettings.academic.virtualClassAnalyses = Utils.deepClone(settings.virtualClassAnalyses);
                }
            }

            // Import student data
            if (shouldImport('students')) {
                const includeJournal = !cats || cats.journal !== false;
                const stripJournal = !includeJournal;
                const importedResults = (backup.generatedResults || []).map(r => {
                    const withId = this._ensureStudentId(r);
                    if (stripJournal) {
                        const { journal, ...rest } = withId;
                        return rest;
                    }
                    return withId;
                });

                if (includeJournal) {
                    stats.journalEntries = importedResults.reduce((n, r) => n + (r.journal?.length || 0), 0);
                }

                if (options.mergeData) {
                    const hasLocalOrIncoming = importedResults.length > 0 ||
                        (runtimeState.data.generatedResults?.length || 0) > 0 ||
                        deletedStudentsMap.size > 0 ||
                        deletedClassesMap.size > 0;
                    if (hasLocalOrIncoming) {
                        const mergeRes = await this._mergeStudentRecords(importedResults, {
                            deletedStudentsMap,
                            deletedClassesMap,
                            evictedDemoClassIds,
                            incomingClasses: backup.classes || []
                        });
                        stats.imported = mergeRes.addedStudents;
                        stats.addedEnrollments = mergeRes.addedEnrollments || 0;
                        stats.updated = mergeRes.updatedStudents;
                        stats.skipped = mergeRes.skippedStudents;
                    }
                } else if (importedResults.length > 0) {
                    const newResults = importedResults.map(r => ({
                        ...r,
                        _lastModified: this._resolveLegacyLastModified(r)
                    }));
                    let cleanResults = this.migrateData(newResults);
                    cleanResults = Utils.deduplicateResults(cleanResults);
                    runtimeState.data.generatedResults = cleanResults;
                    await this._persistGeneratedResults(cleanResults);
                    stats.imported = Utils.countUniqueStudents(cleanResults, userSettings.academic?.classes);
                } else {
                    runtimeState.data.generatedResults = [];
                    await DBService.clear('generatedResults');
                }
            } else if (evictedDemoClassIds.size > 0) {
                // Classes importées sans les élèves : retirer quand même les élèves fictifs de la « Classe exemple » écartée
                await this._mergeStudentRecords([], { evictedDemoClassIds });
            }

            if (runtimeState.data.generatedResults?.length > 0) {
                runtimeState._dataPurgeDetected = false;
            }
            this._ensureValidActiveClass({ preferRealClass: true });
            this._updateFilteredResultsForCurrentClass();
            this._ensureDefaultState();
            this._ensureConfigUpgrades();
            this._lastSaveHash = null;
            await this.saveAppState();
            if (!options.silent && !options.skipSnapshot && this.hasRealUserData()) {
                this.markLocalBackupCompleted(Date.now(), { recordTimestamp: false });
            }
            if (App && App.updateUIOnLoad) App.updateUIOnLoad();

            if (!options.silent) {
                const enrollPart = stats.addedEnrollments > 0
                    ? ` (+${stats.addedEnrollments} affectation${stats.addedEnrollments > 1 ? 's' : ''})`
                    : '';
                const message = options.mergeData
                    ? `Importé: ${stats.imported} nouveaux${enrollPart}, ${stats.updated} mis à jour, ${stats.skipped} ignorés.`
                    : `Restauré: ${stats.imported} élèves.`;
                UI.showNotification(message, 'success');
            }
            return { success: true, stats };

        } catch (error) {
            console.error('Erreur import backup:', error);
            UI.showNotification(`Erreur: ${error.message}`, 'error');
            return { success: false, message: error.message };
        }
    },

    /**
     * Applique une clé API importée ou fusionnée en réinitialisant son statut de validation local si elle change.
     * @private
     * @param {string} keyName - Nom de la propriété (ex: 'googleApiKey')
     * @param {string} newKey - Nouvelle clé non vide
     */
    _applyImportedApiKey(keyName, newKey) {
        const provider = keyName.replace('ApiKey', '');
        const currentKey = userSettings.api[keyName] || appState[keyName] || '';
        if (currentKey !== newKey) {
            if (runtimeState.validatedApiKeys) runtimeState.validatedApiKeys[provider] = false;
            if (appState.validatedApiKeys) appState.validatedApiKeys[provider] = false;
            if (runtimeState.apiStatus) runtimeState.apiStatus[provider] = null;
            if (appState.apiKeyStatus) appState.apiKeyStatus[provider] = null;
            if (runtimeState.apiKeyErrorDetails) delete runtimeState.apiKeyErrorDetails[provider];
            if (appState.apiKeyErrorDetails) delete appState.apiKeyErrorDetails[provider];
        }
        userSettings.api[keyName] = newKey;
        appState[keyName] = newKey;
    },

    /**
     * Fusion intelligente non-destructive entre les données locales et distantes.
     * Conserve les ajouts locaux (nouveaux élèves, modifications récentes)
     * tout en intégrant les ajouts et modifications du Cloud (nouveaux élèves, entrées de journal).
     * @param {Object} remoteData - Données distantes lues depuis le Cloud
     * @param {Object} [options]
     * @param {boolean} [options.skipSnapshot=false] - Ignorer le snapshot si déjà créé en amont
     * @returns {Promise<{success: boolean, stats: Object}>}
     */
    async mergeRemoteData(remoteData, { skipSnapshot = false } = {}) {
        if (!remoteData || typeof remoteData !== 'object') {
            throw new Error('Données distantes invalides pour la fusion');
        }

        if (!skipSnapshot) {
            await this.savePreRestoreSnapshot();
        }

        const stats = {
            addedStudents: 0,
            addedEnrollments: 0,
            updatedStudents: 0,
            addedJournalEntries: 0,
            addedClasses: 0
        };

        const { deletedStudentsMap, deletedClassesMap } = this._consolidateTombstones(remoteData);

        // 0. Fusion non-destructive des clés API et préférences IA distantes (espace privé Google Drive appDataFolder)
        if (remoteData.settings && typeof remoteData.settings === 'object') {
            const rSettings = remoteData.settings;
            // Fusion non-destructive des clés API distantes (espace privé Google Drive appDataFolder)
            API_KEY_SETTINGS_KEYS.forEach(k => {
                const remoteKey = typeof rSettings[k] === 'string' ? rSettings[k].trim() : '';
                const localKey = (userSettings.api[k] || appState[k] || '').trim();
                const provider = k.replace('ApiKey', '');
                const localStatus = runtimeState.apiStatus?.[provider] ?? appState.apiKeyStatus?.[provider];
                if (remoteKey && (!localKey || localStatus === 'invalid')) {
                    this._applyImportedApiKey(k, remoteKey);
                }
            });
            const localModel = userSettings.api.currentAIModel || appState.currentAIModel;
            const hasLocalModelKey = Boolean(
                localModel &&
                !localModel.startsWith('ollama') &&
                hasValidApiKey(getProviderForModel(localModel), { state: userSettings.api })
            );
            if (rSettings.currentAIModel && !rSettings.currentAIModel.startsWith('ollama') && (!localModel || !hasLocalModelKey)) {
                const migratedRemoteModel = migrateLegacyModelId(rSettings.currentAIModel);
                userSettings.api.currentAIModel = migratedRemoteModel;
                appState.currentAIModel = migratedRemoteModel;
            }
            if (rSettings.enableApiFallback !== undefined && userSettings.api.enableApiFallback === undefined) {
                userSettings.api.enableApiFallback = rSettings.enableApiFallback;
                appState.enableApiFallback = rSettings.enableApiFallback;
            }
        }

        // 1. Fusion des classes (union par ID, filtrée par tombstones, synthèses IA & plan de classe)
        let evictedDemoClassIds = new Set();
        if (Array.isArray(remoteData.classes) || deletedClassesMap.size > 0) {
            const mergeClassRes = this._mergeClassesList(remoteData.classes || [], deletedClassesMap);
            stats.addedClasses = mergeClassRes.addedClasses;
            evictedDemoClassIds = mergeClassRes.evictedDemoClassIds;
        }

        // 2. Fusion granulaire des élèves (generatedResults) avec filtrage des tombstones
        if (remoteData.settings?.virtualClassAnalyses) {
            this._mergeVirtualClassAnalyses(remoteData.settings.virtualClassAnalyses);
        }
        const mergeStudentRes = await this._mergeStudentRecords(remoteData.generatedResults || [], {
            deletedStudentsMap,
            deletedClassesMap,
            evictedDemoClassIds,
            incomingClasses: remoteData.classes || []
        });
        stats.addedStudents = mergeStudentRes.addedStudents;
        stats.addedEnrollments = mergeStudentRes.addedEnrollments;
        stats.updatedStudents = mergeStudentRes.updatedStudents;
        stats.addedJournalEntries = mergeStudentRes.addedJournalEntries;

        // 3. Mettre à jour la classe active et les filtres d'affichage (après fusion des élèves : classes virtuelles)
        this._ensureValidActiveClass({ preferRealClass: true });
        this._updateFilteredResultsForCurrentClass();
        this._ensureDefaultState();
        this._ensureConfigUpgrades();

        // 4. Sauvegarde de l'état
        if (runtimeState.data.generatedResults?.length > 0) {
            runtimeState._dataPurgeDetected = false;
        }
        this._lastSaveHash = null;
        await this.saveAppState();
        if (App?.updateUIOnLoad) App.updateUIOnLoad();
        if (window.SeatingChartManager?._isActive) {
            window.SeatingChartManager.restoreActiveView?.();
        }

        return { success: true, stats };
    },

    async importSettings(fileContent) {
        try {
            const importedData = typeof fileContent === 'string' ? JSON.parse(fileContent) : fileContent;

            // Redirect full backups to importBackup
            if (importedData?._meta?.exportType === 'full_backup' || importedData?.generatedResults) {
                return await this.importBackup(importedData, { mergeData: true });
            }

            const settings = importedData?.settings || importedData;
            if (!settings?.subjects) {
                throw new Error('Fichier de paramètres invalide.');
            }

            const res = await this.importBackup(
                { settings },
                { mergeData: true, categories: { settings: true }, silent: true, skipSnapshot: true }
            );
            if (res?.success) {
                UI.showNotification('Paramètres importés avec succès !', 'success');
            }
            return res;
        } catch (error) {
            console.error('Erreur importation paramètres:', error);
            UI.showNotification(`Erreur importation : ${error.message}`, 'error');
            return { success: false, message: error.message };
        }
    },

    _downloadFile(content, fileName, contentType) {
        const blob = new Blob([content], { type: contentType });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(a.href);
    }
};
