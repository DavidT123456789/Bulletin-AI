/**
 * @fileoverview List Selection Manager
 * Handles bulk actions and multiple selection logic extracted from ListViewManager
 */

import { appState } from '../../state/State.js';
import { Utils } from '../../utils/Utils.js';
import { StudentPhotoManager } from '../StudentPhotoManager.js';
import { UI } from '../UIManager.js';
import { ModalUI as ModalUIManager } from '../ModalUIManager.js';
import { MassImportManager } from '../MassImportManager.js';
import { AppreciationsManager } from '../AppreciationsManager.js';
import { StudentDataManager } from '../StudentDataManager.js';
import { ExportManager } from '../ExportManager.js';
import { StorageManager } from '../StorageManager.js';
import { TooltipsUI } from '../TooltipsManager.js';
import { HistoryManager } from '../HistoryManager.js';
import { ClassManager } from '../ClassManager.js';
import { ClassUIManager } from '../ClassUIManager.js';
import { ResultsUIManager } from '../ResultsUIManager.js';
import { FocusPanelManager } from '../FocusPanelManager.js';
import { bus, EVENTS } from '../../core/EventBus.js';

export const ListSelectionManager = {
    selectedIds: new Set(),
    lastSelectedId: null,
    _removeTimeout: null,

    // Callbacks to avoid circular dependencies
    callbacks: {
        updateStudentRow: () => { },
        updateRow: null,
        setRowStatus: () => { },
        renderList: () => { },
        clearSelections: () => { }
    },

    init(callbacks) {
        this.callbacks = { ...this.callbacks, ...callbacks };
    },

    /**
     * Gère l'interaction de sélection avec support Shift/Ctrl
     * @param {string} studentId 
     * @param {Event} e 
     */
    handleSelectionInteraction(studentId, e) {
        if (!studentId) return;

        // Shift + Click : Range selection
        if (e.shiftKey && this.lastSelectedId) {
            this.selectRange(this.lastSelectedId, studentId);
            return;
        }

        // Standard toggle (Ctrl or simple click on avatar)
        this.toggleSelection(studentId);
    },

    /**
     * Sélectionne une plage d'élèves
     * @param {string} startId 
     * @param {string} endId 
     */
    selectRange(startId, endId) {
        // [OPTIMIZATION] Get rows directly from table body
        const tbody = document.querySelector('.student-list-table tbody');
        if (!tbody) return;

        const rows = Array.from(tbody.querySelectorAll('.student-row'));
        const startIndex = rows.findIndex(r => r.dataset.studentId === startId);
        const endIndex = rows.findIndex(r => r.dataset.studentId === endId);

        if (startIndex === -1 || endIndex === -1) return;

        const [low, high] = startIndex < endIndex ? [startIndex, endIndex] : [endIndex, startIndex];

        // Select all in range
        let changed = false;
        for (let i = low; i <= high; i++) {
            const id = rows[i].dataset.studentId;
            if (!this.selectedIds.has(id)) {
                this.selectedIds.add(id);
                this.updateSelectionUI(id, false); // Don't updating toolbar yet
                changed = true;
            }
        }

        if (changed) this.updateToolbarState();

        // Update last selected to the end of range
        this.lastSelectedId = endId;
    },

    /**
     * Bascule l'état de sélection d'un élève
     * @param {string} studentId 
     */
    toggleSelection(studentId) {
        if (!studentId) return;

        if (this.selectedIds.has(studentId)) {
            this.selectedIds.delete(studentId);
        } else {
            this.selectedIds.add(studentId);
        }
        this.lastSelectedId = studentId; // Update anchor for range selection

        this.updateSelectionUI(studentId);
    },

    /**
     * Tout sélectionner ou tout désélectionner (visibles)
     * @param {boolean} selectAll 
     */
    toggleSelectVisible(selectAll = true) {
        const rows = document.querySelectorAll('.student-row');
        rows.forEach(row => {
            const id = row.dataset.studentId;
            if (id) {
                if (selectAll) this.selectedIds.add(id);
                else this.selectedIds.delete(id);
                this.updateSelectionUI(id, false); // Update without calling toolbar update every time
            }
        });
        if (!selectAll) {
            this.lastSelectedId = null;
        }
        this.updateToolbarState();
    },

    /**
     * Réinitialise les sélections
     */
    clearSelections() {
        this.selectedIds.clear();
        this.lastSelectedId = null;
        this.updateSelectionUI(null);
    },

    /**
     * Met à jour l'UI suite à un changement de sélection
     * @param {string|null} studentId - ID de l'élève modifié ou null pour tout reset
     * @param {boolean} updateToolbar - Si on doit rafraîchir la barre d'outils
     * @private
     */
    updateSelectionUI(studentId, updateToolbar = true) {
        if (studentId) {
            const row = document.querySelector(`.student-row[data-student-id="${studentId}"]`);
            if (row) {
                const isSelected = this.selectedIds.has(studentId);
                row.classList.toggle('selected', isSelected);

                const avatar = row.querySelector('.student-avatar');
                if (avatar) {
                    if (!avatar.querySelector('.avatar-selection-overlay')) {
                        const student = appState.generatedResults?.find(r => r.id === studentId);
                        if (student) avatar.outerHTML = StudentPhotoManager.getAvatarHTML(student, 'sm', isSelected);
                    } else {
                        avatar.classList.toggle('is-selected', isSelected);
                    }
                }
            }
        } else {
            // Reset all
            const selectedRows = document.querySelectorAll('.student-row.selected');
            selectedRows.forEach(row => {
                row.classList.remove('selected');
                const avatar = row.querySelector('.student-avatar.is-selected');
                if (avatar) avatar.classList.remove('is-selected');
            });
            // Cleanup any stray selected elements
            document.querySelectorAll('.student-avatar.is-selected').forEach(a => a.classList.remove('is-selected'));
        }

        if (updateToolbar) {
            this.updateToolbarState();
        }
    },

    /**
     * Gère l'affichage de la barre d'outils de sélection
     * @private
     */
    updateToolbarState() {
        const count = this.selectedIds.size;
        let toolbar = document.getElementById('selectionToolbar');

        if (count > 0) {
            // Cancel any pending removal timeout immediately
            if (this._removeTimeout) {
                clearTimeout(this._removeTimeout);
                this._removeTimeout = null;
            }

            const isNewToolbar = !toolbar;
            if (isNewToolbar) {
                toolbar = this.createSelectionToolbar();
                document.body.appendChild(toolbar);
            }

            const regenBtn = toolbar.querySelector('[data-bulk-action="regenerate"]');
            if (regenBtn) {
                const isBusy = Boolean(MassImportManager.massImportAbortController || UI?.isGenerationInProgress?.());
                const idleTooltip = 'Régénérer les appréciations sélectionnées';
                const activeTooltip = isBusy ? 'Une génération IA est déjà en cours' : idleTooltip;
                regenBtn.dataset.idleTooltip = idleTooltip;
                regenBtn.classList.toggle('disabled', isBusy);
                if (isBusy) regenBtn.setAttribute('aria-disabled', 'true');
                else regenBtn.removeAttribute('aria-disabled');
                regenBtn.setAttribute('data-tooltip', activeTooltip);
                regenBtn.setAttribute('aria-label', activeTooltip);
                if (!isNewToolbar) {
                    TooltipsUI?.updateTooltip?.(regenBtn, activeTooltip);
                }
            }

            const deleteBtn = toolbar.querySelector('[data-bulk-action="delete"]');
            if (deleteBtn) {
                const deleteMeta = StudentDataManager.getDeleteActionMeta(Array.from(this.selectedIds));
                const deleteIcon = deleteBtn.querySelector('iconify-icon');
                if (deleteIcon && deleteMeta.toolbarIcon) {
                    deleteIcon.setAttribute('icon', deleteMeta.toolbarIcon);
                }
                if (deleteMeta.toolbarTooltip) {
                    deleteBtn.setAttribute('data-tooltip', deleteMeta.toolbarTooltip);
                    deleteBtn.setAttribute('aria-label', deleteMeta.toolbarTooltip);
                    if (!isNewToolbar) {
                        TooltipsUI?.updateTooltip?.(deleteBtn, deleteMeta.toolbarTooltip);
                    }
                }
            }

            if (isNewToolbar) {
                // Initialize tooltips for the new toolbar only
                TooltipsUI.initTooltips(toolbar);

                // Trigger animation
                requestAnimationFrame(() => {
                    if (this.selectedIds.size > 0) {
                        toolbar.classList.add('active');
                    }
                });
            } else {
                toolbar.classList.add('active');
            }

            const countLabel = toolbar.querySelector('#selectionCount');
            if (countLabel) {
                countLabel.textContent = String(count);
                countLabel.setAttribute('aria-label', `${count} ${count > 1 ? 'élèves sélectionnés' : 'élève sélectionné'}`);
            }

            const selectAllLink = toolbar.querySelector('#btnSelectAllLink');
            if (selectAllLink) {
                const totalVisible = document.querySelectorAll('.student-row').length;
                selectAllLink.style.display = count >= totalVisible ? 'none' : '';
            }

            // [UX Mobile] History integration
            if (!HistoryManager.isOpen('listSelection')) {
                HistoryManager.pushState('listSelection', () => this.clearSelections());
            }
        } else {
            if (HistoryManager.isOpen('listSelection')) {
                HistoryManager.handleManualClose('listSelection');
            }

            if (toolbar) {
                if (this._removeTimeout) {
                    clearTimeout(this._removeTimeout);
                }
                toolbar.classList.remove('active');
                this._removeTimeout = setTimeout(() => {
                    const currentToolbar = document.getElementById('selectionToolbar');
                    if (currentToolbar && this.selectedIds.size === 0) {
                        currentToolbar.remove();
                    }
                    this._removeTimeout = null;
                }, 400);
            }
        }
    },

    /**
     * Crée la barre d'outils de sélection contextualisée
     * @returns {HTMLElement}
     * @private
     */
    createSelectionToolbar() {
        const div = document.createElement('div');
        div.id = 'selectionToolbar';
        div.className = 'selection-toolbar';
        div.setAttribute('role', 'toolbar');
        div.setAttribute('aria-label', 'Actions sur les élèves sélectionnés');

        div.innerHTML = `
            <div class="selection-toolbar-content">
                <div class="selection-info">
                    <button type="button" class="btn-deselect tooltip" id="btnDeselectAll" data-tooltip="Annuler la sélection" aria-label="Annuler la sélection">
                        <iconify-icon icon="ph:x"></iconify-icon>
                    </button>
                    <span class="selection-count-badge">
                        <iconify-icon icon="solar:users-group-rounded-linear" aria-hidden="true"></iconify-icon>
                        <span id="selectionCount" aria-label="0 élève sélectionné">0</span>
                    </span>
                    <button type="button" class="btn-select-all-link tooltip" id="btnSelectAllLink" data-tooltip="Sélectionner tous les élèves de la liste" aria-label="Tout sélectionner">
                        <iconify-icon icon="solar:checklist-linear"></iconify-icon>
                        <span>Tout sélectionner</span>
                    </button>
                </div>
                <div class="selection-divider"></div>
                <div class="selection-actions">
                    <!-- Groupe Actions Principales (Icône + Texte) -->
                    <div class="selection-action-group" data-group="main" aria-label="Actions principales">
                        <button type="button" class="btn-selection-action primary tooltip" data-bulk-action="regenerate" data-tooltip="Régénérer les appréciations sélectionnées">
                            <iconify-icon icon="solar:refresh-linear"></iconify-icon> <span>Régénérer</span>
                        </button>
                        <button type="button" class="btn-selection-action tooltip" data-bulk-action="copy" data-tooltip="Copier les appréciations sélectionnées (Presse-papier)">
                            <iconify-icon icon="solar:copy-linear"></iconify-icon> <span>Copier</span>
                        </button>
                        <button type="button" class="btn-selection-action tooltip" data-bulk-action="move" data-tooltip="Copier ou déplacer les élèves vers une autre classe / groupe">
                            <iconify-icon icon="solar:transfer-horizontal-linear"></iconify-icon> <span>Copier / Déplacer</span>
                        </button>
                    </div>

                    <div class="selection-divider"></div>

                    <!-- Groupe Nettoyage & Suppression (Icône seule) -->
                    <div class="selection-action-group" data-group="danger" aria-label="Actions de nettoyage et suppression">
                        <button type="button" class="btn-selection-action icon-only tooltip" data-bulk-action="reset" data-tooltip="Effacer le contenu (appréciations, journal…)" aria-label="Effacer le contenu">
                            <iconify-icon icon="solar:eraser-linear"></iconify-icon>
                        </button>
                        <button type="button" class="btn-selection-action icon-only danger tooltip" data-bulk-action="delete" data-tooltip="Supprimer définitivement les élèves sélectionnés" aria-label="Supprimer les élèves sélectionnés">
                            <iconify-icon icon="solar:trash-bin-trash-linear"></iconify-icon>
                        </button>
                    </div>
                </div>
            </div>
        `;

        // Listeners for toolbar actions
        div.querySelector('#btnDeselectAll').onclick = (e) => {
            e.stopPropagation();
            this.toggleSelectVisible(false);
        };

        div.querySelector('#btnSelectAllLink').onclick = (e) => {
            e.stopPropagation();
            this.toggleSelectVisible(true);
        };

        div.querySelectorAll('[data-bulk-action]').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                this.handleBulkAction(btn.dataset.bulkAction);
            };
        });

        return div;
    },

    /**
     * Dispatcher pour les actions de masse
     * @param {string} action 
     * @private
     */
    async handleBulkAction(action) {
        const ids = Array.from(this.selectedIds);
        if (ids.length === 0) return;

        switch (action) {
            case 'delete':
                await this.bulkDelete(ids);
                break;
            case 'regenerate':
                await this.bulkRegenerate(ids);
                break;
            case 'copy':
                await this.bulkCopy(ids);
                break;
            case 'move':
                await this.bulkMove(ids);
                break;
            case 'reset':
                await this.bulkReset(ids);
                break;
        }
    },

    /**
     * Point d'entrée unique de confirmation et suppression/retrait d'une ou plusieurs fiches élèves.
     * Distingue clairement le retrait d'un groupe/classe (élève inscrit ailleurs) de la suppression définitive.
     * @param {string|Array<string>} studentIds
     * @returns {Promise<boolean>} true si confirmé et exécuté
     */
    async confirmAndDeleteStudents(studentIds) {
        const ids = (Array.isArray(studentIds) ? studentIds : [studentIds]).filter(Boolean);
        if (ids.length === 0) return false;

        const meta = StudentDataManager.getDeleteActionMeta(ids);
        if (meta.students.length === 0) return false;

        const fallbackOwnerClassId = meta.students[0]?.classId || null;

        const confirmed = await ModalUIManager.showCustomConfirm(
            meta.message,
            null,
            null,
            {
                title: meta.title,
                confirmText: meta.confirmText,
                cancelText: 'Annuler',
                isDanger: true
            }
        );

        if (!confirmed) return false;

        const deletedSet = new Set();
        for (const student of meta.students) {
            const ok = await StudentDataManager.deleteStudent(student.id);
            if (ok !== false) deletedSet.add(student.id);
        }

        if (FocusPanelManager?.isOpen && FocusPanelManager.currentStudentId && deletedSet.has(FocusPanelManager.currentStudentId)) {
            FocusPanelManager.close?.();
        }

        try { navigator?.vibrate?.([25, 40, 25]); } catch (_) { }

        await StorageManager.saveAppState();

        if (this.selectedIds.size > 0) {
            const allSelectedDeleted = Array.from(this.selectedIds).every(id => deletedSet.has(id));
            if (allSelectedDeleted) {
                this.clearSelections();
            } else {
                let removedAny = false;
                deletedSet.forEach(id => {
                    if (this.selectedIds.delete(id)) removedAny = true;
                });
                if (removedAny) this.updateToolbarState();
            }
        }

        const currentClassId = appState.currentClassId;
        const isVirtual = Boolean(
            ClassManager?.isVirtualClass?.(currentClassId)
            || (typeof currentClassId === 'string' && currentClassId.startsWith('virtual_'))
        );

        if (isVirtual) {
            const remainingVirtualStudents = ClassManager?.getStudentsForClass
                ? ClassManager.getStudentsForClass(currentClassId)
                : [];
            if (remainingVirtualStudents.length === 0) {
                const allRealClasses = ClassManager?.getAllClasses?.() || [];
                const fallbackClassId = (fallbackOwnerClassId && allRealClasses.some(c => c.id === fallbackOwnerClassId))
                    ? fallbackOwnerClassId
                    : (allRealClasses[0]?.id || null);
                if (fallbackClassId && ClassUIManager?.handleClassSwitch) {
                    await ClassUIManager.handleClassSwitch(fallbackClassId);
                } else {
                    AppreciationsManager?.renderResults?.();
                }
            } else {
                await ClassManager?._filterResultsByClass?.(currentClassId);
                AppreciationsManager?.renderResults?.();
            }
        } else {
            const remainingInClass = ClassManager?.getStudentsForClass
                ? ClassManager.getStudentsForClass(currentClassId).length
                : (appState.generatedResults || []).filter(r => !currentClassId || r.classId === currentClassId).length;

            if (remainingInClass === 0) {
                AppreciationsManager?.renderResults?.();
            } else {
                this.callbacks.renderList();
            }
        }

        ClassUIManager?.updateStudentCount?.();
        ClassUIManager?.renderClassList?.();
        ResultsUIManager?.updateGenerateButtonState?.();

        UI?.updateStats?.();
        UI?.updateControlButtons?.();
        UI?.updateAIButtonsState?.();
        bus.emit(EVENTS.STUDENT_UPDATED);

        UI?.showNotification?.(meta.toastMessage, 'success');
        return true;
    },

    async bulkDelete(ids) {
        return this.confirmAndDeleteStudents(ids);
    },

    async bulkMove(ids, onComplete = null) {
        ClassUIManager.showMoveStudentsModal(ids, () => {
            this.clearSelections();
            onComplete?.();
        });
    },

    async bulkRegenerate(ids) {
        if (MassImportManager.massImportAbortController) {
            UI?.showNotification?.('Une génération en lot est déjà en cours.', 'info');
            return;
        }
        if (UI?.isGenerationInProgress?.()) {
            UI?.showNotification?.('Une génération IA est déjà en cours.', 'info');
            return;
        }
        if (!navigator.onLine && !(appState.currentAIModel || '').startsWith('ollama')) {
            UI?.showNotification("Mode hors-ligne : connexion Internet requise pour régénérer avec l'IA.", "warning");
            return;
        }
        if (typeof UI?.checkAPIKeyPresence === 'function' && !UI.checkAPIKeyPresence()) {
            return;
        }
        const batchClassId = appState.currentClassId;
        const batchPeriod = appState.currentPeriod;

        const idSet = new Set(ids);
        const sortedIds = Utils.sortResults(
            (appState.generatedResults || []).filter(r => idSet.has(r.id))
        ).map(r => r.id);
        if (sortedIds.length > 0) {
            ids = sortedIds;
        }

        // 1. Clear visual selection immediately so the floating toolbar closes
        // and rows transition cleanly to their "En file" / "Génération..." state
        this.clearSelections();

        // 2. Initialize AbortController for global cancellation (Cancel button in header)
        const batchController = new AbortController();
        appState.activeMassAction = 'regenerate';
        MassImportManager.massImportAbortController = batchController;
        const signal = batchController.signal;

        const isSameBatchContext = () =>
            (appState.currentClassId ?? null) === (batchClassId ?? null) &&
            appState.currentPeriod === batchPeriod;

        let successCount = 0;
        let errorCount = 0;
        let wasAborted = false;
        let unexpectedError = false;
        let stoppedIndex = 0;
        const recentOpenings = [];
        const total = ids.length;

        try {
            // 3. Set visual state "Pending Skeleton" for all selected rows
            ids.forEach(id => this.callbacks.setRowStatus(id, 'pending-skeleton'));

            // 4. Sequential processing loop
            for (let i = 0; i < total; i++) {
                stoppedIndex = i;
                if (signal.aborted) {
                    wasAborted = true;
                    break;
                }

                const id = ids[i];
                const resultIndex = appState.generatedResults.findIndex(r => r.id === id);
                if (resultIndex === -1) continue;

                const originalResult = appState.generatedResults[resultIndex];

                UI.showHeaderProgress(i + 1, total);

                // Set current row status to "Generating" and sync focus panel if open
                if (isSameBatchContext()) {
                    this.callbacks.setRowStatus(id, 'generating');
                    FocusPanelManager?.handleExternalGenerationStart?.(id);
                }

                try {
                    // Prepare Data (deep clone to avoid mutating original state if aborted)
                    const updatedStudentData = Utils.deepClone(originalResult.studentData || {});
                    updatedStudentData.id = id;
                    updatedStudentData.classId = originalResult.classId ?? batchClassId;
                    updatedStudentData.currentPeriod = batchPeriod;
                    updatedStudentData.subject = appState.useSubjectPersonalization ? appState.currentSubject : 'Générique';
                    updatedStudentData.currentAIModel = appState.currentAIModel;

                    // Call AI Service directly (passing signal for cancellation + anti-repetition window)
                    const newResult = await AppreciationsManager.generateAppreciation(updatedStudentData, false, null, signal, 'single-student', { recentOpenings });
                    newResult.classId = originalResult.classId ?? batchClassId;
                    newResult.generationPeriod = batchPeriod;

                    // Update State (promptHash, copied=false, legacy history migration and version history handled by updateResult)
                    const updatedResult = StudentDataManager.updateResult(
                        appState.generatedResults[resultIndex],
                        newResult
                    );

                    // Update Filtered Results Sync
                    const filteredIndex = appState.filteredResults.findIndex(r => r.id === id);
                    if (filteredIndex > -1) {
                        appState.filteredResults[filteredIndex] = updatedResult;
                    }

                    successCount++;

                    // Update UI Row (with animated reveal) and Focus Panel in parallel if still on the same class/period
                    if (isSameBatchContext()) {
                        const rowPromise = typeof this.callbacks.updateRow === 'function'
                            ? this.callbacks.updateRow(id, updatedResult, true)
                            : Promise.resolve(this.callbacks.updateStudentRow(id));
                        await Promise.all([
                            rowPromise,
                            FocusPanelManager?.handleExternalGenerationComplete?.(id, updatedResult, true)
                        ]);
                    }

                } catch (e) {
                    if (e.name === 'AbortError' || signal.aborted) {
                        wasAborted = true;
                        if (isSameBatchContext()) {
                            FocusPanelManager?.handleExternalGenerationComplete?.(id, originalResult, false, { cancelled: true });
                        }
                        break;
                    }

                    errorCount++;
                    const msg = Utils.translateErrorMessage(e.message);

                    // Create Error Result
                    const errorResult = AppreciationsManager.createResultObject(
                        originalResult.nom,
                        originalResult.prenom,
                        originalResult.appreciation || '', // Keep existing if any
                        originalResult.evolutions,
                        { ...originalResult.studentData, currentPeriod: batchPeriod },
                        originalResult.studentData.prompts || {},
                        originalResult.tokenUsage || {},
                        `Erreur IA : ${msg}.`
                    );
                    errorResult.classId = originalResult.classId ?? batchClassId;

                    const updatedErrorResult = StudentDataManager.updateResult(appState.generatedResults[resultIndex], errorResult);

                    // Update Filtered Results Sync (Error case)
                    const filteredIndex = appState.filteredResults.findIndex(r => r.id === id);
                    if (filteredIndex > -1) {
                        appState.filteredResults[filteredIndex] = updatedErrorResult;
                    }

                    if (isSameBatchContext()) {
                        this.callbacks.updateStudentRow(id);
                        await FocusPanelManager?.handleExternalGenerationComplete?.(id, updatedErrorResult, false);
                    }
                }
            }
        } catch (e) {
            unexpectedError = true;
            console.error('Erreur inattendue lors de la régénération de la sélection :', e);
            UI?.showNotification?.('Une erreur inattendue est survenue lors de la régénération.', 'error');
        } finally {
            // 5. Cleanup & Feedback
            const isOwner = MassImportManager.massImportAbortController === batchController;
            if (isOwner) {
                appState.activeMassAction = null;
                MassImportManager.massImportAbortController = null;
                UI.hideHeaderProgress(errorCount > 0 || wasAborted || unexpectedError);
            }

            if (wasAborted) {
                if (successCount > 0) {
                    UI.showNotification(
                        `Régénération interrompue (${successCount}/${total} régénérée${successCount > 1 ? 's' : ''}).`,
                        'info'
                    );
                }
                // Restore visual state only for remaining rows still showing "En file" / "Génération..."
                if (isSameBatchContext() && isOwner) {
                    for (let j = stoppedIndex; j < total; j++) {
                        this.callbacks.updateStudentRow(ids[j]);
                    }
                }
            } else if (!unexpectedError && errorCount > 0) {
                const errorMsg = successCount > 0
                    ? `${successCount}/${total} régénérée${successCount > 1 ? 's' : ''} (${errorCount} erreur${errorCount > 1 ? 's' : ''}).`
                    : `${errorCount} erreur${errorCount > 1 ? 's' : ''} lors de la régénération.`;
                UI.showNotification(errorMsg, 'warning');
                if (successCount > 0) UI?.recordSupportMilestone?.('batch-complete');
            } else if (!unexpectedError) {
                UI.showNotification(`Régénération terminée (${successCount}/${total}).`, 'success');
                if (successCount > 0) UI?.recordSupportMilestone?.('batch-complete');
            }

            StorageManager.saveAppState();
            UI?.updateStats?.();
            UI?.updateControlButtons?.();
            ResultsUIManager?.updateGenerateButtonState?.();
            if (this.selectedIds.size > 0) {
                this.updateToolbarState();
            }
        }
    },

    async bulkCopy(ids) {
        const count = await ExportManager.copyBulkAppreciations(ids);
        if (count > 0) {
            ids.forEach(id => this.callbacks.updateStudentRow(id, { copiedOnly: true }));
            this.clearSelections();
            UI?.showNotification(`${count} appréciation${count > 1 ? 's' : ''} copiée${count > 1 ? 's' : ''}.`, 'success');
        }
    },

    /**
     * Copie l'appréciation d'un seul élève (texte propre sans nom) dans le presse-papier
     * @param {string} studentId
     * @private
     */
    async copySingleAppreciation(studentId) {
        const ok = await ExportManager.copyAppreciation(studentId, null, () => {
            this.callbacks.updateStudentRow(studentId, { copiedOnly: true });
        });
        if (ok) {
            UI?.showNotification('Appréciation copiée.', 'success');
        }
    },

    /**
     * Réinitialisation sélective via modale à choix multiples
     * Fusionne les anciennes actions Effacer + Vider contexte
     * @param {Array<string>} ids - IDs des élèves
     * @private
     */
    async bulkReset(ids) {
        const results = appState.generatedResults || [];
        const currentPeriod = appState.currentPeriod;
        const isSingle = ids.length === 1;

        // Count existing data for dynamic sublabels
        const students = ids.map(id => results.find(r => r.id === id)).filter(Boolean);
        const withAppreciation = students.filter(s => {
            const app = Utils.getPeriodAppreciation(s, currentPeriod);
            return app && app.replace(/<[^>]*>/g, '').trim().length > 0;
        }).length;
        const withJournal = students.filter(s => s.journal?.length > 0).length;
        const withContext = students.filter(s => s.studentData?.periods?.[currentPeriod]?.context).length;
        const withPhoto = students.filter(s => s.studentPhoto?.data).length;

        if (withAppreciation === 0 && withJournal === 0 && withContext === 0 && withPhoto === 0) {
            UI?.showNotification?.(
                isSingle ? 'Aucun contenu à effacer sur cette fiche.' : 'Aucun contenu à effacer pour la sélection.',
                'info'
            );
            return;
        }

        const choices = [
            {
                id: 'appreciation',
                label: 'Appréciations',
                sublabel: withAppreciation > 0
                    ? `Efface le texte généré (${withAppreciation} élève${withAppreciation > 1 ? 's' : ''}). Notes et données conservées.`
                    : 'Aucune appréciation à effacer.',
                checked: withAppreciation > 0,
                disabled: withAppreciation === 0
            },
            {
                id: 'journal',
                label: 'Journal de bord',
                sublabel: withJournal > 0
                    ? `Efface les observations et gommettes (${withJournal} élève${withJournal > 1 ? 's' : ''}).`
                    : 'Aucun journal à effacer.',
                checked: false,
                disabled: withJournal === 0
            },
            {
                id: 'context',
                label: 'Indications',
                sublabel: withContext > 0
                    ? `Efface le texte du champ « Indications » (${withContext} élève${withContext > 1 ? 's' : ''}).`
                    : 'Aucune indication à effacer.',
                checked: false,
                disabled: withContext === 0
            },
            {
                id: 'photo',
                label: 'Photos',
                sublabel: withPhoto > 0
                    ? `Supprime la photo de profil (${withPhoto} élève${withPhoto > 1 ? 's' : ''}).`
                    : 'Aucune photo à supprimer.',
                checked: false,
                disabled: withPhoto === 0
            }
        ];

        const singleDisplayName = Utils.escapeHtml(
            `${students[0]?.prenom || ''} ${students[0]?.nom || ''}`.trim()
        );
        const studentLabel = isSingle
            ? `<strong>${singleDisplayName}</strong>`
            : `<strong>${ids.length} élèves</strong>`;

        const { confirmed, values } = await ModalUIManager.showChoicesModal(
            'Effacer le contenu',
            `Choisissez les données à effacer pour ${studentLabel} :`,
            choices,
            {
                confirmText: 'Effacer',
                cancelText: 'Annuler',
                isDanger: true,
                iconClass: 'solar:eraser-square-bold'
            }
        );

        if (!confirmed) return;

        const clearAppreciation = values.appreciation;
        const clearJournal = values.journal;
        const clearContext = values.context;
        const clearPhoto = values.photo;

        if (!clearAppreciation && !clearJournal && !clearContext && !clearPhoto) return;

        // Snapshot data before mutation (for undo)
        const snapshots = new Map();
        ids.forEach(id => {
            const student = results.find(r => r.id === id);
            if (!student) return;
            snapshots.set(id, {
                appreciation: student.appreciation,
                periodAppreciation: student.studentData?.periods?.[currentPeriod]?.appreciation,
                periodLastModified: student.studentData?.periods?.[currentPeriod]?._lastModified,
                periodCopied: student.studentData?.periods?.[currentPeriod]?.copied,
                lastModified: student._lastModified,
                copied: student.copied,
                promptHash: student.promptHash,
                generationSnapshot: student.generationSnapshot,
                generationPeriod: student.generationPeriod,
                wasGenerated: student.wasGenerated,
                historyState: student.historyState,
                periodHistory: student.historyPerPeriod?.[currentPeriod]
                    ? Utils.deepClone(student.historyPerPeriod[currentPeriod])
                    : null,
                appreciationSource: student.appreciationSource,
                journal: student.journal ? [...student.journal] : [],
                context: student.studentData?.periods?.[currentPeriod]?.context,
                studentPhoto: student.studentPhoto ? { ...student.studentPhoto } : null
            });
        });

        // Execute mutation
        const now = Date.now();
        const counts = { appreciation: 0, journal: 0, context: 0, photo: 0 };

        ids.forEach(id => {
            const student = results.find(r => r.id === id);
            if (!student) return;

            if (clearAppreciation) {
                const app = Utils.getPeriodAppreciation(student, currentPeriod);
                if (app && app.replace(/<[^>]*>/g, '').trim().length > 0) {
                    const affectsRootCache = !student.generationPeriod || student.generationPeriod === currentPeriod;
                    if (affectsRootCache) {
                        student.appreciation = '';
                        student.copied = false;
                        student.promptHash = null;
                        student.generationSnapshot = null;
                        student.generationPeriod = null;
                        student.wasGenerated = false;
                        student.historyState = null;
                        student.appreciationSource = null;
                    }
                    if (student.studentData?.periods?.[currentPeriod]) {
                        student.studentData.periods[currentPeriod].appreciation = '';
                        student.studentData.periods[currentPeriod].copied = false;
                        student.studentData.periods[currentPeriod]._lastModified = now;
                    }
                    student._lastModified = now;
                    if (student.historyPerPeriod?.[currentPeriod]) {
                        student.historyPerPeriod[currentPeriod] = { versions: [], currentIndex: -1 };
                    }
                    counts.appreciation++;
                }
            }

            if (clearJournal && student.journal?.length > 0) {
                student.journal = [];
                counts.journal++;
            }

            if (clearContext && student.studentData?.periods?.[currentPeriod]?.context) {
                student.studentData.periods[currentPeriod].context = '';
                counts.context++;
            }

            if (clearPhoto && student.studentPhoto?.data) {
                student.studentPhoto = null;
                student._lastModified = now;
                counts.photo++;
            }

            // Sync with appState.filteredResults
            const filteredStudent = appState.filteredResults?.find(r => r.id === id);
            if (filteredStudent) {
                if (clearAppreciation) {
                    filteredStudent.appreciation = '';
                    if (filteredStudent.studentData?.periods?.[currentPeriod]) {
                        filteredStudent.studentData.periods[currentPeriod].appreciation = '';
                        filteredStudent.studentData.periods[currentPeriod].copied = false;
                        filteredStudent.studentData.periods[currentPeriod]._lastModified = now;
                    }
                    filteredStudent._lastModified = now;
                    filteredStudent.copied = false;
                    filteredStudent.promptHash = null;
                    filteredStudent.generationSnapshot = null;
                    filteredStudent.generationPeriod = null;
                    filteredStudent.wasGenerated = false;
                    filteredStudent.historyState = null;
                    filteredStudent.appreciationSource = null;
                    if (filteredStudent.historyPerPeriod?.[currentPeriod]) {
                        filteredStudent.historyPerPeriod[currentPeriod] = { versions: [], currentIndex: -1 };
                    }
                }
                if (clearJournal) {
                    filteredStudent.journal = [];
                }
                if (clearContext && filteredStudent.studentData?.periods?.[currentPeriod]) {
                    filteredStudent.studentData.periods[currentPeriod].context = '';
                }
                if (clearPhoto) {
                    filteredStudent.studentPhoto = null;
                    filteredStudent._lastModified = now;
                }
            }

            this.callbacks.updateStudentRow(id);
        });

        const totalCleared = Object.values(counts).reduce((sum, c) => sum + c, 0);

        if (totalCleared > 0) {
            await StorageManager.saveAppState();
            UI?.updateStats?.();
            bus.emit(EVENTS.STUDENT_UPDATED);
            const parts = [];
            const singleMessages = [];
            if (counts.appreciation > 0) {
                const s = counts.appreciation > 1 ? 's' : '';
                parts.push(`${counts.appreciation} appréciation${s}`);
                singleMessages.push(`${counts.appreciation} appréciation${s} effacée${s}.`);
            }
            if (counts.journal > 0) {
                const isPlural = counts.journal > 1;
                parts.push(`${counts.journal} ${isPlural ? 'journaux' : 'journal'}`);
                singleMessages.push(`${counts.journal} ${isPlural ? 'journaux effacés' : 'journal effacé'}.`);
            }
            if (counts.context > 0) {
                const s = counts.context > 1 ? 's' : '';
                parts.push(`${counts.context} indication${s}`);
                singleMessages.push(`${counts.context} indication${s} effacée${s}.`);
            }
            if (counts.photo > 0) {
                const s = counts.photo > 1 ? 's' : '';
                parts.push(`${counts.photo} photo${s}`);
                singleMessages.push(`${counts.photo} photo${s} effacée${s}.`);
            }

            const undoMessage = parts.length === 1 ? singleMessages[0] : `${parts.join(', ')}.`;
            const undoTitle = parts.length > 1 ? 'Données effacées' : null;

            // Show undo toast instead of simple notification
            UI?.showUndoNotification(
                undoMessage,
                async () => {
                    // Restore snapshot
                    for (const [id, snap] of snapshots) {
                        const student = results.find(r => r.id === id);
                        if (!student) continue;

                        const restoreStudentFields = (target) => {
                            if (clearAppreciation) {
                                target.appreciation = snap.appreciation;
                                if (target.studentData?.periods?.[currentPeriod]) {
                                    target.studentData.periods[currentPeriod].appreciation = snap.periodAppreciation;
                                    target.studentData.periods[currentPeriod].copied = snap.periodCopied;
                                    target.studentData.periods[currentPeriod]._lastModified = snap.periodLastModified;
                                }
                                target._lastModified = snap.lastModified;
                                target.copied = snap.copied;
                                target.promptHash = snap.promptHash;
                                target.generationSnapshot = snap.generationSnapshot;
                                target.generationPeriod = snap.generationPeriod;
                                target.wasGenerated = snap.wasGenerated;
                                target.historyState = snap.historyState;
                                if (snap.periodHistory) {
                                    if (!target.historyPerPeriod) target.historyPerPeriod = {};
                                    target.historyPerPeriod[currentPeriod] = Utils.deepClone(snap.periodHistory);
                                }
                                target.appreciationSource = snap.appreciationSource;
                            }

                            if (clearJournal) {
                                target.journal = snap.journal;
                            }

                            if (clearContext && target.studentData?.periods?.[currentPeriod]) {
                                target.studentData.periods[currentPeriod].context = snap.context;
                            }

                            if (clearPhoto) {
                                target.studentPhoto = snap.studentPhoto;
                                target._lastModified = snap.lastModified;
                            }
                        };

                        restoreStudentFields(student);
                        const filteredStudent = appState.filteredResults?.find(r => r.id === id);
                        if (filteredStudent && filteredStudent !== student) {
                            restoreStudentFields(filteredStudent);
                        }

                        this.callbacks.updateStudentRow(id);
                    }

                    await StorageManager.saveAppState();
                    UI?.updateStats?.();
                    bus.emit(EVENTS.STUDENT_UPDATED);
                    UI?.showNotification('Effacement annulé.', 'success');
                },
                { type: 'warning', title: undoTitle }
            );
        }

        if (ids.length > 1) this.clearSelections();
        return totalCleared > 0;
    },
};
