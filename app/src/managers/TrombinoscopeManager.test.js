import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TrombinoscopeManager } from './TrombinoscopeManager.js';
import { ModalUI } from './ModalUIManager.js';
import { ClassUIManager } from './ClassUIManager.js';
import { AppreciationsManager } from './AppreciationsManager.js';
import { appState } from '../state/State.js';
import { bus, EVENTS } from '../core/EventBus.js';

// Mock dependencies
vi.mock('../state/State.js', () => ({
    appState: {
        filteredResults: [],
        generatedResults: []
    },
    userSettings: {
        academic: {
            classes: []
        }
    }
}));

vi.mock('./StudentPhotoManager.js', () => ({
    StudentPhotoManager: {
        bulkAssignPhotos: vi.fn().mockResolvedValue(2),
        getInitialsFromName: vi.fn((nom, prenom) => ((prenom?.[0] || '') + (nom?.[0] || '')).toUpperCase() || '??')
    }
}));

vi.mock('./UIManager.js', () => ({
    UI: {
        showNotification: vi.fn(),
        initTooltips: vi.fn()
    }
}));

vi.mock('./ClassManager.js', () => ({
    ClassManager: {
        getCurrentClass: vi.fn(),
        getAllClasses: vi.fn().mockReturnValue([]),
        createClass: vi.fn().mockReturnValue({ id: 'class-123', name: '5 1' }),
        switchClass: vi.fn().mockResolvedValue(undefined),
        _filterResultsByClass: vi.fn().mockResolvedValue(undefined)
    }
}));

vi.mock('./StorageManager.js', () => ({
    StorageManager: {
        saveAppState: vi.fn().mockResolvedValue(true)
    }
}));

vi.mock('./StudentDataManager.js', () => ({
    StudentDataManager: {
        createPendingResult: vi.fn((data) => ({
            id: 'mock-student-' + (data.nom || 'id'),
            ...data
        })),
        syncFilteredStudent: vi.fn()
    }
}));

vi.mock('../utils/PronoteTrombiParser.js', () => ({
    parsePronoteTrombiPdf: vi.fn()
}));

vi.mock('./ClassUIManager.js', () => ({
    ClassUIManager: {
        updateHeaderDisplay: vi.fn(),
        renderClassList: vi.fn(),
        updateStudentCount: vi.fn(),
        pulseHeaderChip: vi.fn()
    }
}));

vi.mock('./AppreciationsManager.js', () => ({
    AppreciationsManager: {
        renderResults: vi.fn()
    }
}));

vi.mock('../utils/DOM.js', () => ({
    DOM: {}
}));

vi.mock('../utils/Utils.js', () => {
    const escapeHtml = (text) => {
        if (!text) return text;
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    };
    return {
        Utils: {
            getPeriods: () => ['T1', 'T2', 'T3'],
            debounce: (fn) => fn,
            getSpinnerHTML: (size = '', extraClass = '') => {
                const sizeClass = size ? ` ui-spinner--${size}` : '';
                const extra = extraClass ? ` ${extraClass}` : '';
                return `<span class="ui-spinner${sizeClass}${extra}" aria-hidden="true"></span>`;
            },
            escapeHtml,
            normalizeName: (nom, prenom) => `${nom || ''} ${prenom || ''}`.trim().toLowerCase(),
            formatStudentName: (nom, prenom, html = false) => html ? `${escapeHtml(nom)} ${escapeHtml(prenom)}` : `${nom} ${prenom}`,
        normalizeClassName: (name) => {
            if (!name || typeof name !== 'string') return '';
            return name
                .toLowerCase()
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[°]/g, '')
                .replace(/(?:eme|ieme|\^e|nde|nd|ere|re)(?![a-z])/gi, '')
                .replace(/[^a-z0-9]/gi, '')
                .trim();
        }
    }
    };
});

describe('TrombinoscopeManager Selection & Multi-Drag', () => {
    beforeEach(() => {
        // Reset properties
        TrombinoscopeManager._reset();
        TrombinoscopeManager._zones = [
            { id: 1, cx: 100, cy: 100, studentId: null },
            { id: 2, cx: 200, cy: 200, studentId: null },
            { id: 3, cx: 300, cy: 300, studentId: null }
        ];
        TrombinoscopeManager._imageNaturalWidth = 1000;
        TrombinoscopeManager._imageNaturalHeight = 1000;
        TrombinoscopeManager._globalRadius = 40;
    });

    it('should initialize selected zone set and selection box', () => {
        expect(TrombinoscopeManager._selectedZoneIds).toBeInstanceOf(Set);
        expect(TrombinoscopeManager._selectedZoneIds.size).toBe(0);
        expect(TrombinoscopeManager._selectionBox).toBeNull();
    });

    it('should clear selected zones on _reset', () => {
        TrombinoscopeManager._selectedZoneIds.add(1);
        TrombinoscopeManager._selectedZoneIds.add(2);
        TrombinoscopeManager._reset();
        expect(TrombinoscopeManager._selectedZoneIds.size).toBe(0);
    });

    it('should clear selection on _createGrid', () => {
        // Create mock DOM elements needed inside _createGrid
        document.body.innerHTML = `
            <input type="range" id="colsSlider" />
            <input type="range" id="rowsSlider" />
            <input type="range" id="gapHSlider" />
            <input type="range" id="gapVSlider" />
            <span id="colsValue"></span>
            <span id="rowsValue"></span>
            <span id="gapHValue"></span>
            <span id="gapVValue"></span>
        `;

        TrombinoscopeManager._selectedZoneIds.add(1);
        TrombinoscopeManager._createGrid(4, 5, false, true);
        expect(TrombinoscopeManager._selectedZoneIds.size).toBe(0);
    });

    it('should clear selection on _undo', () => {
        TrombinoscopeManager._selectedZoneIds.add(1);
        TrombinoscopeManager._history = [
            {
                zones: [{ id: 1, cx: 90, cy: 90, studentId: null }],
                gridCols: 4,
                gridRows: 5,
                gapH: 0,
                gapV: 0,
                globalRadius: 40
            }
        ];
        TrombinoscopeManager._undo();
        expect(TrombinoscopeManager._selectedZoneIds.size).toBe(0);
    });

    it('should remove selected zone from selection list when deleted', () => {
        TrombinoscopeManager._selectedZoneIds.add(2);
        TrombinoscopeManager._selectedZoneIds.add(3);

        TrombinoscopeManager._removeZone(2);
        expect(TrombinoscopeManager._selectedZoneIds.has(2)).toBe(false);
        expect(TrombinoscopeManager._selectedZoneIds.has(3)).toBe(true);
    });

    it('should nudge all selected zones when multiple zones are selected using keyboard', () => {
        // Mock document structure for rendering/UI updates
        document.body.innerHTML = `
            <div id="trombiWizardModal" class="visible"></div>
            <div id="trombiZonesOverlay"></div>
            <div id="trombiAssignmentGrid"></div>
            <img id="trombiStep2Image" style="width: 500px; height: 500px;" />
        `;

        TrombinoscopeManager._currentStep = 2;
        TrombinoscopeManager._lastFocusedControl = 'zone';
        TrombinoscopeManager._lastFocusedZoneId = 1;
        TrombinoscopeManager._selectedZoneIds.add(1);
        TrombinoscopeManager._selectedZoneIds.add(2);

        // Key down arrow right
        const event = new KeyboardEvent('keydown', { key: 'ArrowRight' });
        
        // Initial coordinates
        const initialCx1 = TrombinoscopeManager._zones.find(z => z.id === 1).cx;
        const initialCx2 = TrombinoscopeManager._zones.find(z => z.id === 2).cx;
        const initialCx3 = TrombinoscopeManager._zones.find(z => z.id === 3).cx;

        TrombinoscopeManager._handleKeyDown(event);

        // Selected zones should move right
        expect(TrombinoscopeManager._zones.find(z => z.id === 1).cx).toBeGreaterThan(initialCx1);
        expect(TrombinoscopeManager._zones.find(z => z.id === 2).cx).toBeGreaterThan(initialCx2);
        
        // Unselected zone should remain at same cx
        expect(TrombinoscopeManager._zones.find(z => z.id === 3).cx).toBe(initialCx3);
    });

    it('should select a range of zones on Shift + Click', () => {
        document.body.innerHTML = `
            <div id="trombiZonesOverlay">
                <div class="trombi-zone" data-zone-id="1"></div>
                <div class="trombi-zone" data-zone-id="2"></div>
                <div class="trombi-zone" data-zone-id="3"></div>
            </div>
            <div id="trombiAssignmentGrid"></div>
        `;

        TrombinoscopeManager._lastFocusedZoneId = 1;
        TrombinoscopeManager._selectedZoneIds.add(1);

        const el3 = document.querySelector('.trombi-zone[data-zone-id="3"]');
        const event = {
            currentTarget: el3,
            clientX: 100,
            clientY: 100,
            shiftKey: true,
            preventDefault: vi.fn(),
            target: el3
        };

        TrombinoscopeManager._handleZoneMouseDown(event);

        expect(TrombinoscopeManager._selectedZoneIds.has(1)).toBe(true);
        expect(TrombinoscopeManager._selectedZoneIds.has(2)).toBe(true);
        expect(TrombinoscopeManager._selectedZoneIds.has(3)).toBe(true);
    });

    it('should temporarily disable grouped drag when a sub-group is selected, and restore it when cleared', () => {
        document.body.innerHTML = `
            <input type="checkbox" id="groupedDragToggle" checked />
            <div id="trombiZonesOverlay">
                <div class="trombi-zone" data-zone-id="1"></div>
                <div class="trombi-zone" data-zone-id="2"></div>
                <div class="trombi-zone" data-zone-id="3"></div>
            </div>
            <div id="trombiAssignmentGrid"></div>
        `;

        TrombinoscopeManager._groupedDrag = true;
        TrombinoscopeManager._restoreGroupedDrag = false;

        // Select a sub-group (zones 1 and 2)
        TrombinoscopeManager._selectedZoneIds.add(1);
        TrombinoscopeManager._selectedZoneIds.add(2);
        
        TrombinoscopeManager._updateGroupedDragState();

        // Checkbox should be unchecked, _groupedDrag false, restore flag true
        const toggle = document.getElementById('groupedDragToggle');
        expect(toggle.checked).toBe(false);
        expect(TrombinoscopeManager._groupedDrag).toBe(false);
        expect(TrombinoscopeManager._restoreGroupedDrag).toBe(true);

        // Clear selection
        TrombinoscopeManager._selectedZoneIds.clear();
        TrombinoscopeManager._updateGroupedDragState();

        // Checkbox should be checked again, _groupedDrag true, restore flag false
        expect(toggle.checked).toBe(true);
        expect(TrombinoscopeManager._groupedDrag).toBe(true);
        expect(TrombinoscopeManager._restoreGroupedDrag).toBe(false);
    });
});

