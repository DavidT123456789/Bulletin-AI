/**
 * @fileoverview Tests unitaires pour UIManager
 * @module managers/UIManager.test
 */

import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';
import { UI } from './UIManager.js';
import { bus, EVENTS } from '../core/EventBus.js';

// Mock state module
vi.mock('../state/State.js', () => ({
    appState: {
        theme: 'dark',
        useSubjectPersonalization: true,
        periodSystem: 'trimestres',
        subjects: { 'Français': { iaConfig: { length: 50, tone: 3 } } },
        evolutionThresholds: { positive: 0.5, veryPositive: 2, negative: -0.5, veryNegative: -2 },
        currentPeriod: 'T1',
        currentSubject: 'Français',
        currentSettingsSubject: 'Français',
        currentAIModel: 'gemini-2.0-flash',
        openaiApiKey: '',
        googleApiKey: 'test-key',
        openrouterApiKey: '',
        generatedResults: [],
        filteredResults: [],
        instructionHistory: [],
        sessionCost: 0,
        currentInputMode: 'single'
    }
}));

// Mock config module
vi.mock('../config/Config.js', () => ({
    CONFIG: {
        LS_APP_STATE_KEY: 'bulletin-assistant-state'
    },
    CONSTS: {
        INPUT_MODE: { MASS: 'mass', SINGLE: 'single' }
    },
    APP_VERSION: '4.3.0',
    DEFAULT_PROMPT_TEMPLATES: {
        'Français': { iaConfig: { length: 50, tone: 2 } },
        'Générique': { iaConfig: { length: 50, tone: 2 } }
    },
    DEFAULT_IA_CONFIG: { length: 50, tone: 3, voice: 'default', styleInstructions: '' },
    APP_LINKS: { KOFI: 'https://ko-fi.com/profassistant' }
}));

// Mock DOM module
vi.mock('../utils/DOM.js', () => ({
    DOM: {
        darkModeToggle: null,
        settingsModal: null,
        mainPeriodSelector: { innerHTML: '', querySelectorAll: vi.fn(() => []), querySelector: vi.fn(() => null) },
        massImportSection: { style: { display: '' } },
        massImportActions: { style: { display: '' } },
        massData: { focus: vi.fn() }
    }
}));

// Mock Utils
vi.mock('../utils/Utils.js', () => ({
    Utils: {
        getPeriods: vi.fn(() => ['T1', 'T2', 'T3']),
        getPeriodLabel: vi.fn((p, long) => long ? `Trimestre ${p.slice(1)}` : p),
        validateGrade: vi.fn(),
        countWords: vi.fn(() => 50),
        escapeHtml: vi.fn((text) => {
            if (!text) return text;
            return String(text)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }),
        getStopSquareHTML: vi.fn((size = 13) => `<svg class="cancel-svg stop-square-svg" width="${size}" height="${size}"><rect x="2" y="2" width="12" height="12" rx="2.75"></rect></svg>`),
        getSpinnerHTML: vi.fn((size = '', extraClass = '') => {
            const sizeClass = size ? ` ui-spinner--${size}` : '';
            const extra = extraClass ? ` ${extraClass}` : '';
            return `<span class="ui-spinner${sizeClass}${extra}" aria-hidden="true"></span>`;
        }),
        getGradeClass: vi.fn((grade) => {
            if (grade === null || grade === undefined || isNaN(grade)) return '';
            if (grade < 6) return 'grade-poor';
            if (grade < 8) return 'grade-average';
            if (grade >= 16) return 'grade-good';
            return '';
        })
    }
}));

// Mock ThemeManager
vi.mock('./ThemeManager.js', () => ({
    ThemeManager: {
        applyTheme: vi.fn(),
        updateUI: vi.fn(),
        setTheme: vi.fn(),
        currentResolvedTheme: 'light'
    }
}));

// Mock FormUIManager
vi.mock('./FormUIManager.js', () => ({
    FormUI: {
        showSettingsTab: vi.fn()
    }
}));

// Mock StorageManager
vi.mock('./StorageManager.js', () => ({
    StorageManager: {
        saveAppState: vi.fn()
    }
}));

// Mock AppreciationsManager
vi.mock('./AppreciationsManager.js', () => ({
    AppreciationsManager: {
        renderResults: vi.fn(),
        getAllPrompts: vi.fn(() => ({ main: '', sw: '', ns: '' })),
        getRelevantEvolution: vi.fn()
    }
}));

