import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { appState, userSettings } from '../state/State.js';
import { UI } from './UIManager.js';
import { FocusPanelHeader } from './FocusPanelHeader.js';

describe('FocusPanelHeader — Layout Offset Sync & Identity Rendering', () => {
    let originalInnerWidth;

    beforeEach(() => {
        originalInnerWidth = window.innerWidth;
        Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true });

        appState.currentPeriod = 'S2';
        appState.currentClassId = 'class-group';
        userSettings.academic = {
            ...(userSettings.academic || {}),
            currentClassId: 'class-group',
            classes: [
                { id: 'class-group', name: 'Groupe Maths' }
            ]
        };

        document.body.innerHTML = `
            <div id="focusPanel" class="focus-panel">
                <div class="focus-header" style="margin-top: 8px;">
                    <div class="focus-header-toolbar"></div>
                    <div class="focus-header-identity">
                        <div class="focus-header-left">
                            <div id="focusAvatarContainer"></div>
                        </div>
                        <div id="focusHeaderContent" class="focus-header-content">
                            <div class="focus-header-read">
                                <div class="focus-name-row">
                                    <h2 id="focusStudentName" class="focus-student-name" role="button" tabindex="0"></h2>
                                    <button type="button" id="focusCopyNameBtn" class="focus-name-copy-btn"
                                        aria-label="Copier le prénom et le nom"
                                        data-tooltip="Copier le prénom et le nom">
                                        <iconify-icon icon="solar:copy-linear" aria-hidden="true"></iconify-icon>
                                    </button>
                                </div>
                                <div id="focusStatusBadges" class="focus-status-badges"></div>
                            </div>
                            <div class="focus-header-edit"></div>
                        </div>
                    </div>
                </div>
                <div class="focus-pages-container">
                    <div class="focus-main-page">
                        <div class="focus-content"></div>
                    </div>
                </div>
            </div>
        `;
    });

        afterEach(() => {
        FocusPanelHeader.resetNameCopyFeedback();
        Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true, writable: true });
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    describe('syncHeaderOffset()', () => {
        it('sets --focus-header-offset from header height, top margin and desktop gap', () => {
            const panel = document.getElementById('focusPanel');
            const header = panel.querySelector('.focus-header');
            Object.defineProperty(header, 'offsetHeight', { value: 138, configurable: true });

            expect(FocusPanelHeader.syncHeaderOffset()).toBe(true);

            // 138 (height) + 8 (margin-top) + 14 (desktop gap) = 160px
            expect(panel.style.getPropertyValue('--focus-header-offset')).toBe('160px');

            // Unchanged on subsequent call with identical offset
            expect(FocusPanelHeader.syncHeaderOffset()).toBe(false);
        });

        it('uses the compact 12px mobile gap when viewport width <= 600px', () => {
            Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true, writable: true });
            const panel = document.getElementById('focusPanel');
            const header = panel.querySelector('.focus-header');
            Object.defineProperty(header, 'offsetHeight', { value: 114, configurable: true });

            expect(FocusPanelHeader.syncHeaderOffset()).toBe(true);

            // 114 + 8 + 12 = 134px
            expect(panel.style.getPropertyValue('--focus-header-offset')).toBe('134px');
        });

        it('does not overwrite --focus-header-offset while header is scrolled or editing', () => {
            const panel = document.getElementById('focusPanel');
            const header = panel.querySelector('.focus-header');
            panel.style.setProperty('--focus-header-offset', '154px');
            Object.defineProperty(header, 'offsetHeight', { value: 52, configurable: true });

            header.classList.add('scrolled');
            expect(FocusPanelHeader.syncHeaderOffset()).toBe(false);
            expect(panel.style.getPropertyValue('--focus-header-offset')).toBe('154px');

            header.classList.remove('scrolled');
            header.classList.add('editing');
            expect(FocusPanelHeader.syncHeaderOffset()).toBe(false);
            expect(panel.style.getPropertyValue('--focus-header-offset')).toBe('154px');
        });

        it('safely preserves CSS fallback when DOM is missing or header height is 0', () => {
            const panel = document.getElementById('focusPanel');
            const header = panel.querySelector('.focus-header');
            Object.defineProperty(header, 'offsetHeight', { value: 0, configurable: true });

            expect(FocusPanelHeader.syncHeaderOffset()).toBe(false);
            expect(panel.style.getPropertyValue('--focus-header-offset')).toBe('');

            document.body.innerHTML = '';
            expect(() => FocusPanelHeader.syncHeaderOffset()).not.toThrow();
            expect(FocusPanelHeader.syncHeaderOffset()).toBe(false);
        });
    });

    describe('syncScrollState() & _exitEditModeUI() scroll preservation', () => {
        it('applies hysteresis thresholds (enter >= 16, stay until <= 4) and syncs offset on exit', () => {
            const panel = document.getElementById('focusPanel');
            const header = panel.querySelector('.focus-header');
            const content = panel.querySelector('.focus-content');
            Object.defineProperty(header, 'offsetHeight', { value: 110, configurable: true });

            content.scrollTop = 12;
            FocusPanelHeader.syncScrollState(content);
            expect(header.classList.contains('scrolled')).toBe(false);

            content.scrollTop = 16;
            FocusPanelHeader.syncScrollState(content);
            expect(header.classList.contains('scrolled')).toBe(true);

            // Hysteresis band: remains scrolled between 5 and 15
            content.scrollTop = 10;
            FocusPanelHeader.syncScrollState(content);
            expect(header.classList.contains('scrolled')).toBe(true);

            // Exit band: removes .scrolled and resyncs resting offset
            content.scrollTop = 4;
            FocusPanelHeader.syncScrollState(content);
            expect(header.classList.contains('scrolled')).toBe(false);
            expect(panel.style.getPropertyValue('--focus-header-offset')).toBe('132px');
        });

        it('keeps .scrolled disabled while header is in editing mode and handles missing DOM safely', () => {
            const panel = document.getElementById('focusPanel');
            const header = panel.querySelector('.focus-header');
            const content = panel.querySelector('.focus-content');

            header.classList.add('editing', 'scrolled');
            content.scrollTop = 200;
            FocusPanelHeader.syncScrollState(content);
            expect(header.classList.contains('scrolled')).toBe(false);

            document.body.innerHTML = '';
            expect(() => FocusPanelHeader.syncScrollState()).not.toThrow();
        });

        it('updates resting --focus-header-offset before re-applying .scrolled when exiting edit mode while scrolled', () => {
            const panel = document.getElementById('focusPanel');
            const header = panel.querySelector('.focus-header');
            const readMode = header.querySelector('.focus-header-read');
            const editMode = header.querySelector('.focus-header-edit');
            const content = panel.querySelector('.focus-content');

            Object.defineProperty(header, 'offsetHeight', { value: 126, configurable: true });
            header.classList.add('editing');
            readMode.classList.add('hidden');
            editMode.classList.add('visible');
            content.scrollTop = 200;

            FocusPanelHeader._exitEditModeUI(header, readMode, editMode, null, { silentHistory: true });

            expect(header.classList.contains('editing')).toBe(false);
            expect(panel.style.getPropertyValue('--focus-header-offset')).toBe('148px');
            expect(header.classList.contains('scrolled')).toBe(true);
        });

        it('leaves .scrolled off when exiting edit mode at scrollTop = 0', () => {
            const panel = document.getElementById('focusPanel');
            const header = panel.querySelector('.focus-header');
            const readMode = header.querySelector('.focus-header-read');
            const editMode = header.querySelector('.focus-header-edit');
            const content = panel.querySelector('.focus-content');

            Object.defineProperty(header, 'offsetHeight', { value: 120, configurable: true });
            header.classList.add('editing');
            content.scrollTop = 0;

            FocusPanelHeader._exitEditModeUI(header, readMode, editMode, null, { silentHistory: true });

            expect(header.classList.contains('scrolled')).toBe(false);
            expect(panel.style.getPropertyValue('--focus-header-offset')).toBe('142px');
        });
    });

    describe('updateHeaderName() & renderStatusBadges()', () => {
        it('renders long compound names with inline origin class pill and syncs header offset', () => {
            const syncSpy = vi.spyOn(FocusPanelHeader, 'syncHeaderOffset');

            FocusPanelHeader.updateHeaderName({
                id: 's-1',
                nom: 'Raynaud Fernandez',
                prenom: 'Paulin',
                studentData: { classe: '3e2', statuses: ['Nouveau S2'] }
            });

            expect(document.querySelector('.focus-name-nom')?.textContent).toBe('RAYNAUD FERNANDEZ');
            expect(document.querySelector('.focus-prenom-text')?.textContent).toBe('Paulin');
            expect(document.querySelector('.focus-name-prenom .focus-origin-class-badge')?.textContent).toContain('Classe 3ᵉ2');
            expect(syncSpy).toHaveBeenCalledTimes(1);

            // Clearing origin class removes the pill cleanly
            FocusPanelHeader.updateHeaderName({
                id: 's-2',
                nom: 'Durand',
                prenom: 'Sophie',
                studentData: { statuses: [] }
            });
            expect(document.querySelector('.focus-origin-class-badge')).toBeNull();
        });

        it('renders all active status badges unified in #focusStatusBadges sorted by priority and syncs offset', () => {
            FocusPanelHeader.updateHeaderName({
                id: 's-3',
                nom: 'Bernard',
                prenom: 'Thomas',
                studentData: { statuses: [] }
            });
            const syncSpy = vi.spyOn(FocusPanelHeader, 'syncHeaderOffset');

            FocusPanelHeader.renderStatusBadges(['Délégué', 'PAP', 'Nouveau S2', 'Départ S2']);

            const headerBadges = document.getElementById('focusStatusBadges');
            const labels = Array.from(headerBadges.querySelectorAll('.status-badge-clickable')).map(el => el.textContent);
            expect(labels).toEqual(['Départ S2', 'Nouveau S2', 'PAP', 'Délégué']);

            const inlineDots = Array.from(document.querySelectorAll('#focusInlineStatusDots .focus-status-dot'));
            expect(inlineDots.map(el => el.className)).toEqual([
                'focus-status-dot tag-badge--depart tooltip',
                'focus-status-dot tag-badge--new tooltip',
                'focus-status-dot tag-badge--device tooltip',
                'focus-status-dot tag-badge--delegate tooltip'
            ]);
            expect(syncSpy).toHaveBeenCalledTimes(1);
        });
    });

    describe('copyStudentName() & copy affordance', () => {
        let writeTextMock;

        beforeEach(() => {
            writeTextMock = vi.fn().mockResolvedValue(undefined);
            Object.defineProperty(navigator, 'clipboard', {
                value: { writeText: writeTextMock },
                configurable: true,
                writable: true
            });
            appState.generatedResults = [
                { id: 's-copy', nom: 'Gouy--Matherot', prenom: 'Nolan', studentData: { statuses: [] } }
            ];
            FocusPanelHeader.init({
                getCurrentStudentId: () => 's-copy',
                getIsCreationMode: () => false
            });
        });

        it('copies "Prénom NOM" via #focusCopyNameBtn without entering edit mode and resets feedback after 1500ms', async () => {
            vi.useFakeTimers();
            const toggleSpy = vi.spyOn(FocusPanelHeader, 'toggleEditMode');
            const copySpy = vi.spyOn(FocusPanelHeader, 'copyStudentName');
            const copyBtn = document.getElementById('focusCopyNameBtn');
            const iconEl = copyBtn.querySelector('iconify-icon');

            copyBtn.click();
            expect(copySpy).toHaveBeenCalledTimes(1);
            const copied = await copySpy.mock.results[0].value;

            expect(copied).toBe(true);
            expect(writeTextMock).toHaveBeenCalledWith('Nolan GOUY--MATHEROT');
            expect(toggleSpy).not.toHaveBeenCalled();
            expect(copyBtn.classList.contains('copied')).toBe(true);
            expect(iconEl.getAttribute('icon')).toBe('ph:check-bold');

            vi.advanceTimersByTime(1500);
            expect(copyBtn.classList.contains('copied')).toBe(false);
            expect(iconEl.getAttribute('icon')).toBe('solar:copy-linear');
        });

        it('copies "Prénom NOM" on right-click on #focusStudentName when not editing, hides tooltip, and ignores contextmenu while editing', async () => {
            const nameEl = document.getElementById('focusStudentName');
            nameEl._tippy = { hide: vi.fn() };
            const ctxEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });

            nameEl.dispatchEvent(ctxEvent);
            expect(ctxEvent.defaultPrevented).toBe(true);
            expect(nameEl._tippy.hide).toHaveBeenCalledTimes(1);
            await vi.waitFor(() => {
                expect(writeTextMock).toHaveBeenCalledTimes(1);
            });
            expect(writeTextMock).toHaveBeenCalledWith('Nolan GOUY--MATHEROT');

            const header = document.querySelector('.focus-header');
            header.classList.add('editing');
            const editCtxEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
            nameEl.dispatchEvent(editCtxEvent);
            expect(editCtxEvent.defaultPrevented).toBe(false);
            expect(nameEl._tippy.hide).toHaveBeenCalledTimes(1);
            expect(writeTextMock).toHaveBeenCalledTimes(1);
        });

        it('shows confirmation toast when copying in scrolled header state', async () => {
            const notifySpy = vi.spyOn(UI, 'showNotification').mockImplementation(() => {});
            const header = document.querySelector('.focus-header');
            header.classList.add('scrolled');

            const ok = await FocusPanelHeader.copyStudentName();
            expect(ok).toBe(true);
            expect(writeTextMock).toHaveBeenCalledWith('Nolan GOUY--MATHEROT');
            expect(notifySpy).toHaveBeenCalledWith('Nom copié : Nolan GOUY--MATHEROT', 'success');
            expect(document.getElementById('focusCopyNameBtn').classList.contains('copied')).toBe(false);
        });

        it('handles empty/missing student safely and updates/resets button state on updateHeaderName()', async () => {
            expect(await FocusPanelHeader.copyStudentName({ nom: '', prenom: '   ' })).toBe(false);
            expect(writeTextMock).not.toHaveBeenCalled();

            FocusPanelHeader.callbacks.getCurrentStudentId = () => 'missing';
            expect(await FocusPanelHeader.copyStudentName()).toBe(false);
            expect(writeTextMock).not.toHaveBeenCalled();

            const copyBtn = document.getElementById('focusCopyNameBtn');
            copyBtn.classList.add('copied');
            copyBtn.querySelector('iconify-icon').setAttribute('icon', 'ph:check-bold');

            FocusPanelHeader.updateHeaderName({
                id: 's-xss',
                nom: 'Durand <img src=x>',
                prenom: 'Sophie',
                studentData: { statuses: [] }
            });

            expect(copyBtn.hidden).toBe(false);
            expect(copyBtn.classList.contains('copied')).toBe(false);
            expect(copyBtn.querySelector('iconify-icon').getAttribute('icon')).toBe('solar:copy-linear');
            expect(copyBtn.getAttribute('aria-label')).toBe('Copier Sophie DURAND <IMG SRC=X>');
            expect(copyBtn.getAttribute('data-tooltip')).toBe('Copier « Sophie DURAND &lt;IMG SRC=X&gt; »');

            FocusPanelHeader.updateHeaderName({
                id: 's-placeholder',
                nom: '...',
                prenom: '...',
                studentData: { statuses: [] }
            });
            expect(copyBtn.hidden).toBe(true);
        });

        it('notifies error and returns false when clipboard API fails or is unavailable', async () => {
            const notifySpy = vi.spyOn(UI, 'showNotification').mockImplementation(() => {});
            writeTextMock.mockRejectedValueOnce(new Error('Clipboard denied'));

            expect(await FocusPanelHeader.copyStudentName()).toBe(false);
            expect(notifySpy).toHaveBeenCalledWith('Erreur de copie', 'error');

            Object.defineProperty(navigator, 'clipboard', {
                value: undefined,
                configurable: true,
                writable: true
            });
            expect(await FocusPanelHeader.copyStudentName()).toBe(false);
            expect(notifySpy).toHaveBeenCalledTimes(2);
        });
    });
});