describe('TrombinoscopeManager PDF Import & Multi-Page Flow', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = `
            <div id="trombiWizardModal" class="visible"></div>
            <div class="trombi-title-pill" id="trombiTitlePill">
                <iconify-icon id="trombiTitlePillIcon" icon="solar:camera-linear"></iconify-icon>
                <span id="trombiClassBadge"></span>
            </div>
            <div id="trombiImageInfo"></div>
            <button id="trombiQuickImportBtn" style="display:none;"><span id="trombiQuickImportLabel"></span></button>
            <div id="trombiPageSelectorBar" style="display:none;"></div>
            <button id="trombiStep1NextBtn" disabled></button>
            <div id="trombiDropPlaceholder"></div>
            <div id="trombiDropPreview" style="display:none;"></div>
            <img id="trombiPreviewImg" />
            <div id="trombiDropZone"></div>
            <div id="trombiSampleBtn"></div>
            <div id="trombiStep1"></div>
            <div id="trombiStep2"></div>
            <div id="trombiStep3"></div>
            <div id="trombiStep1Footer"></div>
            <div id="trombiStep2Footer">
                <span id="trombiZonesInfo"></span>
            </div>
            <div id="trombiStep3Footer">
                <span id="trombiConfirmInfo"></span>
                <button id="trombiConfirmBtn"></button>
            </div>
            <div id="trombiImageWithZones"></div>
            <div id="trombiAssignmentGrid"></div>
            <div id="trombiPreviewGrid"></div>
        `;
        TrombinoscopeManager._reset();
    });

    it('should reset PDF-specific state on _reset', () => {
        TrombinoscopeManager._parsedPdfData = { className: '6 2', students: [] };
        TrombinoscopeManager._currentPageIndex = 1;

        const pageBar = document.getElementById('trombiPageSelectorBar');
        pageBar.style.display = 'flex';
        pageBar.innerHTML = '<button>Page 1</button>';

        TrombinoscopeManager._reset();

        expect(TrombinoscopeManager._parsedPdfData).toBeNull();
        expect(TrombinoscopeManager._currentPageIndex).toBe(0);
        expect(pageBar.style.display).toBe('none');
        expect(pageBar.innerHTML).toBe('');
    });

    it('should load PDF and configure UI for quick import and manual adjustment', async () => {
        const { parsePronoteTrombiPdf } = await import('../utils/PronoteTrombiParser.js');
        const mockCanvas = {
            toDataURL: vi.fn().mockReturnValue('data:image/jpeg;base64,canvasdata')
        };
        parsePronoteTrombiPdf.mockResolvedValueOnce({
            className: '5 1',
            schoolYear: '2024-2025',
            studentsCount: 2,
            students: [
                { id: 's1', nom: 'DUPONT', prenom: 'Jean', photoData: 'data:photo1' },
                { id: 's2', nom: 'MARTIN', prenom: 'Sophie', photoData: 'data:photo2' }
            ],
            numPages: 2,
            pages: [
                {
                    width: 1000,
                    height: 1400,
                    studentsCount: 1,
                    canvas: mockCanvas,
                    zones: [{ id: 1, cx: 200, cy: 300, r: 60, studentId: 's1' }]
                },
                {
                    width: 1000,
                    height: 1400,
                    studentsCount: 1,
                    canvas: mockCanvas,
                    zones: [{ id: 2, cx: 200, cy: 300, r: 60, studentId: 's2' }]
                }
            ]
        });

        const mockFile = new File(['fake pdf content'], 'trombi.pdf', { type: 'application/pdf' });
        await TrombinoscopeManager._loadPdf(mockFile);

        expect(TrombinoscopeManager._parsedPdfData).toBeDefined();
        expect(TrombinoscopeManager._parsedPdfData.className).toBe('5 1');
        expect(document.getElementById('trombiClassBadge').textContent).toBe('Classe 5 1');
        expect(document.getElementById('trombiImageInfo').textContent).toContain('2 élèves détectés • Classe 5 1');
        
        const nextBtn = document.getElementById('trombiStep1NextBtn');
        expect(nextBtn.disabled).toBe(false);
        expect(nextBtn.innerHTML).toContain('Suivant');
    });

    it('should perform 1-click quick import creating class, students, photos and saving', async () => {
        const { appState } = await import('../state/State.js');
        const { ClassManager } = await import('./ClassManager.js');
        const { StudentPhotoManager } = await import('./StudentPhotoManager.js');
        const { StorageManager } = await import('./StorageManager.js');

        appState.generatedResults = [];
        ClassManager.getAllClasses.mockReturnValue([]);
        ClassManager.createClass.mockReturnValue({ id: 'class-new-5-1', name: '5 1' });
        StudentPhotoManager.bulkAssignPhotos.mockResolvedValue(2);

        const mockCtx = {
            clearRect: vi.fn(),
            drawImage: vi.fn()
        };
        const mockCanvas = {
            width: 1000,
            height: 1400,
            getContext: vi.fn(() => mockCtx)
        };

        TrombinoscopeManager._parsedPdfData = {
            className: '5 1',
            schoolYear: '2024-2025',
            students: [
                { id: 'pdf-1', nom: 'BERNARD', prenom: 'Lucas', photoData: 'data:lucas' },
                { id: 'pdf-2', nom: 'PETIT', prenom: 'Emma', photoData: 'data:emma' }
            ],
            pages: [
                {
                    width: 1000,
                    height: 1400,
                    canvas: mockCanvas,
                    zones: [
                        { id: 1, cx: 100, cy: 100, r: 50, studentId: 'pdf-1' },
                        { id: 2, cx: 200, cy: 100, r: 50, studentId: 'pdf-2' }
                    ]
                }
            ]
        };
        TrombinoscopeManager._zones = TrombinoscopeManager._parsedPdfData.pages[0].zones;

        const busEmitSpy = vi.spyOn(bus, 'emit');

        await TrombinoscopeManager._handleImport();

        expect(ClassManager.createClass).toHaveBeenCalledWith('5 1', '2024-2025');
        expect(ClassManager.switchClass).toHaveBeenCalledWith('class-new-5-1');
        expect(appState.generatedResults.length).toBe(2);
        expect(StudentPhotoManager.bulkAssignPhotos).toHaveBeenCalledWith([
            { studentId: expect.any(String), photoData: expect.any(String) },
            { studentId: expect.any(String), photoData: expect.any(String) }
        ]);
        expect(StorageManager.saveAppState).toHaveBeenCalled();
        expect(busEmitSpy).toHaveBeenCalledWith(EVENTS.STUDENTS_UPDATED);
        expect(busEmitSpy).toHaveBeenCalledWith(EVENTS.CLASS_CHANGED, { classId: 'class-new-5-1' });
        expect(ClassUIManager.updateHeaderDisplay).toHaveBeenCalled();
        expect(ClassUIManager.renderClassList).toHaveBeenCalled();
        expect(AppreciationsManager.renderResults).toHaveBeenCalled();
    });

    it('should create the student but skip the photo crop for a Pronote initials placeholder zone', async () => {
        const { appState } = await import('../state/State.js');
        const { ClassManager } = await import('./ClassManager.js');
        const { StudentPhotoManager } = await import('./StudentPhotoManager.js');

        appState.generatedResults = [];
        ClassManager.getAllClasses.mockReturnValue([]);
        ClassManager.createClass.mockReturnValue({ id: 'class-new-5-2', name: '5 2' });
        StudentPhotoManager.bulkAssignPhotos.mockClear();
        StudentPhotoManager.bulkAssignPhotos.mockResolvedValueOnce(1);

        const mockCanvas = {
            width: 1000,
            height: 1400,
            getContext: vi.fn(() => ({ clearRect: vi.fn(), drawImage: vi.fn() }))
        };

        TrombinoscopeManager._parsedPdfData = {
            className: '5 2',
            schoolYear: '2024-2025',
            students: [
                { id: 'pdf-1', nom: 'BERNARD', prenom: 'Lucas' },
                { id: 'pdf-2', nom: 'ENFERT', prenom: 'Tom' }
            ],
            pages: [
                {
                    width: 1000,
                    height: 1400,
                    canvas: mockCanvas,
                    zones: [
                        { id: 1, cx: 100, cy: 100, r: 50, studentId: 'pdf-1', isPlaceholder: false },
                        { id: 2, cx: 200, cy: 100, r: 50, studentId: 'pdf-2', isPlaceholder: true }
                    ]
                }
            ]
        };
        TrombinoscopeManager._zones = TrombinoscopeManager._parsedPdfData.pages[0].zones;

        await TrombinoscopeManager._handleImport();

        // Both students are created, only the real photo is assigned
        expect(appState.generatedResults.map(r => r.prenom).sort()).toEqual(['Lucas', 'Tom']);
        const lucas = appState.generatedResults.find(r => r.prenom === 'Lucas');
        expect(StudentPhotoManager.bulkAssignPhotos).toHaveBeenCalledWith([
            { studentId: lucas.id, photoData: expect.any(String) }
        ]);

        // Re-importing over an existing student whose zone is a placeholder clears any previously imported grey square
        const tom = appState.generatedResults.find(r => r.prenom === 'Tom');
        tom.studentPhoto = { data: 'data:image/jpeg;base64,old-grey-square', source: 'trombinoscope' };
        ClassManager.getAllClasses.mockReturnValue([{ id: 'class-new-5-2', name: '5 2' }]);
        TrombinoscopeManager._updateExistingPhotos = true;

        await TrombinoscopeManager._handleImport();
        expect(tom.studentPhoto).toBeNull();

        // Step 3 preview renders native initials avatar instead of canvas for placeholder zones
        TrombinoscopeManager._parsedPdfData = {
            className: '5 2',
            schoolYear: '2024-2025',
            students: [
                { id: lucas.id, nom: 'BERNARD', prenom: 'Lucas' },
                { id: tom.id, nom: 'ENFERT', prenom: 'Tom' }
            ],
            pages: [{
                width: 1000,
                height: 1400,
                canvas: mockCanvas,
                zones: [
                    { id: 1, cx: 100, cy: 100, r: 50, studentId: lucas.id, isPlaceholder: false },
                    { id: 2, cx: 200, cy: 100, r: 50, studentId: tom.id, isPlaceholder: true }
                ]
            }]
        };
        TrombinoscopeManager._zones = TrombinoscopeManager._parsedPdfData.pages[0].zones;
        TrombinoscopeManager._initStep3();
        expect(document.querySelectorAll('#trombiPreviewGrid canvas.preview-canvas').length).toBe(1);
        const nativeAvatar = document.querySelector('#trombiPreviewGrid .student-avatar.preview-canvas');
        expect(nativeAvatar).toBeTruthy();
        expect(nativeAvatar.textContent).toBe('TE');
        expect(document.getElementById('trombiConfirmBtn').innerHTML).toContain('Mettre à jour la photo');
    });

    it('should switch PDF pages in Step 2 preserving zone changes', () => {
        const canvas1 = { toDataURL: () => 'data:page1' };
        const canvas2 = { toDataURL: () => 'data:page2' };

        TrombinoscopeManager._parsedPdfData = {
            className: '5 1',
            numPages: 2,
            pages: [
                {
                    width: 1000,
                    height: 1400,
                    canvas: canvas1,
                    zones: [{ id: 1, cx: 100, cy: 100, r: 50, studentId: 's1' }]
                },
                {
                    width: 1000,
                    height: 1400,
                    canvas: canvas2,
                    zones: [{ id: 2, cx: 200, cy: 200, r: 50, studentId: 's2' }]
                }
            ]
        };

        TrombinoscopeManager._currentPageIndex = 0;
        TrombinoscopeManager._zones = [{ id: 1, cx: 120, cy: 130, r: 50, studentId: 's1' }]; // modified by user

        // Create Step 2 image
        const panel = document.getElementById('trombiImageWithZones');
        panel.innerHTML = '<div class="trombi-content-wrapper"><img id="trombiStep2Image" /></div>';

        TrombinoscopeManager._switchPdfPage(1);

        // Previous page zones should be saved
        expect(TrombinoscopeManager._parsedPdfData.pages[0].zones[0].cx).toBe(120);
        expect(TrombinoscopeManager._parsedPdfData.pages[0].zones[0].cy).toBe(130);

        // Current page should be page 1 (index 1)
        expect(TrombinoscopeManager._currentPageIndex).toBe(1);
        expect(TrombinoscopeManager._zones.length).toBe(1);
        expect(TrombinoscopeManager._zones[0].id).toBe(2);
        expect(TrombinoscopeManager._zones[0].cx).toBe(200);
    });

    it('should switch preview image in Step 1 when multiple pages exist', () => {
        const canvas1 = { toDataURL: () => 'data:page1' };
        const canvas2 = { toDataURL: () => 'data:page2' };

        document.body.innerHTML += `
            <div id="trombiStep1PageSelectorBar">
                <button class="page-tab-btn active" data-step1-page="0">Page 1</button>
                <button class="page-tab-btn" data-step1-page="1">Page 2</button>
            </div>
            <img id="trombiPreviewImg" src="data:page1" />
        `;

        TrombinoscopeManager._parsedPdfData = {
            className: '5 1',
            numPages: 2,
            pages: [
                { width: 800, height: 1100, canvas: canvas1, studentsCount: 20 },
                { width: 800, height: 1100, canvas: canvas2, studentsCount: 8 }
            ]
        };

        TrombinoscopeManager._previewPdfPageInStep1(1);

        expect(TrombinoscopeManager._currentPageIndex).toBe(1);
        expect(TrombinoscopeManager._imageSrc).toBe('data:page2');
        expect(document.getElementById('trombiPreviewImg').src).toContain('data:page2');

        const tabs = document.querySelectorAll('#trombiStep1PageSelectorBar .page-tab-btn');
        expect(tabs[0].classList.contains('active')).toBe(false);
        expect(tabs[1].classList.contains('active')).toBe(true);
    });

    it('should initialize Step 2 synchronously with parsed PDF zones without wiping them out', () => {
        const canvas = { toDataURL: () => 'data:image/jpeg;base64,...' };
        TrombinoscopeManager._parsedPdfData = {
            className: '6 3',
            numPages: 2,
            pages: [
                {
                    width: 1000,
                    height: 1400,
                    canvas,
                    studentsCount: 20,
                    zones: [
                        { id: 1, cx: 150, cy: 250, r: 48, studentId: 's1' },
                        { id: 2, cx: 350, cy: 250, r: 48, studentId: 's2' }
                    ]
                },
                {
                    width: 1000,
                    height: 1400,
                    canvas,
                    studentsCount: 8,
                    zones: [
                        { id: 21, cx: 150, cy: 250, r: 48, studentId: 's21' }
                    ]
                }
            ],
            students: [
                { id: 's1', nom: 'MARTIN', prenom: 'Léa' },
                { id: 's2', nom: 'BERNARD', prenom: 'Tom' }
            ]
        };
        TrombinoscopeManager._currentPageIndex = 0;
        TrombinoscopeManager._imageSrc = 'data:page1';
        TrombinoscopeManager._imageNaturalWidth = 1000;
        TrombinoscopeManager._imageNaturalHeight = 1400;

        TrombinoscopeManager._initStep2();

        // Zones should be preserved from page 0
        expect(TrombinoscopeManager._zones.length).toBe(2);
        expect(TrombinoscopeManager._zones[0].studentId).toBe('s1');
        expect(TrombinoscopeManager._zones[1].studentId).toBe('s2');

        // Page bar should render 2 buttons
        const pageBar = document.getElementById('trombiPageSelectorBar');
        expect(pageBar.style.display).toBe('flex');
        const buttons = pageBar.querySelectorAll('.page-tab-btn');
        expect(buttons.length).toBe(2);
        expect(buttons[0].classList.contains('active')).toBe(true);
        expect(buttons[1].classList.contains('active')).toBe(false);
    });

    it('should properly synchronize sliders to state in _syncSlidersToState', () => {
        document.body.innerHTML += `
            <input type="range" id="colsSlider" min="1" max="12" value="4" />
            <input type="range" id="rowsSlider" min="1" max="12" value="5" />
            <input type="range" id="gapHSlider" min="-50" max="50" value="0" />
            <input type="range" id="gapVSlider" min="-50" max="50" value="0" />
            <input type="range" id="sizeSlider" min="5" max="100" value="60" />
            <span id="colsValue">4</span>
            <span id="rowsValue">5</span>
            <span id="gapHValue">0</span>
            <span id="gapVValue">0</span>
            <span id="sizeValue">60%</span>
        `;

        TrombinoscopeManager._imageNaturalWidth = 1000;
        TrombinoscopeManager._imageNaturalHeight = 1400;
        TrombinoscopeManager._gridCols = 6;
        TrombinoscopeManager._gridRows = 3;
        TrombinoscopeManager._gapH = 2.5;
        TrombinoscopeManager._gapV = -1;

        TrombinoscopeManager._syncSlidersToState();

        expect(document.getElementById('colsSlider').value).toBe('6');
        expect(document.getElementById('colsValue').textContent).toBe('6');
        expect(document.getElementById('rowsSlider').value).toBe('3');
        expect(document.getElementById('rowsValue').textContent).toBe('3');
        expect(document.getElementById('gapHSlider').value).toBe('2.5');
        expect(document.getElementById('gapHValue').textContent).toBe('2.5');
        expect(document.getElementById('gapVSlider').value).toBe('-1');
        expect(document.getElementById('gapVValue').textContent).toBe('-1');
    });

    it('should compute cumulative page offset across multi-page PDF', () => {
        TrombinoscopeManager._parsedPdfData = {
            numPages: 3,
            pages: [
                { studentsCount: 20, zones: new Array(20).fill({}) },
                { studentsCount: 8, zones: new Array(8).fill({}) },
                { studentsCount: 5, zones: new Array(5).fill({}) }
            ]
        };

        expect(TrombinoscopeManager._getPageOffset(0)).toBe(0);
        expect(TrombinoscopeManager._getPageOffset(1)).toBe(20);
        expect(TrombinoscopeManager._getPageOffset(2)).toBe(28);
    });

    it('should handle zoom operations correctly', () => {
        document.body.innerHTML = `
            <div class="trombi-content-wrapper" style="width: 100%;">
                <div id="trombiZonesOverlay"></div>
                <img id="trombiStep2Image" src="" />
            </div>
            <span id="trombiZoomLevel">100%</span>
        `;

        TrombinoscopeManager._zoomLevel = 1.0;

        TrombinoscopeManager._zoomIn();
        expect(TrombinoscopeManager._zoomLevel).toBe(1.25);
        expect(document.getElementById('trombiZoomLevel').textContent).toBe('125%');

        TrombinoscopeManager._zoomOut();
        expect(TrombinoscopeManager._zoomLevel).toBe(1.0);
        expect(document.getElementById('trombiZoomLevel').textContent).toBe('100%');

        TrombinoscopeManager._zoomToggleFit();
        expect(TrombinoscopeManager._zoomLevel).toBe(1.5);
        expect(document.getElementById('trombiZoomLevel').textContent).toBe('150%');

        TrombinoscopeManager._zoomReset();
        expect(TrombinoscopeManager._zoomLevel).toBe(1.0);
        expect(document.getElementById('trombiZoomLevel').textContent).toBe('100%');
    });

    it('should strictly preserve natural aspect ratio across zoom levels with zero distortion', () => {
        document.body.innerHTML = `
            <div class="trombi-viewport" style="width: 800px; height: 600px;">
                <div class="trombi-content-wrapper">
                    <img id="trombiStep2Image" src="" />
                    <div id="trombiZonesOverlay"></div>
                </div>
            </div>
            <span id="trombiZoomLevel">100%</span>
            <button id="trombiZoomOutBtn"></button>
        `;

        const viewport = document.querySelector('.trombi-viewport');
        Object.defineProperty(viewport, 'offsetWidth', { value: 800, configurable: true });
        Object.defineProperty(viewport, 'offsetHeight', { value: 600, configurable: true });
        Object.defineProperty(viewport, 'clientWidth', { value: 800, configurable: true });
        Object.defineProperty(viewport, 'clientHeight', { value: 600, configurable: true });

        // Natural A4 dimensions (1190 x 1684 px)
        TrombinoscopeManager._imageNaturalWidth = 1190;
        TrombinoscopeManager._imageNaturalHeight = 1684;
        const naturalRatio = 1190 / 1684;

        const wrapper = document.querySelector('.trombi-content-wrapper');

        // Test at 100% (Fit)
        TrombinoscopeManager._zoomLevel = 1.0;
        TrombinoscopeManager._applyZoom();
        const w100 = parseFloat(wrapper.style.width);
        const h100 = parseFloat(wrapper.style.height);
        expect(w100 / h100).toBeCloseTo(naturalRatio, 2);

        // Test at 150%
        TrombinoscopeManager._zoomLevel = 1.5;
        TrombinoscopeManager._applyZoom();
        const w150 = parseFloat(wrapper.style.width);
        const h150 = parseFloat(wrapper.style.height);
        expect(w150 / h150).toBeCloseTo(naturalRatio, 2);
        expect(Math.abs(w150 - w100 * 1.5)).toBeLessThanOrEqual(1);
        expect(Math.abs(h150 - h100 * 1.5)).toBeLessThanOrEqual(1);

        // Test at 200%
        TrombinoscopeManager._zoomLevel = 2.0;
        TrombinoscopeManager._applyZoom();
        const w200 = parseFloat(wrapper.style.width);
        const h200 = parseFloat(wrapper.style.height);
        expect(w200 / h200).toBeCloseTo(naturalRatio, 2);
        expect(Math.abs(w200 - w100 * 2.0)).toBeLessThanOrEqual(1);
        expect(Math.abs(h200 - h100 * 2.0)).toBeLessThanOrEqual(1);
    });

    it('should strictly fit portrait A4 document vertically within viewport accounting for HUD padding at 100%', () => {
        document.body.innerHTML = `
            <div class="trombi-viewport" style="width: 850px; height: 580px; padding: 20px 20px 76px 20px;">
                <div class="trombi-content-wrapper">
                    <img id="trombiStep2Image" src="" />
                    <div id="trombiZonesOverlay"></div>
                </div>
            </div>
            <span id="trombiZoomLevel">100%</span>
            <button id="trombiZoomOutBtn"></button>
            <button id="trombiZoomFitBtn"></button>
        `;

        const viewport = document.querySelector('.trombi-viewport');
        Object.defineProperty(viewport, 'clientWidth', { value: 850, configurable: true });
        Object.defineProperty(viewport, 'clientHeight', { value: 580, configurable: true });

        // A4 portrait
        TrombinoscopeManager._imageNaturalWidth = 1190;
        TrombinoscopeManager._imageNaturalHeight = 1684;
        TrombinoscopeManager._zoomLevel = 1.0;
        TrombinoscopeManager._applyZoom();

        const wrapper = document.querySelector('.trombi-content-wrapper');
        const h = parseFloat(wrapper.style.height);
        const w = parseFloat(wrapper.style.width);

        // Height must strictly fit within 580 - 32 (or with padding subtracted)
        expect(h).toBeLessThanOrEqual(580);
        expect(w).toBeLessThanOrEqual(850);
        expect(w / h).toBeCloseTo(1190 / 1684, 2);
    });

    it('should update radius on all active zones when size slider changes in _updateSizeFromPercent', () => {
        TrombinoscopeManager._imageNaturalWidth = 1000;
        TrombinoscopeManager._imageNaturalHeight = 1000;
        TrombinoscopeManager._zones = [
            { id: 1, cx: 100, cy: 100, r: 30 },
            { id: 2, cx: 200, cy: 100, r: 30 }
        ];
        TrombinoscopeManager._parsedPdfData = {
            pages: [
                { zones: [{ id: 1, r: 30 }, { id: 2, r: 30 }] }
            ]
        };
        TrombinoscopeManager._currentPageIndex = 0;

        TrombinoscopeManager._updateSizeFromPercent(50);

        expect(TrombinoscopeManager._globalRadius).toBeGreaterThan(0);
        expect(TrombinoscopeManager._zones[0].r).toBe(TrombinoscopeManager._globalRadius);
        expect(TrombinoscopeManager._zones[1].r).toBe(TrombinoscopeManager._globalRadius);
        expect(TrombinoscopeManager._parsedPdfData.pages[0].zones[0].r).toBe(TrombinoscopeManager._globalRadius);
    });

    it('should render correct continuous indices on page 2 in assignment grid', () => {
        document.body.innerHTML = `
            <div id="trombiAssignmentGrid"></div>
            <span id="trombiZonesInfo"></span>
        `;

        TrombinoscopeManager._parsedPdfData = {
            numPages: 2,
            pages: [
                { studentsCount: 20, zones: new Array(20).fill({ id: 1, studentId: null }) },
                {
                    studentsCount: 2,
                    zones: [
                        { id: 21, studentId: 'trombi-student-1-0' },
                        { id: 22, studentId: 'trombi-student-1-1' }
                    ]
                }
            ],
            students: [
                { id: 'trombi-student-1-0', nom: 'MOREAU', prenom: 'Greatness' },
                { id: 'trombi-student-1-1', nom: 'MUNIER BOIVIN', prenom: 'Louis' }
            ]
        };
        TrombinoscopeManager._currentPageIndex = 1;
        TrombinoscopeManager._zones = [
            { id: 21, studentId: 'trombi-student-1-0' },
            { id: 22, studentId: 'trombi-student-1-1' }
        ];

        TrombinoscopeManager._renderAssignmentGrid();

        const grid = document.getElementById('trombiAssignmentGrid');
        const ids = grid.querySelectorAll('.assignment-id');
        expect(ids[0].textContent.trim()).toBe('#21');
        expect(ids[1].textContent.trim()).toBe('#22');

        const selects = grid.querySelectorAll('.assignment-select');
        expect(selects[0].value).toBe('trombi-student-1-0');
        expect(selects[1].value).toBe('trombi-student-1-1');
    });

    it('should clamp zoom to minimum 1.0 (100%) and update zoomOutBtn disabled state', () => {
        document.body.innerHTML = `
            <div class="trombi-content-wrapper" style="width: 100%;">
                <div id="trombiZonesOverlay"></div>
                <img id="trombiStep2Image" src="" />
            </div>
            <button id="trombiZoomOutBtn"></button>
            <span id="trombiZoomLevel">100%</span>
        `;

        TrombinoscopeManager._zoomLevel = 1.0;
        TrombinoscopeManager._zoomOut();
        expect(TrombinoscopeManager._zoomLevel).toBe(1.0);
        expect(document.getElementById('trombiZoomOutBtn').disabled).toBe(true);

        TrombinoscopeManager._zoomIn();
        expect(TrombinoscopeManager._zoomLevel).toBe(1.25);
        expect(document.getElementById('trombiZoomOutBtn').disabled).toBe(false);

        TrombinoscopeManager._zoomOut();
        expect(TrombinoscopeManager._zoomLevel).toBe(1.0);
        expect(document.getElementById('trombiZoomOutBtn').disabled).toBe(true);
    });

    it('should protect PDF mode by hiding grid sliders and restoring pristine originalZones on reset', () => {
        document.body.innerHTML = `
            <div class="trombi-image-panel"></div>
            <div id="trombiZonesOverlay"></div>
            <img id="trombiStep2Image" src="" />
            <div id="trombiAssignmentGrid"></div>
        `;

        const originalZones = [
            { id: 1, cx: 120, cy: 150, r: 40, studentId: 's1' },
            { id: 2, cx: 240, cy: 150, r: 40, studentId: 's2' }
        ];

        TrombinoscopeManager._parsedPdfData = {
            numPages: 1,
            pages: [
                {
                    studentsCount: 2,
                    zones: originalZones.map(z => ({ ...z })),
                    originalZones: originalZones.map(z => ({ ...z }))
                }
            ],
            students: [{ id: 's1', nom: 'DUPONT', prenom: 'Alice' }, { id: 's2', nom: 'DURAND', prenom: 'Bob' }]
        };
        TrombinoscopeManager._currentPageIndex = 0;
        TrombinoscopeManager._zones = originalZones.map(z => ({ ...z }));

        TrombinoscopeManager._setupControlPanel();

        // In PDF mode with detected students, advanced grid controls are in a collapsed drawer by default
        const advancedDrawer = document.getElementById('gridAdvancedControls');
        expect(advancedDrawer).not.toBeNull();
        expect(advancedDrawer.classList.contains('is-open')).toBe(false);

        // Toggle button is rendered
        const toggleBtn = document.getElementById('toggleGridToolsBtn');
        expect(toggleBtn).not.toBeNull();

        // Clicking toggle button opens the drawer
        toggleBtn.click();
        expect(advancedDrawer.classList.contains('is-open')).toBe(true);

        // Sliders exist inside drawer
        expect(document.getElementById('colsSlider')).not.toBeNull();
        expect(document.getElementById('rowsSlider')).not.toBeNull();
        expect(document.getElementById('gapHSlider')).not.toBeNull();
        expect(document.getElementById('gapVSlider')).not.toBeNull();

        // But sizeSlider, groupedDragToggle, gridResetBtn ARE rendered
        expect(document.getElementById('sizeSlider')).not.toBeNull();
        expect(document.getElementById('gridResetBtn')).not.toBeNull();

        // Simulate user moving a zone
        TrombinoscopeManager._zones[0].cx = 999;
        expect(TrombinoscopeManager._zones[0].cx).toBe(999);

        // Click Reset
        document.getElementById('gridResetBtn').click();

        // Verify original coordinates are restored
        expect(TrombinoscopeManager._zones[0].cx).toBe(120);
        expect(TrombinoscopeManager._zones[0].cy).toBe(150);
        expect(TrombinoscopeManager._zones.length).toBe(2);
    });

    it('should open advanced grid controls by default if PDF has no detected students (e.g. scanned/non-Pronote)', () => {
        document.body.innerHTML = `
            <div class="trombi-image-panel"></div>
            <div id="trombiZonesOverlay"></div>
            <img id="trombiStep2Image" src="" />
            <div id="trombiAssignmentGrid"></div>
        `;
        TrombinoscopeManager._parsedPdfData = {
            numPages: 1,
            pages: [{ studentsCount: 0, zones: [], originalZones: [] }],
            students: []
        };
        TrombinoscopeManager._currentPageIndex = 0;
        TrombinoscopeManager._zones = [];

        TrombinoscopeManager._setupControlPanel();

        const advancedDrawer = document.getElementById('gridAdvancedControls');
        expect(advancedDrawer).not.toBeNull();
        expect(advancedDrawer.classList.contains('is-open')).toBe(true);
    });

    it('should synchronize grouped drag offset and radius across all PDF pages', () => {
        const page1Zones = [
            { id: 1, cx: 100, cy: 100, r: 30 },
            { id: 2, cx: 200, cy: 100, r: 30 }
        ];
        const page2Zones = [
            { id: 21, cx: 100, cy: 100, r: 30 },
            { id: 22, cx: 200, cy: 100, r: 30 }
        ];

        TrombinoscopeManager._imageNaturalWidth = 1000;
        TrombinoscopeManager._imageNaturalHeight = 1000;
        TrombinoscopeManager._globalRadius = 30;
        TrombinoscopeManager._groupedDrag = true;
        TrombinoscopeManager._currentPageIndex = 0;
        TrombinoscopeManager._zones = page1Zones.map(z => ({ ...z }));
        TrombinoscopeManager._parsedPdfData = {
            numPages: 2,
            pages: [
                {
                    zones: page1Zones.map(z => ({ ...z })),
                    originalZones: page1Zones.map(z => ({ ...z }))
                },
                {
                    zones: page2Zones.map(z => ({ ...z })),
                    originalZones: page2Zones.map(z => ({ ...z }))
                }
            ],
            students: []
        };

        // 1. Test radius synchronization across all pages
        TrombinoscopeManager._updateSizeFromPercent(50);
        expect(TrombinoscopeManager._zones[0].r).toBe(TrombinoscopeManager._globalRadius);
        expect(TrombinoscopeManager._parsedPdfData.pages[0].zones[0].r).toBe(TrombinoscopeManager._globalRadius);
        expect(TrombinoscopeManager._parsedPdfData.pages[1].zones[0].r).toBe(TrombinoscopeManager._globalRadius);

        // 2. Test grouped drag delta propagation across pages via mouse events
        document.body.innerHTML = `
            <div id="trombiZonesOverlay" style="width: 500px; height: 500px;">
                <div class="trombi-zone" data-zone-id="1"></div>
                <div class="trombi-zone" data-zone-id="2"></div>
            </div>
            <div id="trombiAssignmentGrid"></div>
        `;
        const overlay = document.getElementById('trombiZonesOverlay');
        overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 500 });

        // Simulate mousedown on zone 1
        const mockTarget = overlay.querySelector('[data-zone-id="1"]');
        const downEvent = {
            currentTarget: mockTarget,
            clientX: 50,
            clientY: 50,
            preventDefault: () => {},
            target: { closest: () => null }
        };
        TrombinoscopeManager._handleZoneMouseDown(downEvent);

        // Simulate mousemove by +20px in natural coordinates (+10px clientX)
        const moveEvent = {
            clientX: 60,
            clientY: 55
        };
        TrombinoscopeManager._handleMouseMove(moveEvent);

        // Page 1 zones moved
        expect(TrombinoscopeManager._zones[0].cx).toBeGreaterThan(100);
        const deltaX = TrombinoscopeManager._zones[0].cx - 100;
        const deltaY = TrombinoscopeManager._zones[0].cy - 100;

        // Page 2 zones ALSO moved by the same delta!
        expect(TrombinoscopeManager._parsedPdfData.pages[1].zones[0].cx).toBeCloseTo(100 + deltaX, 2);
        expect(TrombinoscopeManager._parsedPdfData.pages[1].zones[0].cy).toBeCloseTo(100 + deltaY, 2);
    });

    it('should support _confirmImport as an alias to _handleImport and trigger on trombiConfirmBtn click', async () => {
        const handleImportSpy = vi.spyOn(TrombinoscopeManager, '_handleImport').mockResolvedValue(undefined);
        await TrombinoscopeManager._confirmImport();
        expect(handleImportSpy).toHaveBeenCalledTimes(1);

        document.body.innerHTML = '<button id="trombiConfirmBtn"></button>';
        TrombinoscopeManager.init();
        document.getElementById('trombiConfirmBtn').click();
        expect(handleImportSpy).toHaveBeenCalledTimes(2);

        handleImportSpy.mockRestore();
    });

    it('should display correct student count and update confirm button in Step 3', () => {
        TrombinoscopeManager._parsedPdfData = {
            numPages: 1,
            pages: [{ zones: [] }],
            students: [
                { id: 's1', nom: 'DUPONT', prenom: 'Jean' },
                { id: 's2', nom: 'MARTIN', prenom: 'Sophie' }
            ]
        };
        TrombinoscopeManager._zones = [
            { id: 1, studentId: 's1', cx: 100, cy: 100, r: 50 },
            { id: 2, studentId: 's2', cx: 200, cy: 200, r: 50 }
        ];

        TrombinoscopeManager._initStep3();

        const confirmInfo = document.getElementById('trombiConfirmInfo');
        const confirmBtn = document.getElementById('trombiConfirmBtn');

        expect(confirmInfo.textContent).toContain('2 élèves prêts pour l\'import');
        expect(confirmBtn.textContent).toContain('Importer 2 photos');
        expect(confirmBtn.disabled).toBe(false);
    });

    it('should display partial count when fewer photos are assigned than total students in Step 3', () => {
        TrombinoscopeManager._parsedPdfData = {
            numPages: 1,
            pages: [{ zones: [] }],
            students: [
                { id: 's1', nom: 'DUPONT', prenom: 'Jean' },
                { id: 's2', nom: 'MARTIN', prenom: 'Sophie' },
                { id: 's3', nom: 'BERNARD', prenom: 'Lucas' }
            ]
        };
        TrombinoscopeManager._zones = [
            { id: 1, studentId: 's1', cx: 100, cy: 100, r: 50 }
        ];

        TrombinoscopeManager._initStep3();

        const confirmInfo = document.getElementById('trombiConfirmInfo');
        const confirmBtn = document.getElementById('trombiConfirmBtn');

        expect(confirmInfo.textContent).toContain('1 / 3 élèves prêts pour l\'import');
        expect(confirmBtn.textContent).toContain('Importer la photo');
    });

    it('should reset confirm info and disable button when no zones are assigned in Step 3', () => {
        TrombinoscopeManager._zones = [];
        TrombinoscopeManager._parsedPdfData = null;

        TrombinoscopeManager._initStep3();

        const confirmInfo = document.getElementById('trombiConfirmInfo');
        const confirmBtn = document.getElementById('trombiConfirmBtn');

        expect(confirmInfo.textContent).toBe('');
        expect(confirmBtn.disabled).toBe(true);
        expect(confirmBtn.textContent).toContain('Importer les photos');
    });

    it('should seamlessly adopt PDF class name upon loading and reset cleanly', async () => {
        const { ClassManager } = await import('./ClassManager.js');
        const { parsePronoteTrombiPdf } = await import('../utils/PronoteTrombiParser.js');

        ClassManager.getCurrentClass = vi.fn().mockReturnValue({ id: 'c1', name: '4°3' });

        parsePronoteTrombiPdf.mockResolvedValueOnce({
            className: '4 4',
            schoolYear: '2024-2025',
            studentsCount: 2,
            students: [
                { id: 's1', nom: 'DUPONT', prenom: 'Jean' },
                { id: 's2', nom: 'MARTIN', prenom: 'Sophie' }
            ],
            numPages: 1,
            pages: [{
                width: 1000,
                height: 1400,
                studentsCount: 2,
                canvas: { toDataURL: () => 'data:image/jpeg;base64,data' },
                zones: [{ id: 1, cx: 200, cy: 300, r: 60, studentId: 's1' }]
            }]
        });

        // Initial state before loading
        TrombinoscopeManager.open();
        const badge = document.getElementById('trombiClassBadge');
        expect(badge.textContent).toBe('4°3');

        // Load PDF
        const mockFile = new File(['fake content'], 'trombi.pdf', { type: 'application/pdf' });
        await TrombinoscopeManager._loadPdf(mockFile);

        expect(badge.textContent).toBe('Classe 4 4');

        // Remove image/PDF
        TrombinoscopeManager._removeImage();
        expect(badge.textContent).toBe('4°3');
    });

    it('should display Groupe in badge when isGroup is true', async () => {
        const { parsePronoteTrombiPdf } = await import('../utils/PronoteTrombiParser.js');

        parsePronoteTrombiPdf.mockResolvedValueOnce({
            className: '3 TECHNOLOGIE G1',
            isGroup: true,
            schoolYear: '2026-2027',
            studentsCount: 1,
            students: [
                { id: 's1', nom: 'BOUKHARI', prenom: 'Sami', originClass: '3 1' }
            ],
            numPages: 1,
            pages: [{
                width: 1000,
                height: 1400,
                studentsCount: 1,
                canvas: { toDataURL: () => 'data:image/jpeg;base64,data' },
                zones: [{ id: 1, cx: 200, cy: 300, r: 60, studentId: 's1' }]
            }]
        });

        TrombinoscopeManager.open();
        const badge = document.getElementById('trombiClassBadge');

        const mockFile = new File(['fake content'], 'groupe.pdf', { type: 'application/pdf' });
        await TrombinoscopeManager._loadPdf(mockFile);

        expect(badge.textContent).toBe('Groupe 3 TECHNOLOGIE G1');
        TrombinoscopeManager._removeImage();
    });
});