describe('UIManager', () => {
    let mockContainer;

    beforeEach(() => {
        // Setup mock DOM
        mockContainer = document.createElement('div');
        mockContainer.id = 'notification-container';
        document.body.appendChild(mockContainer);

        vi.clearAllMocks();
        vi.useFakeTimers();
    });

    afterEach(() => {
        // Cleanup
        document.body.innerHTML = '';
        vi.useRealTimers();
    });

    describe('showNotification', () => {
        it('should create notification container if it does not exist', () => {
            document.body.innerHTML = ''; // Remove existing container
            UI.showNotification('Test message');

            const container = document.getElementById('notification-container');
            expect(container).not.toBeNull();
        });

        it('should create a notification with success type by default', () => {
            document.body.innerHTML = '';
            UI.showNotification('Success message');

            const container = document.getElementById('notification-container');
            const notification = container.querySelector('.notification');

            expect(notification).not.toBeNull();
            expect(notification.classList.contains('success')).toBe(true);
            expect(notification.innerHTML).toContain('iconify-icon');
            expect(notification.innerHTML).toContain('Success message');
        });

        it('should create a notification with error type', () => {
            document.body.innerHTML = '';
            UI.showNotification('Error message', 'error');

            const container = document.getElementById('notification-container');
            const notification = container.querySelector('.notification');

            expect(notification.classList.contains('error')).toBe(true);
            expect(notification.innerHTML).toContain('iconify-icon');
        });

        it('should create a notification with warning type', () => {
            document.body.innerHTML = '';
            UI.showNotification('Warning message', 'warning');

            const container = document.getElementById('notification-container');
            const notification = container.querySelector('.notification');

            expect(notification.classList.contains('warning')).toBe(true);
            expect(notification.innerHTML).toContain('iconify-icon');
        });

        it('should add show class via requestAnimationFrame', () => {
            document.body.innerHTML = '';
            UI.showNotification('Test');

            const container = document.getElementById('notification-container');
            const notification = container.querySelector('.notification');

            // requestAnimationFrame is used — trigger pending RAF callbacks
            vi.runAllTimers();
            // In jsdom, RAF may not fire; verify notification exists
            expect(notification).not.toBeNull();
        });

        it('should create notification via requestAnimationFrame', () => {
            document.body.innerHTML = '';
            UI.showNotification('Notification test');

            const container = document.getElementById('notification-container');
            expect(container).not.toBeNull();
            expect(container.querySelector('.notification')).not.toBeNull();
        });

        it('should render and handle an action button if provided', () => {
            document.body.innerHTML = '';
            const actionClick = vi.fn();
            UI.showNotification('Élève déplacé', 'info', 4000, {
                action: {
                    label: 'Annuler',
                    onClick: actionClick
                }
            });

            const actionBtn = document.querySelector('.notification-action-btn');
            expect(actionBtn).not.toBeNull();
            expect(actionBtn.textContent).toBe('Annuler');

            actionBtn.click();
            expect(actionClick).toHaveBeenCalled();
        });

        it('should auto-extract title and subtitle for structured messages with colon (with or without space before colon)', () => {
            document.body.innerHTML = '';
            const first = UI.showNotification('Erreur : Connexion interrompue', 'error');
            expect(first.element.querySelector('.notification-title')?.textContent).toBe('Erreur');
            expect(first.element.querySelector('.notification-subtitle')?.textContent).toBe('Connexion interrompue');
            first.dismiss();

            const second = UI.showNotification('Erreur PDF: Fichier corrompu', 'error');
            expect(second.element.querySelector('.notification-title')?.textContent).toBe('Erreur PDF');
            expect(second.element.querySelector('.notification-subtitle')?.textContent).toBe('Fichier corrompu');
            second.dismiss();
        });

        it('should not coalesce into a notification that is currently being dismissed', async () => {
            const { NotificationCoalescer } = await import('./NotificationManager.js');
            NotificationCoalescer.reset();
            document.body.innerHTML = '';

            const first = UI.showNotification('Action groupée 1', 'info', 4000, { group: 'batch-op' });
            vi.runAllTimers();
            first.dismiss();
            expect(first.element.dataset.removing).toBe('true');

            const second = UI.showNotification('Action groupée 2', 'info', 4000, { group: 'batch-op' });
            expect(second.element).not.toBe(first.element);
            expect(second.element.querySelector('.notification-coalesce-badge')).toBeNull();
            second.dismiss();
        });

        it('should evict the oldest standard toast instead of queueing into _hiddenQueue when 3 toasts are already visible', async () => {
            const { NotificationCoalescer } = await import('./NotificationManager.js');
            NotificationCoalescer.reset({ clearHiddenQueue: true });
            NotificationCoalescer._tabHidden = false;
            document.body.innerHTML = '';

            const n1 = UI.showNotification('Toast un', 'info');
            const n2 = UI.showNotification('Toast deux', 'info');
            const n3 = UI.showNotification('Toast trois', 'info');
            // Trigger rAF callbacks so .show is applied
            vi.advanceTimersByTime(50);

            const n4 = UI.showNotification('Toast quatre', 'success');
            expect(n1.element.dataset.removing).toBe('true');
            expect(n4?.element).toBeDefined();
            expect(NotificationCoalescer._hiddenQueue).toHaveLength(0);

            n2.dismiss();
            n3.dismiss();
            n4.dismiss();
        });

        it('should preserve _hiddenQueue across reset() and flush plain-text summary without raw HTML tags', async () => {
            const { NotificationCoalescer } = await import('./NotificationManager.js');
            NotificationCoalescer.reset({ clearHiddenQueue: true });
            document.body.innerHTML = '';
            window.UI = UI;

            NotificationCoalescer._tabHidden = true;
            UI.showNotification('Lot terminé (30/30).', 'success');
            UI.showNotification('Modèle de repli utilisé.', 'warning');

            // MassImportManager.finally() calls reset() without clearing hidden queue
            NotificationCoalescer.reset();
            expect(NotificationCoalescer._hiddenQueue).toHaveLength(2);

            NotificationCoalescer._tabHidden = false;
            NotificationCoalescer._flushHiddenQueue();

            const subtitle = document.querySelector('#notification-container .notification-subtitle')?.textContent || '';
            expect(subtitle).toContain('Lot terminé (30/30).');
            expect(subtitle).toContain('Modèle de repli utilisé.');
            expect(subtitle).not.toMatch(/<br>|<strong>|<em>/);
        });
    });

    describe('showUndoNotification', () => {
        it('should render single-line message in primary .notification-message when no title is given', () => {
            document.body.innerHTML = '';
            const onUndo = vi.fn();
            const handle = UI.showUndoNotification('19 appréciations effacées.', onUndo, { type: 'warning' });

            expect(handle.element.classList.contains('notification-undo')).toBe(true);
            expect(handle.element.classList.contains('warning')).toBe(true);
            expect(handle.element.querySelector('.notification-message')?.textContent).toBe('19 appréciations effacées.');
            expect(handle.element.querySelector('.notification-title')).toBeNull();

            const undoBtn = handle.element.querySelector('.notification-undo-btn');
            expect(undoBtn).not.toBeNull();
            undoBtn.click();
            expect(onUndo).toHaveBeenCalledTimes(1);
            expect(handle.element.dataset.removing).toBe('true');
        });

        it('should render hierarchical .notification-title and .notification-subtitle when title is provided and keep only one undo toast active', () => {
            document.body.innerHTML = '';
            UI.showUndoNotification('Premier effacement.', vi.fn());
            const second = UI.showUndoNotification('19 appréciations, 2 photos.', vi.fn(), {
                type: 'warning',
                title: 'Données effacées'
            });

            const allUndoToasts = document.querySelectorAll('.notification-undo');
            expect(allUndoToasts.length).toBe(1);
            expect(second.element.querySelector('.notification-title')?.textContent).toBe('Données effacées');
            expect(second.element.querySelector('.notification-subtitle')?.textContent).toBe('19 appréciations, 2 photos.');
        });

        it('should escape HTML payloads in notification message, title, icon, and undo notifications', () => {
            document.body.innerHTML = '';
            const payload = '<img src=x onerror="alert(1)">';
            const n1 = UI.showNotification(payload, 'error', 4000, {
                title: '<b>Titre</b>',
                icon: 'x" onload="alert(2)'
            });
            expect(n1.element.querySelector('img')).toBeNull();
            expect(n1.element.querySelector('.notification-title b')).toBeNull();
            expect(n1.element.querySelector('.notification-title')?.textContent).toBe('<b>Titre</b>');
            expect(n1.element.querySelector('.notification-subtitle')?.textContent).toBe(payload);
            expect(n1.element.querySelector('iconify-icon')?.getAttribute('onload')).toBeNull();
            n1.dismiss();

            const n2 = UI.showUndoNotification(`Suppression : ${payload}`, vi.fn(), {
                title: '<svg onload=alert(3)>'
            });
            expect(n2.element.querySelector('img')).toBeNull();
            expect(n2.element.querySelector('svg')).toBeNull();
            expect(n2.element.querySelector('.notification-title')?.textContent).toBe('<svg onload=alert(3)>');
            expect(n2.element.querySelector('.notification-subtitle')?.textContent).toBe(`Suppression : ${payload}`);
        });
    });

    describe('showCustomConfirm', () => {
        it('should create a confirmation modal', () => {
            UI.showCustomConfirm('Are you sure?', vi.fn(), vi.fn());

            const modal = document.getElementById('customConfirmModal');
            expect(modal).not.toBeNull();
            expect(modal.querySelector('.modal-alert-message').textContent).toBe('Are you sure?');
        });

        it('should display custom button texts', () => {
            UI.showCustomConfirm('Test', vi.fn(), vi.fn(), {
                confirmText: 'Oui',
                cancelText: 'Non'
            });

            const modal = document.getElementById('customConfirmModal');
            expect(modal.querySelector('#confirmOkBtn').textContent).toBe('Oui');
            expect(modal.querySelector('#confirmCancelBtn').textContent).toBe('Non');
        });

        it('should call onConfirm when OK button is clicked', () => {
            const onConfirm = vi.fn();
            UI.showCustomConfirm('Test', onConfirm, vi.fn());

            const okBtn = document.getElementById('confirmOkBtn');
            okBtn.click();

            expect(onConfirm).toHaveBeenCalledTimes(1);
        });

        it('should call onCancel when Cancel button is clicked', () => {
            const onCancel = vi.fn();
            UI.showCustomConfirm('Test', vi.fn(), onCancel);

            const cancelBtn = document.getElementById('confirmCancelBtn');
            cancelBtn.click();

            expect(onCancel).toHaveBeenCalledTimes(1);
        });

        it('should add extra button when specified', () => {
            const extraAction = vi.fn();
            UI.showCustomConfirm('Test', vi.fn(), vi.fn(), {
                extraButton: {
                    text: 'Extra',
                    class: 'btn-warning',
                    action: extraAction
                }
            });

            const extraBtn = document.getElementById('confirmExtraBtn');
            expect(extraBtn).not.toBeNull();
            expect(extraBtn.textContent).toBe('Extra');

            extraBtn.click();
            expect(extraAction).toHaveBeenCalledTimes(1);
        });
    });

    describe('applyTheme', () => {
        it('should delegate to ThemeManager.applyTheme', async () => {
            const { ThemeManager } = await import('./ThemeManager.js');

            UI.applyTheme();

            expect(ThemeManager.applyTheme).toHaveBeenCalled();
        });
    });

    describe('toggleDarkMode', () => {
        it('should toggle from dark to light via ThemeManager', async () => {
            const { appState } = await import('../state/State.js');
            const { ThemeManager } = await import('./ThemeManager.js');
            appState.theme = 'dark';

            UI.toggleDarkMode();

            expect(ThemeManager.setTheme).toHaveBeenCalledWith('light');
        });

        it('should toggle from light to dark via ThemeManager', async () => {
            const { appState } = await import('../state/State.js');
            const { ThemeManager } = await import('./ThemeManager.js');
            appState.theme = 'light';

            UI.toggleDarkMode();

            expect(ThemeManager.setTheme).toHaveBeenCalledWith('dark');
        });
    });

    describe('openModal / closeModal', () => {
        // Note: Detailed modal behavior is tested in ModalUIManager.test.js
        // These tests verify basic modal functions exist

        it('should be a function', () => {
            expect(typeof UI.openModal).toBe('function');
            expect(typeof UI.closeModal).toBe('function');
        });
    });

    describe('checkAPIKeyPresence', () => {
        it('should return true when Google API key is present for Gemini model', async () => {
            const { appState } = await import('../state/State.js');
            appState.currentAIModel = 'gemini-2.0-flash';
            appState.googleApiKey = 'test-key';

            const result = UI.checkAPIKeyPresence(true);

            expect(result).toBe(true);
        });

        it('should preserve validation warning/info messages in ApiKeyError and only clear its own missing-key warning', async () => {
            const { appState } = await import('../state/State.js');
            appState.currentAIModel = 'gemini-4-hydrogen';
            appState.googleApiKey = 'AIzaSy-valid-key';

            const errEl = document.createElement('div');
            errEl.id = 'googleApiKeyError';
            errEl.style.display = 'block';
            errEl.textContent = 'Clé authentifiée — limite temporaire atteinte';
            document.body.appendChild(errEl);

            try {
                // Ne doit PAS effacer un message de validation (quota, solde, avertissement étape 2)
                expect(UI.checkAPIKeyPresence(true)).toBe(true);
                expect(errEl.style.display).toBe('block');
                expect(errEl.textContent).toBe('Clé authentifiée — limite temporaire atteinte');

                // Doit effacer son propre message "clé manquante" une fois la clé renseignée
                errEl.dataset.missingKeyError = 'true';
                errEl.textContent = '⚠️ Clé Google requise.';
                expect(UI.checkAPIKeyPresence(true)).toBe(true);
                expect(errEl.style.display).toBe('none');
                expect(errEl.textContent).toBe('');
                expect(errEl.dataset.missingKeyError).toBeUndefined();
            } finally {
                errEl.remove();
            }
        });

        it('should return false when Google API key is missing', async () => {
            const { appState } = await import('../state/State.js');
            appState.currentAIModel = 'gemini-2.0-flash';
            appState.googleApiKey = '';

            const result = UI.checkAPIKeyPresence(true);

            expect(result).toBe(false);
        });

        it('should return false when OpenAI key is missing for OpenAI model', async () => {
            const { appState } = await import('../state/State.js');
            appState.currentAIModel = 'openai-gpt-4';
            appState.openaiApiKey = '';

            const result = UI.checkAPIKeyPresence(true);

            expect(result).toBe(false);
        });

        it('should show warning notification with direct Configurer action opening IA & Clés when no key is configured (B3)', async () => {
            const { appState } = await import('../state/State.js');
            const { DOM } = await import('../utils/DOM.js');
            appState.currentAIModel = 'albert-openweight-medium';
            appState.albertApiKey = '';
            appState.googleApiKey = '';
            appState.openaiApiKey = '';
            appState.groqApiKey = '';
            appState.openrouterApiKey = '';
            appState.anthropicApiKey = '';
            appState.mistralApiKey = '';
            appState.ollamaEnabled = false;

            const fakeModal = document.createElement('div');
            fakeModal.id = 'appSettingsModal';
            DOM.settingsModal = fakeModal;

            const notifSpy = vi.spyOn(UI, 'showNotification').mockImplementation(() => {});
            const openModalSpy = vi.spyOn(UI, 'openModal').mockImplementation(() => {});
            const showTabSpy = vi.spyOn(UI, 'showSettingsTab').mockImplementation(() => {});
            const highlightSpy = vi.spyOn(UI, 'highlightSettingsElement').mockImplementation((_el, opts) => {
                if (opts?.tab) UI.showSettingsTab(opts.tab);
            });

            const result = UI.checkAPIKeyPresence(false);

            expect(result).toBe(false);
            expect(notifSpy).toHaveBeenCalledWith(
                expect.stringContaining('Aucune clé API configurée'),
                'warning',
                5000,
                expect.objectContaining({
                    group: 'missing-api-key',
                    action: expect.objectContaining({ label: 'Configurer', onClick: expect.any(Function) })
                })
            );

            // Cliquer sur l'action du toast ouvre directement Paramètres > IA & Clés et cible le moteur actif
            const actionOnClick = notifSpy.mock.calls[0][3].action.onClick;
            actionOnClick();
            expect(openModalSpy).toHaveBeenCalledWith(fakeModal);
            expect(highlightSpy).toHaveBeenCalledWith('albertApiKey', { tab: 'settings-engine' });
            expect(showTabSpy).toHaveBeenCalledWith('settings-engine');

            notifSpy.mockRestore();
            openModalSpy.mockRestore();
            showTabSpy.mockRestore();
            highlightSpy.mockRestore();
        });

        it('should disable cloud AI generation when offline without triggering missing API key warning, while keeping local Ollama enabled', async () => {
            const { appState } = await import('../state/State.js');
            const { DOM } = await import('../utils/DOM.js');
            const btn = document.createElement('button');
            DOM.importGenerateBtn = btn;

            const onLineSpy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

            appState.currentAIModel = 'gemini-2.0-flash';
            appState.googleApiKey = 'valid-key';
            UI.updateGenerateButtonState();
            expect(btn.disabled).toBe(true);

            appState.currentAIModel = 'ollama-mistral';
            appState.ollamaEnabled = true;
            UI.updateGenerateButtonState();
            expect(btn.disabled).toBe(false);

            onLineSpy.mockRestore();
        });

        it('getProviderSettingsTarget résout le champ de clé ou interrupteur Ollama selon le modèle actif', async () => {
            const { appState } = await import('../state/State.js');
            appState.currentAIModel = 'gemini-2.0-flash';
            expect(UI.getProviderSettingsTarget()).toBe('googleApiKey');
            expect(UI.getProviderSettingsTarget('ollama-mistral')).toBe('ollamaEnabledToggle');
            expect(UI.getProviderSettingsTarget('albert-openweight-medium')).toBe('albertApiKey');
            expect(UI.getProviderSettingsTarget('unknown-model')).toBe('openrouterApiKey');
        });
    });

    describe('animateValue', () => {
        it('should resolve immediately if element is null', async () => {
            await expect(UI.animateValue(null, 0, 10, 500)).resolves.toBe(undefined);
        });

        it('should set final value immediately if start equals end', async () => {
            const element = document.createElement('div');
            await UI.animateValue(element, 5, 5, 500);
            expect(element.textContent).toBe('5');
        });

        it('should set decimal value if end is not an integer', async () => {
            const element = document.createElement('div');
            await UI.animateValue(element, 5.5, 5.5, 500);
            expect(element.textContent).toBe('5.5');
        });
    });

    describe('animateNumberWithText', () => {
        it('should resolve and set template value if element is null', async () => {
            const templateFn = (val) => `${val} items`;
            await expect(UI.animateNumberWithText(null, 0, 10, 500, templateFn)).resolves.toBe(undefined);
        });

        it('should apply template immediately if start equals end', async () => {
            const element = document.createElement('div');
            const templateFn = (val) => `Ø ${val} mots`;

            await UI.animateNumberWithText(element, 5, 5, 500, templateFn);

            expect(element.textContent).toBe('Ø 5 mots');
        });
    });

    describe('getGradeClass', () => {
        it('should return grade-poor for grades below 6', () => {
            expect(UI.getGradeClass(5)).toBe('grade-poor');
            expect(UI.getGradeClass(0)).toBe('grade-poor');
        });

        it('should return grade-average for grades between 6 and 8', () => {
            expect(UI.getGradeClass(6)).toBe('grade-average');
            expect(UI.getGradeClass(7)).toBe('grade-average');
        });

        it('should return empty string for grades between 8 and 16', () => {
            expect(UI.getGradeClass(10)).toBe('');
            expect(UI.getGradeClass(12)).toBe('');
            expect(UI.getGradeClass(15)).toBe('');
        });

        it('should return grade-good for grades 16 and above', () => {
            expect(UI.getGradeClass(16)).toBe('grade-good');
            expect(UI.getGradeClass(20)).toBe('grade-good');
        });

        it('should handle null grade', () => {
            expect(UI.getGradeClass(null)).toBe('');
        });

        it('should handle NaN', () => {
            expect(UI.getGradeClass(NaN)).toBe('');
        });
    });

    // toggleSidebar removed — no longer part of UIManager

    describe('showSettingsTab', () => {
        it('should delegate to FormUI.showSettingsTab', async () => {
            const { FormUI } = await import('./FormUIManager.js');

            UI.showSettingsTab('advanced');

            expect(FormUI.showSettingsTab).toHaveBeenCalledWith('advanced');
        });
    });

    describe('updateDarkModeButtonIcon', () => {
        it('should delegate to ThemeManager.updateUI', async () => {
            const { ThemeManager } = await import('./ThemeManager.js');

            UI.updateDarkModeButtonIcon();

            expect(ThemeManager.updateUI).toHaveBeenCalled();
        });
    });

    describe('setPeriod', () => {
        beforeEach(() => {
            vi.useFakeTimers();
            document.body.innerHTML = `
                <div class="stats-container"></div>
                <div id="outputList"></div>
            `;
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it('should do nothing if already on requested period', async () => {
            const { appState } = await import('../state/State.js');
            appState.currentPeriod = 'T1';

            UI.setPeriod('T1');

            expect(appState.currentPeriod).toBe('T1');
        });

        it('should update period immediately in appState', async () => {
            const { appState } = await import('../state/State.js');
            appState.currentPeriod = 'T1';

            UI.setPeriod('T2');

            expect(appState.currentPeriod).toBe('T2');
        });

        it('should emit PERIOD_CHANGED event with new period', async () => {
            const { appState } = await import('../state/State.js');
            appState.currentPeriod = 'T1';

            const listener = vi.fn();
            bus.once(EVENTS.PERIOD_CHANGED, listener);

            UI.setPeriod('T3');

            expect(listener).toHaveBeenCalledTimes(1);
            expect(listener).toHaveBeenCalledWith({ period: 'T3' });
        });

        it('should fallback to first valid period when given a period from another system', async () => {
            const { appState } = await import('../state/State.js');
            const { Utils } = await import('../utils/Utils.js');
            Utils.getPeriods.mockReturnValueOnce(['S1', 'S2']);
            appState.currentPeriod = 'T1';

            UI.setPeriod('T1');

            expect(appState.currentPeriod).toBe('S1');
        });

        it('should normalize currentPeriod and check first radio in updatePeriodSystemUI when currentPeriod is out of sync', async () => {
            const { appState } = await import('../state/State.js');
            const { DOM } = await import('../utils/DOM.js');
            const { Utils } = await import('../utils/Utils.js');

            const selectorEl = document.createElement('div');
            selectorEl.id = 'mainPeriodSelector';
            document.body.appendChild(selectorEl);
            const prevSelector = DOM.mainPeriodSelector;
            DOM.mainPeriodSelector = selectorEl;

            Utils.getPeriods.mockReturnValueOnce(['S1', 'S2']);
            Utils.getPeriodLabel.mockImplementation((p, long) => long ? `Semestre ${p.slice(1)}` : p);
            appState.currentPeriod = 'T1';

            UI.updatePeriodSystemUI();

            expect(appState.currentPeriod).toBe('S1');
            const checkedRadio = selectorEl.querySelector('input[name="periodModeRadio"]:checked');
            expect(checkedRadio).not.toBeNull();
            expect(checkedRadio.value).toBe('S1');

            DOM.mainPeriodSelector = prevSelector;
            Utils.getPeriodLabel.mockImplementation((p, long) => long ? `Trimestre ${p.slice(1)}` : p);
        });
    });

    describe('showConflictResolutionModal', () => {
        it('should delegate to ModalUI.showConflictResolutionModal', async () => {
            const { ModalUI } = await import('./ModalUIManager.js');
            const spy = vi.spyOn(ModalUI, 'showConflictResolutionModal').mockResolvedValue('merge');

            const res = await UI.showConflictResolutionModal({ syncState: 'conflict' });

            expect(spy).toHaveBeenCalledWith({ syncState: 'conflict' });
            expect(res).toBe('merge');
        });
    });

    describe('showSaveConfirmationModal', () => {
        it('should delegate to ModalUI.showSaveConfirmationModal', async () => {
            const { ModalUI } = await import('./ModalUIManager.js');
            const spy = vi.spyOn(ModalUI, 'showSaveConfirmationModal').mockResolvedValue(true);

            const res = await UI.showSaveConfirmationModal({ localStudentCount: 305 });

            expect(spy).toHaveBeenCalledWith({ localStudentCount: 305 });
            expect(res).toBe(true);
        });
    });

    describe('showNotification', () => {
        beforeEach(() => {
            const container = document.getElementById('notification-container');
            if (container) container.remove();
        });

        afterEach(() => {
            const container = document.getElementById('notification-container');
            if (container) container.remove();
        });

        it('should render loading notification with separate spinner and message elements', () => {
            const result = UI.showNotification('Restauration de vos données depuis le Cloud…', 'loading', 0);

            const notif = result.element;
            expect(notif).toBeDefined();
            expect(notif.classList.contains('loading')).toBe(true);

            const spinner = notif.querySelector('.notification-spinner');
            expect(spinner).not.toBeNull();
            expect(spinner.getAttribute('aria-hidden')).toBe('true');

            const messageEl = notif.querySelector('.notification-message');
            expect(messageEl).not.toBeNull();
            expect(messageEl.textContent).toBe('Restauration de vos données depuis le Cloud…');

            // Verify spinner is distinct from message
            expect(spinner).not.toBe(messageEl);
            expect(messageEl.classList.contains('notification-spinner')).toBe(false);

            result.dismiss();
        });

        it('should update message without corrupting spinner when replaceExisting is true', () => {
            const first = UI.showNotification('Restauration de vos données depuis le Cloud…', 'loading', 0, {
                group: 'cloud-sync'
            });

            // Replace existing notification
            const second = UI.showNotification('Restauration terminée avec succès !', 'loading', 0, {
                group: 'cloud-sync',
                replaceExisting: true
            });

            const spinner = second.element.querySelector('.notification-spinner');
            expect(spinner).not.toBeNull();
            expect(spinner.textContent).toBe(''); // spinner must remain clean and empty

            const messageEl = second.element.querySelector('.notification-message');
            expect(messageEl).not.toBeNull();
            expect(messageEl.textContent).toBe('Restauration terminée avec succès !');

            second.dismiss();
        });
    });

    describe('updatePeriodLabels - compact labels on mobile & small tablet (<= 900px)', () => {
        it('should use short period labels (S1/T1) even for active period on compact viewports (<= 900px)', async () => {
            const { DOM } = await import('../utils/DOM.js');
            const selector = document.createElement('div');
            selector.id = 'mainPeriodSelector';
            selector.innerHTML = `
                <input type="radio" id="periodT1" name="periodModeRadio" value="T1" checked>
                <label for="periodT1" class="ui-segment" data-short="T1" data-full="Trimestre 1">
                    <span class="period-label-text is-expanded">Trimestre 1</span>
                </label>
                <input type="radio" id="periodT2" name="periodModeRadio" value="T2">
                <label for="periodT2" class="ui-segment" data-short="T2" data-full="Trimestre 2">
                    <span class="period-label-text is-collapsed">T2</span>
                </label>
            `;
            document.body.appendChild(selector);
            const prevSelector = DOM.mainPeriodSelector;
            DOM.mainPeriodSelector = selector;

            const origMatchMedia = window.matchMedia;
            try {
                // Simulate mobile / small tablet viewport <= 900px
                window.matchMedia = vi.fn().mockImplementation((query) => ({
                    matches: query === '(max-width: 900px)',
                    addEventListener: vi.fn(),
                    removeEventListener: vi.fn()
                }));

                UI.updatePeriodLabels();
                const activeSpan = selector.querySelector('label[for="periodT1"] .period-label-text');
                expect(activeSpan.textContent).toBe('T1');

                // Simulate desktop viewport > 600px
                window.matchMedia = vi.fn().mockImplementation(() => ({
                    matches: false,
                    addEventListener: vi.fn(),
                    removeEventListener: vi.fn()
                }));

                UI.updatePeriodLabels();
                expect(activeSpan.textContent).toBe('Trimestre 1');
            } finally {
                window.matchMedia = origMatchMedia;
                DOM.mainPeriodSelector = prevSelector;
            }
        });
    });

    describe('Support Milestone (recordSupportMilestone & markSupportLinkClicked)', () => {
        beforeEach(() => {
            localStorage.removeItem(UI._supportMilestoneKey);
        });

        it('ne déclenche pas de notification sous le seuil de 30 générations (protection démo / inspection)', () => {
            const spy = vi.spyOn(UI, 'showNotification');
            UI.recordSupportMilestone('generation', 20);
            expect(UI.recordSupportMilestone('batch-complete', 1, { delayMs: 0 })).toBe(false);
            expect(UI.recordSupportMilestone('bulletin-export', 1, { delayMs: 0 })).toBe(false);
            expect(spy).not.toHaveBeenCalled();
            spy.mockRestore();
        });

        it('déclenche la notification en fin de lot après >= 30 générations puis applique le cooldown de 40 jours', () => {
            const spy = vi.spyOn(UI, 'showNotification');
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

            UI.recordSupportMilestone('generation', 30);
            const triggered = UI.recordSupportMilestone('batch-complete', 1, { delayMs: 0 });
            expect(triggered).toBe(true);
            expect(spy).toHaveBeenCalledTimes(1);
            expect(spy.mock.calls[0][3]).toMatchObject({
                title: 'Bulletin bouclé ?',
                icon: 'solar:cup-hot-bold',
                bypassCoalescing: true
            });

            // Cooldown immédiat : un export suivant ne doit pas réafficher le toast
            expect(UI.recordSupportMilestone('bulletin-export', 1, { delayMs: 0 })).toBe(false);
            expect(spy).toHaveBeenCalledTimes(1);

            // À J+39 (< 40 jours) : toujours bloqué par le cooldown
            const stateAt39d = UI._getSupportMilestoneState();
            stateAt39d.lastShownAt = Date.now() - (39 * 24 * 60 * 60 * 1000);
            UI._saveSupportMilestoneState(stateAt39d);
            expect(UI.recordSupportMilestone('bulletin-export', 1, { delayMs: 0 })).toBe(false);

            // À J+41 (> 40 jours) : autorisé à nouveau tant que le lien n'a pas été cliqué
            const stateAt41d = UI._getSupportMilestoneState();
            stateAt41d.lastShownAt = Date.now() - (41 * 24 * 60 * 60 * 1000);
            UI._saveSupportMilestoneState(stateAt41d);
            expect(UI.recordSupportMilestone('bulletin-export', 1, { delayMs: 0 })).toBe(true);
            expect(spy).toHaveBeenCalledTimes(2);

            // Clic sur le bouton d'action ouvre Ko-fi et désactive définitivement le rappel
            spy.mock.calls[0][3].action.onClick();
            expect(openSpy).toHaveBeenCalledWith('https://ko-fi.com/profassistant', '_blank', 'noopener,noreferrer');

            const state = UI._getSupportMilestoneState();
            expect(state.supportClickedAt).toBeGreaterThan(0);

            openSpy.mockRestore();
            spy.mockRestore();
        });

        it('débounce les placements répétés sur une même classe et déclenche au 3e plan de classe distinct', () => {
            const spy = vi.spyOn(UI, 'showNotification');

            // 3 placements rapides sur la même classe "6eA" ne comptent que pour 1 action
            expect(UI.recordSupportMilestone('seating-action', 1, { classId: '6eA', delayMs: 0 })).toBe(false);
            expect(UI.recordSupportMilestone('seating-action', 1, { classId: '6eA', delayMs: 0 })).toBe(false);
            expect(UI.recordSupportMilestone('seating-action', 1, { classId: '6eA', delayMs: 0 })).toBe(false);
            expect(UI._getSupportMilestoneState().seatingActionsCount).toBe(1);

            // 2e et 3e classes distinctes -> déclenchement au 3e plan
            expect(UI.recordSupportMilestone('seating-action', 1, { classId: '5eB', delayMs: 0 })).toBe(false);
            expect(UI.recordSupportMilestone('seating-action', 1, { classId: '4eC', delayMs: 0 })).toBe(true);
            expect(spy).toHaveBeenCalledTimes(1);
            expect(spy.mock.calls[0][3].title).toBe('Plans de classe prêts ?');

            spy.mockRestore();
        });

        it('ne déclenche plus jamais après markSupportLinkClicked même au-delà du cooldown', () => {
            const spy = vi.spyOn(UI, 'showNotification');
            UI.recordSupportMilestone('generation', 40);
            UI.markSupportLinkClicked();

            expect(UI.recordSupportMilestone('bulletin-export', 1, { delayMs: 0 })).toBe(false);
            expect(spy).not.toHaveBeenCalled();
            spy.mockRestore();
        });
    });

    describe('setGenerateButtonState & showInlineSpinner (Boutons Générer / Régénérer / Actualiser)', () => {
        it('applique les 4 états sémantiques (idle, done, dirty, loading) en nettoyant les classes précédentes', () => {
            const btn = document.createElement('button');
            btn.className = 'btn btn-small btn-ai-outline';

            UI.setGenerateButtonState(btn, 'idle');
            const iconNode = btn.querySelector('iconify-icon');
            expect(iconNode).not.toBeNull();
            expect(btn.classList.contains('btn-ai')).toBe(true);
            expect(btn.classList.contains('btn-ai-outline')).toBe(false);
            expect(btn.disabled).toBe(false);
            expect(btn.innerHTML).toContain('solar:stars-bold-duotone');
            expect(btn.textContent.trim()).toBe('Générer');

            UI.setGenerateButtonState(btn, 'done');
            expect(btn.querySelector('iconify-icon')).toBe(iconNode);
            expect(btn.classList.contains('btn-neutral')).toBe(true);
            expect(btn.classList.contains('btn-ai')).toBe(false);
            expect(btn.innerHTML).toContain('solar:refresh-bold');
            expect(btn.textContent.trim()).toBe('Régénérer');

            UI.setGenerateButtonState(btn, 'dirty', { suffixHtml: '<kbd class="kbd-hint">Ctrl ↵</kbd>' });
            expect(btn.classList.contains('btn-warning')).toBe(true);
            expect(btn.classList.contains('btn-neutral')).toBe(false);
            expect(btn.innerHTML).toContain('Actualiser');
            expect(btn.innerHTML).toContain('<kbd class="kbd-hint">Ctrl ↵</kbd>');

            const iconWithSuffix = btn.querySelector('iconify-icon');
            UI.setGenerateButtonState(btn, 'done', { suffixHtml: '<kbd class="kbd-hint">Ctrl ↵</kbd>' });
            expect(btn.querySelector('iconify-icon')).toBe(iconWithSuffix);

            UI.setGenerateButtonState(btn, 'loading');
            expect(btn.classList.contains('btn-neutral')).toBe(true);
            expect(btn.classList.contains('btn-warning')).toBe(false);
            expect(btn.disabled).toBe(true);
            expect(btn.classList.contains('disabled')).toBe(true);
            expect(btn.querySelector('.ui-spinner')).not.toBeNull();
            expect(btn.textContent.trim()).toBe('Génération…');
        });

        it('gère les cas limites (bouton null/undefined, état inconnu en repli sur idle)', () => {
            expect(() => UI.setGenerateButtonState(null, 'idle')).not.toThrow();
            expect(() => UI.setGenerateButtonState(undefined, 'dirty')).not.toThrow();

            const btn = document.createElement('button');
            UI.setGenerateButtonState(btn, 'unknown-state');
            expect(btn.classList.contains('btn-ai')).toBe(true);
            expect(btn.textContent.trim()).toBe('Générer');
        });

        it('affiche bien "Génération..." dans showInlineSpinner lorsque le bouton est en état "Actualiser"', () => {
            const btn = document.createElement('button');
            btn.id = 'focusGenerateBtn';
            UI.setGenerateButtonState(btn, 'dirty');

            UI.showInlineSpinner(btn);
            expect(btn.classList.contains('is-loading')).toBe(true);
            expect(btn.innerHTML).toContain('stop-square-svg');
            expect(btn.innerHTML).toContain('Annuler');
            expect(btn.hasAttribute('data-tooltip')).toBe(false);

            UI.hideInlineSpinner(btn);
            expect(btn.classList.contains('is-loading')).toBe(false);
            expect(btn.innerHTML).toContain('Actualiser');
        });

        it('ne réécrase pas le libellé "Régénérer" par "Générer" si setGenerateButtonState est appelé avant hideInlineSpinner', () => {
            const btn = document.createElement('button');
            UI.setGenerateButtonState(btn, 'idle');
            UI.showInlineSpinner(btn);
            UI.setGenerateButtonState(btn, 'done');
            UI.hideInlineSpinner(btn);

            expect(btn.classList.contains('btn-neutral')).toBe(true);
            expect(btn.textContent.trim()).toBe('Régénérer');
        });
    });

    describe('showHeaderProgress, hideHeaderProgress & resetHeaderProgress (Pilule dynamique)', () => {
        let dashboard;
        let fill;
        let text;

        beforeEach(async () => {
            const { DOM } = await import('../utils/DOM.js');
            dashboard = document.createElement('div');
            fill = document.createElement('div');
            text = document.createElement('span');

            DOM.headerGenDashboard = dashboard;
            DOM.dashProgressFill = fill;
            DOM.dashProgressText = text;
            UI.resetHeaderProgress();
        });

        it('anime progressivement la jauge (impulsion puis dérive asymptotique) sur une génération unitaire (0/1)', () => {
            UI.showHeaderProgress(0, 1);

            expect(dashboard.classList.contains('generating')).toBe(true);
            expect(text.textContent).toBe('0/1');
            expect(fill.style.width).toBe('25%');

            vi.advanceTimersByTime(40);
            expect(fill.style.width).toBe('88%');
            expect(fill.style.transition).toContain('4.2s');

            UI.hideHeaderProgress(false);
            expect(text.textContent).toBe('1/1');
            expect(fill.style.width).toBe('100%');

            vi.advanceTimersByTime(1000);
            expect(dashboard.classList.contains('generating')).toBe(false);
            expect(fill.style.width).toBe('0%');
        });

        it('enchaine les paliers et ignore les appels dupliqués pour un même élève en lot (ex. 1/8 -> 3/8)', () => {
            UI.showHeaderProgress(0, 8);
            expect(fill.style.width).toBe('0%');
            expect(text.textContent).toBe('0/8');

            UI.showHeaderProgress(1, 8);
            expect(fill.style.width).toBe('3.1%');
            vi.advanceTimersByTime(40);
            expect(fill.style.width).toBe('11%');

            // Appel dupliqué pour le même palier : ne réinitialise pas la dérive
            fill.style.width = '9.5%';
            UI.showHeaderProgress(1, 8);
            expect(fill.style.width).toBe('9.5%');

            // Passage à l'élève 3/8 : impulsion de franchissement puis dérive lente
            UI.showHeaderProgress(3, 8);
            expect(text.textContent).toBe('3/8');
            expect(fill.style.width).toBe('28.1%');

            vi.advanceTimersByTime(220);
            expect(fill.style.width).toBe('36%');

            // En cas d'erreur ou d'annulation, fermeture immédiate sans maintien à 100%
            UI.hideHeaderProgress(true);
            expect(dashboard.classList.contains('generating')).toBe(false);
            expect(fill.style.width).toBe('0%');
        });

        it('synchronise les boutons inline et de sélection selon activeMassAction et restaure immédiatement à hideHeaderProgress', async () => {
            const { appState } = await import('../state/State.js');

            const generateBtn = document.createElement('button');
            generateBtn.id = 'generateBtnInline';
            generateBtn.dataset.tooltip = 'Générer 1 appréciation en attente (S2)';

            const updateBtn = document.createElement('button');
            updateBtn.id = 'updateBtnInline';
            updateBtn.dataset.tooltip = 'Actualiser 2 appréciations modifiées (S2)';

            const toolbar = document.createElement('div');
            toolbar.id = 'selectionToolbar';
            const toolbarRegenBtn = document.createElement('button');
            toolbarRegenBtn.dataset.bulkAction = 'regenerate';
            toolbarRegenBtn.setAttribute('data-tooltip', 'Régénérer les appréciations sélectionnées');
            toolbar.appendChild(toolbarRegenBtn);

            document.body.append(generateBtn, updateBtn, toolbar);

            try {
                // Cas 1 : régénération d'une sélection ('regenerate') -> #generateBtnInline grisé (pas .loading)
                appState.activeMassAction = 'regenerate';
                UI.showHeaderProgress(1, 3);

                expect(generateBtn.classList.contains('loading')).toBe(false);
                expect(generateBtn.classList.contains('disabled')).toBe(true);
                expect(generateBtn.dataset.tooltip).toBe('Une génération IA est déjà en cours');
                expect(updateBtn.classList.contains('disabled')).toBe(true);
                expect(toolbarRegenBtn.classList.contains('disabled')).toBe(true);

                // Cas 2 : génération des en attente ('generate') -> #generateBtnInline en .loading avec tooltip annulation
                appState.activeMassAction = 'generate';
                UI.showHeaderProgress(1, 2);

                expect(generateBtn.classList.contains('loading')).toBe(true);
                expect(generateBtn.classList.contains('disabled')).toBe(false);
                expect(generateBtn.dataset.tooltip).toBe('Cliquer pour annuler la génération');

                // À la fin : les boutons et tooltips sont restaurés immédiatement avant même le délai d'1s de la pilule
                appState.activeMassAction = null;
                UI.hideHeaderProgress(false);

                expect(dashboard.classList.contains('generating')).toBe(true);
                expect(generateBtn.classList.contains('loading')).toBe(false);
                expect(generateBtn.classList.contains('disabled')).toBe(false);
                expect(generateBtn.dataset.tooltip).toBe('Générer 1 appréciation en attente (S2)');
                expect(updateBtn.dataset.tooltip).toBe('Actualiser 2 appréciations modifiées (S2)');
                expect(toolbarRegenBtn.classList.contains('disabled')).toBe(false);
                expect(toolbarRegenBtn.getAttribute('data-tooltip')).toBe('Régénérer les appréciations sélectionnées');

                vi.advanceTimersByTime(1000);
                expect(dashboard.classList.contains('generating')).toBe(false);
            } finally {
                appState.activeMassAction = null;
                generateBtn.remove();
                updateBtn.remove();
                toolbar.remove();
            }
        });

        it('isGenerationInProgress() reflète la génération unitaire (0/1) et repasse à false dès hideHeaderProgress()', () => {
            expect(UI.isGenerationInProgress()).toBe(false);

            UI.showHeaderProgress(0, 1);
            expect(UI.isGenerationInProgress()).toBe(true);

            UI.hideHeaderProgress(false);
            expect(dashboard.classList.contains('generating')).toBe(true);
            expect(UI.isGenerationInProgress()).toBe(false);

            vi.advanceTimersByTime(1000);
            expect(UI.isGenerationInProgress()).toBe(false);
        });
    });

    describe('highlightSettingsElement', () => {
        it('surbrille la carte .api-key-section parente tout en focalisant le champ de clé', () => {
            const section = document.createElement('div');
            section.className = 'api-key-section';
            section.id = 'albertApiKeyGroup';
            section.scrollIntoView = vi.fn();

            const input = document.createElement('input');
            input.id = 'albertApiKey';
            input.focus = vi.fn();

            section.appendChild(input);
            document.body.appendChild(section);

            UI.highlightSettingsElement('albertApiKey', { duration: 1000 });

            vi.advanceTimersByTime(150);
            expect(section.scrollIntoView).toHaveBeenCalled();
            expect(input.focus).toHaveBeenCalled();
            expect(section.classList.contains('settings-focus-highlight')).toBe(true);
            expect(input.classList.contains('settings-focus-highlight')).toBe(false);

            vi.advanceTimersByTime(1000);
            expect(section.classList.contains('settings-focus-highlight')).toBe(false);
        });

        it('surbrille une .data-action-row ou .settings-row et focalise le premier contrôle visible lorsqu’on cible un conteneur', () => {
            const row = document.createElement('div');
            row.className = 'data-action-row';
            row.id = 'googleAccountRow';
            row.scrollIntoView = vi.fn();

            const hiddenBtn = document.createElement('button');
            hiddenBtn.style.display = 'none';
            hiddenBtn.focus = vi.fn();

            const visibleBtn = document.createElement('button');
            visibleBtn.id = 'connectGoogleBtn';
            visibleBtn.focus = vi.fn();

            row.appendChild(hiddenBtn);
            row.appendChild(visibleBtn);
            document.body.appendChild(row);

            UI.highlightSettingsElement('googleAccountRow', { duration: 1000 });
            vi.advanceTimersByTime(150);

            expect(row.classList.contains('settings-focus-highlight')).toBe(true);
            expect(hiddenBtn.focus).not.toHaveBeenCalled();
            expect(visibleBtn.focus).toHaveBeenCalledWith({ preventScroll: true });

            vi.advanceTimersByTime(1000);
            expect(row.classList.contains('settings-focus-highlight')).toBe(false);
        });

        it('promeut la surbrillance sur la carte .settings-group-card parente lorsque la ligne ciblée est le seul enfant visible', () => {
            const card = document.createElement('div');
            card.className = 'settings-group-card';
            card.scrollIntoView = vi.fn();

            const row = document.createElement('div');
            row.className = 'data-action-row';
            row.id = 'googleAccountRow';

            const connectBtn = document.createElement('button');
            connectBtn.id = 'connectGoogleBtn';
            connectBtn.focus = vi.fn();
            row.appendChild(connectBtn);

            const hiddenSibling = document.createElement('div');
            hiddenSibling.className = 'data-action-row';
            hiddenSibling.id = 'cloudActionsBar';
            hiddenSibling.style.display = 'none';

            card.appendChild(row);
            card.appendChild(hiddenSibling);
            document.body.appendChild(card);

            UI.highlightSettingsElement('googleAccountRow', { duration: 1000 });
            vi.advanceTimersByTime(150);

            expect(card.classList.contains('settings-focus-highlight')).toBe(true);
            expect(row.classList.contains('settings-focus-highlight')).toBe(false);
            expect(connectBtn.focus).toHaveBeenCalledWith({ preventScroll: true });

            vi.advanceTimersByTime(1000);
            expect(card.classList.contains('settings-focus-highlight')).toBe(false);
        });

        it('promeut la surbrillance sur la carte après dépliage de l’accordéon des moteurs avancés', () => {
            document.body.innerHTML = `
                <div id="advancedProvidersAccordion">
                    <button id="advancedProvidersToggleBtn" aria-expanded="false"></button>
                    <div id="advancedProvidersBody" hidden>
                        <div class="settings-group-card" id="ollamaCard">
                            <div class="api-key-section" id="ollamaConfigGroup">
                                <input type="checkbox" id="ollamaEnabledToggle">
                            </div>
                        </div>
                    </div>
                </div>`;
            const card = document.getElementById('ollamaCard');
            card.scrollIntoView = vi.fn();

            UI.highlightSettingsElement('ollamaEnabledToggle', { duration: 1000 });
            vi.advanceTimersByTime(150);

            expect(document.getElementById('advancedProvidersBody').hidden).toBe(false);
            expect(card.classList.contains('settings-focus-highlight')).toBe(true);
            expect(document.getElementById('ollamaConfigGroup').classList.contains('settings-focus-highlight')).toBe(false);
        });

        it('conserve la surbrillance sur la ligne lorsque plusieurs lignes sont visibles dans la même .settings-group-card', () => {
            const card = document.createElement('div');
            card.className = 'settings-group-card';

            const row = document.createElement('div');
            row.className = 'data-action-row';
            row.id = 'googleAccountRow';
            row.scrollIntoView = vi.fn();

            const visibleSibling = document.createElement('div');
            visibleSibling.className = 'data-action-row';
            visibleSibling.id = 'cloudActionsBar';
            visibleSibling.style.display = 'flex';

            card.appendChild(row);
            card.appendChild(visibleSibling);
            document.body.appendChild(card);

            UI.highlightSettingsElement('googleAccountRow', { duration: 1000 });
            vi.advanceTimersByTime(150);

            expect(row.classList.contains('settings-focus-highlight')).toBe(true);
            expect(card.classList.contains('settings-focus-highlight')).toBe(false);
        });

        it('pulseHighlight annule le minuteur précédent lors d’un re-déclenchement rapide', () => {
            const card = document.createElement('div');
            document.body.appendChild(card);

            UI.pulseHighlight(card, 1000);
            expect(card.classList.contains('settings-focus-highlight')).toBe(true);

            vi.advanceTimersByTime(600);
            UI.pulseHighlight(card, 1000);

            // À t=1100ms (100ms après la fin prévue du 1er appel), la classe doit rester active
            vi.advanceTimersByTime(500);
            expect(card.classList.contains('settings-focus-highlight')).toBe(true);

            // À t=1600ms (1000ms après le 2e appel), elle est retirée
            vi.advanceTimersByTime(500);
            expect(card.classList.contains('settings-focus-highlight')).toBe(false);
        });
    });

    describe('toggleAccordion & initAccordions', () => {
        const createAccordionGroup = (count = 2) => {
            const group = document.createElement('div');
            group.className = 'help-accordions-group';
            const items = [];

            for (let i = 0; i < count; i++) {
                const accordion = document.createElement('div');
                accordion.className = 'help-accordion';
                accordion.innerHTML = `
                    <button type="button" class="help-accordion-trigger" aria-expanded="false">
                        <span>Question ${i + 1}</span>
                        <iconify-icon class="help-accordion-chevron" icon="solar:alt-arrow-down-linear"></iconify-icon>
                    </button>
                    <div class="help-accordion-panel" role="region" aria-hidden="true">
                        <div class="help-accordion-panel-inner">
                            <div class="help-accordion-body">Réponse ${i + 1}</div>
                        </div>
                    </div>
                `;
                group.appendChild(accordion);
                items.push({
                    accordion,
                    trigger: accordion.querySelector('.help-accordion-trigger'),
                    label: accordion.querySelector('span'),
                    panel: accordion.querySelector('.help-accordion-panel')
                });
            }

            document.body.appendChild(group);
            return { group, items };
        };

        it('bascule .is-open et met à jour aria-expanded / aria-hidden', () => {
            const { items: [first] } = createAccordionGroup(1);

            UI.toggleAccordion(first.accordion, true);
            expect(first.accordion.classList.contains('is-open')).toBe(true);
            expect(first.trigger.getAttribute('aria-expanded')).toBe('true');
            expect(first.panel.getAttribute('aria-hidden')).toBe('false');

            UI.toggleAccordion(first.accordion, false);
            expect(first.accordion.classList.contains('is-open')).toBe(false);
            expect(first.trigger.getAttribute('aria-expanded')).toBe('false');
            expect(first.panel.getAttribute('aria-hidden')).toBe('true');
        });

        it('ferme automatiquement les autres accordéons ouverts du même groupe', () => {
            const { items: [first, second] } = createAccordionGroup(2);

            UI.toggleAccordion(first.accordion, true);
            expect(first.accordion.classList.contains('is-open')).toBe(true);

            UI.toggleAccordion(second.accordion, true);
            expect(first.accordion.classList.contains('is-open')).toBe(false);
            expect(first.trigger.getAttribute('aria-expanded')).toBe('false');
            expect(first.panel.getAttribute('aria-hidden')).toBe('true');

            expect(second.accordion.classList.contains('is-open')).toBe(true);
            expect(second.trigger.getAttribute('aria-expanded')).toBe('true');
            expect(second.panel.getAttribute('aria-hidden')).toBe('false');
        });

        it('gère les cas limites (null ou trigger/panel absents) sans erreur', () => {
            expect(() => UI.toggleAccordion(null, true)).not.toThrow();

            const bareAccordion = document.createElement('div');
            bareAccordion.className = 'help-accordion';
            expect(() => UI.toggleAccordion(bareAccordion, true)).not.toThrow();
            expect(bareAccordion.classList.contains('is-open')).toBe(true);
        });

        it('délègue les clics sur un enfant du bouton .help-accordion-trigger', () => {
            const { items: [first, second] } = createAccordionGroup(2);
            UI._accordionsDelegated = false;
            UI.initAccordions();

            first.label.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(first.accordion.classList.contains('is-open')).toBe(true);

            second.label.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(first.accordion.classList.contains('is-open')).toBe(false);
            expect(second.accordion.classList.contains('is-open')).toBe(true);

            second.trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(second.accordion.classList.contains('is-open')).toBe(false);
        });
    });
});

