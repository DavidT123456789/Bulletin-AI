import { appState } from '../state/State.js';
import { DOM } from '../utils/DOM.js';
import { Utils } from '../utils/Utils.js';
import { AIService, parseRetryDelay } from '../services/AIService.js';
import { TooltipsUI } from './TooltipsManager.js';
import { MODEL_SHORT_NAMES } from '../config/models.js';
import { StudentDataManager } from './StudentDataManager.js';
import { ListViewManager } from './ListViewManager.js';
import { ResultsUIManager } from './ResultsUIManager.js';
import { StorageManager } from './StorageManager.js';
import { ClassManager } from './ClassManager.js';
import { NotificationCoalescer } from './NotificationManager.js';
import { PromptService } from '../services/PromptService.js';
import { FocusPanelManager } from './FocusPanelManager.js';
import * as HistoryUtils from '../utils/HistoryUtils.js';
import { bus, EVENTS } from '../core/EventBus.js';

let Am;
let App;
let UI;

export const MassImportManager = {
    init(appreciationsManager, appInstance, uiManager) {
        Am = appreciationsManager;
        App = appInstance;
        UI = uiManager;
    },

    massImportAbortController: null,

    async processMassImport(studentsToProcess, ignoredCount) {
        if (this.massImportAbortController) {
            UI?.showNotification?.('Une génération en lot est déjà en cours.', 'info');
            return;
        }
        if (UI?.isGenerationInProgress?.()) {
            UI?.showNotification?.('Une génération IA est déjà en cours.', 'info');
            return;
        }

        const batchClassId = appState.currentClassId;
        const batchPeriod = appState.currentPeriod;

        const batchController = new AbortController();
        this.massImportAbortController = batchController;
        const signal = batchController.signal;
        appState.importJustCompleted = false;
        appState.activeMassAction = 'generate';

        if (DOM.emptyStateCard) DOM.emptyStateCard.style.display = 'none';
        DOM.resultsDiv.innerHTML = '';

        // Créer les cartes pré-remplies avec skeleton sur l'appréciation
        const pendingCards = this._createPendingCards(studentsToProcess, batchClassId);

        // Afficher "En file" sur toutes les lignes du lot pour harmoniser avec Actualiser / Régénérer
        if ((appState.currentClassId ?? null) === (batchClassId ?? null) && appState.currentPeriod === batchPeriod) {
            pendingCards.forEach(resultId => ListViewManager.setRowStatus(resultId, 'pending-skeleton'));
        }

        const failedImports = [];
        const recentOpenings = [];
        let successCount = 0;
        let wasAborted = false;

        try {
            UI.showHeaderProgress(0, studentsToProcess.length);

            for (const [index, studentData] of studentsToProcess.entries()) {
                if (signal.aborted) {
                    wasAborted = true;
                    break;
                }

                UI.showHeaderProgress(index + 1, studentsToProcess.length);

                // Marquer la rangée courante comme "en cours de génération"
                const resultId = pendingCards[index];

                if ((appState.currentClassId ?? null) === (batchClassId ?? null)) {
                    ListViewManager.setRowStatus(resultId, 'generating');
                    if (appState.currentPeriod === batchPeriod) {
                        FocusPanelManager?.handleExternalGenerationStart?.(resultId);
                    }
                }

                let newResultObject;
                let hasError = false;
                const studentDataForGeneration = {
                    ...studentData,
                    classId: studentData.classId ?? batchClassId,
                    currentPeriod: studentData.currentPeriod || batchPeriod
                };

                try {
                    newResultObject = await Am.generateAppreciation(studentDataForGeneration, false, null, signal, null, { recentOpenings });
                    successCount++;

                } catch (e) {
                    // Vérifier si c'est une annulation (AbortError, signal aborted, ou message spécifique)
                    const isAborted = e.name === 'AbortError' ||
                        signal.aborted ||
                        e.message?.toLowerCase().includes('annulé');

                    if (isAborted) {
                        wasAborted = true;
                        if ((appState.currentClassId ?? null) === (batchClassId ?? null)) {
                            ListViewManager.setRowStatus(resultId, 'pending'); // Revert skeleton
                            if (appState.currentPeriod === batchPeriod) {
                                const abortedRecord = appState.generatedResults.find(r => r.id === resultId);
                                FocusPanelManager?.handleExternalGenerationComplete?.(resultId, abortedRecord, false, { cancelled: true });
                            }
                        }
                        break;
                    }

                    console.error(`Erreur pour ${studentData.nom || ''}:`, e);
                    const msg = Utils.translateErrorMessage(e.message);
                    newResultObject = Am.createResultObject(studentData.nom, studentData.prenom, '', [], studentDataForGeneration, {}, {}, `Erreur IA : ${msg}.`);
                    failedImports.push(studentData);
                    hasError = true;

                    // Retry intelligent en cas d'erreur quota/rate limit
                    if (e.message?.includes('429') || e.message?.toLowerCase().includes('quota')) {
                        const retrySec = typeof parseRetryDelay === 'function' ? parseRetryDelay(e.message) : null;
                        const waitTime = retrySec ? retrySec * 1000 : 5000;

                        // Absorb into progress bar instead of spawning a separate toast
                        UI.showHeaderProgress(index, studentsToProcess.length);

                        try {
                            if (AIService?.sleep) {
                                await AIService.sleep(waitTime, signal);
                            }
                        } catch (sleepError) {
                            if (sleepError.name === 'AbortError') {
                                wasAborted = true;
                                break;
                            }
                        }
                    }
                }

                if (newResultObject) {
                    newResultObject.classId = batchClassId;
                    if (newResultObject.studentData) {
                        newResultObject.studentData.currentPeriod = batchPeriod;
                    }
                }

                const studentKey = Utils.normalizeName(studentData.nom, studentData.prenom);
                // CORRECTIF: Chercher dans la classe initiale du lot (batchClassId)
                const existingResultIndex = appState.generatedResults.findIndex(r =>
                    (studentData.existingId && r.id === studentData.existingId) ||
                    (Utils.normalizeName(r.nom, r.prenom) === studentKey &&
                        (r.classId ?? null) === (batchClassId ?? null))
                );

                if (existingResultIndex > -1) {
                    const existingResult = appState.generatedResults[existingResultIndex];
                    // Seed prior appreciation into history BEFORE overwriting period data
                    const priorState = (!hasError && newResultObject.appreciation)
                        ? HistoryUtils.getStudentPeriodState(existingResult, batchPeriod, { createIfMissing: true, autoSeed: true })
                        : null;
                    const hadPriorVersions = (priorState?.versions?.length || 0) > 0;

                    // Keep the ID and classId from the batch state to ensure we update the correct row
                    newResultObject.id = existingResult.id;
                    existingResult.classId = batchClassId;

                    if (!existingResult.studentData.periods) {
                        existingResult.studentData.periods = {};
                    }
                    const existingPeriodAppreciation = existingResult.studentData.periods[batchPeriod]?.appreciation || '';
                    if (newResultObject.studentData?.periods) {
                        for (const [pKey, pVal] of Object.entries(newResultObject.studentData.periods)) {
                            existingResult.studentData.periods[pKey] = {
                                ...(existingResult.studentData.periods[pKey] || {}),
                                ...pVal
                            };
                            if (hasError && pKey === batchPeriod && existingPeriodAppreciation && !pVal?.appreciation) {
                                existingResult.studentData.periods[pKey].appreciation = existingPeriodAppreciation;
                            }
                        }
                    }
                    existingResult.studentData.currentPeriod = batchPeriod;
                    existingResult.studentData.subject = newResultObject.studentData.subject;
                    existingResult.studentData.statuses = newResultObject.studentData.statuses;
                    existingResult.timestamp = newResultObject.timestamp;
                    existingResult.errorMessage = newResultObject.errorMessage;
                    existingResult.errorPeriod = newResultObject.errorPeriod ?? null;
                    existingResult.isPending = false;

                    if (!hasError) {
                        existingResult.appreciation = newResultObject.appreciation;
                        if (newResultObject.studentData?.currentAIModel) {
                            existingResult.studentData.currentAIModel = newResultObject.studentData.currentAIModel;
                        }
                        existingResult.evolutions = newResultObject.evolutions;
                        existingResult.tokenUsage = newResultObject.tokenUsage;
                        existingResult.studentData.prompts = newResultObject.studentData.prompts;
                        if (newResultObject.appreciation) {
                            existingResult.studentData.periods[batchPeriod] = {
                                ...(existingResult.studentData.periods[batchPeriod] || {}),
                                appreciation: newResultObject.appreciation
                            };
                        }
                        // Transfer generation metadata after studentData is finalized (promptHash depends on it)
                        StudentDataManager.transferGenerationMetadata(existingResult, newResultObject);

                        if (newResultObject.appreciation) {
                            Utils.setAppreciationCopied(existingResult, batchPeriod, false);
                            HistoryUtils.recordStudentVersion(
                                existingResult,
                                batchPeriod,
                                newResultObject.appreciation,
                                hadPriorVersions ? 'regenerate' : 'original',
                                {
                                    appreciationSource: 'ai',
                                    aiModel: existingResult.studentData?.currentAIModel ?? null,
                                    tokenUsage: existingResult.tokenUsage
                                }
                            );
                        }
                    } else if (!existingResult.appreciation) {
                        existingResult.appreciation = newResultObject.appreciation;
                    }

                } else {
                    newResultObject.isPending = false;
                    // CRITICAL FIX: Restore preserved data (photo, journal) if passed from generateAllPending
                    if (studentData._preservedData) {
                        if (studentData._preservedData.studentPhoto) {
                            newResultObject.studentPhoto = studentData._preservedData.studentPhoto;
                        }
                        if (studentData._preservedData.journal) {
                            newResultObject.journal = studentData._preservedData.journal;
                        }
                        if (studentData._preservedData.history) {
                            newResultObject.history = studentData._preservedData.history;
                        }
                        if (studentData._preservedData.historyPerPeriod) {
                            newResultObject.historyPerPeriod = studentData._preservedData.historyPerPeriod;
                        }
                        if (studentData._preservedData.analysisPerPeriod) {
                            newResultObject.analysisPerPeriod = studentData._preservedData.analysisPerPeriod;
                            Utils.syncStudentAnalysisRootCache(newResultObject, batchPeriod);
                        }
                        if (studentData._preservedData._lastModified) {
                            newResultObject._lastModified = studentData._preservedData._lastModified;
                        }
                    }
                    appState.generatedResults.unshift(newResultObject);
                }

                // Mettre à jour la ligne, le volet Focus et le compteur du bouton uniquement si la vue n'a pas changé
                if (newResultObject && (appState.currentClassId ?? null) === (batchClassId ?? null) && appState.currentPeriod === batchPeriod) {
                    ResultsUIManager?.updateGenerateButtonState?.();
                    const targetRecord = existingResultIndex > -1 ? appState.generatedResults[existingResultIndex] : newResultObject;
                    await Promise.all([
                        ListViewManager.updateRow(resultId, targetRecord, true),
                        FocusPanelManager?.handleExternalGenerationComplete?.(resultId, targetRecord, !hasError)
                    ]);
                }
            }

            const totalProcessed = studentsToProcess.length;
            if (!wasAborted) {
                let successMessage = `${successCount}/${totalProcessed} élèves traités.`;
                if (ignoredCount > 0) successMessage += ` ${ignoredCount} ligne(s) ignorée(s).`;

                if (failedImports.length > 0) {
                    const errCount = failedImports.length;
                    const errorMsg = successCount > 0
                        ? `${successCount}/${totalProcessed} générée${successCount > 1 ? 's' : ''} (${errCount} erreur${errCount > 1 ? 's' : ''}).`
                        : `${errCount} erreur${errCount > 1 ? 's' : ''} lors de la génération.`;
                    UI.showNotification(errorMsg, 'warning');
                } else {
                    UI.showNotification(successMessage, 'success');
                }
                if (successCount > 0) {
                    UI?.recordSupportMilestone?.('batch-complete');
                }
                appState.importJustCompleted = true;
            } else if (successCount > 0) {
                UI.showNotification(
                    `Génération interrompue (${successCount}/${totalProcessed} générée${successCount > 1 ? 's' : ''}).`,
                    'info'
                );
            }

        } catch (e) {
            console.error("Une erreur inattendue est survenue durant la génération:", e);
            UI.showNotification("Une erreur inattendue est survenue durant la génération.", 'error');
        } finally {
            const hasErrors = failedImports.length > 0;
            const isOwner = this.massImportAbortController === batchController;
            if (isOwner) {
                appState.activeMassAction = null;
                this.massImportAbortController = null;
                UI.hideHeaderProgress(hasErrors || wasAborted);
                NotificationCoalescer.reset();

                Am.renderResults();

                bus.emit(EVENTS.STUDENTS_UPDATED);
            }
        }
    },

    cancelImport() {
        if (this.massImportAbortController) {
            this.massImportAbortController.abort();
        }
    },

    /**
     * Importe les élèves SANS génération IA
     * Crée des cartes "pending" qui pourront être générées plus tard
     * @param {Array} studentsToProcess - Liste des données élèves à importer
     * @param {number} ignoredCount - Nombre de lignes ignorées
     */
    async importStudentsOnly(studentsToProcess, ignoredCount) {
        const batchClassId = appState.currentClassId;
        const batchPeriod = appState.currentPeriod;

        let newCount = 0;
        let updatedCount = 0;
        const newIds = [];
        const updatedIds = [];

        for (const studentData of studentsToProcess) {
            const normalizedKey = Utils.normalizeName(studentData.nom, studentData.prenom);

            const existingResult = appState.generatedResults.find(r =>
                Utils.normalizeName(r.nom, r.prenom) === normalizedKey &&
                r.classId === batchClassId
            );

            if (existingResult) {
                const currentPeriod = batchPeriod;
                if (!existingResult.studentData.periods) {
                    existingResult.studentData.periods = {};
                }

                for (const [periodKey, importedPData] of Object.entries(studentData.periods || {})) {
                    if (!importedPData) continue;
                    const existingPData = existingResult.studentData.periods[periodKey] || {};
                    const existingApp = typeof existingPData.appreciation === 'string' ? existingPData.appreciation.trim() : '';
                    const incomingApp = typeof importedPData.appreciation === 'string' ? importedPData.appreciation.trim() : '';
                    if (incomingApp && existingApp) {
                        HistoryUtils.getStudentPeriodState(existingResult, periodKey, { createIfMissing: true, autoSeed: true });
                    }
                    const hasImportedGrade = importedPData.grade !== null && importedPData.grade !== undefined;
                    const hasImportedEval = importedPData.evaluationCount !== null && importedPData.evaluationCount !== undefined;
                    existingResult.studentData.periods[periodKey] = {
                        ...existingPData,
                        grade: hasImportedGrade ? importedPData.grade : (existingPData.grade ?? null),
                        evaluationCount: hasImportedEval ? importedPData.evaluationCount : (existingPData.evaluationCount ?? null),
                        appreciation: importedPData.appreciation || existingPData.appreciation || '',
                        context: importedPData.context || existingPData.context || ''
                    };
                    if (incomingApp && incomingApp !== existingApp) {
                        Utils.setAppreciationCopied(existingResult, periodKey, false);
                    }
                    if (incomingApp) {
                        HistoryUtils.recordStudentVersion(existingResult, periodKey, incomingApp, 'imported', {
                            appreciationSource: 'imported',
                            aiModel: null,
                            tokenUsage: null
                        });
                    }
                }

                const importedAppreciation = studentData.periods?.[currentPeriod]?.appreciation ?? '';
                const finalAppreciation = existingResult.studentData.periods[currentPeriod]?.appreciation || '';

                if (Array.isArray(studentData.statuses) && studentData.statuses.length > 0) {
                    existingResult.studentData.statuses = studentData.statuses;
                }

                // Synchronisation du champ d'appréciation racine
                existingResult.appreciation = finalAppreciation;
                existingResult.isPending = !finalAppreciation;

                // An imported appreciation is NOT AI-generated — reset AI & error flags
                // so neither the AI icon nor a stale AI failure badge remain on imported text
                if (importedAppreciation) {
                    existingResult.wasGenerated = false;
                    existingResult.appreciationSource = 'imported';
                    existingResult.generationPeriod = currentPeriod;
                    existingResult.errorMessage = null;
                    existingResult.errorPeriod = null;
                    try {
                        existingResult.promptHash = PromptService.getPromptHash({
                            ...existingResult.studentData,
                            id: existingResult.id,
                            currentPeriod: currentPeriod
                        });
                    } catch (_) { /* non-critical */ }
                }

                updatedIds.push(existingResult.id);
                updatedCount++;
            } else {
                const pendingResult = StudentDataManager.createPendingResult(studentData);
                appState.generatedResults.push(pendingResult);
                if (pendingResult?.id) newIds.push(pendingResult.id);
                newCount++;
            }
        }

        await ClassManager._filterResultsByClass(appState.currentClassId);
        await StorageManager.saveAppState();

        ListViewManager?.prepareImportReveal?.({ newIds, updatedIds });

        Am?.renderResults?.();
        UI?.updateStats?.();
        UI?.updateControlButtons?.();

        let message = '';
        if (newCount > 0) message += `${newCount} élève(s) importé(s)`;
        if (updatedCount > 0) message += `${newCount > 0 ? ', ' : ''}${updatedCount} mis à jour`;
        if (ignoredCount > 0) message += ` (${ignoredCount} ignoré(s))`;

        UI?.showNotification(message || 'Import terminé', 'success');

        // Émettre l'événement pour synchroniser l'UI (compteur, liste, stats)
        bus.emit(EVENTS.STUDENTS_UPDATED);
    },

    /**
     * Génère les appréciations pour tous les élèves "pending" de la classe courante
     * Appelé par le bouton "Générer les appréciations" dans la toolbar
     */
    async generateAllPending() {
        if (this.massImportAbortController) {
            UI?.showNotification?.('Une génération en lot est déjà en cours.', 'info');
            return;
        }
        if (UI?.isGenerationInProgress?.()) {
            UI?.showNotification?.('Une génération IA est déjà en cours.', 'info');
            return;
        }
        if (!navigator.onLine && !(appState.currentAIModel || '').startsWith('ollama')) {
            UI?.showNotification("Mode hors-ligne : connexion Internet requise pour générer avec l'IA.", "warning");
            return;
        }
        if (typeof UI?.checkAPIKeyPresence === 'function' && !UI.checkAPIKeyPresence()) {
            return;
        }
        // Récupérer les élèves en attente de la classe courante
        // CORRECTIF: Utiliser TOUS les élèves de la classe courante, pas seulement ceux filtrés/visibles
        // Même source et même règle (Utils.isPendingForPeriod) que le compteur du bouton : l'action doit correspondre.
        const pendingResults = ClassManager.getStudentsForClass(appState.currentClassId)
            .filter(r => Utils.isPendingForPeriod(r, appState.currentPeriod));

        if (pendingResults.length === 0) {
            UI?.showNotification('Aucun élève en attente de génération', 'info');
            return;
        }

        // Trier les résultats en attente selon l'ordre d'affichage actuel (tri visuel)
        const sortedPendingResults = Utils.sortResults(pendingResults);

        // Convertir les résultats pending en format étudiant pour processMassImport
        // IMPORTANT: Utiliser appState.currentPeriod (période AFFICHÉE) pour la génération
        // CRITICAL FIX: Preserve studentPhoto, journal and other user data
        const targetPeriod = appState.currentPeriod;
        const studentsToProcess = sortedPendingResults.map(r => ({
            nom: r.nom,
            prenom: r.prenom,
            periods: r.studentData?.periods || {},
            statuses: r.studentData?.statuses || [],

            currentPeriod: targetPeriod,  // Toujours utiliser la période affichée
            // Garder référence à l'ID existant pour mise à jour
            existingId: r.id,
            // CRITICAL: Preserve user-added data
            _preservedData: {
                studentPhoto: r.studentPhoto,
                journal: r.journal,
                history: r.history,
                historyPerPeriod: r.historyPerPeriod,
                analysisPerPeriod: r.analysisPerPeriod,
                _lastModified: r._lastModified
            }
        }));

        // CRITICAL FIX: Do NOT delete existing results - let processMassImport update them in place
        // This preserves the studentPhoto and other user data
        // The old code was: appState.generatedResults = appState.generatedResults.filter(r => !pendingIds.has(r.id));

        // Utiliser processMassImport pour la génération avec UI de progression
        await this.processMassImport(studentsToProcess, 0);
    },

    /**
     * Crée des résultats en attente et rafraîchit la vue Liste
     * Si les étudiants ont un existingId, utilise les résultats existants au lieu d'en créer de nouveaux
     * @param {Array} students - Liste des élèves à traiter
     * @returns {Array} - Liste des IDs des résultats (existants ou créés)
     */
    _createPendingCards(students, targetClassId = appState.currentClassId) {
        const resultIds = [];

        for (const studentData of students) {
            const studentKey = Utils.normalizeName(studentData.nom, studentData.prenom);
            // CRITICAL FIX: If student has existingId or already exists in targetClassId, reuse existing result
            const existingResult = appState.generatedResults.find(r =>
                (studentData.existingId && r.id === studentData.existingId) ||
                (Utils.normalizeName(r.nom, r.prenom) === studentKey &&
                    (r.classId ?? null) === (targetClassId ?? null))
            );
            if (existingResult) {
                // Mark as pending for skeleton animation
                existingResult.isPending = true;
                resultIds.push(existingResult.id);
                continue;
            }

            // No existing result - create new one
            const tempResult = Am.createResultObject(
                studentData.nom,
                studentData.prenom,
                '', // Pas encore d'appréciation
                [],
                studentData,
                {},
                {},
                null
            );

            // Marquer comme en attente et affecter à la classe cible du lot
            tempResult.isPending = true;
            tempResult.classId = targetClassId;

            // CRITICAL: Restore preserved data if available
            if (studentData._preservedData) {
                if (studentData._preservedData.studentPhoto) {
                    tempResult.studentPhoto = studentData._preservedData.studentPhoto;
                }
                if (studentData._preservedData.journal) {
                    tempResult.journal = studentData._preservedData.journal;
                }
                if (studentData._preservedData.history) {
                    tempResult.history = studentData._preservedData.history;
                }
                if (studentData._preservedData.historyPerPeriod) {
                    tempResult.historyPerPeriod = studentData._preservedData.historyPerPeriod;
                }
                if (studentData._preservedData.analysisPerPeriod) {
                    tempResult.analysisPerPeriod = studentData._preservedData.analysisPerPeriod;
                    Utils.syncStudentAnalysisRootCache(tempResult, appState.currentPeriod);
                }
            }

            // Ajouter aux résultats globaux
            appState.generatedResults.push(tempResult);
            resultIds.push(tempResult.id);
        }

        // Liste + Focus: Appeler renderResults pour rafraîchir la vue tableau
        Am.renderResults();

        return resultIds;
    },
};