describe('TrombinoscopeManager Mid-Year Student Re-upload & Data Safety', () => {
    beforeEach(() => {
        TrombinoscopeManager._reset();
        appState.generatedResults = [];
        appState.filteredResults = [];
        vi.clearAllMocks();
    });

    it('should accurately partition PDF students into newStudents and existingStudents via _getTargetClassInfo', async () => {
        const { ClassManager } = await import('./ClassManager.js');
        ClassManager.getAllClasses = vi.fn().mockReturnValue([
            { id: 'c-43', name: '4°3' }
        ]);

        appState.generatedResults = [
            {
                id: 'student-dupont',
                nom: 'DUPONT',
                prenom: 'Jean',
                classId: 'c-43',
                periods: { T1: { appreciation: 'Excellent travail, très sérieux.' } }
            },
            {
                id: 'student-martin',
                nom: 'MARTIN',
                prenom: 'Sophie',
                classId: 'c-43',
                periods: { T1: { appreciation: 'Bonne participation.' } }
            }
        ];

        TrombinoscopeManager._parsedPdfData = {
            className: '4 3',
            studentsCount: 3,
            students: [
                { id: 'pdf-s1', nom: 'DUPONT', prenom: 'Jean' },
                { id: 'pdf-s2', nom: 'MARTIN', prenom: 'Sophie' },
                { id: 'pdf-s3', nom: 'LECLERC', prenom: 'Arthur' }
            ],
            numPages: 1,
            pages: [{ zones: [] }]
        };

        const info = TrombinoscopeManager._getTargetClassInfo();

        expect(info.isUpdate).toBe(true);
        expect(info.targetClass.id).toBe('c-43');
        expect(info.existingClassStudents).toHaveLength(2);
        expect(info.existingStudents).toHaveLength(2);
        expect(info.newStudents).toHaveLength(1);
        expect(info.newStudents[0].nom).toBe('LECLERC');
        expect(info.newStudents[0].prenom).toBe('Arthur');
    });

    it('should render distinct status badges in Step 2 assignment grid and display header count pill', async () => {
        const { ClassManager } = await import('./ClassManager.js');
        ClassManager.getAllClasses = vi.fn().mockReturnValue([
            { id: 'c-43', name: '4°3' }
        ]);

        appState.generatedResults = [
            { id: 'student-dupont', nom: 'DUPONT', prenom: 'Jean', classId: 'c-43' }
        ];

        document.body.innerHTML = `
            <div class="trombi-assignment-panel-header">
                <h4>Associer les élèves aux zones</h4>
            </div>
            <div id="trombiAssignmentGrid"></div>
            <span id="trombiZonesInfo"></span>
        `;

        TrombinoscopeManager._parsedPdfData = {
            className: '4 3',
            studentsCount: 2,
            students: [
                { id: 'pdf-s1', nom: 'DUPONT', prenom: 'Jean' },
                { id: 'pdf-s2', nom: 'LECLERC', prenom: 'Arthur' }
            ],
            numPages: 1,
            pages: [{
                studentsCount: 2,
                zones: [
                    { id: 1, studentId: 'pdf-s1' },
                    { id: 2, studentId: 'pdf-s2' }
                ]
            }]
        };
        TrombinoscopeManager._currentPageIndex = 0;
        TrombinoscopeManager._zones = [
            { id: 1, studentId: 'pdf-s1' },
            { id: 2, studentId: 'pdf-s2' }
        ];

        TrombinoscopeManager._renderAssignmentGrid();

        const headerPill = document.querySelector('.trombi-header-count-pill');
        expect(headerPill).not.toBeNull();
        expect(headerPill.textContent).toContain('+1 nouveau');

        const rows = document.querySelectorAll('.assignment-row');
        expect(rows.length).toBe(2);

        // First row is existing student DUPONT Jean (no badge to avoid visual clutter)
        const badgeRow1 = rows[0].querySelector('.trombi-student-badge');
        expect(badgeRow1).toBeNull();

        // Second row is new mid-year student LECLERC Arthur
        const badgeRow2 = rows[1].querySelector('.trombi-student-badge');
        expect(badgeRow2).not.toBeNull();
        expect(badgeRow2.classList.contains('is-new')).toBe(true);
        expect(badgeRow2.textContent).toContain('Nouveau');
    });

    it('should render reassurance banner, toggle for existing photos, and dynamic button label in Step 3 for mid-year re-upload', async () => {
        const { ClassManager } = await import('./ClassManager.js');
        ClassManager.getAllClasses = vi.fn().mockReturnValue([
            { id: 'c-43', name: '4°3' }
        ]);

        appState.generatedResults = [
            { id: 'student-dupont', nom: 'DUPONT', prenom: 'Jean', classId: 'c-43' }
        ];

        document.body.innerHTML = `
            <div id="trombiStep3">
                <div id="trombiReassuranceBanner"></div>
                <div id="trombiPreviewGrid"></div>
                <div id="trombiConfirmInfo"></div>
                <button id="trombiConfirmBtn"></button>
            </div>
        `;

        TrombinoscopeManager._parsedPdfData = {
            className: '4 3',
            studentsCount: 2,
            students: [
                { id: 'pdf-s1', nom: 'DUPONT', prenom: 'Jean' },
                { id: 'pdf-s2', nom: 'LECLERC', prenom: 'Arthur' }
            ],
            numPages: 1,
            pages: [{
                studentsCount: 2,
                zones: [
                    { id: 1, studentId: 'pdf-s1' },
                    { id: 2, studentId: 'pdf-s2' }
                ]
            }]
        };
        TrombinoscopeManager._currentPageIndex = 0;
        TrombinoscopeManager._zones = [
            { id: 1, studentId: 'pdf-s1' },
            { id: 2, studentId: 'pdf-s2' }
        ];

        TrombinoscopeManager._initStep3();

        const banner = document.getElementById('trombiReassuranceBanner');
        expect(banner.style.display).not.toBe('none');
        expect(banner.textContent).toContain('Données pédagogiques protégées');
        expect(banner.textContent).toContain('strictement conservés');

        const toggle = banner.querySelector('#trombiUpdateExistingToggle');
        expect(toggle).not.toBeNull();
        expect(toggle.checked).toBe(false); // Unchecked by default when new students are detected

        const confirmBtn = document.getElementById('trombiConfirmBtn');
        // Default: Add the new student only
        expect(confirmBtn.textContent).toContain('Ajouter');
        expect(confirmBtn.textContent).toContain('Arthur');

        const previewItems = document.querySelectorAll('.preview-item');
        expect(previewItems.length).toBe(2);
        // Existing student has no badge and is dimmed
        expect(previewItems[0].querySelector('.trombi-preview-badge')).toBeNull();
        expect(previewItems[0].classList.contains('is-dimmed')).toBe(true);
        // New student has the Nouveau badge and is not dimmed
        expect(previewItems[1].querySelector('.trombi-preview-badge.is-new')).not.toBeNull();
        expect(previewItems[1].classList.contains('is-dimmed')).toBe(false);

        // Toggle ON: update existing photos
        toggle.checked = true;
        toggle.dispatchEvent(new Event('change'));

        expect(confirmBtn.textContent).toContain('Importer (1 nouveau, 2 photos)');
        expect(previewItems[0].classList.contains('is-dimmed')).toBe(false);
    });

    it('should preserve existing student data and photos completely by default when adding new student', async () => {
        const { ClassManager } = await import('./ClassManager.js');
        const { UI } = await import('./UIManager.js');

        const existingStudent = {
            id: 'student-dupont',
            nom: 'DUPONT',
            prenom: 'Jean',
            classId: 'c-43',
            studentPhoto: { data: 'data:old-photo', source: 'manual' },
            periods: {
                T1: {
                    appreciation: 'Excellent travail conservé intact.',
                    grades: [18, 19]
                }
            },
            journalEntries: [{ date: '2024-10-15', note: 'Observation conservée' }]
        };

        appState.generatedResults = [existingStudent];

        ClassManager.getAllClasses = vi.fn().mockReturnValue([
            { id: 'c-43', name: '4°3' }
        ]);
        ClassManager.getCurrentClass = vi.fn().mockReturnValue({ id: 'c-43', name: '4°3' });

        TrombinoscopeManager._parsedPdfData = {
            className: '4 3',
            studentsCount: 2,
            students: [
                { id: 'pdf-s1', nom: 'DUPONT', prenom: 'Jean' },
                { id: 'pdf-s2', nom: 'LECLERC', prenom: 'Arthur' }
            ],
            numPages: 1,
            pages: [{
                width: 1000,
                height: 1400,
                studentsCount: 2,
                zones: [
                    { id: 1, studentId: 'pdf-s1', cx: 100, cy: 100, r: 40 },
                    { id: 2, studentId: 'pdf-s2', cx: 200, cy: 100, r: 40 }
                ]
            }]
        };
        TrombinoscopeManager._zones = [
            { id: 1, studentId: 'pdf-s1', cx: 100, cy: 100, r: 40 },
            { id: 2, studentId: 'pdf-s2', cx: 200, cy: 100, r: 40 }
        ];

        // Default: _updateExistingPhotos is false (or not set)
        TrombinoscopeManager._updateExistingPhotos = false;
        await TrombinoscopeManager._handleImport();

        // 1. Existing student was preserved intact: including old photo!
        const preservedDupont = appState.generatedResults.find(r => r.id === 'student-dupont');
        expect(preservedDupont).toBeDefined();
        expect(preservedDupont.periods.T1.appreciation).toBe('Excellent travail conservé intact.');
        expect(preservedDupont.periods.T1.grades).toEqual([18, 19]);
        expect(preservedDupont.studentPhoto.data).toBe('data:old-photo');

        // 2. New student LECLERC was created and appended
        const newLeclerc = appState.generatedResults.find(r => r.nom === 'LECLERC');
        expect(newLeclerc).toBeDefined();
        expect(newLeclerc.prenom).toBe('Arthur');
        expect(newLeclerc.classId).toBe('c-43');

        // 3. Notification confirms safe import preserving existing photos
        expect(UI.showNotification).toHaveBeenCalledWith(
            expect.stringContaining('1 nouvel élève ajouté • Photos existantes et données conservées'),
            'success'
        );
    });

    it('should update all photos when _updateExistingPhotos is explicitly enabled', async () => {
        const { ClassManager } = await import('./ClassManager.js');
        const { UI } = await import('./UIManager.js');

        const existingStudent = {
            id: 'student-dupont',
            nom: 'DUPONT',
            prenom: 'Jean',
            classId: 'c-43',
            studentPhoto: { data: 'data:old-photo', source: 'manual' },
            periods: { T1: { appreciation: 'Bien' } }
        };

        appState.generatedResults = [existingStudent];
        ClassManager.getAllClasses = vi.fn().mockReturnValue([{ id: 'c-43', name: '4°3' }]);
        ClassManager.getCurrentClass = vi.fn().mockReturnValue({ id: 'c-43', name: '4°3' });

        TrombinoscopeManager._parsedPdfData = {
            className: '4 3',
            studentsCount: 2,
            students: [
                { id: 'pdf-s1', nom: 'DUPONT', prenom: 'Jean' },
                { id: 'pdf-s2', nom: 'LECLERC', prenom: 'Arthur' }
            ],
            numPages: 1,
            pages: [{
                width: 1000,
                height: 1400,
                studentsCount: 2,
                zones: [
                    { id: 1, studentId: 'pdf-s1', cx: 100, cy: 100, r: 40 },
                    { id: 2, studentId: 'pdf-s2', cx: 200, cy: 100, r: 40 }
                ]
            }]
        };
        TrombinoscopeManager._zones = [
            { id: 1, studentId: 'pdf-s1', cx: 100, cy: 100, r: 40 },
            { id: 2, studentId: 'pdf-s2', cx: 200, cy: 100, r: 40 }
        ];

        TrombinoscopeManager._updateExistingPhotos = true;
        await TrombinoscopeManager._handleImport();

        expect(UI.showNotification).toHaveBeenCalledWith(
            expect.stringContaining('1 nouvel élève ajouté, 2 photos importées • Données conservées'),
            'success'
        );
    });

    it('should render clean student names without Inscrit/Nouveau pollution in Step 2 options and highlight new student row', async () => {
        const { ClassManager } = await import('./ClassManager.js');

        const existingStudent = {
            id: 'student-noel',
            nom: 'NOEL',
            prenom: 'Johnas',
            classId: 'c-43'
        };

        appState.generatedResults = [existingStudent];
        ClassManager.getAllClasses = vi.fn().mockReturnValue([{ id: 'c-43', name: '4°3' }]);
        ClassManager.getCurrentClass = vi.fn().mockReturnValue({ id: 'c-43', name: '4°3' });

        TrombinoscopeManager._parsedPdfData = {
            className: '4 3',
            studentsCount: 2,
            students: [
                { id: 'pdf-s1', nom: 'NOEL', prenom: 'Johnas' },
                { id: 'pdf-s2', nom: 'PAILLARD', prenom: 'Léonie' }
            ],
            numPages: 1,
            pages: [{
                width: 1000,
                height: 1400,
                studentsCount: 2,
                zones: [
                    { id: 1, studentId: 'pdf-s1', cx: 100, cy: 100, r: 40 },
                    { id: 2, studentId: 'pdf-s2', cx: 200, cy: 100, r: 40 }
                ]
            }]
        };
        TrombinoscopeManager._zones = [
            { id: 1, studentId: 'pdf-s1', cx: 100, cy: 100, r: 40 },
            { id: 2, studentId: 'pdf-s2', cx: 200, cy: 100, r: 40 }
        ];

        document.body.innerHTML = `
            <div class="trombi-assignment-panel-header"><h4>Associer les élèves</h4></div>
            <div id="trombiAssignmentGrid"></div>
            <span id="trombiZonesInfo"></span>
        `;

        TrombinoscopeManager._renderAssignmentGrid();

        const grid = document.getElementById('trombiAssignmentGrid');
        const rows = grid.querySelectorAll('.assignment-row');
        expect(rows.length).toBe(2);

        // Row 1 (Existing student NOEL Johnas):
        const row1 = rows[0];
        expect(row1.classList.contains('is-new-student')).toBe(false);
        expect(row1.querySelector('.trombi-student-badge.is-new')).toBeNull();

        const row1Select = row1.querySelector('select');
        const row1OptionTexts = Array.from(row1Select.options).map(o => o.textContent.trim());
        expect(row1OptionTexts).toContain('NOEL Johnas');
        expect(row1OptionTexts.some(t => t.includes('Inscrit') || t.includes('Nouveau'))).toBe(false);

        // Row 2 (New student PAILLARD Léonie):
        const row2 = rows[1];
        expect(row2.classList.contains('is-new-student')).toBe(true);
        expect(row2.querySelector('.trombi-student-badge.is-new')).not.toBeNull();
        expect(row2.querySelector('.trombi-student-badge.is-new').textContent).toContain('Nouveau');

        const row2Select = row2.querySelector('select');
        const row2OptionTexts = Array.from(row2Select.options).map(o => o.textContent.trim());
        expect(row2OptionTexts).toContain('PAILLARD Léonie');
        expect(row2OptionTexts.some(t => t.includes('Inscrit') || t.includes('Nouveau'))).toBe(false);
    });

    it('should extract all photos and rename empty active class on first-time PDF import after Step 3', async () => {
        const { ClassManager } = await import('./ClassManager.js');
        const { StudentPhotoManager } = await import('./StudentPhotoManager.js');
        const { UI } = await import('./UIManager.js');

        appState.generatedResults = [];
        const emptyCurrentClass = { id: 'c-new', name: 'Nouvelle classe', year: '2025-2026' };
        ClassManager.getAllClasses = vi.fn().mockReturnValue([emptyCurrentClass]);
        ClassManager.getCurrentClass = vi.fn().mockReturnValue(emptyCurrentClass);
        ClassManager.updateClass = vi.fn();
        StudentPhotoManager.bulkAssignPhotos.mockResolvedValue(2);

        document.body.innerHTML = `
            <div id="trombiStep3">
                <div id="trombiReassuranceBanner"></div>
                <div id="trombiPreviewGrid"></div>
                <div id="trombiConfirmInfo"></div>
                <button id="trombiConfirmBtn"></button>
            </div>
        `;

        const mockCanvas = { width: 1000, height: 1400, getContext: vi.fn() };
        TrombinoscopeManager._parsedPdfData = {
            className: '5 1',
            schoolYear: '2026-2027',
            studentsCount: 2,
            students: [
                { id: 'pdf-s1', nom: 'AUBERT', prenom: 'Noe', photoData: 'data:aubert' },
                { id: 'pdf-s2', nom: 'BOUILLOT', prenom: 'Agathe', photoData: 'data:bouillot' }
            ],
            numPages: 1,
            pages: [{
                width: 1000,
                height: 1400,
                canvas: mockCanvas,
                studentsCount: 2,
                zones: [
                    { id: 1, studentId: 'pdf-s1', cx: 100, cy: 100, r: 40 },
                    { id: 2, studentId: 'pdf-s2', cx: 200, cy: 100, r: 40 }
                ]
            }]
        };
        TrombinoscopeManager._zones = TrombinoscopeManager._parsedPdfData.pages[0].zones;

        // Go through Step 3 first (simulating normal wizard progression)
        TrombinoscopeManager._initStep3();
        expect(TrombinoscopeManager._updateExistingPhotos).toBe(true);

        await TrombinoscopeManager._handleImport();

        // Empty active class was renamed to the PDF class name
        expect(ClassManager.updateClass).toHaveBeenCalledWith('c-new', {
            name: '5 1',
            year: '2026-2027'
        });

        // Both students were created and BOTH photos were extracted and assigned
        expect(appState.generatedResults).toHaveLength(2);
        expect(StudentPhotoManager.bulkAssignPhotos).toHaveBeenCalledWith([
            { studentId: 'mock-student-AUBERT', photoData: expect.any(String) },
            { studentId: 'mock-student-BOUILLOT', photoData: expect.any(String) }
        ]);

        // Initial import notification is shown (not the mid-year "Photos existantes conservées" message)
        expect(UI.showNotification).toHaveBeenCalledWith('2 photos importées avec succès', 'success');
    });

    it('should extract photo for newly added student during mid-year re-upload when _updateExistingPhotos is false', async () => {
        const { ClassManager } = await import('./ClassManager.js');
        const { StudentPhotoManager } = await import('./StudentPhotoManager.js');

        const existingStudent = {
            id: 'student-dupont',
            nom: 'DUPONT',
            prenom: 'Jean',
            classId: 'c-43',
            studentPhoto: { data: 'data:old-photo', source: 'manual' }
        };
        appState.generatedResults = [existingStudent];
        ClassManager.getAllClasses = vi.fn().mockReturnValue([{ id: 'c-43', name: '4°3' }]);
        ClassManager.getCurrentClass = vi.fn().mockReturnValue({ id: 'c-43', name: '4°3' });
        StudentPhotoManager.bulkAssignPhotos.mockResolvedValue(1);

        const mockCanvas = { width: 1000, height: 1400, getContext: vi.fn() };
        TrombinoscopeManager._parsedPdfData = {
            className: '4 3',
            studentsCount: 2,
            students: [
                { id: 'pdf-s1', nom: 'DUPONT', prenom: 'Jean', photoData: 'data:dupont-new' },
                { id: 'pdf-s2', nom: 'LECLERC', prenom: 'Arthur', photoData: 'data:leclerc-new' }
            ],
            numPages: 1,
            pages: [{
                width: 1000,
                height: 1400,
                canvas: mockCanvas,
                studentsCount: 2,
                zones: [
                    { id: 1, studentId: 'pdf-s1', cx: 100, cy: 100, r: 40 },
                    { id: 2, studentId: 'pdf-s2', cx: 200, cy: 100, r: 40 }
                ]
            }]
        };
        TrombinoscopeManager._zones = TrombinoscopeManager._parsedPdfData.pages[0].zones;
        TrombinoscopeManager._updateExistingPhotos = false;

        await TrombinoscopeManager._handleImport();

        // Only the new student's photo is extracted and assigned; existing student's photo is skipped
        expect(StudentPhotoManager.bulkAssignPhotos).toHaveBeenCalledWith([
            { studentId: 'mock-student-LECLERC', photoData: 'data:leclerc-new' }
        ]);
    });

    it('should not treat students of the active class as existing when importing an unknown group', async () => {
        const { ClassManager } = await import('./ClassManager.js');

        appState.generatedResults = [
            { id: 'student-dupont', nom: 'DUPONT', prenom: 'Jean', classId: 'c-31' }
        ];
        ClassManager.getAllClasses = vi.fn().mockReturnValue([{ id: 'c-31', name: '3°1' }]);
        ClassManager.getCurrentClass = vi.fn().mockReturnValue({ id: 'c-31', name: '3°1' });

        TrombinoscopeManager._parsedPdfData = {
            className: '3 TECHNOLOGIE G1',
            isGroup: true,
            students: [
                { id: 'pdf-s1', nom: 'DUPONT', prenom: 'Jean' },
                { id: 'pdf-s2', nom: 'MARTIN', prenom: 'Sophie' }
            ],
            numPages: 1,
            pages: [{ zones: [] }]
        };

        const info = TrombinoscopeManager._getTargetClassInfo();

        expect(info.targetClass).toBeUndefined();
        expect(info.existingClassStudents).toEqual([]);
        expect(info.isUpdate).toBe(false);
        expect(info.newStudents).toHaveLength(2);
    });
});

