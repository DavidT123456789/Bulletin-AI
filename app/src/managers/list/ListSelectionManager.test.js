/**
 * @fileoverview Unit tests for ListSelectionManager
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ListSelectionManager } from './ListSelectionManager.js';
import { appState, userSettings } from '../../state/State.js';
import { ModalUI } from '../ModalUIManager.js';
import { MassImportManager } from '../MassImportManager.js';
import { AppreciationsManager } from '../AppreciationsManager.js';
import { ClassManager } from '../ClassManager.js';
import { ClassUIManager } from '../ClassUIManager.js';
import { FocusPanelManager } from '../FocusPanelManager.js';
import { ResultsUIManager } from '../ResultsUIManager.js';
import { StudentDataManager } from '../StudentDataManager.js';
import { UI } from '../UIManager.js';
import { bus, EVENTS } from '../../core/EventBus.js';

// Mock dependencies
vi.mock('../../state/State.js', () => ({
    appState: {
        generatedResults: [
            { id: 'student-1', nom: 'DUPONT', prenom: 'Jean', studentData: {} },
            { id: 'student-2', nom: 'MARTIN', prenom: 'Claire', studentData: {} },
            { id: 'student-3', nom: 'BERNARD', prenom: 'Lucas', studentData: {} }
        ],
        filteredResults: [],
        classes: [],
        currentClassId: null,
        currentPeriod: 'T1'
    },
    userSettings: {
        academic: {
            classes: [],
            currentClassId: null
        }
    },
    runtimeState: {
        data: {
            deletedItems: { students: [], classes: [] }
        }
    }
}));

vi.mock('../FocusPanelManager.js', () => ({
    FocusPanelManager: {
        isOpen: false,
        currentStudentId: null,
        close: vi.fn(),
        handleExternalGenerationStart: vi.fn(),
        handleExternalGenerationComplete: vi.fn()
    }
}));

vi.mock('../UIManager.js', () => ({
    UI: {
        checkAPIKeyPresence: vi.fn(() => true),
        showNotification: vi.fn(),
        showHeaderProgress: vi.fn(),
        hideHeaderProgress: vi.fn(),
        isGenerationInProgress: vi.fn(() => false),
        updateStats: vi.fn(),
        showUndoNotification: vi.fn()
    }
}));

vi.mock('../TooltipsManager.js', () => ({
    TooltipsUI: {
        initTooltips: vi.fn()
    }
}));

vi.mock('../MassImportManager.js', () => ({
    MassImportManager: {
        massImportAbortController: null
    }
}));

vi.mock('../AppreciationsManager.js', () => ({
    AppreciationsManager: {
        renderResults: vi.fn()
    }
}));

vi.mock('../ClassManager.js', () => ({
    ClassManager: {
        getVirtualClasses: vi.fn(() => []),
        getAllClasses: vi.fn(() => []),
        setCurrentClass: vi.fn()
    }
}));

vi.mock('../ClassUIManager.js', () => ({
    ClassUIManager: {
        updateStudentCount: vi.fn(),
        renderClassList: vi.fn(),
        updateHeaderDisplay: vi.fn(),
        handleClassSwitch: vi.fn()
    }
}));

vi.mock('../ResultsUIManager.js', () => ({
    ResultsUIManager: {
        updateGenerateButtonState: vi.fn()
    }
}));

vi.mock('../ExportManager.js', () => ({
    ExportManager: {}
}));

vi.mock('../StudentDataManager.js', async (importOriginal) => ({
    StudentDataManager: {
        ...(await importOriginal()).StudentDataManager,
        deleteStudent: vi.fn()
    }
}));

vi.mock('../StorageManager.js', () => ({
    StorageManager: {
        saveAppState: vi.fn()
    }
}));

vi.mock('../ModalUIManager.js', () => ({
    ModalUI: {
        showCustomConfirm: vi.fn(),
        showChoicesModal: vi.fn()
    }
}));

describe('ListSelectionManager', () => {
    let mockCallbacks;

    beforeEach(() => {
        vi.useFakeTimers();
        document.body.innerHTML = `
            <table class="student-list-table">
                <tbody>
                    <tr class="student-row" data-student-id="student-1">
                        <td class="student-name-cell">
                            <div class="student-identity-wrapper">
                                <div class="student-avatar" data-student-id="student-1">
                                    <span class="student-avatar__initials">JD</span>
                                    <div class="avatar-selection-overlay"></div>
                                </div>
                                <span class="student-nom-prenom">Jean DUPONT</span>
                            </div>
                        </td>
                    </tr>
                    <tr class="student-row" data-student-id="student-2">
                        <td class="student-name-cell">
                            <div class="student-identity-wrapper">
                                <div class="student-avatar" data-student-id="student-2">
                                    <span class="student-avatar__initials">CM</span>
                                    <div class="avatar-selection-overlay"></div>
                                </div>
                                <span class="student-nom-prenom">Claire MARTIN</span>
                            </div>
                        </td>
                    </tr>
                    <tr class="student-row" data-student-id="student-3">
                        <td class="student-name-cell">
                            <div class="student-identity-wrapper">
                                <div class="student-avatar" data-student-id="student-3">
                                    <span class="student-avatar__initials">LB</span>
                                    <div class="avatar-selection-overlay"></div>
                                </div>
                                <span class="student-nom-prenom">Lucas BERNARD</span>
                            </div>
                        </td>
                    </tr>
                </tbody>
            </table>
        `;

        mockCallbacks = {
            updateStudentRow: vi.fn(),
            updateRow: vi.fn().mockResolvedValue(),
            setRowStatus: vi.fn(),
            renderList: vi.fn(),
            clearSelections: vi.fn()
        };

        ListSelectionManager.init(mockCallbacks);
        ListSelectionManager.clearSelections();
        MassImportManager.massImportAbortController = null;
        appState.activeMassAction = null;
        UI.isGenerationInProgress.mockReturnValue(false);
    });

    afterEach(() => {
        vi.clearAllTimers();
        vi.useRealTimers();
        const toolbar = document.getElementById('selectionToolbar');
        if (toolbar) toolbar.remove();
    });

    it('should toggle selection of a student and update classes', () => {
        ListSelectionManager.toggleSelection('student-1');

        expect(ListSelectionManager.selectedIds.has('student-1')).toBe(true);

        const row = document.querySelector('.student-row[data-student-id="student-1"]');
        const avatar = row.querySelector('.student-avatar');

        expect(row.classList.contains('selected')).toBe(true);
        expect(avatar.classList.contains('is-selected')).toBe(true);

        const toolbar = document.getElementById('selectionToolbar');
        expect(toolbar).not.toBeNull();
        expect(toolbar.querySelector('#selectionCount').textContent).toBe('1');
        expect(toolbar.querySelector('#selectionCount').getAttribute('aria-label')).toBe('1 élève sélectionné');
    });

    it('should handle rapid deselect and reselect without destroying the toolbar', () => {
        // 1. Select student-1
        ListSelectionManager.toggleSelection('student-1');
        const toolbar = document.getElementById('selectionToolbar');
        expect(toolbar).not.toBeNull();

        // 2. Deselect student-1 (toolbar begins exit timeout)
        ListSelectionManager.toggleSelection('student-1');
        expect(ListSelectionManager.selectedIds.size).toBe(0);
        expect(ListSelectionManager._removeTimeout).not.toBeNull();
        expect(toolbar.classList.contains('active')).toBe(false);

        // 3. Fast-forward partially (e.g., 100ms out of 400ms)
        vi.advanceTimersByTime(100);

        // 4. Rapid reselection of student-1 before timeout expires
        ListSelectionManager.toggleSelection('student-1');
        expect(ListSelectionManager.selectedIds.has('student-1')).toBe(true);
        expect(ListSelectionManager.selectedIds.size).toBe(1);

        // 5. Verify removal timeout was cancelled and active class restored
        expect(ListSelectionManager._removeTimeout).toBeNull();
        expect(toolbar.classList.contains('active')).toBe(true);
        expect(toolbar.querySelector('#selectionCount').textContent).toBe('1');

        // 6. Fast-forward past original 400ms timeout to verify toolbar is NOT removed
        vi.advanceTimersByTime(500);
        expect(document.getElementById('selectionToolbar')).not.toBeNull();
    });

    it('should remove toolbar after exit transition when count reaches 0', () => {
        ListSelectionManager.toggleSelection('student-1');
        expect(document.getElementById('selectionToolbar')).not.toBeNull();

        ListSelectionManager.toggleSelection('student-1');
        expect(ListSelectionManager._removeTimeout).not.toBeNull();

        // Advance timers past 400ms
        vi.advanceTimersByTime(450);
        expect(document.getElementById('selectionToolbar')).toBeNull();
        expect(ListSelectionManager._removeTimeout).toBeNull();
    });

    it('should select a range of students with selectRange', () => {
        ListSelectionManager.toggleSelection('student-1');
        ListSelectionManager.selectRange('student-1', 'student-3');

        expect(ListSelectionManager.selectedIds.has('student-1')).toBe(true);
        expect(ListSelectionManager.selectedIds.has('student-2')).toBe(true);
        expect(ListSelectionManager.selectedIds.has('student-3')).toBe(true);
        expect(ListSelectionManager.selectedIds.size).toBe(3);

        const toolbar = document.getElementById('selectionToolbar');
        expect(toolbar.querySelector('#selectionCount').textContent).toBe('3');
        expect(toolbar.querySelector('#selectionCount').getAttribute('aria-label')).toBe('3 élèves sélectionnés');
    });

    it('should select all and deselect all visible rows with toggleSelectVisible', () => {
        ListSelectionManager.toggleSelectVisible(true);
        expect(ListSelectionManager.selectedIds.size).toBe(3);

        ListSelectionManager.toggleSelectVisible(false);
        expect(ListSelectionManager.selectedIds.size).toBe(0);
    });

    it('should clear all selections with clearSelections', () => {
        ListSelectionManager.toggleSelection('student-1');
        ListSelectionManager.toggleSelection('student-2');
        expect(ListSelectionManager.selectedIds.size).toBe(2);

        ListSelectionManager.clearSelections();
        expect(ListSelectionManager.selectedIds.size).toBe(0);
        expect(ListSelectionManager.lastSelectedId).toBeNull();

        const selectedRows = document.querySelectorAll('.student-row.selected');
        expect(selectedRows.length).toBe(0);
    });

    describe('bulkDelete', () => {
        it('should call renderList and update global UI when some students remain', async () => {
            ModalUI.showCustomConfirm.mockResolvedValue(true);
            appState.generatedResults = [
                { id: 'student-1', nom: 'DUPONT', prenom: 'Jean' },
                { id: 'student-2', nom: 'MARTIN', prenom: 'Claire' }
            ];
            StudentDataManager.deleteStudent.mockImplementation((id) => {
                appState.generatedResults = appState.generatedResults.filter(r => r.id !== id);
            });

            await ListSelectionManager.bulkDelete(['student-1']);

            expect(ListSelectionManager.selectedIds.size).toBe(0);
            expect(mockCallbacks.renderList).toHaveBeenCalled();
            expect(ClassUIManager.updateStudentCount).toHaveBeenCalled();
            expect(UI.updateStats).toHaveBeenCalled();
            expect(UI.showNotification).toHaveBeenCalled();
        });

        it('should call AppreciationsManager.renderResults when all students of class are deleted', async () => {
            ModalUI.showCustomConfirm.mockResolvedValue(true);
            appState.generatedResults = [
                { id: 'student-1', nom: 'DUPONT', prenom: 'Jean' }
            ];
            StudentDataManager.deleteStudent.mockImplementation((id) => {
                appState.generatedResults = appState.generatedResults.filter(r => r.id !== id);
            });

            await ListSelectionManager.bulkDelete(['student-1']);

            expect(ListSelectionManager.selectedIds.size).toBe(0);
            expect(AppreciationsManager.renderResults).toHaveBeenCalled();
            expect(ClassUIManager.updateStudentCount).toHaveBeenCalled();
            expect(UI.updateStats).toHaveBeenCalled();
            expect(UI.showNotification).toHaveBeenCalled();
        });
    });

    describe('bulkRegenerate', () => {
        it('should process selected students following visual sort order instead of selection order', async () => {
            appState.generatedResults = [
                { id: 'student-1', nom: 'PETIT', prenom: 'Emma', studentData: { periods: { T1: { grade: 10 } } } },
                { id: 'student-2', nom: 'BERNARD', prenom: 'Thomas', studentData: { periods: { T1: { grade: 15 } } } },
                { id: 'student-3', nom: 'DURAND', prenom: 'Sophie', studentData: { periods: { T1: { grade: 12 } } } }
            ];
            appState.sortState = { field: 'name', direction: 'asc' };

            const callOrder = [];
            AppreciationsManager.generateAppreciation = vi.fn().mockImplementation(async (sd) => {
                callOrder.push(sd.id);
                return { id: sd.id, appreciation: 'Nouvelle appréciation', studentData: sd };
            });
            StudentDataManager.updateResult = vi.fn((orig, next) => ({ ...orig, ...next }));

            // Pass IDs in non-alphabetical order (PETIT, DURAND, BERNARD)
            await ListSelectionManager.bulkRegenerate(['student-1', 'student-3', 'student-2']);

            // Expect calls in alphabetical order: BERNARD (student-2), DURAND (student-3), PETIT (student-1)
            expect(callOrder).toEqual(['student-2', 'student-3', 'student-1']);
        });

        it('should clear selection and close toolbar immediately before AI generation completes', async () => {
            appState.generatedResults = [
                { id: 'student-1', nom: 'DUPONT', prenom: 'Jean', studentData: { periods: { T1: { grade: 10 } } } },
                { id: 'student-2', nom: 'MARTIN', prenom: 'Claire', studentData: { periods: { T1: { grade: 15 } } } }
            ];

            ListSelectionManager.toggleSelectVisible(true);
            expect(ListSelectionManager.selectedIds.size).toBe(3);
            expect(document.querySelectorAll('.student-row.selected').length).toBe(3);

            let selectionDuringGeneration = -1;
            let selectedRowsDuringGeneration = -1;
            AppreciationsManager.generateAppreciation = vi.fn().mockImplementation(async (sd) => {
                selectionDuringGeneration = ListSelectionManager.selectedIds.size;
                selectedRowsDuringGeneration = document.querySelectorAll('.student-row.selected').length;
                return { id: sd.id, appreciation: 'Nouvelle appréciation', studentData: sd };
            });
            StudentDataManager.updateResult = vi.fn((orig, next) => ({ ...orig, ...next }));

            await ListSelectionManager.handleBulkAction('regenerate');

            expect(selectionDuringGeneration).toBe(0);
            expect(selectedRowsDuringGeneration).toBe(0);
            expect(document.getElementById('selectionToolbar')?.classList.contains('active')).toBe(false);
            expect(UI.updateStats).toHaveBeenCalled();
            expect(ResultsUIManager.updateGenerateButtonState).toHaveBeenCalled();
        });

        it('should preserve original historyState and only restore remaining rows when aborted mid-batch', async () => {
            appState.generatedResults = [
                { id: 'student-1', nom: 'BERNARD', prenom: 'Thomas', historyState: { idx: 1 }, copied: true, studentData: { periods: { T1: { grade: 15 } } } },
                { id: 'student-2', nom: 'DURAND', prenom: 'Sophie', historyState: { idx: 2 }, copied: true, studentData: { periods: { T1: { grade: 12 } } } },
                { id: 'student-3', nom: 'PETIT', prenom: 'Emma', historyState: { idx: 3 }, copied: true, studentData: { periods: { T1: { grade: 10 } } } }
            ];
            appState.sortState = { field: 'name', direction: 'asc' };

            let callCount = 0;
            AppreciationsManager.generateAppreciation = vi.fn().mockImplementation(async (sd, _preview, _cfg, signal) => {
                callCount++;
                if (callCount === 2) {
                    const abortErr = new Error('Aborted');
                    abortErr.name = 'AbortError';
                    throw abortErr;
                }
                return { id: sd.id, appreciation: 'Nouvelle appréciation', studentData: sd };
            });
            StudentDataManager.updateResult = vi.fn((orig, next) => Object.assign(orig, next, { copied: false }));

            mockCallbacks.updateStudentRow.mockClear();
            mockCallbacks.updateRow.mockClear();
            FocusPanelManager.handleExternalGenerationComplete.mockClear();
            await ListSelectionManager.bulkRegenerate(['student-1', 'student-2', 'student-3']);

            // First student succeeded: animated reveal triggered
            expect(mockCallbacks.updateRow).toHaveBeenCalledTimes(1);
            expect(mockCallbacks.updateRow).toHaveBeenCalledWith('student-1', expect.objectContaining({ id: 'student-1' }), true);
            // Second student aborted during AI call: historyState and copied preserved, Focus Panel restored cleanly
            expect(appState.generatedResults[1].historyState).toEqual({ idx: 2 });
            expect(appState.generatedResults[1].copied).toBe(true);
            expect(FocusPanelManager.handleExternalGenerationComplete).toHaveBeenCalledWith(
                'student-2',
                expect.objectContaining({ id: 'student-2' }),
                false,
                { cancelled: true }
            );
            // updateStudentRow called only for remaining uncompleted rows (student-2 and student-3) on abort cleanup
            expect(mockCallbacks.updateStudentRow.mock.calls.map(c => c[0])).toEqual(['student-2', 'student-3']);
            expect(UI.showNotification).toHaveBeenCalledWith('Régénération interrompue (1/3 régénérée).', 'info');
        });

        it('should abort bulkRegenerate before clearing selection or calling AI when API key is missing (B3)', async () => {
            vi.spyOn(UI, 'checkAPIKeyPresence').mockReturnValue(false);
            AppreciationsManager.generateAppreciation = vi.fn();
            ListSelectionManager.selectedIds = new Set(['student-1', 'student-2']);

            await ListSelectionManager.bulkRegenerate(['student-1', 'student-2']);

            expect(UI.checkAPIKeyPresence).toHaveBeenCalledTimes(1);
            expect(AppreciationsManager.generateAppreciation).not.toHaveBeenCalled();
            expect(ListSelectionManager.selectedIds.size).toBe(2);
            vi.restoreAllMocks();
        });

        it('should seed prior version and record regenerated version in historyPerPeriod via StudentDataManager.updateResult', async () => {
            const existing = {
                id: 'student-1',
                nom: 'DUPONT',
                prenom: 'Jean',
                appreciation: 'Ancienne appréciation importée.',
                generationPeriod: 'T1',
                wasGenerated: false,
                appreciationSource: 'imported',
                studentData: {
                    currentPeriod: 'T1',
                    periods: { T1: { grade: 14, appreciation: 'Ancienne appréciation importée.' } }
                }
            };
            const next = {
                id: 'new-id',
                nom: 'DUPONT',
                prenom: 'Jean',
                appreciation: 'Nouvelle appréciation régénérée par IA.',
                generationPeriod: 'T1',
                wasGenerated: true,
                appreciationSource: 'ai',
                studentData: {
                    currentPeriod: 'T1',
                    currentAIModel: 'gemini-2.5-flash',
                    periods: { T1: { grade: 14, appreciation: 'Nouvelle appréciation régénérée par IA.' } }
                }
            };

            const { StudentDataManager: RealStudentDataManager } = await vi.importActual('../StudentDataManager.js');
            const updated = RealStudentDataManager.updateResult(existing, next);
            expect(updated.appreciationSource).toBe('ai');
            const versions = updated.historyPerPeriod?.T1?.versions || [];
            expect(versions.length).toBe(2);
            expect(versions[0]).toMatchObject({
                content: 'Ancienne appréciation importée.',
                source: 'imported',
                appreciationSource: 'imported'
            });
            expect(versions[1]).toMatchObject({
                content: 'Nouvelle appréciation régénérée par IA.',
                source: 'regenerate',
                appreciationSource: 'ai'
            });
        });

        it('should migrate legacy historyState into historyPerPeriod instead of discarding it on regeneration', async () => {
            const existing = {
                id: 'student-legacy',
                nom: 'MARTIN',
                prenom: 'Claire',
                appreciation: 'Version actuelle.',
                generationPeriod: 'T1',
                wasGenerated: true,
                appreciationSource: 'ai',
                historyState: {
                    versions: [
                        { content: 'Première version.', source: 'original', appreciationSource: 'ai' },
                        { content: 'Version actuelle.', source: 'regenerate', appreciationSource: 'ai' }
                    ],
                    currentIndex: 1
                },
                studentData: { currentPeriod: 'T1', periods: { T1: { grade: 12, appreciation: 'Version actuelle.' } } }
            };
            const next = {
                appreciation: 'Troisième version.',
                generationPeriod: 'T1',
                wasGenerated: true,
                appreciationSource: 'ai',
                studentData: { currentPeriod: 'T1', periods: { T1: { grade: 12, appreciation: 'Troisième version.' } } }
            };

            const { StudentDataManager: RealStudentDataManager } = await vi.importActual('../StudentDataManager.js');
            const updated = RealStudentDataManager.updateResult(existing, next);

            expect(updated.historyState).toBeNull();
            expect(updated.historyPerPeriod.T1.versions.map(v => v.content)).toEqual([
                'Première version.',
                'Version actuelle.',
                'Troisième version.'
            ]);
            expect(updated.historyPerPeriod.T1.currentIndex).toBe(2);
        });

        it('should set activeMassAction to "regenerate" (not "generate") during execution and reset it in finally even on unexpected error', async () => {
            appState.generatedResults = [
                { id: 'student-1', nom: 'DUPONT', prenom: 'Jean', studentData: { periods: { T1: { grade: 10 } } } }
            ];

            let actionDuringGeneration = null;
            AppreciationsManager.generateAppreciation = vi.fn().mockImplementation(async (sd) => {
                actionDuringGeneration = appState.activeMassAction;
                return { id: sd.id, appreciation: 'Nouvelle appréciation', studentData: sd };
            });
            StudentDataManager.updateResult = vi.fn((orig, next) => ({ ...orig, ...next }));

            await ListSelectionManager.bulkRegenerate(['student-1']);

            expect(actionDuringGeneration).toBe('regenerate');
            expect(appState.activeMassAction).toBeNull();
            expect(MassImportManager.massImportAbortController).toBeNull();

            // Even if an unexpected error escapes before/outside the per-student try/catch
            mockCallbacks.setRowStatus.mockImplementationOnce(() => {
                throw new Error('DOM failure');
            });

            await ListSelectionManager.bulkRegenerate(['student-1']);

            expect(appState.activeMassAction).toBeNull();
            expect(MassImportManager.massImportAbortController).toBeNull();
            expect(UI.hideHeaderProgress).toHaveBeenCalledWith(true);
        });

        it('should refuse bulkRegenerate without clearing selection or calling AI when a mass action is already running', async () => {
            const existingController = new AbortController();
            MassImportManager.massImportAbortController = existingController;
            appState.activeMassAction = 'generate';
            AppreciationsManager.generateAppreciation = vi.fn();
            ListSelectionManager.selectedIds = new Set(['student-1', 'student-2']);

            await ListSelectionManager.bulkRegenerate(['student-1', 'student-2']);

            expect(AppreciationsManager.generateAppreciation).not.toHaveBeenCalled();
            expect(ListSelectionManager.selectedIds.size).toBe(2);
            expect(MassImportManager.massImportAbortController).toBe(existingController);
            expect(UI.showNotification).toHaveBeenCalledWith('Une génération en lot est déjà en cours.', 'info');
        });

        it('should disable bulk regenerate button in selection toolbar while a batch or single generation is active and re-enable it afterward', async () => {
            MassImportManager.massImportAbortController = new AbortController();
            ListSelectionManager.toggleSelection('student-1');

            const regenBtn = document.querySelector('#selectionToolbar [data-bulk-action="regenerate"]');
            expect(regenBtn).not.toBeNull();
            expect(regenBtn.classList.contains('disabled')).toBe(true);
            expect(regenBtn.getAttribute('aria-disabled')).toBe('true');
            expect(regenBtn.getAttribute('data-tooltip')).toBe('Une génération IA est déjà en cours');

            MassImportManager.massImportAbortController = null;
            ListSelectionManager.updateToolbarState();

            expect(regenBtn.classList.contains('disabled')).toBe(false);
            expect(regenBtn.hasAttribute('aria-disabled')).toBe(false);
            expect(regenBtn.getAttribute('data-tooltip')).toBe('Régénérer les appréciations sélectionnées');

            // Cas génération unitaire (0/1) sans contrôleur de lot
            UI.isGenerationInProgress.mockReturnValue(true);
            ListSelectionManager.updateToolbarState();
            expect(regenBtn.classList.contains('disabled')).toBe(true);
            expect(regenBtn.getAttribute('data-tooltip')).toBe('Une génération IA est déjà en cours');

            AppreciationsManager.generateAppreciation = vi.fn();
            await ListSelectionManager.bulkRegenerate(['student-1']);
            expect(AppreciationsManager.generateAppreciation).not.toHaveBeenCalled();
            expect(ListSelectionManager.selectedIds.has('student-1')).toBe(true);
            expect(UI.showNotification).toHaveBeenCalledWith('Une génération IA est déjà en cours.', 'info');
        });
    });

    describe('confirmAndDeleteStudents & bulkReset (shared students & empty content guard)', () => {
        beforeEach(() => {
            vi.clearAllMocks();
            userSettings.academic.classes = [
                { id: 'cls-31', name: '3°1', isGroup: false },
                { id: 'grp-papd', name: 'PAPD', isGroup: true }
            ];
            userSettings.academic.currentClassId = 'grp-papd';
            appState.classes = userSettings.academic.classes;
            appState.currentClassId = 'grp-papd';
            FocusPanelManager.isOpen = false;
            FocusPanelManager.currentStudentId = null;
        });

        it('should use contextual "Retirer de PAPD" wording and preserve other class enrollments when student is shared', async () => {
            appState.generatedResults = [
                { id: 's-31', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'cls-31', studentData: {} },
                { id: 's-papd', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'grp-papd', studentData: {} },
                { id: 's-other', nom: 'MOLET', prenom: 'Nolan', classId: 'grp-papd', studentData: {} }
            ];
            appState.filteredResults = appState.generatedResults.filter(r => r.classId === 'grp-papd');
            ModalUI.showCustomConfirm.mockResolvedValueOnce(true);
            StudentDataManager.deleteStudent.mockImplementation(async (id) => {
                appState.generatedResults = appState.generatedResults.filter(r => r.id !== id);
                appState.filteredResults = appState.filteredResults.filter(r => r.id !== id);
                return true;
            });

            const confirmed = await ListSelectionManager.confirmAndDeleteStudents(['s-papd']);

            expect(confirmed).toBe(true);
            expect(ModalUI.showCustomConfirm).toHaveBeenCalledWith(
                expect.stringContaining('3ᵉ1'),
                null,
                null,
                expect.objectContaining({
                    title: 'Retirer MIRZAI Brikhna de PAPD ?',
                    confirmText: 'Retirer',
                    isDanger: true
                })
            );
            // Only the PAPD ficha is deleted; 3°1 ficha remains untouched
            expect(StudentDataManager.deleteStudent).toHaveBeenCalledTimes(1);
            expect(StudentDataManager.deleteStudent).toHaveBeenCalledWith('s-papd');
            expect(appState.generatedResults.find(r => r.id === 's-31')).toBeDefined();
            expect(UI.showNotification).toHaveBeenCalledWith('Fiche de MIRZAI Brikhna retirée de « PAPD ».', 'success');
        });

        it('should close FocusPanel if open on deleted student and fall back to real class when virtual class becomes empty', async () => {
            userSettings.academic.currentClassId = 'virtual_31';
            appState.currentClassId = 'virtual_31';
            appState.generatedResults = [
                { id: 's-papd', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'grp-papd', studentData: { classe: '3°1' } }
            ];
            appState.filteredResults = [...appState.generatedResults];
            FocusPanelManager.isOpen = true;
            FocusPanelManager.currentStudentId = 's-papd';
            ClassManager.getAllClasses.mockReturnValue([{ id: 'grp-papd', name: 'PAPD' }]);
            ModalUI.showCustomConfirm.mockResolvedValueOnce(true);
            StudentDataManager.deleteStudent.mockImplementation(async (id) => {
                appState.generatedResults = appState.generatedResults.filter(r => r.id !== id);
                appState.filteredResults = appState.filteredResults.filter(r => r.id !== id);
                return true;
            });

            await ListSelectionManager.confirmAndDeleteStudents(['s-papd']);

            expect(FocusPanelManager.close).toHaveBeenCalledTimes(1);
            expect(ClassUIManager.handleClassSwitch).toHaveBeenCalledWith('grp-papd');
        });

        it('should show an early info toast instead of opening an empty choices modal when student has zero content to erase', async () => {
            appState.generatedResults = [
                { id: 's-empty', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'grp-papd', isPending: true, studentPhoto: null, journal: [], studentData: { periods: {} } }
            ];

            await ListSelectionManager.bulkReset(['s-empty']);

            expect(ModalUI.showChoicesModal).not.toHaveBeenCalled();
            expect(UI.showNotification).toHaveBeenCalledWith('Aucun contenu à effacer sur cette fiche.', 'info');
        });

        it('should dispatch student-updated when bulkReset clears data and when Undo restores it', async () => {
            appState.currentPeriod = 'T1';
            appState.generatedResults = [
                {
                    id: 's-photo',
                    nom: 'MIRZAI',
                    prenom: 'Brikhna',
                    classId: 'grp-papd',
                    studentPhoto: { data: 'data:image/png;base64,abc' },
                    journal: [],
                    studentData: { periods: { T1: {} } }
                }
            ];
            ModalUI.showChoicesModal.mockResolvedValueOnce({ confirmed: true, values: { photo: true } });

            let undoCallback = null;
            UI.showUndoNotification = vi.fn((_msg, onUndo) => {
                undoCallback = onUndo;
            });

            const updatedSpy = vi.fn();
            const unsubscribe = bus.on(EVENTS.STUDENT_UPDATED, updatedSpy);
            try {
                await ListSelectionManager.bulkReset(['s-photo']);
                expect(appState.generatedResults[0].studentPhoto).toBeNull();
                expect(updatedSpy).toHaveBeenCalledTimes(1);

                expect(typeof undoCallback).toBe('function');
                await undoCallback();
                expect(appState.generatedResults[0].studentPhoto).toEqual({ data: 'data:image/png;base64,abc' });
                expect(updatedSpy).toHaveBeenCalledTimes(2);
            } finally {
                unsubscribe();
            }
        });
    });
});
