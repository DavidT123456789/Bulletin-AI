/**
 * @fileoverview Tests unitaires pour ModalUIManager
 * @module managers/ModalUIManager.test
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ModalUI } from './ModalUIManager.js';
import { bus, EVENTS } from '../core/EventBus.js';

// Mock DOM module
vi.mock('../utils/DOM.js', () => ({
    DOM: {
        settingsModal: null,
        studentDetailsModal: null,
        refinementModal: null,
        helpModal: null,
        welcomeModal: null,
        importPreviewModal: null
    }
}));

// Mock HistoryManager (used by openModal/closeModal)
vi.mock('./HistoryManager.js', () => ({
    HistoryManager: {
        pushState: vi.fn(),
        handleManualClose: vi.fn()
    }
}));

describe('ModalUIManager', () => {
    let testModal;
    let helpModal;

    beforeEach(() => {
        // Reset state before each test
        ModalUI.activeModal = null;
        ModalUI.lastFocusedElement = null;
        ModalUI.stackedModal = null;
        ModalUI._isIgnoringTooltips = false;

        // Clean up body classes from previous tests
        document.body.classList.remove('modal-open');

        // Create test modals
        testModal = document.createElement('div');
        testModal.id = 'testModal';
        testModal.className = 'modal';
        testModal.style.display = 'none';
        testModal.innerHTML = '<div class="modal-content"><button id="focusable">Click</button></div>';
        document.body.appendChild(testModal);

        helpModal = document.createElement('div');
        helpModal.id = 'helpModal';
        helpModal.className = 'modal';
        helpModal.style.display = 'none';
        helpModal.innerHTML = '<div class="modal-content"><button id="helpBtn">Help</button></div>';
        document.body.appendChild(helpModal);

        vi.useFakeTimers();
    });

    afterEach(() => {
        document.body.innerHTML = '';
        vi.useRealTimers();
    });

    describe('openModal', () => {
        it('should set display to flex', () => {
            ModalUI.openModal(testModal);

            expect(testModal.style.display).toBe('flex');
        });

        it('should add show and modal-visible classes during lifecycle', () => {
            ModalUI.openModal(testModal);

            // After close animation (250ms), classes are cleaned up
            // This tests the full lifecycle including rAF-triggered class additions
            ModalUI.closeModal(testModal);
            // Before timeout: modal-closing should be added
            expect(testModal.classList.contains('modal-closing')).toBe(true);

            vi.advanceTimersByTime(250);
            // After timeout: all classes removed
            expect(testModal.classList.contains('show')).toBe(false);
            expect(testModal.classList.contains('modal-visible')).toBe(false);
        });

        it('should open modal by id', () => {
            ModalUI.openModal('testModal');

            expect(testModal.style.display).toBe('flex');
        });

        it('should set activeModal', () => {
            expect(ModalUI.activeModal).toBeNull();

            ModalUI.openModal(testModal);

            expect(ModalUI.activeModal).toBe(testModal);
        });

        it('should add modal-open class to body', () => {
            ModalUI.openModal(testModal);

            expect(document.body.classList.contains('modal-open')).toBe(true);
        });

        it('should save last focused element', () => {
            const button = document.createElement('button');
            document.body.appendChild(button);
            button.focus();

            ModalUI.openModal(testModal);

            expect(ModalUI.lastFocusedElement).toBe(button);
        });

        it('should do nothing if modal not found', () => {
            ModalUI.openModal('nonExistent');

            expect(ModalUI.activeModal).toBeNull();
            expect(document.body.classList.contains('modal-open')).toBe(false);
        });

        it('should invisibly suspend underlying workspace modal when opening helpModal as contextual help (?) and replace all when opening another Level 1 modal from helpModal', () => {
            const trigger = document.createElement('button');
            document.body.appendChild(trigger);
            trigger.focus();

            ModalUI.openModal(testModal);
            expect(ModalUI.activeModal).toBe(testModal);
            expect(ModalUI.lastFocusedElement).toBe(trigger);

            // 1. Contextual '?' inside testModal opens helpModal -> testModal is suspended in place (not destroyed)
            const internalBtn = testModal.querySelector('#focusable');
            internalBtn.focus();

            ModalUI.openModal(helpModal);

            expect(ModalUI.stackedModal).toBe(testModal);
            expect(ModalUI.activeModal).toBe(helpModal);
            expect(testModal.classList.contains('modal-suspended')).toBe(true);
            expect(testModal.classList.contains('modal-closing')).toBe(false);
            expect(helpModal.classList.contains('modal-handoff')).toBe(true);
            expect(helpModal.classList.contains('modal-stacked-overlay')).toBe(false);
            expect(ModalUI.lastFocusedElement).toBe(trigger);

            // 2. Clicking an action button inside helpModal to open a Level 1 modal (e.g. settingsModal) replaces both
            const settingsModal = document.createElement('div');
            settingsModal.id = 'appSettingsModal';
            settingsModal.className = 'modal';
            document.body.appendChild(settingsModal);

            ModalUI.openModal(settingsModal);

            expect(ModalUI.stackedModal).toBeNull();
            expect(ModalUI.activeModal).toBe(settingsModal);
            expect(testModal.classList.contains('modal-closing')).toBe(true);
            expect(testModal.classList.contains('modal-handoff-out')).toBe(true);
            expect(helpModal.classList.contains('modal-closing')).toBe(true);
            expect(helpModal.classList.contains('modal-handoff-out')).toBe(true);
            expect(settingsModal.classList.contains('modal-handoff')).toBe(true);
            expect(ModalUI.lastFocusedElement).toBe(trigger);
        });
    });

    describe('closeModal', () => {
        it('should add modal-closing class immediately', () => {
            ModalUI.openModal(testModal);
            vi.advanceTimersByTime(0);

            ModalUI.closeModal(testModal);

            expect(testModal.classList.contains('modal-closing')).toBe(true);
        });

        it('should hide modal after animation timeout', () => {
            ModalUI.openModal(testModal);
            vi.advanceTimersByTime(0);

            ModalUI.closeModal(testModal);
            vi.advanceTimersByTime(250);

            expect(testModal.style.display).toBe('none');
            expect(testModal.classList.contains('show')).toBe(false);
            expect(testModal.classList.contains('modal-visible')).toBe(false);
        });

        it('should close modal by id', () => {
            ModalUI.openModal(testModal);
            vi.advanceTimersByTime(0);

            ModalUI.closeModal('testModal');
            vi.advanceTimersByTime(250);

            expect(testModal.style.display).toBe('none');
        });

        it('should remove modal-open from body', () => {
            ModalUI.openModal(testModal);
            ModalUI.closeModal(testModal);
            vi.advanceTimersByTime(250);

            expect(document.body.classList.contains('modal-open')).toBe(false);
        });

        it('should restore last focused element', () => {
            const button = document.createElement('button');
            document.body.appendChild(button);
            button.focus();

            ModalUI.openModal(testModal);
            ModalUI.closeModal(testModal);
            vi.advanceTimersByTime(250);

            expect(document.activeElement).toBe(button);
            expect(ModalUI.lastFocusedElement).toBeNull();
        });

        it('should clear activeModal', () => {
            ModalUI.openModal(testModal);
            ModalUI.closeModal(testModal);
            vi.advanceTimersByTime(250);

            expect(ModalUI.activeModal).toBeNull();
        });

        it('should dispatch welcome-modal-close when closing welcomeModal', () => {
            const welcomeEl = document.createElement('div');
            welcomeEl.id = 'welcomeModal';
            welcomeEl.className = 'modal';
            document.body.appendChild(welcomeEl);

            const listener = vi.fn();
            const unsub = bus.on(EVENTS.MODAL_WELCOME_CLOSE, listener);

            ModalUI.openModal(welcomeEl);
            ModalUI.closeModal(welcomeEl, { causedByHistory: true });

            expect(listener).toHaveBeenCalledTimes(1);
            expect(listener.mock.calls[0][0]).toEqual({
                modalId: 'welcomeModal',
                options: { causedByHistory: true }
            });

            unsub();
        });

        it('should seamlessly un-suspend and restore underlying workspace modal when closing contextual helpModal', () => {
            ModalUI.openModal(testModal);
            testModal.classList.add('modal-visible', 'show');

            const internalBtn = testModal.querySelector('#focusable');
            Object.defineProperty(internalBtn, 'offsetParent', { value: testModal, configurable: true });
            internalBtn.focus();

            ModalUI.openModal(helpModal);
            expect(testModal.classList.contains('modal-suspended')).toBe(true);

            const openModalSpy = vi.spyOn(ModalUI, 'openModal');
            ModalUI.closeModal(helpModal);

            // Un-suspends underlying modal immediately on close start so backdrop remains continuous
            expect(testModal.classList.contains('modal-suspended')).toBe(false);
            expect(helpModal.classList.contains('modal-handoff-out')).toBe(true);

            vi.advanceTimersByTime(250);

            expect(ModalUI.activeModal).toBe(testModal);
            expect(ModalUI.stackedModal).toBeNull();
            expect(testModal.classList.contains('modal-visible')).toBe(true);
            expect(openModalSpy).not.toHaveBeenCalled();
            expect(document.activeElement).toBe(internalBtn);
            openModalSpy.mockRestore();
        });

        it('should stack Level 2 overlay modal with modal-stacked-overlay and restore underlying modal without removing modal-visible', () => {
            ModalUI.openModal(testModal);
            testModal.classList.add('modal-visible', 'show');

            const internalBtn = testModal.querySelector('#focusable');
            Object.defineProperty(internalBtn, 'offsetParent', { value: testModal, configurable: true });
            internalBtn.focus();

            const confirmModal = document.createElement('div');
            confirmModal.id = 'customConfirmModal';
            confirmModal.className = 'modal';
            confirmModal.innerHTML = '<div class="modal-content"><button>OK</button></div>';
            document.body.appendChild(confirmModal);

            const openModalSpy = vi.spyOn(ModalUI, 'openModal');
            ModalUI.openModal(confirmModal);
            expect(ModalUI.stackedModal).toBe(testModal);
            expect(ModalUI.activeModal).toBe(confirmModal);
            expect(confirmModal.classList.contains('modal-stacked-overlay')).toBe(true);

            ModalUI.closeModal(confirmModal);
            vi.advanceTimersByTime(250);

            expect(ModalUI.activeModal).toBe(testModal);
            expect(ModalUI.stackedModal).toBeNull();
            expect(testModal.classList.contains('modal-visible')).toBe(true);
            // Underlying modal must never be re-opened via openModal on restore (no re-animation flash)
            expect(openModalSpy).toHaveBeenCalledTimes(1);
            expect(document.activeElement).toBe(internalBtn);
            openModalSpy.mockRestore();
        });

        it('should remove customConfirmModal from DOM', () => {
            const confirmModal = document.createElement('div');
            confirmModal.id = 'customConfirmModal';
            confirmModal.className = 'modal';
            confirmModal.innerHTML = '<div class="modal-content"></div>';
            document.body.appendChild(confirmModal);

            ModalUI.openModal(confirmModal);
            vi.advanceTimersByTime(0);
            ModalUI.closeModal(confirmModal);
            vi.advanceTimersByTime(250);

            expect(document.getElementById('customConfirmModal')).toBeNull();
        });

        it('should stack customConfirmModal over an open modal, remove it from DOM, and restore the underlying modal', () => {
            ModalUI.openModal(testModal);

            const confirmModal = document.createElement('div');
            confirmModal.id = 'customConfirmModal';
            confirmModal.className = 'modal';
            confirmModal.innerHTML = '<div class="modal-content"></div>';
            document.body.appendChild(confirmModal);

            ModalUI.openModal(confirmModal);
            expect(ModalUI.stackedModal).toBe(testModal);
            expect(ModalUI.activeModal).toBe(confirmModal);

            ModalUI.closeModal(confirmModal);
            vi.advanceTimersByTime(250);

            expect(document.getElementById('customConfirmModal')).toBeNull();
            expect(ModalUI.activeModal).toBe(testModal);
            expect(ModalUI.stackedModal).toBeNull();
            expect(document.body.classList.contains('modal-open')).toBe(true);
        });

        it('should restore focus to the original trigger after a stacked confirm and the underlying modal close', () => {
            const trigger = document.createElement('button');
            document.body.appendChild(trigger);
            trigger.focus();

            ModalUI.openModal(testModal);

            const confirmModal = document.createElement('div');
            confirmModal.id = 'customConfirmModal';
            confirmModal.className = 'modal';
            confirmModal.innerHTML = '<div class="modal-content"><button>OK</button></div>';
            document.body.appendChild(confirmModal);

            ModalUI.openModal(confirmModal);
            ModalUI.closeModal(confirmModal);
            vi.advanceTimersByTime(250);

            ModalUI.closeModal(testModal);
            vi.advanceTimersByTime(250);

            expect(document.activeElement).toBe(trigger);
        });

        it('should not clobber activeModal when a new modal opens while customConfirmModal is closing', () => {
            const confirmModal = document.createElement('div');
            confirmModal.id = 'customConfirmModal';
            confirmModal.className = 'modal';
            confirmModal.innerHTML = '<div class="modal-content"></div>';
            document.body.appendChild(confirmModal);

            ModalUI.openModal(confirmModal);
            ModalUI.closeModal(confirmModal);

            // Simulate switching to another modal (e.g. ImportWizard) before the 250ms close timeout finishes
            ModalUI.openModal(testModal);
            expect(ModalUI.activeModal).toBe(testModal);

            vi.advanceTimersByTime(250);

            expect(document.getElementById('customConfirmModal')).toBeNull();
            expect(ModalUI.activeModal).toBe(testModal);
            expect(document.body.classList.contains('modal-open')).toBe(true);
        });

        it('should close open details elements', () => {
            const details = document.createElement('details');
            details.setAttribute('open', '');
            testModal.appendChild(details);

            ModalUI.openModal(testModal);
            vi.advanceTimersByTime(0);
            ModalUI.closeModal(testModal);
            vi.advanceTimersByTime(250);

            expect(details.hasAttribute('open')).toBe(false);
        });

        it('should not call HistoryManager.handleManualClose if modal is already closed or closing', async () => {
            const { HistoryManager } = await import('./HistoryManager.js');
            vi.clearAllMocks();

            // Modale fermée initialement
            testModal.style.display = 'none';
            testModal.classList.remove('modal-visible', 'show', 'modal-closing');

            ModalUI.closeModal(testModal);
            expect(HistoryManager.handleManualClose).not.toHaveBeenCalled();

            // Modale déjà en cours de fermeture
            testModal.classList.add('modal-closing');
            ModalUI.closeModal(testModal);
            expect(HistoryManager.handleManualClose).not.toHaveBeenCalled();
        });
    });

    describe('closeAllModals', () => {
        it('should close all modals', async () => {
            const { DOM } = await import('../utils/DOM.js');
            DOM.settingsModal = testModal;
            DOM.helpModal = helpModal;

            ModalUI.openModal(testModal);
            ModalUI.openModal(helpModal);

            ModalUI.closeAllModals();
            vi.advanceTimersByTime(250);

            expect(testModal.style.display).toBe('none');
            expect(helpModal.style.display).toBe('none');
        });
    });

    describe('tooltip ignore state', () => {
        it('should temporarily ignore tooltips when opening modal', () => {
            expect(ModalUI._isIgnoringTooltips).toBe(false);

            ModalUI.openModal(testModal);

            expect(ModalUI._isIgnoringTooltips).toBe(true);

            // Tooltip re-enabling happens at 200ms (after focus at 150ms)
            vi.advanceTimersByTime(200);

            expect(ModalUI._isIgnoringTooltips).toBe(false);
        });

        it('should temporarily ignore tooltips when closing modal', () => {
            ModalUI.openModal(testModal);
            vi.advanceTimersByTime(200);

            ModalUI.closeModal(testModal);

            expect(ModalUI._isIgnoringTooltips).toBe(true);

            // closeModal tooltip reset happens at 300ms
            vi.advanceTimersByTime(300);

            expect(ModalUI._isIgnoringTooltips).toBe(false);
        });
    });

    describe('showConflictResolutionModal', () => {
        it('should render a true conflict with merge recommended and focused, and resolve with selected choice', async () => {
            const promise = ModalUI.showConflictResolutionModal({
                remoteDate: 1726000000000,
                syncState: 'conflict'
            });

            const modal = document.getElementById('conflictResolutionModal');
            expect(modal).not.toBeNull();
            expect(modal.textContent).toContain('Conflit de synchronisation');
            expect(modal.textContent).toContain('modifications non sauvegardées');

            const mergeBtn = document.getElementById('conflictChoiceMerge');
            expect(mergeBtn.classList.contains('recommended')).toBe(true);
            expect(document.activeElement).toBe(mergeBtn);
            mergeBtn.click();

            const result = await promise;
            expect(result).toBe('merge');
        });

        it('should not claim local changes nor offer merge when only the Cloud is newer', async () => {
            const promise = ModalUI.showConflictResolutionModal({
                remoteDate: 1726000000000,
                syncState: 'cloud-changes'
            });

            const modal = document.getElementById('conflictResolutionModal');
            expect(modal.textContent).toContain('Version Cloud plus récente');
            expect(modal.textContent).toContain('aucune modification non sauvegardée');
            expect(document.getElementById('conflictChoiceMerge')).toBeNull();

            const restoreBtn = document.getElementById('conflictChoiceRestore');
            expect(restoreBtn.classList.contains('recommended')).toBe(true);
            expect(document.activeElement).toBe(restoreBtn);
            expect(document.getElementById('conflictChoiceOverwrite')).not.toBeNull();

            restoreBtn.click();
            expect(await promise).toBe('restore');
        });

        it('should resolve with overwrite when overwrite button is clicked', async () => {
            const promise = ModalUI.showConflictResolutionModal();
            const overwriteBtn = document.getElementById('conflictChoiceOverwrite');
            overwriteBtn.click();

            const result = await promise;
            expect(result).toBe('overwrite');
        });

        it('should resolve with restore when restore button is clicked', async () => {
            const promise = ModalUI.showConflictResolutionModal();
            const restoreBtn = document.getElementById('conflictChoiceRestore');
            restoreBtn.click();

            const result = await promise;
            expect(result).toBe('restore');
        });

        it('should resolve with cancel when cancel button is clicked or closed via HistoryManager (closeModal)', async () => {
            const p1 = ModalUI.showConflictResolutionModal();
            document.getElementById('conflictCancelBtn').click();
            expect(await p1).toBe('cancel');

            const p2 = ModalUI.showConflictResolutionModal();
            ModalUI.closeModal('conflictResolutionModal', { causedByHistory: true });
            expect(await p2).toBe('cancel');
        });
    });

    describe('showRestoreConfirmationModal', () => {
        it('should resolve false when closed externally via closeModal (e.g. browser Back button)', async () => {
            const restorePromise = ModalUI.showRestoreConfirmationModal({ remoteStudentCount: 28, localStudentCount: 20 });
            ModalUI.closeModal('restoreConfirmationModal', { causedByHistory: true });
            expect(await restorePromise).toBe(false);

            const savePromise = ModalUI.showSaveConfirmationModal({ localStudentCount: 28 });
            ModalUI.closeModal('saveConfirmationModal', { causedByHistory: true });
            expect(await savePromise).toBe(false);
        });
        it('should render comparison details and resolve true on confirm', async () => {
            const promise = ModalUI.showRestoreConfirmationModal({
                remoteDate: 1726000000000,
                remoteStudentCount: 304,
                remoteClassCount: 8,
                localStudentCount: 280,
                localClassCount: 7,
                providerName: 'google'
            });

            const modal = document.getElementById('restoreConfirmationModal');
            expect(modal).not.toBeNull();
            expect(modal.textContent).toContain('304 élèves');
            expect(modal.textContent).toContain('8 classes');
            expect(modal.textContent).toContain('280 élèves');
            expect(modal.textContent).toContain('Google Drive');

            // Flow Source (Cloud) -> Target (Local) without warning when no unsaved local changes
            const cards = modal.querySelectorAll('.restore-comparison-card');
            expect(cards).toHaveLength(2);
            expect(cards[0].classList.contains('cloud')).toBe(true);
            expect(cards[0].classList.contains('is-source')).toBe(true);
            expect(cards[1].classList.contains('local')).toBe(true);
            expect(cards[1].classList.contains('is-target')).toBe(true);
            expect(cards[1].classList.contains('is-warning')).toBe(false);
            expect(modal.querySelector('.restore-flow-connector')).not.toBeNull();

            const okBtn = document.getElementById('restoreConfirmOkBtn');
            expect(okBtn).not.toBeNull();
            okBtn.click();

            const result = await promise;
            expect(result).toBe(true);
        });

        it('should resolve false when cancel button is clicked', async () => {
            const promise = ModalUI.showRestoreConfirmationModal({
                remoteStudentCount: 50,
                localStudentCount: 10
            });

            const cancelBtn = document.getElementById('restoreConfirmCancelBtn');
            cancelBtn.click();

            const result = await promise;
            expect(result).toBe(false);
        });

        it('should resolve false on Escape key', async () => {
            const promise = ModalUI.showRestoreConfirmationModal();

            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

            const result = await promise;
            expect(result).toBe(false);
        });

        it('should resolve true on Enter key', async () => {
            const promise = ModalUI.showRestoreConfirmationModal();

            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

            const result = await promise;
            expect(result).toBe(true);
        });

        it('should render symmetric sync dates, volume parity, and de-emphasized actions when syncState is in-sync', async () => {
            const syncTimestamp = 1726000000000;
            const promise = ModalUI.showRestoreConfirmationModal({
                remoteDate: syncTimestamp,
                localDate: syncTimestamp - 600000, // Last local edit occurred 10 min before upload
                remoteStudentCount: 28,
                remoteClassCount: 1,
                localStudentCount: 28,
                localClassCount: 1,
                syncState: 'in-sync'
            });

            const modal = document.getElementById('restoreConfirmationModal');
            expect(modal).not.toBeNull();
            expect(modal.querySelector('.restore-comparison-grid.is-in-sync')).not.toBeNull();
            expect(modal.querySelector('.modal-alert-message').textContent).toContain('Aucune modification depuis votre dernière synchronisation.');
            expect(modal.textContent).not.toContain('Session à jour');
            expect(modal.textContent).not.toContain('Parfaitement synchronisée');

            const cloudCard = modal.querySelector('.restore-comparison-card.cloud');
            const localCard = modal.querySelector('.restore-comparison-card.local');
            expect(cloudCard.querySelector('.restore-card-main-stat').textContent.trim())
                .toBe(localCard.querySelector('.restore-card-main-stat').textContent.trim());
            expect(cloudCard.querySelector('.restore-card-exact-date').textContent.trim())
                .toBe(localCard.querySelector('.restore-card-exact-date').textContent.trim());
            expect(cloudCard.querySelector('.restore-card-sub-stat').textContent.trim()).toBe('28 élèves · 1 classe');
            expect(localCard.querySelector('.restore-card-sub-stat').textContent.trim()).toBe('28 élèves · 1 classe');
            expect(modal.textContent).toContain('Session alignée');

            const cancelBtn = document.getElementById('restoreConfirmCancelBtn');
            const okBtn = document.getElementById('restoreConfirmOkBtn');
            expect(cancelBtn.textContent.trim()).toBe('Fermer');
            expect(cancelBtn.classList.contains('btn-primary')).toBe(true);
            expect(okBtn.textContent.trim()).toBe('Restaurer quand même');
            expect(okBtn.classList.contains('btn-secondary')).toBe(true);
            expect(document.activeElement).toBe(cancelBtn);

            // Enter should not blindly trigger a redundant restore
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
            expect(document.getElementById('restoreConfirmationModal')).not.toBeNull();

            cancelBtn.click();
            expect(await promise).toBe(false);
        });

        it('should show unified impact box and list local changes without false appreciation counts when syncState is local-changes', async () => {
            // Mock local changes with seating chart change (seat moves are timestamped on the class, not on the student)
            window.appState = {
                classes: [{ id: 'c1', name: '6A', seatingUpdatedAt: Date.now() }]
            };
            window.runtimeState = {
                data: { generatedResults: [{ id: 's1', seatingPosition: { row: 0, col: 0 }, _lastModified: 1000, studentData: { periods: {} } }] }
            };

            const promise = ModalUI.showRestoreConfirmationModal({
                remoteDate: 1726000000000,
                localDate: Date.now(),
                remoteStudentCount: 28,
                localStudentCount: 28,
                syncState: 'local-changes',
                lastSyncTime: 1726000000000
            });

            const modal = document.getElementById('restoreConfirmationModal');
            const impactBox = modal.querySelector('.restore-impact-box.warning');
            expect(impactBox).not.toBeNull();
            expect(impactBox.textContent).toContain('Modifications locales qui seront annulées');
            expect(impactBox.textContent).toContain('Plan de classe réorganisé');
            expect(impactBox.textContent).not.toContain('fiche');
            expect(impactBox.textContent).toContain('Une copie de secours de votre session sera créée automatiquement');
            expect(modal.querySelector('.modal-alert-message').textContent).toContain('Votre session locale contient des modifications plus récentes qui seront remplacées.');

            // Two-line date display: relative stat and exact timestamp, plus amber target highlight on Local card (sub-stat omitted when volumes match without roster change)
            expect(modal.querySelector('.restore-comparison-card.cloud .restore-card-exact-date')).not.toBeNull();
            expect(modal.querySelector('.restore-comparison-card.local .restore-card-exact-date')).not.toBeNull();
            expect(modal.querySelector('.restore-comparison-card.cloud .restore-card-sub-stat')).toBeNull();
            expect(modal.querySelector('.restore-comparison-card.local .restore-card-sub-stat')).toBeNull();
            expect(modal.querySelector('.restore-comparison-card.local.is-target.is-warning')).not.toBeNull();

            // Primary button has no duplicate icon
            const okBtn = document.getElementById('restoreConfirmOkBtn');
            expect(okBtn.querySelector('iconify-icon')).toBeNull();
            expect(okBtn.textContent.trim()).toBe('Restaurer');

            // Destructive restore: safe default focus and no blind Enter confirmation
            const cancelBtn = document.getElementById('restoreConfirmCancelBtn');
            expect(document.activeElement).toBe(cancelBtn);
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
            expect(document.getElementById('restoreConfirmationModal')).not.toBeNull();

            cancelBtn.click();
            expect(await promise).toBe(false);

            delete window.appState;
            delete window.runtimeState;
        });

        it('should list both the seating change and the student edits when both happened since last sync', async () => {
            const lastSync = Date.now() - 60000;
            window.appState = {
                classes: [{ id: 'c1', name: '6A', seatingUpdatedAt: Date.now() }]
            };
            window.runtimeState = {
                data: {
                    generatedResults: [
                        { id: 's1', seatingPosition: { row: 0, col: 0 }, studentData: { periods: {} } },
                        { id: 's2', _lastModified: Date.now(), studentData: { periods: { T1: { context: 'Absent 2 semaines', _lastModified: Date.now() } } } },
                        { id: 's3', nom: 'DURAND', prenom: 'Léa', _lastModified: Date.now(), studentPhoto: { data: 'x' }, studentData: { periods: {} } }
                    ]
                }
            };

            const promise = ModalUI.showRestoreConfirmationModal({
                remoteDate: lastSync,
                localDate: Date.now(),
                remoteStudentCount: 28,
                localStudentCount: 28,
                syncState: 'local-changes',
                lastSyncTime: lastSync
            });

            const impactText = document.querySelector('#restoreConfirmationModal .restore-impact-box.warning').textContent;
            expect(impactText).toContain('Plan de classe réorganisé');
            // Context edit + photo change stay visible even when the seating plan changed too
            expect(impactText).toContain('2 fiches élèves modifiées');
            expect(impactText).not.toContain('Réglages ou préférences modifiés');

            document.getElementById('restoreConfirmCancelBtn').click();
            await promise;
            delete window.appState;
            delete window.runtimeState;
        });

        it('should display seconds as a tie-breaker when cloud and local timestamps fall in the same minute', async () => {
            const now = Date.now();
            const cloudTime = now - (4 * 60 + 45) * 1000; // Il y a 4 min 45 s
            const localTime = now - (4 * 60 + 10) * 1000; // Il y a 4 min 10 s

            const promise = ModalUI.showRestoreConfirmationModal({
                remoteDate: cloudTime,
                localDate: localTime,
                remoteStudentCount: 28,
                localStudentCount: 28,
                syncState: 'local-changes',
                lastSyncTime: cloudTime
            });

            const modal = document.getElementById('restoreConfirmationModal');
            const cloudMainStat = modal.querySelector('.restore-comparison-card.cloud .restore-card-main-stat').textContent.trim();
            const localMainStat = modal.querySelector('.restore-comparison-card.local .restore-card-main-stat').textContent.trim();
            expect(cloudMainStat).toBe('Il y a 4 min 45 s');
            expect(localMainStat).toBe('Il y a 4 min 10 s');
            expect(cloudMainStat).not.toBe(localMainStat);

            document.getElementById('restoreConfirmCancelBtn').click();
            await promise;
        });

        it('should warn about missing local students instead of showing Session alignée when localStudentCount is 0 and remoteStudentCount > 0', async () => {
            const promise = ModalUI.showRestoreConfirmationModal({
                remoteDate: 1726000000000,
                remoteStudentCount: 307,
                remoteClassCount: 13,
                localStudentCount: 0,
                localClassCount: 13,
                syncState: 'in-sync'
            });

            const modal = document.getElementById('restoreConfirmationModal');
            expect(modal).not.toBeNull();
            expect(modal.textContent).not.toContain('Session alignée');
            expect(modal.textContent).not.toContain('Session à jour');
            expect(modal.textContent).toContain('Données manquantes');
            expect(modal.textContent).toContain('Aucun élève sur cet appareil');
            expect(modal.textContent).toContain('Restauration recommandée');
            expect(modal.textContent).toContain('307 élèves');
            expect(modal.querySelector('.restore-safety-notice.warning')).toBeNull();

            const cancelBtn = document.getElementById('restoreConfirmCancelBtn');
            cancelBtn.click();
            await promise;
        });

        it('should read student and journal edits from State.js runtimeState even when window.runtimeState is undefined', async () => {
            const { runtimeState } = await import('../state/State.js');
            const prevResults = runtimeState.data.generatedResults;
            const lastSync = Date.now() - 60000;
            delete window.runtimeState;
            runtimeState.data.generatedResults = [
                {
                    id: 's-real-1',
                    nom: 'MARTIN',
                    prenom: 'Chloé',
                    _lastModified: Date.now(),
                    journal: [{ id: 'j1', text: 'Bavardages', _lastModified: Date.now() }],
                    studentData: { periods: { T1: { appreciation: 'Bon trimestre', _lastModified: Date.now() } } }
                }
            ];

            const promise = ModalUI.showRestoreConfirmationModal({
                remoteDate: lastSync,
                localDate: Date.now(),
                remoteStudentCount: 1,
                localStudentCount: 1,
                syncState: 'local-changes',
                lastSyncTime: lastSync
            });

            const impactText = document.querySelector('#restoreConfirmationModal .restore-impact-box.warning').textContent;
            expect(impactText).toContain('1 fiche élève modifiée');
            expect(impactText).toContain('Journal de bord mis à jour');
            expect(impactText).not.toContain('Réglages ou préférences modifiés');

            document.getElementById('restoreConfirmCancelBtn').click();
            await promise;
            runtimeState.data.generatedResults = prevResults;
        });

        it('should render a neutral incoming-changes box without warning when syncState is cloud-changes', async () => {
            const promise = ModalUI.showRestoreConfirmationModal({
                remoteDate: Date.now() - 60000,
                localDate: Date.now() - 3600000,
                remoteStudentCount: 30,
                remoteClassCount: 2,
                localStudentCount: 28,
                localClassCount: 1,
                syncState: 'cloud-changes',
                remoteRosterDiff: {
                    newStudents: 2,
                    removedStudents: 0,
                    addedEnrollments: [],
                    removedEnrollments: [],
                    movedEnrollments: [],
                    addedClasses: [{ id: 'c2', name: '5C', isGroup: false }],
                    removedClasses: [],
                    hasAnyChange: true
                }
            });

            const modal = document.getElementById('restoreConfirmationModal');
            expect(modal.querySelector('.restore-impact-box.warning')).toBeNull();
            expect(modal.querySelector('.restore-safety-notice.warning')).toBeNull();

            const impactBox = modal.querySelector('.restore-impact-box');
            expect(impactBox).not.toBeNull();
            expect(impactBox.textContent).toContain('Sera récupéré depuis le Cloud');
            expect(impactBox.textContent).toContain('Nouvelle classe : 5C');
            expect(impactBox.textContent).toContain('+2 nouveaux élèves');
            expect(document.activeElement).toBe(document.getElementById('restoreConfirmOkBtn'));

            document.getElementById('restoreConfirmCancelBtn').click();
            await promise;
        });

        it('should escalate to warning box and focus cancel when cloud-changes deletes local students', async () => {
            const promise = ModalUI.showRestoreConfirmationModal({
                remoteDate: Date.now() - 60000,
                localDate: Date.now() - 3600000,
                remoteStudentCount: 25,
                remoteClassCount: 1,
                localStudentCount: 28,
                localClassCount: 2,
                syncState: 'cloud-changes',
                remoteRosterDiff: {
                    newStudents: 0,
                    removedStudents: 3,
                    addedEnrollments: [],
                    removedEnrollments: [],
                    movedEnrollments: [],
                    addedClasses: [],
                    removedClasses: [{ id: 'c2', name: '3eB', isGroup: false }],
                    hasAnyChange: true
                }
            });

            const modal = document.getElementById('restoreConfirmationModal');
            const impactBox = modal.querySelector('.restore-impact-box.warning');
            expect(impactBox).not.toBeNull();
            expect(impactBox.textContent).toContain('Changements issus du Cloud');
            expect(impactBox.textContent).not.toContain('Sera récupéré depuis le Cloud');
            expect(impactBox.textContent).toContain('Classe 3eB retirée du Cloud');
            expect(impactBox.textContent).toContain('3 élèves supprimés sur le Cloud');
            expect(impactBox.textContent).toContain('Une copie de secours de votre session sera créée automatiquement');
            expect(modal.querySelector('.restore-comparison-card.local.is-target.is-warning')).not.toBeNull();

            const cancelBtn = document.getElementById('restoreConfirmCancelBtn');
            expect(document.activeElement).toBe(cancelBtn);
            cancelBtn.click();
            await promise;
        });

        it('should mention lossless merge via Sauvegarder in subtitle when syncState is conflict', async () => {
            const promise = ModalUI.showRestoreConfirmationModal({
                remoteDate: '2026-11-15T14:00:00.000Z',
                localDate: '2026-11-15T15:00:00.000Z',
                remoteStudentCount: 30,
                localStudentCount: 30,
                syncState: 'conflict'
            });

            const modal = document.getElementById('restoreConfirmationModal');
            expect(modal.querySelector('.modal-alert-message').textContent).toContain('fusionner sans perte');
            expect(modal.querySelector('.modal-alert-message').textContent).toContain('Sauvegarder');
            expect(modal.querySelector('.restore-impact-box.warning').textContent).toContain('Modifications locales qui seront annulées');

            const cancelBtn = document.getElementById('restoreConfirmCancelBtn');
            expect(document.activeElement).toBe(cancelBtn);
            cancelBtn.click();
            await promise;
        });
    });

    describe('showSaveConfirmationModal', () => {
        it('should render comparison cards, local changes list, and resolve true on confirm', async () => {
            const promise = ModalUI.showSaveConfirmationModal({
                localStudentCount: 305,
                localClassCount: 13,
                remoteStudentCount: 300,
                providerName: 'google',
                providerLabel: 'Google Drive',
                lastSyncTime: Date.now() - 3600000 // 1 hour ago
            });

            const modal = document.getElementById('saveConfirmationModal');
            expect(modal).not.toBeNull();
            expect(modal.textContent).toContain('Sauvegarder vers le Cloud');
            expect(modal.textContent).toContain('305 élèves');
            expect(modal.textContent).toContain('13 classes');
            expect(modal.textContent).toContain('Google Drive');
            expect(modal.textContent).toContain('Session locale');
            expect(modal.textContent).toContain('Modifications à enregistrer');
            expect(modal.querySelector('.restore-safety-notice.warning')).toBeNull();

            // Flow Source (Local) -> Target (Cloud) without warning on normal save
            const cards = modal.querySelectorAll('.restore-comparison-card');
            expect(cards).toHaveLength(2);
            expect(cards[0].classList.contains('local')).toBe(true);
            expect(cards[0].classList.contains('is-source')).toBe(true);
            expect(cards[1].classList.contains('cloud')).toBe(true);
            expect(cards[1].classList.contains('is-target')).toBe(true);
            expect(cards[1].classList.contains('is-warning')).toBe(false);
            expect(modal.querySelector('.restore-flow-connector')).not.toBeNull();

            const okBtn = document.getElementById('saveConfirmOkBtn');
            expect(okBtn).not.toBeNull();
            okBtn.click();

            const result = await promise;
            expect(result).toBe(true);
        });

        it('should resolve false when cancel button is clicked and fallback to provider metadata without printing null', async () => {
            const promise = ModalUI.showSaveConfirmationModal({
                localStudentCount: 50,
                localClassCount: 2,
                providerName: 'google'
            });

            const modal = document.getElementById('saveConfirmationModal');
            expect(modal).not.toBeNull();
            expect(modal.textContent).toContain('Google Drive');
            expect(modal.querySelector('.restore-comparison-card.cloud .restore-card-badge span').textContent).toBe('Google Drive');
            expect(modal.textContent).toContain('Aucune sauvegarde');
            expect(modal.textContent).toContain('Première synchronisation');
            expect(modal.textContent).not.toContain('Date inconnue');
            expect(modal.textContent).not.toContain('null');

            const cancelBtn = document.getElementById('saveConfirmCancelBtn');
            expect(cancelBtn).not.toBeNull();
            cancelBtn.click();

            const result = await promise;
            expect(result).toBe(false);
        });

        it('should safely coerce null counts without printing null élève', async () => {
            const promise = ModalUI.showSaveConfirmationModal({
                localStudentCount: null,
                localClassCount: null,
                remoteStudentCount: 10
            });

            const modal = document.getElementById('saveConfirmationModal');
            expect(modal.textContent).toContain('0 élève · 0 classe');
            expect(modal.textContent).not.toContain('null élève');

            const cancelBtn = document.getElementById('saveConfirmCancelBtn');
            cancelBtn.click();
            await promise;
        });

        it('should resolve false on Escape key', async () => {
            const promise = ModalUI.showSaveConfirmationModal();

            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

            const result = await promise;
            expect(result).toBe(false);
        });

        it('should resolve true on Enter key', async () => {
            const promise = ModalUI.showSaveConfirmationModal();

            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

            const result = await promise;
            expect(result).toBe(true);
        });

        it('should display data shrinkage warning when remote count exceeds local count', async () => {
            const promise = ModalUI.showSaveConfirmationModal({
                localStudentCount: 20,
                localClassCount: 1,
                remoteStudentCount: 305
            });

            const modal = document.getElementById('saveConfirmationModal');
            expect(modal).not.toBeNull();
            const warningEl = modal.querySelector('.restore-safety-notice.warning');
            expect(warningEl).not.toBeNull();
            expect(warningEl.textContent).toContain('Attention (réduction de données)');
            expect(warningEl.textContent).toContain('305 élèves');
            expect(warningEl.textContent).toContain('20 élèves');
            expect(modal.querySelector('.restore-comparison-card.cloud.is-target.is-warning')).not.toBeNull();

            const okBtn = document.getElementById('saveConfirmOkBtn');
            okBtn.click();
            await promise;
        });

        it('should focus Cancel and ignore the Enter shortcut when data shrinkage is detected', async () => {
            const promise = ModalUI.showSaveConfirmationModal({
                localStudentCount: 20,
                localClassCount: 1,
                remoteStudentCount: 305
            });

            const cancelBtn = document.getElementById('saveConfirmCancelBtn');
            expect(document.activeElement).toBe(cancelBtn);

            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
            expect(document.getElementById('saveConfirmationModal')).not.toBeNull();

            cancelBtn.click();
            expect(await promise).toBe(false);
        });

        it('should display symmetric comparison, aligned session notice, and de-emphasized actions when isInSync is true', async () => {
            const promise = ModalUI.showSaveConfirmationModal({
                localStudentCount: 25,
                localClassCount: 1,
                isInSync: true
            });

            const modal = document.getElementById('saveConfirmationModal');
            expect(modal.querySelector('.restore-comparison-grid.is-in-sync')).not.toBeNull();
            expect(modal.querySelector('.modal-alert-message').textContent).toContain('Aucune modification depuis votre dernière synchronisation.');
            expect(modal.querySelector('.restore-comparison-card.local .restore-card-sub-stat').textContent.trim()).toBe('25 élèves · 1 classe');
            expect(modal.querySelector('.restore-comparison-card.cloud .restore-card-sub-stat').textContent.trim()).toBe('25 élèves · 1 classe');
            expect(modal.querySelector('.restore-comparison-card.local .restore-card-main-stat').textContent.trim()).toBe('Synchronisée');
            expect(modal.querySelector('.restore-comparison-card.cloud .restore-card-main-stat').textContent.trim()).toBe('Synchronisée');

            const notice = modal.querySelector('.restore-safety-notice.in-sync');
            expect(notice).not.toBeNull();
            expect(notice.textContent).toContain('Vos données locales sont déjà synchronisées');

            const cancelBtn = document.getElementById('saveConfirmCancelBtn');
            const okBtn = document.getElementById('saveConfirmOkBtn');
            expect(cancelBtn.textContent.trim()).toBe('Fermer');
            expect(cancelBtn.classList.contains('btn-primary')).toBe(true);
            expect(okBtn.textContent.trim()).toBe('Sauvegarder quand même');
            expect(okBtn.classList.contains('btn-secondary')).toBe(true);
            expect(document.activeElement).toBe(cancelBtn);

            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
            expect(document.getElementById('saveConfirmationModal')).not.toBeNull();

            cancelBtn.click();
            expect(await promise).toBe(false);
        });

        it('should not count moved or new students again as modified records, while keeping other record edits', async () => {
            const syncTime = Date.now() - 3600000;
            window.appState = { classes: [{ id: 'c1', name: '5B', isGroup: false }] };
            window.runtimeState = {
                data: {
                    generatedResults: [
                        { id: 'moved-1', nom: 'MOREAU', prenom: 'Emma', classId: 'c1', _lastModified: Date.now(), studentData: { periods: {} } },
                        { id: 'new-1', nom: 'PETIT', prenom: 'Léo', classId: 'c1', _lastModified: Date.now(), studentData: { periods: {} } },
                        { id: 'photo-1', nom: 'DURAND', prenom: 'Léa', classId: 'c1', _lastModified: Date.now(), studentData: { periods: {} } }
                    ]
                }
            };

            const promise = ModalUI.showSaveConfirmationModal({
                localStudentCount: 3,
                localClassCount: 1,
                remoteStudentCount: 2,
                remoteClassCount: 1,
                lastSyncTime: syncTime,
                rosterDiff: {
                    newStudents: 1,
                    removedStudents: 0,
                    addedEnrollments: [],
                    removedEnrollments: [],
                    movedEnrollments: [{ toClassId: 'c1', toClassName: '5B', isGroup: false, count: 1 }],
                    addedClasses: [],
                    removedClasses: [],
                    changedResultIds: ['moved-1', 'new-1'],
                    hasAnyChange: true
                }
            });

            const impactText = document.querySelector('#saveConfirmationModal .restore-impact-box')?.textContent || '';
            expect(impactText).toContain('+1 nouvel élève');
            expect(impactText).toContain('1 élève déplacé vers 5B');
            expect(impactText).toContain('1 fiche élève modifiée');

            document.getElementById('saveConfirmCancelBtn').click();
            await promise;
            delete window.appState;
            delete window.runtimeState;
        });

        it('should display symmetrical sub-stats and group enrollment diff without false +N students or false appreciation counts when existing students are copied to a group', async () => {
            const syncTime = Date.now() - 3600000;
            window.appState = {
                classes: [
                    { id: 'c1', name: '3°2', isGroup: false },
                    { id: 'g1', name: 'PAPD', isGroup: true }
                ]
            };
            window.runtimeState = {
                data: {
                    generatedResults: [
                        // Blank pending ficha created by copyStudentsToClass with fresh _lastModified
                        { id: 'copy-1', nom: 'MIRZAI', prenom: 'Brikhna', classId: 'g1', isPending: true, appreciation: null, _lastModified: Date.now(), studentData: { periods: {} } }
                    ]
                }
            };

            const promise = ModalUI.showSaveConfirmationModal({
                localStudentCount: 318,
                localClassCount: 15,
                remoteStudentCount: 318,
                remoteClassCount: 15,
                lastSyncTime: syncTime,
                rosterDiff: {
                    newStudents: 0,
                    removedStudents: 0,
                    addedEnrollments: [{ classId: 'g1', className: 'PAPD', isGroup: true, count: 4 }],
                    removedEnrollments: [],
                    movedEnrollments: [],
                    addedClasses: [],
                    removedClasses: [],
                    hasAnyChange: true
                }
            });

            const modal = document.getElementById('saveConfirmationModal');
            const cloudSubStat = modal.querySelector('.restore-comparison-card.cloud .restore-card-sub-stat')?.textContent.trim();
            const localSubStat = modal.querySelector('.restore-comparison-card.local .restore-card-sub-stat')?.textContent.trim();
            expect(cloudSubStat).toBe('318 élèves · 15 classes');
            expect(localSubStat).toBe('318 élèves · 15 classes');

            const impactText = modal.querySelector('.restore-impact-box')?.textContent || '';
            expect(impactText).toContain('4 élèves ajoutés à PAPD');
            expect(impactText).not.toContain('par rapport au Cloud');
            expect(impactText).not.toContain('fiche');
            expect(modal.querySelector('.restore-safety-notice.warning')).toBeNull();

            document.getElementById('saveConfirmCancelBtn').click();
            await promise;
            delete window.appState;
            delete window.runtimeState;
        });

        it('should not show false shrinkage warning when removing a shared student from a group, but warn when a student is permanently deleted', async () => {
            // 1. Removal from PAPD while student stays in 3°1 -> removedStudents: 0
            const p1 = ModalUI.showSaveConfirmationModal({
                localStudentCount: 318,
                localClassCount: 15,
                remoteStudentCount: 318,
                remoteClassCount: 15,
                lastSyncTime: Date.now() - 1000,
                rosterDiff: {
                    newStudents: 0,
                    removedStudents: 0,
                    addedEnrollments: [],
                    removedEnrollments: [{ classId: 'g1', className: 'PAPD', isGroup: true, count: 1 }],
                    movedEnrollments: [],
                    addedClasses: [],
                    removedClasses: [],
                    hasAnyChange: true
                }
            });
            const m1 = document.getElementById('saveConfirmationModal');
            expect(m1.querySelector('.restore-safety-notice.warning')).toBeNull();
            expect(m1.textContent).toContain('1 élève retiré de PAPD');
            document.getElementById('saveConfirmCancelBtn').click();
            await p1;

            // 2. 1 student permanently deleted + 1 brand-new student added -> totals both 318, removedStudents: 1
            const p2 = ModalUI.showSaveConfirmationModal({
                localStudentCount: 318,
                localClassCount: 15,
                remoteStudentCount: 318,
                remoteClassCount: 15,
                lastSyncTime: Date.now() - 1000,
                rosterDiff: {
                    newStudents: 1,
                    removedStudents: 1,
                    addedEnrollments: [],
                    removedEnrollments: [],
                    movedEnrollments: [],
                    addedClasses: [],
                    removedClasses: [],
                    hasAnyChange: true
                }
            });
            const m2 = document.getElementById('saveConfirmationModal');
            const warning = m2.querySelector('.restore-safety-notice.warning');
            expect(warning).not.toBeNull();
            expect(warning.textContent).toContain('Attention (suppression d\'élève)');
            expect(document.activeElement).toBe(document.getElementById('saveConfirmCancelBtn'));
            document.getElementById('saveConfirmCancelBtn').click();
            await p2;
        });
    });

    describe('showChoicesModal', () => {
        it('should disable #choicesOkBtn and ignore Enter when zero checkboxes are checked, and enable when checked', async () => {
            const promise = ModalUI.showChoicesModal(
                'Effacer le contenu',
                'Choisissez :',
                [
                    { id: 'appreciations', label: 'Appréciations', description: 'Aucune', checked: false, disabled: true },
                    { id: 'photos', label: 'Photos', description: '1 photo', checked: false, disabled: false }
                ],
                { confirmText: 'Effacer', isDanger: true }
            );

            const okBtn = document.getElementById('choicesOkBtn');
            const photoCheckbox = document.getElementById('choice_photos');
            expect(okBtn.disabled).toBe(true);

            // Enter or click while disabled should not resolve
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
            okBtn.click();
            expect(document.getElementById('customChoicesModal')).not.toBeNull();

            // Check photo -> enables OK button
            photoCheckbox.checked = true;
            photoCheckbox.dispatchEvent(new Event('change'));
            expect(okBtn.disabled).toBe(false);

            // Uncheck photo -> disables OK button again
            photoCheckbox.checked = false;
            photoCheckbox.dispatchEvent(new Event('change'));
            expect(okBtn.disabled).toBe(true);

            // Check again and confirm
            photoCheckbox.checked = true;
            photoCheckbox.dispatchEvent(new Event('change'));
            okBtn.click();

            const result = await promise;
            expect(result).toEqual({ confirmed: true, values: { appreciations: false, photos: true } });
        });

        it('should resolve showCustomConfirm, showChoicesModal, and showHardConfirmModal when closed via closeModal (e.g. Back button)', async () => {
            const onCancel = vi.fn();
            const confirmPromise = ModalUI.showCustomConfirm('Message', null, onCancel);
            ModalUI.closeModal('customConfirmModal', { causedByHistory: true });
            expect(await confirmPromise).toBe(false);
            expect(onCancel).toHaveBeenCalledTimes(1);

            const choicesPromise = ModalUI.showChoicesModal('Titre', 'Message', [
                { id: 'c1', label: 'Choix 1', checked: true }
            ]);
            ModalUI.closeModal('customChoicesModal', { causedByHistory: true });
            expect(await choicesPromise).toEqual({ confirmed: false, values: {} });

            const hardPromise = ModalUI.showHardConfirmModal({ title: 'Reset', confirmWord: 'SUPPRIMER' });
            ModalUI.closeModal('hardConfirmModal', { causedByHistory: true });
            expect(await hardPromise).toBe(false);
        });
    });

    describe('isAnyModalOpen & Focus Isolation', () => {
        it('should detect standard modals and standalone overlays (#trombiWizardModal, #importHubBackdrop, #pwaModalOverlay)', () => {
            expect(ModalUI.isAnyModalOpen()).toBe(false);

            const trombi = document.createElement('div');
            trombi.id = 'trombiWizardModal';
            document.body.appendChild(trombi);
            expect(ModalUI.isAnyModalOpen()).toBe(false);

            trombi.classList.add('visible');
            expect(ModalUI.isAnyModalOpen()).toBe(true);
            trombi.classList.remove('visible');
            expect(ModalUI.isAnyModalOpen()).toBe(false);

            const hub = document.createElement('div');
            hub.id = 'importHubBackdrop';
            hub.classList.add('active');
            document.body.appendChild(hub);
            expect(ModalUI.isAnyModalOpen()).toBe(true);
            hub.classList.remove('active');
            expect(ModalUI.isAnyModalOpen()).toBe(false);
        });

        it('should trap Tab / Shift+Tab focus and support Escape on standalone dialogs (#trombiWizardModal, #importHubBackdrop, #focusPanel)', () => {
            const hub = document.createElement('div');
            hub.id = 'importHubBackdrop';
            hub.className = 'active';
            hub.innerHTML = '<button id="hubBtn1">Option 1</button><button id="hubBtn2">Option 2</button>';
            document.body.appendChild(hub);

            ModalUI.activateFocusTrap(hub);
            const btn1 = document.getElementById('hubBtn1');
            const btn2 = document.getElementById('hubBtn2');

            btn2.focus();
            expect(document.activeElement).toBe(btn2);

            const tabForward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
            document.dispatchEvent(tabForward);
            expect(document.activeElement).toBe(btn1);

            const tabBackward = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
            document.dispatchEvent(tabBackward);
            expect(document.activeElement).toBe(btn2);

            const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
            document.dispatchEvent(escEvent);
            expect(hub.classList.contains('active')).toBe(false);
        });

        it('should immediately move focus off background .main-content on openModal while preserving lastFocusedElement', () => {
            const mainContent = document.createElement('main');
            mainContent.className = 'main-content';
            mainContent.setAttribute('tabindex', '-1');
            document.body.appendChild(mainContent);
            mainContent.focus();
            expect(document.activeElement).toBe(mainContent);

            ModalUI.openModal(testModal);

            // Immediately (before 150ms timer), focus is moved off mainContent onto testModal
            expect(document.activeElement).toBe(testModal);
            expect(ModalUI.lastFocusedElement).toBe(mainContent);

            // At 150ms, focus moves to the first focusable element inside testModal (when visible)
            const focusableBtn = document.getElementById('focusable');
            Object.defineProperty(focusableBtn, 'offsetParent', { value: testModal, configurable: true });
            vi.advanceTimersByTime(150);
            expect(document.activeElement).toBe(focusableBtn);

            // Closing restores focus to mainContent
            ModalUI.closeModal(testModal);
            vi.advanceTimersByTime(250);
            expect(document.activeElement).toBe(mainContent);
        });

        it('should preserve underlying stackedModal when chaining two dynamic modals (customConfirmModal -> hardConfirmModal)', () => {
            ModalUI.openModal(testModal);

            const confirmModal = document.createElement('div');
            confirmModal.id = 'customConfirmModal';
            confirmModal.className = 'modal';
            document.body.appendChild(confirmModal);

            ModalUI.openModal(confirmModal);
            expect(ModalUI.stackedModal).toBe(testModal);

            // Close first dynamic modal and immediately open second dynamic modal before 250ms timeout
            ModalUI.closeModal(confirmModal);
            const hardModal = document.createElement('div');
            hardModal.id = 'hardConfirmModal';
            hardModal.className = 'modal';
            document.body.appendChild(hardModal);
            ModalUI.openModal(hardModal);

            expect(ModalUI.stackedModal).toBe(testModal);
            expect(ModalUI.activeModal).toBe(hardModal);

            vi.advanceTimersByTime(250);
            expect(ModalUI.activeModal).toBe(hardModal);
            expect(ModalUI.stackedModal).toBe(testModal);

            // Closing second dynamic modal restores testModal
            ModalUI.closeModal(hardModal);
            vi.advanceTimersByTime(250);
            expect(ModalUI.activeModal).toBe(testModal);
            expect(ModalUI.stackedModal).toBeNull();
        });

        it('should bind dynamic scroll affordances on .ui-tabs-content when opening a tabbed modal', () => {
            helpModal.innerHTML = `
                <div class="modal-content">
                    <div class="ui-tabs-content" id="helpTabsContent"></div>
                </div>
            `;
            const tabsContent = helpModal.querySelector('#helpTabsContent');
            Object.defineProperty(tabsContent, 'scrollHeight', { value: 900, configurable: true });
            Object.defineProperty(tabsContent, 'clientHeight', { value: 400, configurable: true });
            tabsContent.scrollTop = 0;

            ModalUI.openModal(helpModal);
            expect(tabsContent.classList.contains('can-scroll-top')).toBe(false);
            expect(tabsContent.classList.contains('can-scroll-bottom')).toBe(true);

            tabsContent.scrollTop = 120;
            tabsContent.dispatchEvent(new Event('scroll'));
            expect(tabsContent.classList.contains('can-scroll-top')).toBe(true);
            expect(tabsContent.classList.contains('can-scroll-bottom')).toBe(true);
        });

        it('should set is-initial-focus on openModal to suppress phantom button ring and clear it on Tab / Arrow keys', async () => {
            const promise = ModalUI.showRestoreConfirmationModal({
                remoteDate: Date.now() - 3600000,
                localDate: Date.now(),
                remoteStudentCount: 25,
                localStudentCount: 25,
                syncState: 'local-changes'
            });

            const modal = document.getElementById('restoreConfirmationModal');
            const cancelBtn = document.getElementById('restoreConfirmCancelBtn');

            expect(modal.classList.contains('is-initial-focus')).toBe(true);
            expect(document.activeElement).toBe(cancelBtn);

            // Non-navigation keys keep initial programmatic focus suppression
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
            expect(modal.classList.contains('is-initial-focus')).toBe(true);

            // Real keyboard navigation reveals :focus-visible rings
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
            expect(modal.classList.contains('is-initial-focus')).toBe(false);

            cancelBtn.click();
            await promise;
        });

        it('should prefer focusing an element marked with data-autofocus over earlier buttons on openModal', () => {
            vi.useFakeTimers();
            const welcomeModal = document.createElement('div');
            welcomeModal.id = 'welcomeModal';
            welcomeModal.className = 'modal';
            welcomeModal.innerHTML = `
                <div class="modal-content">
                    <button type="button" class="close-button" id="closeWelcomeModalBtn">X</button>
                    <button type="button" class="welcome-restore-link" id="welcomeRestoreBtn">Restaurer</button>
                    <button type="button" class="btn btn-primary" id="welcomeNextBtn" data-autofocus>Suivant</button>
                </div>
            `;
            document.body.appendChild(welcomeModal);

            const restoreBtn = welcomeModal.querySelector('#welcomeRestoreBtn');
            const nextBtn = welcomeModal.querySelector('#welcomeNextBtn');
            Object.defineProperty(restoreBtn, 'offsetParent', { value: welcomeModal, configurable: true });
            Object.defineProperty(nextBtn, 'offsetParent', { value: welcomeModal, configurable: true });

            try {
                ModalUI.openModal(welcomeModal);
                vi.advanceTimersByTime(160);

                expect(welcomeModal.classList.contains('is-initial-focus')).toBe(true);
                expect(document.activeElement).toBe(nextBtn);
            } finally {
                ModalUI.closeModal(welcomeModal);
                welcomeModal.remove();
                vi.useRealTimers();
            }
        });

        it('should dispatch settings-modal-close when personalizationModal or appSettingsModal is closed via Mobile Back (causedByHistory)', () => {
            const closeEvents = [];
            const unsub = bus.on(EVENTS.MODAL_SETTINGS_CLOSE, (detail) => closeEvents.push(detail));

            const personalizationModal = document.createElement('div');
            personalizationModal.id = 'personalizationModal';
            personalizationModal.className = 'modal';
            document.body.appendChild(personalizationModal);

            ModalUI.openModal(personalizationModal);
            ModalUI.closeModal(personalizationModal, { causedByHistory: true });

            expect(closeEvents).toHaveLength(1);
            expect(closeEvents[0]).toEqual({
                modalId: 'personalizationModal',
                options: { causedByHistory: true }
            });

            unsub();
            personalizationModal.remove();
        });

        it('should focus the initial element with preventScroll so scrollable modal bodies stay at the top', () => {
            vi.useFakeTimers();
            try {
                const modal = document.createElement('div');
                modal.id = 'promptPreviewModal';
                modal.className = 'modal modal-prompt-preview';
                modal.innerHTML = `
                    <div class="modal-content">
                        <div class="modal-header">
                            <button type="button" class="close-button">X</button>
                        </div>
                        <div class="modal-body" tabindex="0">
                            <div class="prompt-preview-content">Ligne 1\nLigne 2</div>
                        </div>
                    </div>
                `;
                document.body.appendChild(modal);

                const body = modal.querySelector('.modal-body');
                Object.defineProperty(body, 'offsetParent', { configurable: true, value: modal });
                body.scrollTop = 120;
                const focusSpy = vi.spyOn(body, 'focus');

                ModalUI.openModal(modal);
                expect(body.scrollTop).toBe(0);

                vi.advanceTimersByTime(160);
                expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });

                ModalUI.closeModal(modal);
                modal.remove();
            } finally {
                vi.useRealTimers();
            }
        });

        it('openHelpTab déplie la section FAQ cible et déclenche UI.pulseHighlight', async () => {
            vi.useFakeTimers();
            const { UI } = await import('./UIManager.js');
            const { DOM } = await import('../utils/DOM.js');
            const prevHelpModal = DOM.helpModal;

            const helpModal = document.createElement('div');
            helpModal.id = 'helpModal';
            helpModal.className = 'modal';
            helpModal.innerHTML = `
                <div class="modal-content">
                    <button type="button" class="ui-tabs-btn" data-tab="faq">FAQ</button>
                    <div class="help-accordion" id="help-faq-import">
                        <button type="button" class="help-accordion-trigger" aria-expanded="false"></button>
                        <div class="help-accordion-panel" aria-hidden="true"></div>
                    </div>
                </div>
            `;
            document.body.appendChild(helpModal);
            DOM.helpModal = helpModal;

            const section = document.getElementById('help-faq-import');
            section.scrollIntoView = vi.fn();
            const toggleSpy = vi.spyOn(UI, 'toggleAccordion').mockImplementation(() => {});
            const pulseSpy = vi.spyOn(UI, 'pulseHighlight').mockImplementation(() => {});
            const switchTabSpy = vi.spyOn(ModalUI, 'switchVerticalTab').mockImplementation(() => {});

            try {
                ModalUI.openHelpTab('faq', 'help-faq-import');
                expect(switchTabSpy).toHaveBeenCalledWith(expect.any(HTMLElement), 'faq');

                vi.advanceTimersByTime(150);
                expect(toggleSpy).toHaveBeenCalledWith(section, true);
                expect(section.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
                expect(pulseSpy).toHaveBeenCalledWith(section);
            } finally {
                ModalUI.closeModal(helpModal);
                DOM.helpModal = prevHelpModal;
                helpModal.remove();
                toggleSpy.mockRestore();
                pulseSpy.mockRestore();
                switchTabSpy.mockRestore();
                vi.useRealTimers();
            }
        });
    });
});