describe('TrombinoscopeManager Undo / Redo History State Machine', () => {
    beforeEach(() => {
        TrombinoscopeManager._reset();
        document.body.innerHTML = `
            <div id="trombiWizardModal" class="visible"></div>
            <div class="trombi-image-panel"></div>
            <div id="trombiZonesOverlay"></div>
            <img id="trombiStep2Image" src="" />
            <div id="trombiAssignmentGrid"></div>
        `;
        TrombinoscopeManager._currentStep = 2;
        TrombinoscopeManager._imageNaturalWidth = 1000;
        TrombinoscopeManager._imageNaturalHeight = 1000;
        TrombinoscopeManager._globalRadius = 40;
        TrombinoscopeManager._zones = [
            { id: 1, cx: 100, cy: 100, r: 40, studentId: 's1' }
        ];
        TrombinoscopeManager._setupControlPanel();
        TrombinoscopeManager._updateUndoButton();
    });

    it('should undo and redo zone and slider adjustments while updating button disabled states', () => {
        const undoBtn = document.getElementById('trombiUndoBtn');
        const redoBtn = document.getElementById('trombiRedoBtn');
        expect(undoBtn.disabled).toBe(true);
        expect(redoBtn.disabled).toBe(true);

        // Save initial state and apply change
        TrombinoscopeManager._saveState();
        TrombinoscopeManager._zones[0].cx = 250;
        TrombinoscopeManager._globalRadius = 60;

        expect(undoBtn.disabled).toBe(false);
        expect(redoBtn.disabled).toBe(true);

        // Undo restores initial state and enables Redo
        TrombinoscopeManager._undo();
        expect(TrombinoscopeManager._zones[0].cx).toBe(100);
        expect(TrombinoscopeManager._globalRadius).toBe(40);
        expect(undoBtn.disabled).toBe(true);
        expect(redoBtn.disabled).toBe(false);

        // Redo reapplies change and enables Undo
        TrombinoscopeManager._redo();
        expect(TrombinoscopeManager._zones[0].cx).toBe(250);
        expect(TrombinoscopeManager._globalRadius).toBe(60);
        expect(undoBtn.disabled).toBe(false);
        expect(redoBtn.disabled).toBe(true);
    });

    it('should clear redo stack when a new action is recorded after an undo', () => {
        const redoBtn = document.getElementById('trombiRedoBtn');

        TrombinoscopeManager._saveState();
        TrombinoscopeManager._zones[0].cx = 200;

        TrombinoscopeManager._undo();
        expect(TrombinoscopeManager._redoHistory.length).toBe(1);
        expect(redoBtn.disabled).toBe(false);

        // New edit branches history and clears redo stack
        TrombinoscopeManager._saveState();
        TrombinoscopeManager._zones[0].cx = 300;
        expect(TrombinoscopeManager._redoHistory.length).toBe(0);
        expect(redoBtn.disabled).toBe(true);
    });

    it('should safely no-op on empty undo/redo stacks and handle Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z shortcuts', () => {
        // Safe no-op when empty
        expect(() => TrombinoscopeManager._undo()).not.toThrow();
        expect(() => TrombinoscopeManager._redo()).not.toThrow();

        TrombinoscopeManager._saveState();
        TrombinoscopeManager._zones[0].cy = 400;

        // Ctrl+Z -> Undo
        TrombinoscopeManager._handleKeyDown(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
        expect(TrombinoscopeManager._zones[0].cy).toBe(100);

        // Ctrl+Y -> Redo
        TrombinoscopeManager._handleKeyDown(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true }));
        expect(TrombinoscopeManager._zones[0].cy).toBe(400);

        // Ctrl+Z -> Undo, then Ctrl+Shift+Z -> Redo
        TrombinoscopeManager._handleKeyDown(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
        expect(TrombinoscopeManager._zones[0].cy).toBe(100);
        TrombinoscopeManager._handleKeyDown(new KeyboardEvent('keydown', { key: 'Z', ctrlKey: true, shiftKey: true }));
        expect(TrombinoscopeManager._zones[0].cy).toBe(400);
    });
});

describe('TrombinoscopeManager Auto-Grid Detection & Calibration', () => {
    const mockAnalysisCanvas = (rgba, size = 150) => {
        const origCreateElement = document.createElement.bind(document);
        return vi.spyOn(document, 'createElement').mockImplementation((tag) => {
            if (tag === 'canvas') {
                return {
                    width: size,
                    height: size,
                    getContext: () => ({
                        drawImage: vi.fn(),
                        getImageData: () => ({ data: rgba })
                    })
                };
            }
            return origCreateElement(tag);
        });
    };

    beforeEach(() => {
        TrombinoscopeManager._reset();
    });

    it('should bridge internal micro-dips inside a face column and discard thin text rows in _analyzeProjection', () => {
        const size = 150;
        const gray = new Uint8Array(size * size).fill(220);

        // Paint 4 columns (14..33, 50..66, 82..101 with a 4px uniform dip at 90..93, 118..134)
        // across 2 rows (13..55 with a 3px dip at 34..36, and 82..125)
        const xRanges = [
            [14, 33],
            [50, 66],
            [82, 89],
            [94, 101], // 4px internal dip (90..93) inside column 3
            [118, 134]
        ];
        const yRanges = [
            [13, 33],
            [37, 55],  // 3px internal dip (34..36) inside row 1
            [64, 72],  // 9px horizontal text caption row ("BERNARD Thomas...") -> must be discarded (< 50% of 43px photo row)
            [82, 125]
        ];

        for (const [y0, y1] of yRanges) {
            for (let y = y0; y <= y1; y++) {
                for (const [x0, x1] of xRanges) {
                    for (let x = x0; x <= x1; x++) {
                        // High vertical & horizontal contrast pattern inside avatar blocks
                        gray[y * size + x] = ((x + y) % 2 === 0) ? 25 : 245;
                    }
                }
            }
        }

        const xSegs = TrombinoscopeManager._analyzeProjection(gray, size, 'x');
        const ySegs = TrombinoscopeManager._analyzeProjection(gray, size, 'y');

        expect(xSegs).toHaveLength(4);
        expect(ySegs).toHaveLength(2);
    });

    it('should detect 4x2 grid (not 5x12) on 16:9 photo grids like sample-trombinoscope and calibrate zone centers', () => {
        document.body.innerHTML = `
            <div class="trombi-image-panel"></div>
            <div id="trombiZonesOverlay"></div>
            <img id="trombiStep2Image" src="data:sample" />
            <div id="trombiAssignmentGrid"></div>
            <span id="trombiZonesInfo"></span>
        `;

        const img = document.getElementById('trombiStep2Image');
        Object.defineProperty(img, 'complete', { value: true, configurable: true });
        Object.defineProperty(img, 'naturalWidth', { value: 1024, configurable: true });
        Object.defineProperty(img, 'naturalHeight', { value: 558, configurable: true });

        TrombinoscopeManager._imageNaturalWidth = 1024;
        TrombinoscopeManager._imageNaturalHeight = 558;

        // Build synthetic 150x150 RGBA buffer matching sample-trombinoscope's 4x2 avatar layout
        const size = 150;
        const rgba = new Uint8ClampedArray(size * size * 4).fill(220);
        const xCols = [[14, 33], [50, 66], [82, 89], [94, 101], [118, 134]];
        const yRows = [[13, 33], [38, 55], [64, 72], [82, 125]];

        for (const [y0, y1] of yRows) {
            for (let y = y0; y <= y1; y++) {
                for (const [x0, x1] of xCols) {
                    for (let x = x0; x <= x1; x++) {
                        const idx = (y * size + x) * 4;
                        const val = ((x + y) % 2 === 0) ? 20 : 240;
                        rgba[idx] = val;
                        rgba[idx + 1] = val;
                        rgba[idx + 2] = val;
                        rgba[idx + 3] = 255;
                    }
                }
            }
        }

        const createElementSpy = mockAnalysisCanvas(rgba, size);

        try {
            TrombinoscopeManager._setupControlPanel();

            expect(TrombinoscopeManager._gridCols).toBe(4);
            expect(TrombinoscopeManager._gridRows).toBe(2);
            expect(TrombinoscopeManager._zones).toHaveLength(8);

            // First zone should be calibrated near the detected first avatar center (~164px, ~128px), not default cell center (128, 139.5)
            expect(TrombinoscopeManager._zones[0].cx).toBeCloseTo(164.2, 0);
            expect(TrombinoscopeManager._zones[0].cy).toBeCloseTo(128.3, 0);
            expect(TrombinoscopeManager._globalRadius).toBeCloseTo(88.3, 0);
            expect(TrombinoscopeManager._gapH).toBeCloseTo(-9, 1);
            expect(TrombinoscopeManager._gapV).toBeCloseTo(-7.5, 1);

            // Moving zone 0 and clicking Reset restores calibrated 4x2 grid
            TrombinoscopeManager._zones[0].cx = 500;
            document.getElementById('gridResetBtn').click();
            expect(TrombinoscopeManager._zones).toHaveLength(8);
            expect(TrombinoscopeManager._zones[0].cx).toBeCloseTo(164.2, 0);
        } finally {
            createElementSpy.mockRestore();
        }
    });

    it('should preserve compact list row estimation (cellRatio 4.25) when wide image has narrow avatar segments', () => {
        document.body.innerHTML = `<img id="trombiStep2Image" src="data:list" />`;
        const img = document.getElementById('trombiStep2Image');
        Object.defineProperty(img, 'complete', { value: true, configurable: true });
        Object.defineProperty(img, 'naturalWidth', { value: 1600, configurable: true });
        Object.defineProperty(img, 'naturalHeight', { value: 900, configurable: true });

        const size = 150;
        const rgba = new Uint8ClampedArray(size * size * 4).fill(240);
        // 3 columns of very narrow avatar strips (width = 6px out of 50px column = 12% fill ratio < 35%)
        const narrowCols = [[8, 13], [58, 63], [108, 113]];
        for (let y = 10; y < 140; y++) {
            for (const [x0, x1] of narrowCols) {
                for (let x = x0; x <= x1; x++) {
                    const idx = (y * size + x) * 4;
                    const val = (y % 2 === 0) ? 15 : 245;
                    rgba[idx] = val;
                    rgba[idx + 1] = val;
                    rgba[idx + 2] = val;
                    rgba[idx + 3] = 255;
                }
            }
        }

        const createElementSpy = mockAnalysisCanvas(rgba, size);

        try {
            const detected = TrombinoscopeManager._detectGridFromImage();
            expect(detected).not.toBeNull();
            expect(detected.cols).toBe(3);
            // 3 * (900 / 1600) * 4.25 = 7.17 -> 7 rows
            expect(detected.rows).toBe(7);
        } finally {
            createElementSpy.mockRestore();
        }
    });

    it('should update zoomInBtn disabled state at max zoom (2.5), swap zoomFitBtn icon, and clean up FLIP transition', () => {
        document.body.innerHTML = `
            <div class="trombi-image-panel">
                <div class="trombi-viewport" style="width: 800px; height: 600px;">
                    <div class="trombi-content-wrapper" style="width: 400px; height: 500px;">
                        <img id="trombiStep2Image" src="" />
                        <div id="trombiZonesOverlay"></div>
                    </div>
                </div>
            </div>
            <button id="trombiZoomOutBtn"></button>
            <button id="trombiZoomInBtn"></button>
            <button id="trombiZoomFitBtn"><iconify-icon icon="ph:arrows-out-simple"></iconify-icon></button>
            <span id="trombiZoomLevel">100%</span>
        `;

        const wrapper = document.querySelector('.trombi-content-wrapper');
        let currentRect = { left: 200, top: 50, width: 400, height: 500 };
        wrapper.getBoundingClientRect = () => currentRect;

        TrombinoscopeManager._imageNaturalWidth = 800;
        TrombinoscopeManager._imageNaturalHeight = 1000;
        TrombinoscopeManager._zoomLevel = 1.0;
        TrombinoscopeManager._applyZoom();

        const zoomInBtn = document.getElementById('trombiZoomInBtn');
        const zoomFitBtn = document.getElementById('trombiZoomFitBtn');
        const fitIcon = zoomFitBtn.querySelector('iconify-icon');

        expect(zoomInBtn.disabled).toBe(false);
        expect(fitIcon.getAttribute('icon')).toBe('ph:arrows-out-simple');

        // Simulate FLIP transition when zooming in to max (2.5)
        currentRect = { left: 100, top: 0, width: 600, height: 750 };
        TrombinoscopeManager._setZoomLevel(2.5);
        expect(TrombinoscopeManager._zoomLevel).toBe(2.5);
        expect(zoomInBtn.disabled).toBe(true);
        expect(fitIcon.getAttribute('icon')).toBe('ph:arrows-in-simple');
        expect(zoomFitBtn.classList.contains('zoom-icon-pop')).toBe(true);

        // Verify FLIP cleanup on transitionend
        TrombinoscopeManager._animateSheetFLIP({ left: 200, top: 50, width: 400, height: 500 }, { lockViewportOverflow: true });
        expect(wrapper.style.transform).toBe('translate3d(0, 0, 0) scale(1, 1)');
        const ev = new Event('transitionend');
        Object.defineProperty(ev, 'propertyName', { value: 'transform' });
        wrapper.dispatchEvent(ev);
        expect(wrapper.style.transform).toBe('');
    });

    it('should not oscillate or overflow horizontally when clicking Pleine Largeur with the grid drawer open on the sample image', () => {
        document.body.innerHTML = `
            <div class="trombi-image-panel" id="trombiImageWithZones">
                <div class="trombi-viewport" style="padding: 16px;">
                    <div class="trombi-content-wrapper">
                        <img id="trombiStep2Image" src="" />
                        <div id="trombiZonesOverlay"></div>
                    </div>
                </div>
                <div class="grid-advanced-controls is-open" id="gridAdvancedControls"></div>
            </div>
            <button id="trombiZoomOutBtn"></button>
            <button id="trombiZoomInBtn"></button>
            <button id="trombiZoomFitBtn"><iconify-icon icon="ph:arrows-out-simple"></iconify-icon></button>
            <span id="trombiZoomLevel">100%</span>
        `;

        const viewport = document.querySelector('.trombi-viewport');
        const drawer = document.getElementById('gridAdvancedControls');
        const wrapper = document.querySelector('.trombi-content-wrapper');

        // Outer viewport layout box remains constant (885 x 520), drawer height = 68
        Object.defineProperty(viewport, 'offsetWidth', { value: 885, configurable: true });
        Object.defineProperty(viewport, 'offsetHeight', { value: 520, configurable: true });
        Object.defineProperty(viewport, 'clientWidth', { value: 885, configurable: true });
        Object.defineProperty(viewport, 'clientHeight', { value: 520, configurable: true });
        Object.defineProperty(drawer, 'offsetHeight', { value: 68, configurable: true });

        // Sample image dimensions (1024 x 558)
        TrombinoscopeManager._imageNaturalWidth = 1024;
        TrombinoscopeManager._imageNaturalHeight = 558;
        TrombinoscopeManager._zoomLevel = 1.0;
        TrombinoscopeManager._applyZoom();

        // Click "Pleine largeur"
        TrombinoscopeManager._zoomToggleFit();
        expect(TrombinoscopeManager._zoomLevel).toBeGreaterThan(1.0);

        const widthBeforeScrollbar = wrapper.style.width;
        const heightBeforeScrollbar = wrapper.style.height;

        // Width must fit inside clientWidth with a 6px vertical scrollbar and 32px horizontal padding (885 - 6 - 32 = 847)
        expect(parseFloat(widthBeforeScrollbar)).toBeLessThanOrEqual(885 - 6 - 32);

        // Simulate vertical/horizontal scrollbars appearing in zoomed mode (clientWidth/clientHeight shrink while offsetWidth/offsetHeight stay fixed)
        Object.defineProperty(viewport, 'clientWidth', { value: 879, configurable: true });
        Object.defineProperty(viewport, 'clientHeight', { value: 514, configurable: true });

        // Re-applying zoom must produce identical dimensions (zero oscillation)
        TrombinoscopeManager._applyZoom();
        expect(wrapper.style.width).toBe(widthBeforeScrollbar);
        expect(wrapper.style.height).toBe(heightBeforeScrollbar);
        expect(TrombinoscopeManager._lastViewportW).toBe(885);
        expect(TrombinoscopeManager._lastViewportH).toBe(520);
    });

    it('should scale smoothly without FLIP jitter or deltaY=0 oscillation during trackpad pinch (ctrl+wheel)', () => {
        document.body.innerHTML = `
            <div class="trombi-image-panel">
                <div id="trombiImageWithZones"></div>
                <div id="trombiAssignmentGrid"></div>
            </div>
        `;

        TrombinoscopeManager._imageSrc = 'data:image/png;base64,fake';
        TrombinoscopeManager._imageNaturalWidth = 1024;
        TrombinoscopeManager._imageNaturalHeight = 558;
        TrombinoscopeManager._zoomLevel = 1.0;
        TrombinoscopeManager._initStep2();

        const panel = document.querySelector('.trombi-image-panel');
        const viewport = document.querySelector('.trombi-viewport');
        const wrapper = document.querySelector('.trombi-content-wrapper');
        Object.defineProperty(viewport, 'offsetWidth', { value: 885, configurable: true });
        Object.defineProperty(viewport, 'offsetHeight', { value: 520, configurable: true });
        wrapper.getBoundingClientRect = () => ({ left: 100, top: 80, width: 770, height: 420 });

        // Simulate small trackpad pinch-out wheel event (deltaY = -5)
        const wheelOut = new WheelEvent('wheel', { deltaY: -5, ctrlKey: true, clientX: 400, clientY: 280, cancelable: true });
        panel.dispatchEvent(wheelOut);

        expect(wheelOut.defaultPrevented).toBe(true);
        const zoomAfterFirstPinch = TrombinoscopeManager._zoomLevel;
        expect(zoomAfterFirstPinch).toBeGreaterThan(1.0);
        expect(zoomAfterFirstPinch).toBeLessThan(1.1);
        // Must NOT trigger a 360ms FLIP animation during continuous trackpad pinch
        expect(TrombinoscopeManager._zoomAnimCleanup).toBeNull();

        // Simulate horizontal trackpad packet with deltaY = 0 (must NOT zoom out!)
        const wheelZero = new WheelEvent('wheel', { deltaY: 0, deltaX: -4, ctrlKey: true, cancelable: true });
        panel.dispatchEvent(wheelZero);
        expect(TrombinoscopeManager._zoomLevel).toBe(zoomAfterFirstPinch);
    });

    describe('Step 2 Assignment Panel UX, Smart Filter, Swap & Reversible Shift', () => {
        beforeEach(() => {
            TrombinoscopeManager._reset();
        });

        it('should auto-uncheck "Sans photo" when 100% of students already have a photo and hide toggle when 0 have a photo', () => {
            document.body.innerHTML = `
                <div class="trombi-image-panel">
                    <div id="trombiImageWithZones"></div>
                </div>
                <div class="trombi-assignment-panel">
                    <div class="trombi-assignment-panel-header">
                        <h4>Associer les élèves aux zones</h4>
                        <div class="trombi-assignment-header-actions">
                            <div class="trombi-exclude-toggle-wrapper" id="trombiExcludeToggleWrapper">
                                <input type="checkbox" id="trombiExcludeWithPhotos" checked>
                            </div>
                            <button id="trombiAutoAssignBtn"></button>
                        </div>
                    </div>
                    <div id="trombiAssignmentGrid"></div>
                </div>
                <span id="trombiZonesInfo"></span>
            `;

            // Case 1: 100% of students already have photos -> auto-uncheck so zones are assigned
            appState.filteredResults = [
                { id: 's1', nom: 'ALAOUI', prenom: 'Karim', studentPhoto: { data: 'data:image/jpeg;base64,1' } },
                { id: 's2', nom: 'BERNARD', prenom: 'Lucie', studentPhoto: { data: 'data:image/jpeg;base64,2' } }
            ];
            TrombinoscopeManager._imageSrc = 'data:image/png;base64,fake';
            TrombinoscopeManager._initStep2();

            const excludeToggle = document.getElementById('trombiExcludeWithPhotos');
            const excludeWrapper = document.getElementById('trombiExcludeToggleWrapper');
            expect(excludeWrapper.style.display).toBe('flex');
            expect(excludeToggle.checked).toBe(false);
            expect(TrombinoscopeManager._getStudentsForImport()).toHaveLength(2);

            // Case 2: 0 students have photos -> hide toggle wrapper completely
            appState.filteredResults = [
                { id: 's1', nom: 'ALAOUI', prenom: 'Karim', studentPhoto: null },
                { id: 's2', nom: 'BERNARD', prenom: 'Lucie', studentPhoto: null }
            ];
            TrombinoscopeManager._userToggledExcludeFilter = false;
            TrombinoscopeManager._initStep2();
            expect(excludeWrapper.style.display).toBe('none');
        });

        it('should provide 8 fallback sample students when testing sample-trombinoscope.png in an empty class', () => {
            appState.filteredResults = [];
            appState.generatedResults = [];
            TrombinoscopeManager._imageSrc = './images/sample-trombinoscope.png';

            const targetInfo = TrombinoscopeManager._getTargetClassInfo();
            expect(targetInfo.existingClassStudents).toHaveLength(8);
            expect(targetInfo.existingClassStudents[0].nom).toBe('BERNARD');

            const studentsForImport = TrombinoscopeManager._getStudentsForImport();
            expect(studentsForImport).toHaveLength(8);
        });

        it('should swap students in 1 click when selecting an already-assigned student in custom popover, and support search + clear', () => {
            document.body.innerHTML = `
                <div id="trombiZonesOverlay">
                    <div class="trombi-zone is-selected" data-zone-id="3"></div>
                    <div class="trombi-zone" data-zone-id="1"></div>
                    <div class="trombi-zone" data-zone-id="2"></div>
                </div>
                <img id="trombiStep2Image" />
                <div class="trombi-assignment-panel">
                    <div class="trombi-assignment-panel-header">
                        <h4>Associer les élèves aux zones</h4>
                        <div class="trombi-assignment-header-actions">
                            <div class="trombi-exclude-toggle-wrapper" id="trombiExcludeToggleWrapper">
                                <input type="checkbox" id="trombiExcludeWithPhotos">
                            </div>
                            <button id="trombiAutoAssignBtn"></button>
                        </div>
                    </div>
                    <div id="trombiAssignmentGrid"></div>
                </div>
                <span id="trombiZonesInfo"></span>
            `;

            appState.filteredResults = [
                { id: 's1', nom: 'ALAOUI', prenom: 'Karim' },
                { id: 's2', nom: 'BERNARD', prenom: 'Lucie' },
                { id: 's3', nom: 'CHABOT', prenom: 'Mehdi' },
                { id: 's4', nom: 'DUBOIS', prenom: 'Nina' },
                { id: 's5', nom: 'FABRE', prenom: 'Oscar' },
                { id: 's6', nom: 'GARNIER', prenom: 'Paul' }
            ];
            TrombinoscopeManager._zones = [
                { id: 1, cx: 50, cy: 50, r: 20, studentId: 's1' },
                { id: 2, cx: 150, cy: 50, r: 20, studentId: 's2' },
                { id: 3, cx: 250, cy: 50, r: 20, studentId: 's3' }
            ];

            TrombinoscopeManager._renderAssignmentGrid();

            // Open custom popover for zone 1 -> must also select zone 1 on the photo and deselect zone 3
            const row1Btn = document.querySelector('.assignment-row[data-zone-id="1"] .assignment-combobox-btn');
            row1Btn.click();
            expect(TrombinoscopeManager._selectedZoneIds.has(1)).toBe(true);
            expect(TrombinoscopeManager._selectedZoneIds.has(3)).toBe(false);
            expect(document.querySelector('.trombi-zone[data-zone-id="1"]').classList.contains('is-selected')).toBe(true);
            expect(document.querySelector('.trombi-zone[data-zone-id="3"]').classList.contains('is-selected')).toBe(false);

            const popover = document.querySelector('.trombi-student-popover');
            expect(popover).not.toBeNull();
            // Since there are 6 students (> 5), search input is rendered
            const searchInput = popover.querySelector('.trombi-popover-search-input');
            expect(searchInput).not.toBeNull();

            // Search for "BERNARD" (currently assigned to zone #2)
            searchInput.value = 'bernard';
            searchInput.dispatchEvent(new Event('input'));

            const options = popover.querySelectorAll('.trombi-popover-option');
            expect(options).toHaveLength(1);
            expect(options[0].dataset.studentId).toBe('s2');
            expect(options[0].querySelector('.trombi-option-badge.is-swap')?.textContent).toContain('#2');

            // Click to select s2 for zone 1 -> must swap s1 and s2 between zone 1 and zone 2
            options[0].click();

            expect(TrombinoscopeManager._zones.find(z => z.id === 1).studentId).toBe('s2');
            expect(TrombinoscopeManager._zones.find(z => z.id === 2).studentId).toBe('s1');
            expect(document.querySelector('.trombi-student-popover')).toBeNull();

            // Re-open zone 1 popover and click "Aucun élève (vider la zone)"
            document.querySelector('.assignment-row[data-zone-id="1"] .assignment-combobox-btn').click();
            const clearOption = document.querySelector('.trombi-popover-option.is-clear-option');
            expect(clearOption).not.toBeNull();
            clearOption.click();

            expect(TrombinoscopeManager._zones.find(z => z.id === 1).studentId).toBeNull();
        });

        it('should make Shift Down (⇊) and Shift Up (⇈) 100% reversible by pulling the next unassigned student into the tail slot, and support Auto-Assign (A→Z) and Zone Delete', () => {
            document.body.innerHTML = `
                <div id="trombiZonesOverlay"></div>
                <img id="trombiStep2Image" />
                <div class="trombi-assignment-panel">
                    <div class="trombi-assignment-panel-header">
                        <h4>Associer les élèves aux zones</h4>
                        <div class="trombi-assignment-header-actions">
                            <button id="trombiAutoAssignBtn"></button>
                        </div>
                    </div>
                    <div id="trombiAssignmentGrid"></div>
                </div>
                <span id="trombiZonesInfo"></span>
            `;

            appState.filteredResults = [
                { id: 's1', nom: 'ALAOUI', prenom: 'Karim' },
                { id: 's2', nom: 'BERNARD', prenom: 'Lucie' },
                { id: 's3', nom: 'CHABOT', prenom: 'Mehdi' }
            ];
            TrombinoscopeManager._zones = [
                { id: 1, cx: 50, cy: 50, r: 20, studentId: 's1' },
                { id: 2, cx: 150, cy: 50, r: 20, studentId: 's2' },
                { id: 3, cx: 250, cy: 50, r: 20, studentId: 's3' }
            ];

            TrombinoscopeManager._renderAssignmentGrid();
            const autoAssignBtn = document.getElementById('trombiAutoAssignBtn');
            expect(autoAssignBtn.classList.contains('disabled')).toBe(true);

            // 1. Shift Down on zone 2 -> inserts gap at zone 2: [s1, null, s2] (s3 pushed off tail)
            document.querySelector('.assignment-row[data-zone-id="2"] .shift-down-btn').click();
            expect(TrombinoscopeManager._zones.map(z => z.studentId)).toEqual(['s1', null, 's2']);
            expect(autoAssignBtn.classList.contains('disabled')).toBe(false);

            // 2. Shift Up on zone 2 -> closes gap at zone 2 and pulls s3 back into tail zone 3: [s1, s2, s3]
            document.querySelector('.assignment-row[data-zone-id="2"] .shift-up-btn').click();
            expect(TrombinoscopeManager._zones.map(z => z.studentId)).toEqual(['s1', 's2', 's3']);
            expect(autoAssignBtn.classList.contains('disabled')).toBe(true);

            // 3. Scramble assignments manually and click Auto-Assign A->Z
            TrombinoscopeManager._zones[0].studentId = 's3';
            TrombinoscopeManager._zones[2].studentId = 's1';
            TrombinoscopeManager._renderAssignmentGrid();
            expect(autoAssignBtn.classList.contains('disabled')).toBe(false);

            TrombinoscopeManager._autoAssignInOrder();
            expect(TrombinoscopeManager._zones.map(z => z.studentId)).toEqual(['s1', 's2', 's3']);
            expect(autoAssignBtn.classList.contains('disabled')).toBe(true);

            // 4. Delete zone 2 via row delete button -> removes zone 2 without shifting zone 3's student
            document.querySelector('.assignment-row[data-zone-id="2"] .delete-zone-btn').click();
            expect(TrombinoscopeManager._zones).toHaveLength(2);
            expect(TrombinoscopeManager._zones.map(z => z.id)).toEqual([1, 3]);
            expect(TrombinoscopeManager._zones.map(z => z.studentId)).toEqual(['s1', 's3']);
        });
    });

    describe('T-08 — Non-empilement des écouteurs DOM dans _initStep2 (Bug E-03)', () => {
        it('T-08 (Bug E-03) : appeler _initStep2() 3 fois de suite (Étape 1 -> 2 -> 3 -> 2) n\'empile pas les écouteurs sur #toggleGridToolsBtn et #trombiUndoBtn', () => {
            document.body.innerHTML = `
                <div id="staticStep2Toolbar">
                    <div class="grid-advanced-controls" id="gridAdvancedControls"></div>
                    <button type="button" id="toggleGridToolsBtn" aria-expanded="false"></button>
                    <button type="button" id="trombiUndoBtn"></button>
                </div>
                <div id="trombiImageWithZones" class="trombi-image-panel"></div>
                <div id="trombiAssignmentGrid"></div>
            `;

            TrombinoscopeManager._imageSrc = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
            TrombinoscopeManager._imageNaturalWidth = 400;
            TrombinoscopeManager._imageNaturalHeight = 300;
            TrombinoscopeManager._parsedPdfData = {
                numPages: 1,
                pages: [{ studentsCount: 2, zones: [{ id: 1, cx: 50, cy: 50, r: 20 }], originalZones: [{ id: 1, cx: 50, cy: 50, r: 20 }] }],
                students: [{ id: 's1', nom: 'DUPONT', prenom: 'Alice' }]
            };
            TrombinoscopeManager._currentPageIndex = 0;

            const undoSpy = vi.spyOn(TrombinoscopeManager, '_undo').mockImplementation(() => {});

            // Simuler 3 passages par l'étape 2 (Étape 1 -> 2 -> 3 -> 2 -> 3 -> 2)
            TrombinoscopeManager._initStep2();
            TrombinoscopeManager._initStep2();
            TrombinoscopeManager._initStep2();

            const toggleBtn = document.getElementById('toggleGridToolsBtn');
            const advancedDrawer = document.getElementById('gridAdvancedControls');
            const undoBtn = document.getElementById('trombiUndoBtn');

            toggleBtn.click();
            expect(advancedDrawer.classList.contains('is-open')).toBe(true);

            undoBtn.disabled = false;
            undoBtn.click();
            expect(undoSpy).toHaveBeenCalledTimes(1);

            undoSpy.mockRestore();
        });

        it('utilise toBlob/createObjectURL pour _canvasToImageUrl et révoque les ObjectURLs lors de _reset()', async () => {
            const origCreate = URL.createObjectURL;
            const origRevoke = URL.revokeObjectURL;
            const createUrlSpy = vi.fn(() => 'blob:mock-trombi-page');
            const revokeUrlSpy = vi.fn();
            URL.createObjectURL = createUrlSpy;
            URL.revokeObjectURL = revokeUrlSpy;

            try {
                const fakeCanvas = {
                    toBlob: vi.fn((cb) => cb(new Blob(['fake-img'], { type: 'image/jpeg' }))),
                    toDataURL: vi.fn(() => 'data:image/jpeg;base64,FALLBACK')
                };

                const url = await TrombinoscopeManager._canvasToImageUrl(fakeCanvas, 0.92);
                expect(url).toBe('blob:mock-trombi-page');
                expect(fakeCanvas.toBlob).toHaveBeenCalledTimes(1);
                expect(fakeCanvas.toDataURL).not.toHaveBeenCalled();

                TrombinoscopeManager._reset();
                expect(revokeUrlSpy).toHaveBeenCalledWith('blob:mock-trombi-page');

                // Vérifie aussi que _removeImage() révoque immédiatement les ObjectURLs précédents
                await TrombinoscopeManager._canvasToImageUrl(fakeCanvas, 0.92);
                revokeUrlSpy.mockClear();
                TrombinoscopeManager._removeImage();
                expect(revokeUrlSpy).toHaveBeenCalledWith('blob:mock-trombi-page');
            } finally {
                URL.createObjectURL = origCreate;
                URL.revokeObjectURL = origRevoke;
            }
        });

        it('synchronise immédiatement les dimensions et met à jour trombiStep2Image après résolution asynchrone de toBlob()', async () => {
            const origCreate = URL.createObjectURL;
            const origRevoke = URL.revokeObjectURL;
            URL.createObjectURL = vi.fn(() => 'blob:mock-page-2');
            URL.revokeObjectURL = vi.fn();

            let resolveBlob;
            const deferredCanvas = {
                toBlob: vi.fn((cb) => {
                    resolveBlob = () => cb(new Blob(['page-2-img'], { type: 'image/jpeg' }));
                }),
                toDataURL: vi.fn(() => 'data:image/jpeg;base64,FALLBACK')
            };

            const origBody = document.body.innerHTML;
            const applyZoomSpy = vi.spyOn(TrombinoscopeManager, '_applyZoom').mockImplementation(() => {});
            const renderGridSpy = vi.spyOn(TrombinoscopeManager, '_renderAssignmentGrid').mockImplementation(() => {});
            const syncSlidersSpy = vi.spyOn(TrombinoscopeManager, '_syncSlidersToState').mockImplementation(() => {});

            try {
                // 1. switchPdfPage : dimensions mises à jour synchronement avant la résolution de toBlob()
                document.body.innerHTML = '<img id="trombiStep2Image" src="blob:mock-page-1">';
                TrombinoscopeManager._parsedPdfData = {
                    numPages: 2,
                    pages: [
                        { width: 800, height: 1000, imageUrl: 'blob:mock-page-1', zones: [], studentsCount: 4 },
                        { width: 1200, height: 900, canvas: deferredCanvas, imageUrl: '', zones: [], studentsCount: 3 }
                    ]
                };
                TrombinoscopeManager._currentPageIndex = 0;
                TrombinoscopeManager._imageSrc = 'blob:mock-page-1';
                TrombinoscopeManager._imageNaturalWidth = 800;
                TrombinoscopeManager._imageNaturalHeight = 1000;
                TrombinoscopeManager._zones = [];

                TrombinoscopeManager._switchPdfPage(1);

                expect(TrombinoscopeManager._imageNaturalWidth).toBe(1200);
                expect(TrombinoscopeManager._imageNaturalHeight).toBe(900);
                expect(applyZoomSpy).toHaveBeenCalledTimes(1);

                resolveBlob();
                await Promise.resolve();
                await Promise.resolve();

                expect(TrombinoscopeManager._imageSrc).toBe('blob:mock-page-2');
                expect(document.getElementById('trombiStep2Image').getAttribute('src')).toBe('blob:mock-page-2');
                expect(applyZoomSpy).toHaveBeenCalledTimes(2);

                // 2. previewPdfPageInStep1 puis passage rapide à l'Étape 2 avant fin de toBlob()
                TrombinoscopeManager._parsedPdfData.pages[1].imageUrl = '';
                TrombinoscopeManager._currentPageIndex = 0;
                TrombinoscopeManager._imageSrc = 'blob:mock-page-1';
                document.body.innerHTML = '<img id="trombiPreviewImg" src="blob:mock-page-1">';

                TrombinoscopeManager._previewPdfPageInStep1(1);
                expect(TrombinoscopeManager._imageNaturalWidth).toBe(1200);
                expect(TrombinoscopeManager._imageSrc).toBe('');

                // Simule le montage de l'Étape 2 pendant que toBlob() est encore en cours
                document.body.innerHTML = '<img id="trombiStep2Image" src="">';
                resolveBlob();
                await Promise.resolve();
                await Promise.resolve();

                expect(document.getElementById('trombiStep2Image').getAttribute('src')).toBe('blob:mock-page-2');
            } finally {
                applyZoomSpy.mockRestore();
                renderGridSpy.mockRestore();
                syncSlidersSpy.mockRestore();
                document.body.innerHTML = origBody;
                TrombinoscopeManager._reset();
                URL.createObjectURL = origCreate;
                URL.revokeObjectURL = origRevoke;
            }
        });
    });

    describe('Cycle de vie modale harmonisé (visible + rAF modal-visible & gardes de concurrence)', () => {
        let modal;
        let rafQueue;

        beforeEach(() => {
            vi.useFakeTimers();
            rafQueue = [];
            vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
                const id = rafQueue.length + 1;
                rafQueue.push({ id, cb, cancelled: false });
                return id;
            });
            vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => {
                const entry = rafQueue.find(item => item.id === id);
                if (entry) entry.cancelled = true;
            });

            document.body.innerHTML = '<div id="trombiWizardModal" class="trombi-wizard-modal"></div>';
            modal = document.getElementById('trombiWizardModal');
        });

        const flushRaf = () => {
            const pending = [...rafQueue];
            rafQueue.length = 0;
            pending.forEach(item => {
                if (!item.cancelled) item.cb(16);
            });
        };

        it('active .visible de façon synchrone puis .modal-visible au frame suivant, et nettoie tout après close()', () => {
            TrombinoscopeManager.open();

            expect(modal.classList.contains('visible')).toBe(true);
            expect(modal.classList.contains('modal-visible')).toBe(false);

            flushRaf();
            expect(modal.classList.contains('modal-visible')).toBe(true);

            TrombinoscopeManager.close();
            expect(modal.classList.contains('closing')).toBe(true);
            expect(modal.classList.contains('visible')).toBe(true);

            vi.advanceTimersByTime(250);
            expect(modal.classList.contains('visible')).toBe(false);
            expect(modal.classList.contains('modal-visible')).toBe(false);
            expect(modal.classList.contains('closing')).toBe(false);

            vi.restoreAllMocks();
            vi.useRealTimers();
        });

        it('annule le rAF en attente si close() survient avant le premier frame et ignore un double close()', () => {
            TrombinoscopeManager.open();
            TrombinoscopeManager.close();

            flushRaf();
            expect(modal.classList.contains('modal-visible')).toBe(false);
            expect(modal.classList.contains('closing')).toBe(true);

            vi.advanceTimersByTime(150);
            // Un second close() pendant la fermeture ne doit pas repousser le timer de 250ms
            TrombinoscopeManager.close();
            vi.advanceTimersByTime(100);

            expect(modal.classList.contains('visible')).toBe(false);
            expect(modal.classList.contains('closing')).toBe(false);

            vi.restoreAllMocks();
            vi.useRealTimers();
        });

        it('ré-ouvre proprement si open() est appelé pendant l\'animation de fermeture', () => {
            TrombinoscopeManager.open();
            flushRaf();
            TrombinoscopeManager.close();
            vi.advanceTimersByTime(100);

            expect(modal.classList.contains('closing')).toBe(true);

            TrombinoscopeManager.open();
            expect(modal.classList.contains('closing')).toBe(false);
            expect(modal.classList.contains('visible')).toBe(true);
            expect(modal.classList.contains('modal-visible')).toBe(false);

            flushRaf();
            vi.advanceTimersByTime(300);
            expect(modal.classList.contains('visible')).toBe(true);
            expect(modal.classList.contains('modal-visible')).toBe(true);

            vi.restoreAllMocks();
            vi.useRealTimers();
        });

        it('ferme uniquement le popover élève au premier Escape (sans déclencher de listener bubble global) puis la modale au second Escape', () => {
            TrombinoscopeManager.open();
            flushRaf();

            TrombinoscopeManager._openPopoverZoneId = 42;
            const bubbleListenerSpy = vi.fn();
            document.addEventListener('keydown', bubbleListenerSpy);

            // 1er Escape : ferme uniquement le popover en phase capture
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            expect(TrombinoscopeManager._openPopoverZoneId).toBeNull();
            expect(bubbleListenerSpy).not.toHaveBeenCalled();
            expect(modal.classList.contains('closing')).toBe(false);
            expect(modal.classList.contains('visible')).toBe(true);

            // 2e Escape : ferme la modale Trombinoscope
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            expect(modal.classList.contains('closing')).toBe(true);

            document.removeEventListener('keydown', bubbleListenerSpy);
            vi.restoreAllMocks();
            vi.useRealTimers();
        });

        it('exécute _unbindDocumentListeners et _reset même si la fermeture provient de ModalUI.closeModal (ex: bouton Retour mobile)', () => {
            TrombinoscopeManager.open();
            flushRaf();
            TrombinoscopeManager._zones = [{ id: 1, cx: 50, cy: 50, r: 20, studentId: 's1' }];

            ModalUI.closeModal(modal, { causedByHistory: true });
            expect(TrombinoscopeManager._documentListenersAbortController).toBeNull();

            vi.advanceTimersByTime(250);
            expect(TrombinoscopeManager._zones).toEqual([]);
            expect(modal.classList.contains('visible')).toBe(false);

            vi.restoreAllMocks();
            vi.useRealTimers();
        });
    });

    describe('Volet guide contextuel (_updateGuideContext)', () => {
        it('adapte le message du volet gauche selon que la classe active est vide, démo ou déjà peuplée', async () => {
            const { ClassManager } = await import('./ClassManager.js');
            ClassManager.isDemoClass = vi.fn(() => false);

            document.body.innerHTML = `<p class="guide-text" id="trombiGuideText"></p>`;
            const textEl = document.getElementById('trombiGuideText');

            // 1. Classe vide
            ClassManager.getCurrentClass.mockReturnValue({ id: 'c1', name: '6e A' });
            appState.generatedResults = [];
            appState.filteredResults = [];
            TrombinoscopeManager._updateGuideContext();
            expect(textEl.textContent).toContain('créer la classe');

            // 2. Classe existante avec élèves
            appState.generatedResults = [{ id: 's1', classId: 'c1', nom: 'MARTIN', prenom: 'Lucas' }];
            TrombinoscopeManager._updateGuideContext();
            expect(textEl.textContent).toContain('associer automatiquement les photos à vos élèves');

            // 3. Classe démo -> reste en formulation création
            ClassManager.isDemoClass.mockReturnValue(true);
            TrombinoscopeManager._updateGuideContext();
            expect(textEl.textContent).toContain('créer la classe');
        });
    });

    describe('Transitions retour (Étape 2 -> 1 et Étape 3 -> 2)', () => {
        it('retire .is-revealing avant de mesurer la cible, clippe le ghost si zoomé et nettoie en cas d\'interruption', () => {
            vi.useFakeTimers();
            const rafQueue = [];
            vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
                const id = rafQueue.length + 1;
                rafQueue.push({ id, cb });
                return id;
            });
            vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
                const idx = rafQueue.findIndex(item => item.id === id);
                if (idx !== -1) rafQueue.splice(idx, 1);
            });
            const flushOneRaf = () => {
                const batch = rafQueue.splice(0, rafQueue.length);
                batch.forEach(item => item.cb(performance.now()));
            };

            document.body.innerHTML = `
                <div id="trombiStep1" style="display: none;">
                    <aside class="wizard-guide-panel"></aside>
                    <img id="trombiPreviewImg" class="drop-zone-image is-revealing" />
                    <button id="trombiRemoveImageBtn"></button>
                    <div id="trombiStep1PageSelectorBar" style="display: none;"></div>
                </div>
                <div id="trombiStep2" style="display: flex;">
                    <div class="trombi-viewport">
                        <div class="trombi-content-wrapper"></div>
                    </div>
                </div>
                <div id="trombiStep1Footer" style="display: none;"></div>
                <div id="trombiStep2Footer" style="display: flex;"></div>
            `;

            const step2Wrapper = document.querySelector('#trombiStep2 .trombi-content-wrapper');
            const step2Viewport = document.querySelector('#trombiStep2 .trombi-viewport');
            const previewImg = document.getElementById('trombiPreviewImg');

            step2Wrapper.getBoundingClientRect = () => ({ top: 10, left: -100, right: 900, bottom: 610, width: 1000, height: 600 });
            step2Viewport.getBoundingClientRect = () => ({ top: 50, left: 20, right: 720, bottom: 550, width: 700, height: 500 });
            previewImg.getBoundingClientRect = () => ({ top: 150, left: 300, right: 800, bottom: 450, width: 500, height: 300 });

            TrombinoscopeManager._currentStep = 2;
            TrombinoscopeManager._imageSrc = 'data:image/png;base64,AAA';

            TrombinoscopeManager._goToStep(1);

            expect(previewImg.classList.contains('is-revealing')).toBe(false);
            const ghost = document.querySelector('.trombi-flip-ghost');
            expect(ghost).not.toBeNull();
            expect(ghost.style.top).toBe('150px');
            expect(ghost.style.left).toBe('300px');
            expect(ghost.style.width).toBe('500px');
            expect(ghost.style.height).toBe('300px');
            expect(ghost.style.transform).toContain('translate3d(-400px, -140px, 0) scale(2, 2)');
            expect(ghost.style.clipPath).toContain('inset(20px 90px 30px 60px');

            flushOneRaf();

            expect(ghost.style.transform).toBe('translate3d(0, 0, 0) scale(1, 1)');
            expect(ghost.style.clipPath).toContain('inset(0px');

            // Interruption avant la fin (ex: _reset) nettoie le ghost et _isTransitioning
            TrombinoscopeManager._reset();
            expect(document.querySelector('.trombi-flip-ghost')).toBeNull();
            expect(TrombinoscopeManager._isTransitioning).toBe(false);

            vi.restoreAllMocks();
            vi.useRealTimers();
        });

        it('préserve les réglages grille/écarts/groupé et le scroll zoom lors du retour vers l\'étape 2', () => {
            document.body.innerHTML = `
                <div class="trombi-image-panel">
                    <div id="trombiImageWithZones">
                        <div class="trombi-viewport"></div>
                    </div>
                </div>
                <div id="trombiAssignmentGrid"></div>
            `;

            TrombinoscopeManager._imageSrc = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
            TrombinoscopeManager._imageNaturalWidth = 400;
            TrombinoscopeManager._imageNaturalHeight = 300;
            TrombinoscopeManager._zones = [{ id: 1, cx: 50, cy: 50, r: 20, studentId: 's1' }];
            TrombinoscopeManager._isNewUpload = false;

            // Premier passage à l'étape 2 : crée les contrôles
            TrombinoscopeManager._initStep2();

            // Simuler personnalisation utilisateur + zoom/scroll
            TrombinoscopeManager._gridCols = 5;
            TrombinoscopeManager._gridRows = 3;
            TrombinoscopeManager._gapH = 12.5;
            TrombinoscopeManager._gapV = -5;
            TrombinoscopeManager._groupedDrag = false;
            TrombinoscopeManager._zoomLevel = 1.5;

            const viewportBefore = document.querySelector('#trombiImageWithZones .trombi-viewport');
            viewportBefore.scrollLeft = 85;
            viewportBefore.scrollTop = 42;

            // Retour depuis l'étape 3 vers l'étape 2
            TrombinoscopeManager._initStep2();
            document.getElementById('trombiStep2Image')?.onload?.();

            expect(TrombinoscopeManager._gridCols).toBe(5);
            expect(TrombinoscopeManager._gridRows).toBe(3);
            expect(TrombinoscopeManager._gapH).toBe(12.5);
            expect(TrombinoscopeManager._gapV).toBe(-5);
            expect(TrombinoscopeManager._groupedDrag).toBe(false);
            expect(document.getElementById('colsSlider').value).toBe('5');
            expect(document.getElementById('gapHSlider').value).toBe('12.5');
            expect(document.getElementById('groupedDragToggle').checked).toBe(false);
            const viewportAfter = document.querySelector('#trombiImageWithZones .trombi-viewport');
            expect(viewportAfter.scrollLeft).toBe(85);
            expect(viewportAfter.scrollTop).toBe(42);
        });
    });
});
