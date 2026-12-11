/**
 * @fileoverview Tests unitaires pour ClassUIManager.js
 * @module managers/ClassUIManager.test
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DOM } from '../utils/DOM.js';
import { appState, userSettings } from '../state/State.js';
import { ClassManager } from './ClassManager.js';
import { ClassUIManager } from './ClassUIManager.js';
import { StorageManager } from './StorageManager.js';

describe('ClassUIManager - Liste des classes et classes reconstituées', () => {
    beforeEach(() => {
        // Reset DOM elements
        document.body.innerHTML = `
            <div class="class-dropdown-title-group">
                <div id="classDropdownTitle"></div>
                <button type="button" class="class-virtual-filter-btn" id="toggleVirtualClassesBtn" style="display: none;">
                    <iconify-icon icon="solar:diploma-linear"></iconify-icon>
                    <span class="filter-count">0</span>
                </button>
            </div>
            <div id="classDropdownVirtualSubbar" class="class-dropdown-subbar" style="display: none;"></div>
            <div id="classDropdownList" class="class-dropdown-list"></div>
            <div id="headerClassName"></div>
            <div id="headerVirtualClassTag" style="display: none;"></div>
            <div id="headerStudentCount"></div>
        `;

        DOM.classDropdownTitle = document.getElementById('classDropdownTitle');
        DOM.toggleVirtualClassesBtn = document.getElementById('toggleVirtualClassesBtn');
        DOM.classDropdownVirtualSubbar = document.getElementById('classDropdownVirtualSubbar');
        DOM.classDropdownList = document.getElementById('classDropdownList');
        DOM.headerClassName = document.getElementById('headerClassName');
        DOM.headerVirtualClassTag = document.getElementById('headerVirtualClassTag');
        DOM.headerStudentCount = document.getElementById('headerStudentCount');

        // Reset state
        userSettings.academic.classes = [];
        userSettings.academic.classesCustomOrder = false;
        userSettings.academic.classesSortDirection = 'asc';
        userSettings.academic.currentClassId = null;
        appState.currentClassId = null;
        appState.generatedResults = [];
        appState.filteredResults = [];
        localStorage.clear();
        ClassUIManager._showVirtualClasses = true;
    });

    it('devrait afficher la pastille compacte de filtre dans l\'en-tête lorsque des classes reconstituées existent', () => {
        const group1 = ClassManager.createClass('3 TECHNOLOGIE G1');
        const group2 = ClassManager.createClass('3 TECHNOLOGIE G2');

        appState.generatedResults = [
            { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: group1.id, studentData: { classe: '3 1' } },
            { id: 's2', nom: 'MARTIN', prenom: 'Bob', classId: group2.id, studentData: { classe: '3 1' } }
        ];

        ClassUIManager.renderClassList();

        const toggleBtn = document.getElementById('toggleVirtualClassesBtn');
        expect(toggleBtn).not.toBeNull();
        expect(toggleBtn.style.display).toBe('inline-flex');
        expect(toggleBtn.textContent).toContain('1'); // 1 classe reconstituée (3ᵉ1)
    });

    it('devrait basculer automatiquement sur le groupe source si on masque les classes alors qu\'une classe reconstituée est active', async () => {
        const group1 = ClassManager.createClass('3 TECHNOLOGIE G1');
        appState.generatedResults = [
            { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: group1.id, studentData: { classe: '3 1' } }
        ];

        // Activer la classe virtuelle 3ᵉ1
        await ClassManager.switchClass('virtual_31');
        expect(appState.currentClassId).toBe('virtual_31');

        const switchSpy = vi.spyOn(ClassUIManager, 'handleClassSwitch').mockResolvedValue();

        ClassUIManager._showVirtualClasses = true;
        ClassUIManager.renderClassList();

        const toggleBtn = document.getElementById('toggleVirtualClassesBtn');
        toggleBtn.click();

        expect(switchSpy).toHaveBeenCalledWith(group1.id);
        switchSpy.mockRestore();
    });

        it('devrait trier selon le cycle pédagogique officiel (4ᵉ avant 3ᵉ) avec les classes reconstituées', () => {
        // Groupes en 3e et classe en 4e
        const group1 = ClassManager.createClass('3 TECHNOLOGIE G1');
        const group2 = ClassManager.createClass('3 TECHNOLOGIE G2');
        const class41 = ClassManager.createClass('4 1');

        appState.generatedResults = [
            { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: group1.id, studentData: { classe: '3 1' } },
            { id: 's2', nom: 'MARTIN', prenom: 'Bob', classId: group2.id, studentData: { classe: '3 1' } }
        ];

        ClassUIManager.renderClassList();

        const itemNames = Array.from(DOM.classDropdownList.querySelectorAll('.class-name'))
            .map(el => el.textContent.trim());

        // Ordre pédagogique officiel : 4ᵉ1 avant le niveau 3ᵉ
        expect(itemNames[0]).toContain('4ᵉ1');
        expect(itemNames[1]).toContain('3ᵉ1');
        expect(itemNames[1]).toContain('Reconstituée');
        expect(itemNames[2]).toContain('3ᵉG1');
        expect(itemNames[3]).toContain('3ᵉG2');
    });

    it('devrait regrouper les classes reconstituées dans l\'ordre sans inversion quand classesCustomOrder est actif et les groupes se chevauchent', () => {
        const class44 = ClassManager.createClass('4 4');
        const g1 = ClassManager.createClass('3 G1');
        const g2 = ClassManager.createClass('3 G2');
        const g3 = ClassManager.createClass('3 G3');
        const g4 = ClassManager.createClass('3 G4');
        const g5 = ClassManager.createClass('3 G5');

        ClassManager.reorderClasses([class44.id, g1.id, g2.id, g3.id, g4.id, g5.id]);

        appState.generatedResults = [
            { id: 's1', nom: 'A', prenom: 'One', classId: g1.id, studentData: { classe: '3 1' } },
            { id: 's2', nom: 'B', prenom: 'Two', classId: g2.id, studentData: { classe: '3 1' } },
            { id: 's3', nom: 'C', prenom: 'Three', classId: g2.id, studentData: { classe: '3 2' } },
            { id: 's4', nom: 'D', prenom: 'Four', classId: g3.id, studentData: { classe: '3 2' } },
            { id: 's5', nom: 'E', prenom: 'Five', classId: g3.id, studentData: { classe: '3 3' } },
            { id: 's6', nom: 'F', prenom: 'Six', classId: g4.id, studentData: { classe: '3 3' } },
            { id: 's7', nom: 'G', prenom: 'Seven', classId: g4.id, studentData: { classe: '3 4' } },
            { id: 's8', nom: 'H', prenom: 'Eight', classId: g5.id, studentData: { classe: '3 4' } }
        ];

        ClassUIManager.renderClassList();

        const labels = Array.from(DOM.classDropdownList.querySelectorAll('.class-name-text'))
            .map(el => el.textContent.trim());

        expect(labels).toEqual(['4ᵉ4', '3ᵉ1', '3ᵉ2', '3ᵉ3', '3ᵉ4', '3ᵉG1', '3ᵉG2', '3ᵉG3', '3ᵉG4', '3ᵉG5']);
    });

    it('devrait séparer les blocs de classes reconstituées selon l\'ordre personnalisé et placer les orphelines en fin', () => {
        const g31 = ClassManager.createClass('3 G1');
        const g32 = ClassManager.createClass('3 G2');
        const class44 = ClassManager.createClass('4 4');
        const g51 = ClassManager.createClass('5 G1');
        const g52 = ClassManager.createClass('5 G2');

        ClassManager.reorderClasses([g31.id, g32.id, class44.id, g51.id, g52.id]);

        const ordered = ClassUIManager._getOrderedClassItems(
            ClassManager.getAllClasses(),
            [
                { id: 'virtual_32', name: '3ᵉ2', sourceGroupIds: [g31.id, g32.id] },
                { id: 'virtual_31', name: '3ᵉ1', sourceGroupIds: [g31.id, g32.id] },
                { id: 'virtual_51', name: '5ᵉ1', sourceGroupIds: [g51.id, g52.id] },
                { id: 'virtual_orphan', name: '6ᵉ1', sourceGroupIds: ['missing-id'] }
            ]
        );

        expect(ordered.map(c => c.displayName)).toEqual([
            '3ᵉ1', '3ᵉ2', '3ᵉG1', '3ᵉG2',
            '4ᵉ4',
            '5ᵉ1', '5ᵉG1', '5ᵉG2',
            '6ᵉ1'
        ]);
    });

    it('ne devrait pas fusionner deux niveaux distincts même si leurs groupes sources sont imbriqués', () => {
        const g31 = ClassManager.createClass('3 G1');
        const g51 = ClassManager.createClass('5 G1');
        const g52 = ClassManager.createClass('5 G2');
        const g32 = ClassManager.createClass('3 G2');

        ClassManager.reorderClasses([g31.id, g51.id, g52.id, g32.id]);

        const ordered = ClassUIManager._getOrderedClassItems(
            ClassManager.getAllClasses(),
            [
                { id: 'virtual_31', name: '3ᵉ1', sourceGroupIds: [g31.id, g32.id] },
                { id: 'virtual_51', name: '5ᵉ1', sourceGroupIds: [g51.id, g52.id] }
            ]
        );

        expect(ordered.map(c => c.displayName)).toEqual([
            '3ᵉ1', '3ᵉG1',
            '5ᵉ1', '5ᵉG1', '5ᵉG2',
            '3ᵉG2'
        ]);
    });

    it('devrait masquer les classes reconstituées si le filtre est désactivé', () => {
        const group1 = ClassManager.createClass('3 G1');
        appState.generatedResults = [
            { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: group1.id, studentData: { classe: '3 1' } }
        ];

        ClassUIManager._showVirtualClasses = false;
        ClassUIManager.renderClassList();

        const virtualItems = DOM.classDropdownList.querySelectorAll('.class-dropdown-item--virtual');
        expect(virtualItems.length).toBe(1);
        expect(virtualItems[0].classList.contains('is-collapsed')).toBe(true);
        expect(virtualItems[0].getAttribute('tabindex')).toBe('-1');
        expect(virtualItems[0].getAttribute('aria-hidden')).toBe('true');

        const visibleVirtualItems = DOM.classDropdownList.querySelectorAll('.class-dropdown-item--virtual:not(.is-collapsed)');
        expect(visibleVirtualItems.length).toBe(0);

        const regularItems = DOM.classDropdownList.querySelectorAll('.class-dropdown-item:not(.class-dropdown-item--virtual)');
        expect(regularItems.length).toBe(1);
    });

    it('devrait animer le déploiement et le repli des classes reconstituées lors du clic sur le bouton filtre', () => {
        const group1 = ClassManager.createClass('3 G1');
        const group2 = ClassManager.createClass('3 G2');
        appState.generatedResults = [
            { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: group1.id, studentData: { classe: '3 1' } },
            { id: 's2', nom: 'MARTIN', prenom: 'Bob', classId: group2.id, studentData: { classe: '3 1' } }
        ];

        // Initialement masqué
        ClassUIManager._showVirtualClasses = false;
        ClassUIManager.renderClassList();

        const toggleBtn = document.getElementById('toggleVirtualClassesBtn');
        const virtualItem = DOM.classDropdownList.querySelector('.class-dropdown-item--virtual');
        expect(virtualItem.classList.contains('is-collapsed')).toBe(true);

        // 1. Déploiement (clic pour afficher)
        toggleBtn.click();
        expect(ClassUIManager._showVirtualClasses).toBe(true);
        expect(virtualItem.classList.contains('is-collapsed')).toBe(false);
        expect(virtualItem.getAttribute('tabindex')).toBe('0');
        expect(virtualItem.hasAttribute('aria-hidden')).toBe(false);
        expect(toggleBtn.classList.contains('active')).toBe(true);

        // 2. Rangement / Repli (clic pour masquer)
        toggleBtn.click();
        expect(ClassUIManager._showVirtualClasses).toBe(false);
        expect(virtualItem.classList.contains('is-collapsed')).toBe(true);
        expect(virtualItem.getAttribute('tabindex')).toBe('-1');
        expect(virtualItem.getAttribute('aria-hidden')).toBe('true');
        expect(toggleBtn.classList.contains('active')).toBe(false);
    });

    it('devrait afficher l\'icône de groupe et l\'effectif dans le badge', () => {
        const class1 = ClassManager.createClass('4 1');
        appState.generatedResults = [
            { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: class1.id }
        ];

        ClassUIManager.renderClassList();

        const badge = DOM.classDropdownList.querySelector(`.class-progress-badge[data-class-id="${class1.id}"]`);
        expect(badge.innerHTML).toContain('users-group-rounded-linear');
        expect(badge.textContent.trim()).toBe('1');
    });
});

describe('ClassUIManager - Création instantanée et renommage in-situ', () => {
    beforeEach(() => {
        document.body.innerHTML = `
            <div id="classDropdown" class="class-dropdown"></div>
            <div id="classDropdownList" class="class-dropdown-list"></div>
            <div id="headerClassName"></div>
            <div id="headerClassChip"></div>
            <div id="empty-state-card" style="display: none;">
                <input id="emptyStateClassInput" value="Nouvelle classe">
                <button id="emptyStateEditBtn"></button>
                <div class="empty-state-class-pill"></div>
            </div>
            <template id="empty-state-template">
                <div class="empty-state-header">
                    <div class="empty-state-class-pill">
                        <input id="emptyStateClassInput" value="Nouvelle classe">
                        <button id="emptyStateEditBtn"></button>
                    </div>
                </div>
                <div class="empty-state-hub"></div>
            </template>
        `;
        DOM.classDropdown = document.getElementById('classDropdown');
        DOM.classDropdownList = document.getElementById('classDropdownList');
        DOM.headerClassName = document.getElementById('headerClassName');
        DOM.headerClassChip = document.getElementById('headerClassChip');
        DOM.emptyStateCard = document.getElementById('empty-state-card');

        userSettings.academic.classes = [];
        userSettings.academic.currentClassId = null;
        appState.currentClassId = null;
        appState.generatedResults = [];
    });

    it('devrait créer immédiatement une classe générique et basculer vers elle', async () => {
        const switchSpy = vi.spyOn(ClassUIManager, 'handleClassSwitch').mockResolvedValue();
        const focusSpy = vi.spyOn(ClassUIManager, 'focusEmptyStateInput').mockImplementation(() => {});

        const created = await ClassUIManager.createNewClassAndSwitch({ autoFocusInput: true });

        expect(created).not.toBeNull();
        expect(created.name).toBe('Nouvelle classe');
        expect(switchSpy).toHaveBeenCalledWith(created.id);
        expect(focusSpy).toHaveBeenCalled();

        switchSpy.mockRestore();
        focusSpy.mockRestore();
    });

    it('devrait réutiliser la classe courante si elle est déjà vide avec un nom par défaut', async () => {
        const emptyClass = ClassManager.createClass('Nouvelle classe');
        appState.currentClassId = emptyClass.id;
        userSettings.academic.currentClassId = emptyClass.id;

        const switchSpy = vi.spyOn(ClassUIManager, 'handleClassSwitch').mockResolvedValue();
        const focusSpy = vi.spyOn(ClassUIManager, 'focusEmptyStateInput').mockImplementation(() => {});

        const result = await ClassUIManager.createNewClassAndSwitch({ autoFocusInput: true });

        expect(result.id).toBe(emptyClass.id);
        // Ne doit pas avoir créé une 2e classe
        expect(ClassManager.getAllClasses().length).toBe(1);
        expect(switchSpy).not.toHaveBeenCalled();
        expect(focusSpy).toHaveBeenCalled();

        switchSpy.mockRestore();
        focusSpy.mockRestore();
    });

    it('devrait incrémenter le numéro si "Nouvelle classe" existe déjà avec des élèves', async () => {
        const class1 = ClassManager.createClass('Nouvelle classe');
        appState.generatedResults = [{ id: 's1', classId: class1.id }];

        const switchSpy = vi.spyOn(ClassUIManager, 'handleClassSwitch').mockResolvedValue();
        vi.spyOn(ClassUIManager, 'focusEmptyStateInput').mockImplementation(() => {});

        const result = await ClassUIManager.createNewClassAndSwitch();

        expect(result.name).toBe('Nouvelle classe 2');
        expect(ClassManager.getAllClasses().length).toBe(2);

        switchSpy.mockRestore();
    });

    it('devrait rediriger showNewClassPrompt vers createNewClassAndSwitch', async () => {
        const createSpy = vi.spyOn(ClassUIManager, 'createNewClassAndSwitch').mockResolvedValue({ id: 'c1' });

        await ClassUIManager.showNewClassPrompt();

        expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({ autoFocusInput: false }));
        createSpy.mockRestore();
    });
});

describe('ClassUIManager - Animations verticales directionnelles de changement de classe', () => {
    beforeEach(() => {
        document.body.innerHTML = `
            <div id="headerClassChip"><span id="headerClassName"></span></div>
            <div id="classDropdown"><div id="classDropdownList"></div></div>
            <div id="outputList"></div>
        `;
        DOM.classDropdown = document.getElementById('classDropdown');
        DOM.classDropdownList = document.getElementById('classDropdownList');
        DOM.headerClassName = document.getElementById('headerClassName');
        DOM.headerClassChip = document.getElementById('headerClassChip');

        userSettings.academic.classes = [];
        userSettings.academic.classesCustomOrder = false;
        userSettings.academic.classesSortDirection = 'asc';
        userSettings.academic.currentClassId = null;
        appState.currentClassId = null;
        appState.generatedResults = [];
    });

    it('devrait retourner "down" (haut vers le bas) quand on sélectionne une classe située au-dessus dans la liste et "up" quand elle est en dessous', () => {
        const class6A = ClassManager.createClass('6 1');
        const class5A = ClassManager.createClass('5 1');
        const class4A = ClassManager.createClass('4 1');

        ClassUIManager.renderClassList();

        // De 5e vers 6e (au-dessus dans la liste) -> glisse du haut vers le bas ('down')
        expect(ClassUIManager._getClassSwitchDirection(class5A.id, class6A.id)).toBe('down');

        // De 5e vers 4e (en dessous dans la liste) -> glisse du bas vers le haut ('up')
        expect(ClassUIManager._getClassSwitchDirection(class5A.id, class4A.id)).toBe('up');
    });

    it('devrait appliquer les classes CSS directionnelles (out puis in) lors de handleClassSwitch', async () => {
        vi.useFakeTimers();
        const { AppreciationsManager } = await import('./AppreciationsManager.js');
        const { CrossClassSearchManager } = await import('./CrossClassSearchManager.js');
        const renderSpy = vi.spyOn(AppreciationsManager, 'renderResults').mockImplementation(() => {});

        const class6A = ClassManager.createClass('6 1');
        const class5A = ClassManager.createClass('5 1');

        await ClassManager.switchClass(class5A.id);
        ClassUIManager.renderClassList();

        const outputList = document.getElementById('outputList');
        const clearSearchSpy = vi.spyOn(CrossClassSearchManager, 'clearListSearch');

        const switchPromise = ClassUIManager.handleClassSwitch(class6A.id);

        // Phase 1 : sortie vers le bas (car 6e est au-dessus de 5e)
        expect(outputList.classList.contains('class-switch-out-down')).toBe(true);
        expect(DOM.headerClassName.classList.contains('header-class-out-down')).toBe(true);

        await vi.advanceTimersByTimeAsync(110);
        await switchPromise;

        // Phase 2 : entrée depuis le haut vers le bas, et recherche réinitialisée
        expect(outputList.classList.contains('class-switch-in-down')).toBe(true);
        expect(clearSearchSpy).toHaveBeenCalled();
        expect(DOM.headerClassName.classList.contains('header-class-in-down')).toBe(true);

        // Nettoyage après la fin de l'animation
        await vi.advanceTimersByTimeAsync(260);
        expect(outputList.classList.contains('class-switch-in-down')).toBe(false);
        expect(DOM.headerClassName.classList.contains('header-class-in-down')).toBe(false);

        clearSearchSpy.mockRestore();
        renderSpy.mockRestore();
        vi.useRealTimers();
    });
});

describe('ClassUIManager - Modale Mes classes (UX/UI)', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        userSettings.academic.classes = [];
        userSettings.academic.classesCustomOrder = false;
        userSettings.academic.classesSortDirection = 'asc';
        userSettings.academic.currentClassId = null;
        appState.currentClassId = null;
        appState.generatedResults = [];
    });

    it('devrait marquer la ligne active (.active-switch), mutualiser l\'année dans le sous-titre et épurer les classes vides', async () => {
        const class5A = ClassManager.createClass('5 1', '2026-2027');
        ClassManager.updateClass(class5A.id, { classNote: 'Eval Binaire Exo fait !' });
        const emptyClass = ClassManager.createClass('Nouvelle classe', '2026-2027');

        await ClassManager.switchClass(class5A.id);
        appState.generatedResults = [
            { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: class5A.id, appreciation: 'Très bon trimestre.', generationPeriod: appState.currentPeriod }
        ];

        ClassUIManager.showManageClassesModal();

        const modal = document.getElementById('classManagementModal');
        expect(modal).not.toBeNull();

        const subtitle = modal.querySelector('.modal-subtitle');
        expect(subtitle.textContent).toBe('2 classes • 1 élève • 2026-2027');

        const activeRow = modal.querySelector(`.class-management-item[data-class-id="${class5A.id}"]`);
        expect(activeRow.classList.contains('active-switch')).toBe(true);
        expect(activeRow.getAttribute('aria-selected')).toBe('true');
        expect(activeRow.querySelector('.class-active-badge')).toBeNull();
        expect(activeRow.querySelector('.class-stat-badge')).toBeNull();
        expect(activeRow.querySelector('.class-management-meta').textContent).toContain('1 élève');
        expect(activeRow.querySelector('.class-management-meta').textContent).not.toContain('appréciation');
        // Le mémo est rendu en pastille unifiée dans .class-management-meta (aucun point séparateur • orphelin)
        expect(activeRow.querySelector('.class-management-note-text')).toBeNull();
        expect(activeRow.querySelectorAll('.class-management-meta .meta-separator')).toHaveLength(0);
        const noteBadge = activeRow.querySelector('.class-management-meta .class-note-badge');
        expect(noteBadge).not.toBeNull();
        expect(noteBadge?.getAttribute('data-tooltip')).toContain('Eval Binaire Exo fait !');

        const emptyRow = modal.querySelector(`.class-management-item[data-class-id="${emptyClass.id}"]`);
        expect(emptyRow.classList.contains('active-switch')).toBe(false);
        expect(emptyRow.querySelector('.class-stat-badge')).toBeNull();
        expect(emptyRow.querySelector('.class-seating-badge')).toBeNull();
        expect(emptyRow.querySelector('.class-note-badge')).toBeNull();
        expect(emptyRow.querySelector('.meta-empty-state')?.textContent.trim()).toBe('Aucun élève');

        // Navigation clavier ArrowDown / ArrowUp entre les lignes de la listbox
        activeRow.focus();
        activeRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(document.activeElement).toBe(emptyRow);
        emptyRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        expect(document.activeElement).toBe(activeRow);

        // Remontée du scroll en haut du modal-body lors de l'ajout d'une nouvelle classe
        const modalBody = modal.querySelector('.modal-body');
        modalBody.scrollTop = 180;
        modal.querySelector('#addClassFromModalBtn').click();
        expect(modalBody.scrollTop).toBe(0);
    });

    it('devrait gérer les gardes .disabled / aria-disabled (sans attribut disabled natif) lors du renommage et de la création en ligne', async () => {
        const class5A = ClassManager.createClass('5 1', '2026-2027');
        await ClassManager.switchClass(class5A.id);
        const updateSpy = vi.spyOn(ClassManager, 'updateClass');

        ClassUIManager.showManageClassesModal();

        const modal = document.getElementById('classManagementModal');
        const renameBtn = modal.querySelector(`.manage-rename-btn[data-class-id="${class5A.id}"]`);
        renameBtn.click();

        const renameInput = modal.querySelector('.in-situ-rename-input');
        const saveBtn = modal.querySelector('.save-rename-btn');
        expect(renameInput).not.toBeNull();
        expect(renameInput.classList.contains('inline-field-input')).toBe(true);
        expect(renameInput.classList.contains('custom-input')).toBe(false);

        // 1. Limite : nom inchangé à l'ouverture -> garde active sans bloquer les pointer-events (tooltip)
        expect(saveBtn.disabled).toBe(false);
        expect(saveBtn.classList.contains('disabled')).toBe(true);
        expect(saveBtn.getAttribute('aria-disabled')).toBe('true');
        saveBtn.click();
        renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(updateSpy).not.toHaveBeenCalled();

        // 2. Limite : saisie vide / espaces uniquement -> garde maintenue
        renameInput.value = '   ';
        renameInput.dispatchEvent(new Event('input'));
        expect(saveBtn.classList.contains('disabled')).toBe(true);
        expect(saveBtn.getAttribute('aria-disabled')).toBe('true');
        saveBtn.click();
        expect(updateSpy).not.toHaveBeenCalled();

        // 3. Nominal : nouveau nom valide -> activation et enregistrement
        renameInput.value = 'Classe PAPD';
        renameInput.dispatchEvent(new Event('input'));
        expect(saveBtn.classList.contains('disabled')).toBe(false);
        expect(saveBtn.getAttribute('aria-disabled')).toBe('false');
        saveBtn.click();
        expect(updateSpy).toHaveBeenCalledWith(class5A.id, expect.objectContaining({ name: 'Classe PAPD' }));
        expect(ClassManager.getClassById(class5A.id).name).toBe('Classe PAPD');
        updateSpy.mockRestore();

        // 4. Création en ligne + repli en cas d'échec
        modal.querySelector('#addClassFromModalBtn').click();
        const createInput = modal.querySelector('.new-class-input');
        const createConfirmBtn = modal.querySelector('.create-class-confirm');
        expect(createConfirmBtn.disabled).toBe(false);
        expect(createConfirmBtn.classList.contains('disabled')).toBe(true);
        expect(createConfirmBtn.getAttribute('aria-disabled')).toBe('true');

        const createSpy = vi.spyOn(ClassUIManager, '_createAndSwitchClass').mockRejectedValueOnce(new Error('boom'));
        createConfirmBtn.click();
        expect(createSpy).not.toHaveBeenCalled();

        createInput.value = '4 3';
        createInput.dispatchEvent(new Event('input'));
        expect(createConfirmBtn.classList.contains('disabled')).toBe(false);
        expect(createConfirmBtn.getAttribute('aria-disabled')).toBe('false');

        // Repli sur erreur : réactive la saisie et restaure l'état du bouton selon le contenu courant
        createConfirmBtn.click();
        await vi.waitFor(() => {
            expect(createInput.disabled).toBe(false);
        });
        expect(createSpy).toHaveBeenCalledWith('4 3');
        expect(createConfirmBtn.classList.contains('disabled')).toBe(false);
        createSpy.mockRestore();
    });

    it('devrait basculer dynamiquement le bouton de tri entre (3ᵉ → 6ᵉ) et (6ᵉ → 3ᵉ)', () => {
        const class51 = ClassManager.createClass('5 1', '2026-2027');
        const class52 = ClassManager.createClass('5 2', '2026-2027');
        const class41 = ClassManager.createClass('4 1', '2026-2027');

        ClassUIManager.showManageClassesModal();
        const modal = document.getElementById('classManagementModal');

        // Par défaut, la liste est déjà en ordre croissant (5e1, 5e2, 4e1) : le bouton propose l'ordre inverse (3e -> 6e)
        let sortBtn = modal.querySelector('#sortClassesPedagogicalBtn');
        expect(sortBtn).not.toBeNull();
        expect(sortBtn.textContent).toContain('Trier par niveau (3ᵉ → 6ᵉ)');

        // Clic pour trier en sens décroissant (4e1, 5e1, 5e2)
        sortBtn.click();

        let renderedIds = [...modal.querySelectorAll('.class-management-item')].map(el => el.dataset.classId);
        expect(renderedIds).toEqual([class41.id, class51.id, class52.id]);
        expect(userSettings.academic.classesSortDirection).toBe('desc');

        // Le menu propose désormais de revenir au tri croissant (6e -> 3e)
        sortBtn = modal.querySelector('#sortClassesPedagogicalBtn');
        expect(sortBtn.textContent).toContain('Trier par niveau (6ᵉ → 3ᵉ)');

        sortBtn.click();

        renderedIds = [...modal.querySelectorAll('.class-management-item')].map(el => el.dataset.classId);
        expect(renderedIds).toEqual([class51.id, class52.id, class41.id]);
        expect(userSettings.academic.classesSortDirection).toBe('asc');
    });

    it('devrait remplir la liste, le sous-titre et scoper initTooltips sur la modale avant openModal puis sur modalBody lors des rafraîchissements', () => {
        ClassManager.createClass('5 1', '2026-2027');
        ClassManager.createClass('4 1', '2026-2027');
        const originalUi = ClassUIManager._ui;
        let subtitleAtOpen = null;
        let rowCountAtOpen = 0;

        const initTooltipsMock = vi.fn();
        const openModalMock = vi.fn((modalEl) => {
            subtitleAtOpen = modalEl.querySelector('.modal-subtitle')?.textContent;
            rowCountAtOpen = modalEl.querySelectorAll('.class-management-item').length;
        });

        ClassUIManager._ui = {
            initTooltips: initTooltipsMock,
            openModal: openModalMock,
            closeModal: vi.fn()
        };

        try {
            ClassUIManager.showManageClassesModal();
            const modal = document.getElementById('classManagementModal');
            const modalBody = modal.querySelector('.modal-body');

            expect(openModalMock).toHaveBeenCalledTimes(1);
            expect(subtitleAtOpen).toBe('2 classes • 0 élève • 2026-2027');
            expect(rowCountAtOpen).toBe(2);
            expect(initTooltipsMock).toHaveBeenCalledTimes(1);
            expect(initTooltipsMock).toHaveBeenNthCalledWith(1, modal);

            modal.querySelector('#sortClassesPedagogicalBtn')?.click();
            expect(initTooltipsMock).toHaveBeenCalledTimes(2);
            expect(initTooltipsMock).toHaveBeenNthCalledWith(2, modalBody);
        } finally {
            ClassUIManager._ui = originalUi;
        }
    });
});

describe('ClassUIManager - Cycle d\'ouverture/fermeture du dropdown et isolation des tooltips', () => {
    beforeEach(() => {
        document.body.innerHTML = `
            <div id="headerWrapper" class="class-selector-wrapper">
                <button id="headerClassChip"><span id="headerClassName"></span></button>
                <div id="classDropdown" class="class-dropdown">
                    <div id="classDropdownList" class="class-dropdown-list"></div>
                </div>
            </div>
        `;
        DOM.headerClassChip = document.getElementById('headerClassChip');
        DOM.headerClassName = document.getElementById('headerClassName');
        DOM.classDropdown = document.getElementById('classDropdown');
        DOM.classDropdownList = document.getElementById('classDropdownList');

        ClassUIManager._isDropdownOpen = false;
        ClassUIManager._originalDropdownParent = null;
        if (ClassUIManager._closeDropdownTimer) {
            clearTimeout(ClassUIManager._closeDropdownTimer);
            ClassUIManager._closeDropdownTimer = null;
        }
        userSettings.academic.classes = [];
        userSettings.academic.currentClassId = null;
        appState.currentClassId = null;
        appState.generatedResults = [];
    });

    it('devrait préserver _originalDropdownParent lors d\'une réouverture rapide avant la fin du délai de fermeture (200ms)', () => {
        vi.useFakeTimers();
        const headerWrapper = document.getElementById('headerWrapper');
        ClassManager.createClass('3 1');

        // 1. Première ouverture -> téléporté dans body
        ClassUIManager.openDropdown();
        expect(DOM.classDropdown.parentElement).toBe(document.body);
        expect(ClassUIManager._originalDropdownParent).toBe(headerWrapper);

        // 2. Fermeture suivie d'une réouverture rapide à 50ms (< 200ms)
        ClassUIManager.closeDropdown();
        vi.advanceTimersByTime(50);
        ClassUIManager.openDropdown();

        // Après 250ms, le timer de la première fermeture a dû être annulé et _originalDropdownParent préservé
        vi.advanceTimersByTime(250);
        expect(ClassUIManager._isDropdownOpen).toBe(true);
        expect(DOM.classDropdown.style.display).toBe('block');
        expect(ClassUIManager._originalDropdownParent).toBe(headerWrapper);

        // 3. Fermeture complète -> retour dans son parent d'origine (#headerWrapper)
        ClassUIManager.closeDropdown();
        vi.advanceTimersByTime(250);
        expect(DOM.classDropdown.parentElement).toBe(headerWrapper);
        expect(DOM.classDropdown.style.display).toBe('none');

        vi.useRealTimers();
    });

    it('devrait restreindre TooltipsUI.initTooltips au conteneur DOM.classDropdown lors de renderClassList', async () => {
        const { TooltipsUI } = await import('./TooltipsManager.js');
        const initSpy = vi.spyOn(TooltipsUI, 'initTooltips').mockImplementation(() => {});

        ClassManager.createClass('4 2');
        ClassUIManager.renderClassList();

        expect(initSpy).toHaveBeenCalledWith(DOM.classDropdown);
        initSpy.mockRestore();
    });

    it('devrait masquer et rapatrier immédiatement le dropdown avec closeDropdown({ immediate: true })', () => {
        const headerWrapper = document.getElementById('headerWrapper');
        ClassManager.createClass('3 1');

        ClassUIManager.openDropdown();
        expect(DOM.classDropdown.parentElement).toBe(document.body);
        expect(DOM.classDropdown.style.display).toBe('block');

        ClassUIManager.closeDropdown({ immediate: true });
        expect(ClassUIManager._isDropdownOpen).toBe(false);
        expect(DOM.classDropdown.style.display).toBe('none');
        expect(DOM.classDropdown.parentElement).toBe(headerWrapper);
    });

    it('devrait mettre à jour les items et icônes en place sans détruire le DOM lors des appels successifs à renderClassList / openDropdown', async () => {
        const class1 = ClassManager.createClass('5 1');
        const class2 = ClassManager.createClass('5 2');
        appState.generatedResults = [
            { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: class1.id }
        ];

        ClassUIManager.renderClassList();

        const firstItemBefore = DOM.classDropdownList.querySelector(`.class-dropdown-item[data-class-id="${class1.id}"]`);
        const calendarIconBefore = firstItemBefore.querySelector('.class-meta-year iconify-icon');
        const seatingIconBefore = firstItemBefore.querySelector('.class-seating-badge iconify-icon');
        const noteBadgeIconBefore = firstItemBefore.querySelector('.class-note-badge iconify-icon');
        const progressIconBefore = firstItemBefore.querySelector('.class-progress-badge iconify-icon');

        // Changement de classe active et d'effectif, puis réouverture du menu
        await ClassManager.switchClass(class2.id);
        appState.generatedResults.push({ id: 's2', nom: 'MARTIN', prenom: 'Bob', classId: class1.id });
        ClassUIManager.openDropdown();

        const firstItemAfter = DOM.classDropdownList.querySelector(`.class-dropdown-item[data-class-id="${class1.id}"]`);
        const secondItemAfter = DOM.classDropdownList.querySelector(`.class-dropdown-item[data-class-id="${class2.id}"]`);

        // Les nœuds DOM et les Web Components <iconify-icon> sont strictement préservés (pas de réinitialisation innerHTML)
        expect(firstItemAfter).toBe(firstItemBefore);
        expect(firstItemAfter.querySelector('.class-meta-year iconify-icon')).toBe(calendarIconBefore);
        expect(firstItemAfter.querySelector('.class-seating-badge iconify-icon')).toBe(seatingIconBefore);
        expect(firstItemAfter.querySelector('.class-note-badge iconify-icon')).toBe(noteBadgeIconBefore);
        expect(firstItemAfter.querySelector('.class-progress-badge iconify-icon')).toBe(progressIconBefore);

        // Les états et compteurs sont bien mis à jour en place
        expect(firstItemAfter.classList.contains('active')).toBe(false);
        expect(secondItemAfter.classList.contains('active')).toBe(true);
        expect(firstItemAfter.querySelector('.progress-count-value').textContent).toBe('2');
    });

    it('devrait préserver le Web Component <iconify-icon> du header et rafraîchir les compteurs du dropdown en place lors de updateHeaderDisplay / updateStudentCount', async () => {
        DOM.headerClassIcon = document.createElement('span');
        document.body.appendChild(DOM.headerClassIcon);

        const class1 = ClassManager.createClass('4 1');
        const class2 = ClassManager.createClass('4 2');
        await ClassManager.switchClass(class1.id);

        ClassUIManager.renderClassList();
        ClassUIManager.updateHeaderDisplay();

        const headerIconBefore = DOM.headerClassIcon.querySelector('iconify-icon');
        expect(headerIconBefore).not.toBeNull();
        expect(headerIconBefore.getAttribute('icon')).toBe('solar:users-group-rounded-linear');

        // Ajout d'élèves et bascule sur une autre classe régulière
        appState.generatedResults = [
            { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: class1.id },
            { id: 's2', nom: 'MARTIN', prenom: 'Bob', classId: class1.id },
            { id: 's3', nom: 'DURAND', prenom: 'Chloé', classId: class1.id }
        ];
        await ClassManager.switchClass(class2.id);
        ClassUIManager.updateHeaderDisplay();

        const headerIconAfter = DOM.headerClassIcon.querySelector('iconify-icon');
        expect(headerIconAfter).toBe(headerIconBefore);

        const countVal = DOM.classDropdownList.querySelector(
            `.class-progress-badge[data-class-id="${class1.id}"] .progress-count-value`
        );
        expect(countVal.textContent).toBe('3');
    });

    it('devrait positionner le dropdown en popover 320px ancré à gauche sur tablette verticale (601px–768px) et pleine largeur sur mobile (<= 600px)', () => {
        const originalInnerWidth = window.innerWidth;

        try {
            // 1. Mobile (<= 600px) -> feuille pleine largeur avec marges 12px
            Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 480 });
            ClassUIManager._positionDropdown();
            expect(DOM.classDropdown.style.left).toBe('12px');
            expect(DOM.classDropdown.style.right).toBe('12px');
            expect(DOM.classDropdown.style.width).toBe('auto');

            // 2. Tablette verticale (601px–768px) -> popover 320px ancré à gauche
            Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 768 });
            ClassUIManager._positionDropdown();
            expect(DOM.classDropdown.style.left).toBe('12px');
            expect(DOM.classDropdown.style.right).toBe('unset');
            expect(DOM.classDropdown.style.width).toBe('320px');

            // 3. Desktop (> 768px) -> popover 300px ancré à gauche
            Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
            ClassUIManager._positionDropdown();
            expect(DOM.classDropdown.style.left).toBe('16px');
            expect(DOM.classDropdown.style.right).toBe('unset');
            expect(DOM.classDropdown.style.width).toBe('300px');
        } finally {
            Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: originalInnerWidth });
        }
    });

    it('devrait mettre à jour dynamiquement les brumes can-scroll-top et can-scroll-bottom dans le menu classe et la modale Mes classes', () => {
        ClassManager.createClass('6 1');
        ClassManager.createClass('5 1');
        ClassManager.createClass('4 1');

        // 1. Menu déroulant des classes (#classDropdownList) avec débordement
        Object.defineProperty(DOM.classDropdownList, 'scrollHeight', { value: 600, configurable: true });
        Object.defineProperty(DOM.classDropdownList, 'clientHeight', { value: 250, configurable: true });
        DOM.classDropdownList.scrollTop = 0;

        ClassUIManager.renderClassList();
        expect(DOM.classDropdownList.classList.contains('can-scroll-top')).toBe(false);
        expect(DOM.classDropdownList.classList.contains('can-scroll-bottom')).toBe(true);

        // Scroll au milieu -> haut et bas actifs
        DOM.classDropdownList.scrollTop = 120;
        DOM.classDropdownList.dispatchEvent(new Event('scroll'));
        expect(DOM.classDropdownList.classList.contains('can-scroll-top')).toBe(true);
        expect(DOM.classDropdownList.classList.contains('can-scroll-bottom')).toBe(true);

        // Scroll en bas -> uniquement haut actif
        DOM.classDropdownList.scrollTop = 348;
        DOM.classDropdownList.dispatchEvent(new Event('scroll'));
        expect(DOM.classDropdownList.classList.contains('can-scroll-top')).toBe(true);
        expect(DOM.classDropdownList.classList.contains('can-scroll-bottom')).toBe(false);

        // 2. Modale Mes classes (#classManagementModal .modal-body)
        ClassUIManager.showManageClassesModal();
        const modalBody = document.querySelector('#classManagementModal .modal-body');
        expect(modalBody).not.toBeNull();

        // Sans débordement -> aucune brume
        Object.defineProperty(modalBody, 'scrollHeight', { value: 300, configurable: true });
        Object.defineProperty(modalBody, 'clientHeight', { value: 300, configurable: true });
        modalBody.scrollTop = 0;
        modalBody.dispatchEvent(new Event('scroll'));
        expect(modalBody.classList.contains('can-scroll-top')).toBe(false);
        expect(modalBody.classList.contains('can-scroll-bottom')).toBe(false);

        // Avec débordement et scroll intermédiaire -> haut et bas actifs
        Object.defineProperty(modalBody, 'scrollHeight', { value: 800, configurable: true });
        Object.defineProperty(modalBody, 'clientHeight', { value: 350, configurable: true });
        modalBody.scrollTop = 100;
        modalBody.dispatchEvent(new Event('scroll'));
        expect(modalBody.classList.contains('can-scroll-top')).toBe(true);
        expect(modalBody.classList.contains('can-scroll-bottom')).toBe(true);
    });

    it('devrait ouvrir la modale "Piocher dans mes classes", basculer la sélection sur place sans détruire le DOM et copier les élèves sélectionnés', async () => {
        const class3G1 = ClassManager.createClass('3 G1');
        const groupPad = ClassManager.createClass('Groupe PAD');
        await ClassManager.switchClass(groupPad.id);

        appState.generatedResults = [
            {
                id: 's1',
                nom: 'BOUKHARI',
                prenom: 'Sami',
                classId: class3G1.id,
                originClass: '3 1',
                studentData: { classe: '3 1', statuses: ['PAP'] }
            },
            {
                id: 's2',
                nom: 'DUPONT',
                prenom: 'Alice',
                classId: class3G1.id,
                originClass: '3 1',
                studentData: { classe: '3 1', statuses: [] }
            },
            {
                id: 's2_pad',
                nom: 'DUPONT',
                prenom: 'Alice',
                classId: groupPad.id,
                originClass: '3 1',
                isCopiedProfile: true,
                studentData: { classe: '3 1', statuses: [] }
            }
        ];

        ClassUIManager.showPickExistingStudentsModal(groupPad.id);

        const modal = document.getElementById('pickExistingStudentsModal');
        // Brumes dynamiques horizontales sur la barre de pilules (#pickStudentsChips)
        const chipsEl = modal.querySelector('#pickStudentsChips');
        const virtualChip = chipsEl.querySelector('.pick-class-chip[data-filter-id^="virtual_"]');
        expect(virtualChip?.querySelector('iconify-icon')?.getAttribute('icon')).toBe('solar:diploma-linear');
        Object.defineProperty(chipsEl, 'scrollWidth', { value: 900, configurable: true });
        Object.defineProperty(chipsEl, 'clientWidth', { value: 500, configurable: true });
        chipsEl.scrollLeft = 0;
        chipsEl.dispatchEvent(new Event('scroll'));
        expect(chipsEl.classList.contains('can-scroll-left')).toBe(false);
        expect(chipsEl.classList.contains('can-scroll-right')).toBe(true);
        chipsEl.scrollLeft = 80;
        chipsEl.dispatchEvent(new Event('scroll'));
        expect(chipsEl.classList.contains('can-scroll-left')).toBe(true);
        expect(chipsEl.classList.contains('can-scroll-right')).toBe(true);
        expect(modal).not.toBeNull();

        // Recherche avec bouton d'effacement (×) et touche Échap mutualisés
        const searchInput = modal.querySelector('#pickStudentsSearchInput');
        const searchClear = modal.querySelector('#pickStudentsSearchClear');
        expect(searchClear.classList.contains('visible')).toBe(false);
        searchInput.value = 'Dupont 3e1';
        searchInput.dispatchEvent(new Event('input'));
        expect(searchClear.classList.contains('visible')).toBe(true);
        expect(modal.querySelectorAll('.pick-student-row')).toHaveLength(1);
        searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(searchInput.value).toBe('');
        expect(searchClear.classList.contains('visible')).toBe(false);
        expect(modal.querySelectorAll('.pick-student-row')).toHaveLength(2);

        const row = modal.querySelector('.pick-student-row[data-student-id="s1"]');
        expect(row).not.toBeNull();
        expect(row.querySelector('.student-avatar__initials')?.textContent).toBe('SB');
        expect(row.querySelector('.student-nom')?.textContent).toBe('BOUKHARI');
        expect(row.querySelector('.student-prenom')?.textContent).toContain('Sami');
        expect(row.querySelector('.student-origin-class-tag')?.textContent).toBe('3ᵉ1 · G1');
        expect(row.querySelector('.student-origin-class-tag')?.getAttribute('title')).toBe('Classe 3ᵉ1 • Groupe 3ᵉG1');
        expect(row.querySelector('.pick-student-statuses .tag-badge')?.textContent).toBe('PAP');

        // Alice est déjà présente dans Groupe PAD : verrouillée
        const presentRow = modal.querySelector('.pick-student-row[data-student-id="s2"]');
        expect(presentRow.classList.contains('already-present')).toBe(true);
        presentRow.click();
        expect(presentRow.classList.contains('selected')).toBe(false);

        // Clic sur Sami : mise à jour sur place sans recréer le nœud DOM (zéro flash image/icône)
        row.click();
        expect(modal.querySelector('.pick-student-row[data-student-id="s1"]')).toBe(row);
        expect(row.classList.contains('selected')).toBe(true);
        expect(row.getAttribute('aria-selected')).toBe('true');

        // Tout décocher / Tout cocher conserve également la même référence DOM
        const selectAllBtn = modal.querySelector('#pickSelectAllBtn');
        expect(selectAllBtn.textContent).toContain('Tout décocher');
        selectAllBtn.click();
        expect(row.classList.contains('selected')).toBe(false);
        expect(modal.querySelector('.pick-student-row[data-student-id="s1"]')).toBe(row);

        selectAllBtn.click();
        expect(row.classList.contains('selected')).toBe(true);

        // Filtrage par groupe source dans la barre de recherche de la modale
        searchInput.value = 'G1';
        searchInput.dispatchEvent(new Event('input'));
        expect(modal.querySelectorAll('.pick-student-row')).toHaveLength(2);
        searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

        const confirmBtn = modal.querySelector('#confirmPickStudentsBtn');
        expect(confirmBtn.disabled).toBe(false);
        await confirmBtn.click();

        const padStudents = ClassManager.getStudentsForClass(groupPad.id);
        expect(padStudents).toHaveLength(2);
        expect(padStudents.some(s => s.nom === 'BOUKHARI' && s.originClass === '3 1' && s.sourceGroupName === '3 G1')).toBe(true);
    });

    it('devrait gérer la confirmation inline de suppression (Échap restaure l\'état draggable, anti-double-clic sur Supprimer)', async () => {
        vi.useFakeTimers();
        try {
            const cls1 = ClassManager.createClass('6 1');
            const cls2 = ClassManager.createClass('5 2');
            await ClassManager.switchClass(cls1.id);

            const switchSpy = vi.spyOn(ClassUIManager, 'handleClassSwitch').mockResolvedValue();
            const deleteSpy = vi.spyOn(ClassUIManager, 'handleDeleteClass').mockImplementation(async (id) => {
                userSettings.academic.classes = userSettings.academic.classes.filter(c => c.id !== id);
            });

            ClassUIManager.showManageClassesModal();
            const row = document.querySelector(`.class-management-item[data-class-id="${cls2.id}"]`);
            expect(row).not.toBeNull();
            expect(row.getAttribute('draggable')).toBe('true');

            // 1. Ouverture de la confirmation inline -> désactive le drag & le switch de classe au clic
            row.querySelector('.manage-delete-btn').click();
            expect(row.classList.contains('editing')).toBe(true);
            expect(row.classList.contains('deleting')).toBe(true);
            expect(row.hasAttribute('draggable')).toBe(false);
            expect(row.querySelector('.delete-confirm-title')?.textContent).toContain('5ᵉ2');

            row.click();
            expect(switchSpy).not.toHaveBeenCalled();

            // 2. Annulation au clavier (Escape) -> restaure intégralement la ligne et ses écouteurs
            row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            expect(row.classList.contains('editing')).toBe(false);
            expect(row.classList.contains('deleting')).toBe(false);
            expect(row.getAttribute('draggable')).toBe('true');
            expect(row.getAttribute('tabindex')).toBe('0');

            // 3. Réouverture après restauration + double-clic rapide sur Supprimer -> une seule suppression déclenchée
            row.querySelector('.manage-delete-btn').click();
            const confirmBtn = row.querySelector('.confirm-delete-btn');
            confirmBtn.click();
            confirmBtn.click();

            await vi.advanceTimersByTimeAsync(300);
            expect(deleteSpy).toHaveBeenCalledTimes(1);
            expect(deleteSpy).toHaveBeenCalledWith(cls2.id);

            switchSpy.mockRestore();
            deleteSpy.mockRestore();
        } finally {
            vi.useRealTimers();
        }
    });

    it('devrait déployer la bulle Mémo depuis le header, sauvegarder en temps réel et synchroniser la pastille dans le menu des classes', async () => {
        document.body.insertAdjacentHTML('beforeend', `
            <button type="button" id="headerClassNoteBtn" class="header-class-note-btn is-empty">
                <iconify-icon icon="solar:bookmark-linear"></iconify-icon>
            </button>
            <div id="classNotePopover" class="class-note-popover" style="display: none;">
                <span id="classNotePopoverMeta" style="display: none;"></span>
                <button type="button" id="undoClassNoteBtn" class="disabled"></button>
                <button type="button" id="redoClassNoteBtn" class="disabled"></button>
                <button type="button" id="clearClassNoteBtn" style="display: none;">Effacer</button>
                <button type="button" id="closeClassNotePopoverBtn"></button>
                <textarea id="classNoteTextarea"></textarea>
                <div class="class-note-input-footer">
                    <span class="class-note-char-count"><span id="classNoteCharCount">0</span>/400</span>
                </div>
            </div>
        `);
        DOM.headerClassNoteBtn = document.getElementById('headerClassNoteBtn');
        DOM.classNotePopover = document.getElementById('classNotePopover');
        DOM.classNotePopoverMeta = document.getElementById('classNotePopoverMeta');
        DOM.classNoteTextarea = document.getElementById('classNoteTextarea');
        DOM.classNoteCharCount = document.getElementById('classNoteCharCount');
        DOM.undoClassNoteBtn = document.getElementById('undoClassNoteBtn');
        DOM.redoClassNoteBtn = document.getElementById('redoClassNoteBtn');
        DOM.clearClassNoteBtn = document.getElementById('clearClassNoteBtn');
        DOM.closeClassNotePopoverBtn = document.getElementById('closeClassNotePopoverBtn');

        ClassUIManager.init(null, null);

        const cls1 = ClassManager.createClass('3 1');
        const cls2 = ClassManager.createClass('4 2');
        await ClassManager.switchClass(cls1.id);
        ClassUIManager.updateHeaderDisplay();
        ClassUIManager.renderClassList();

        // 1. Par défaut : année scolaire affichée et pastille mémo masquée dans le menu
        const item1 = DOM.classDropdownList.querySelector(`.class-dropdown-item[data-class-id="${cls1.id}"]`);
        expect(item1.querySelector('.class-meta-year-text').textContent).toBeTruthy();
        const badge1 = item1.querySelector('.class-note-badge');
        expect(badge1.classList.contains('is-hidden')).toBe(true);
        expect(DOM.headerClassNoteBtn.classList.contains('is-empty')).toBe(true);
        expect(DOM.headerClassNoteBtn.querySelector('iconify-icon').getAttribute('icon')).toBe('solar:bookmark-linear');

        // 2. Clic sur le bouton Mémo du header -> déploie la bulle et place le focus sur le textarea
        DOM.headerClassNoteBtn.click();
        expect(ClassUIManager._isNotePopoverOpen).toBe(true);
        expect(DOM.classNotePopover.style.display).toBe('flex');
        expect(DOM.undoClassNoteBtn.classList.contains('disabled')).toBe(true);
        expect(DOM.redoClassNoteBtn.classList.contains('disabled')).toBe(true);
        expect(DOM.classNotePopoverMeta.style.display).toBe('none');

        // 3. Saisie multiligne dans le textarea -> sauvegarde temps réel + <br> dans l'infobulle + date dans l'en-tête
        DOM.classNoteTextarea.value = '  Ch. 3 • Act. 2 finie\nInterro pour Thomas  ';
        DOM.classNoteTextarea.dispatchEvent(new Event('input', { bubbles: true }));

        expect(ClassManager.getClassById(cls1.id).classNote).toBe('Ch. 3 • Act. 2 finie\nInterro pour Thomas');
        expect(ClassManager.getClassById(cls1.id).classNoteUpdatedAt).toBeTypeOf('number');
        expect(DOM.headerClassNoteBtn.classList.contains('has-note')).toBe(true);
        expect(DOM.headerClassNoteBtn.querySelector('iconify-icon').getAttribute('icon')).toBe('solar:bookmark-bold');
        expect(DOM.headerClassNoteBtn.getAttribute('data-tooltip')).toBe("<div class='tooltip-note-multiline'>Ch. 3 • Act. 2 finie<br>Interro pour Thomas</div>");
        expect(badge1.classList.contains('is-hidden')).toBe(false);
        expect(badge1.getAttribute('data-tooltip')).toBe("<div class='tooltip-note-multiline'>Ch. 3 • Act. 2 finie<br>Interro pour Thomas</div>");
        expect(DOM.classNoteTextarea.style.overflowY).toBe('hidden');
        expect(DOM.clearClassNoteBtn.style.display).toBe('inline-flex');
        expect(DOM.undoClassNoteBtn.classList.contains('disabled')).toBe(false);
        expect(DOM.classNotePopoverMeta.textContent).toBe('· aujourd\'hui');
        expect(DOM.classNotePopoverMeta.style.display).toBe('inline');
        const charCountWrap = DOM.classNoteCharCount.closest('.class-note-char-count');
        expect(charCountWrap.classList.contains('is-visible')).toBe(false);

        // Compteur silencieux : visible uniquement à partir de 320 caractères, état limite à 400
        DOM.classNoteTextarea.value = 'a'.repeat(320);
        DOM.classNoteTextarea.dispatchEvent(new Event('input', { bubbles: true }));
        expect(DOM.classNoteCharCount.textContent).toBe('320');
        expect(charCountWrap.classList.contains('is-visible')).toBe(true);
        expect(charCountWrap.classList.contains('is-limit')).toBe(false);

        DOM.classNoteTextarea.value = 'a'.repeat(400);
        DOM.classNoteTextarea.dispatchEvent(new Event('input', { bubbles: true }));
        expect(DOM.classNoteCharCount.textContent).toBe('400');
        expect(charCountWrap.classList.contains('is-limit')).toBe(true);

        // Restaurer la note multiligne avant la suite du scénario
        DOM.classNoteTextarea.value = '  Ch. 3 • Act. 2 finie\nInterro pour Thomas  ';
        DOM.classNoteTextarea.dispatchEvent(new Event('input', { bubbles: true }));
        expect(charCountWrap.classList.contains('is-visible')).toBe(false);
        expect(charCountWrap.classList.contains('is-limit')).toBe(false);

        // Re-render complet (innerHTML) avec note multiligne : aucun attribut data-tooltip cassé
        DOM.classDropdownList.innerHTML = '';
        ClassUIManager.renderClassList();
        const freshBadge1 = DOM.classDropdownList.querySelector(`.class-dropdown-item[data-class-id="${cls1.id}"] .class-note-badge`);
        expect(freshBadge1.getAttribute('data-tooltip')).toBe("<div class='tooltip-note-multiline'>Ch. 3 • Act. 2 finie<br>Interro pour Thomas</div>");
        expect(freshBadge1.textContent.trim()).toBe('');

        // 4. Effacement via le bouton Effacer + Undo / Redo en cas de fausse manip
        DOM.clearClassNoteBtn.click();
        expect(ClassManager.getClassById(cls1.id).classNote).toBe('');
        expect(DOM.headerClassNoteBtn.classList.contains('is-empty')).toBe(true);
        expect(DOM.headerClassNoteBtn.querySelector('iconify-icon').getAttribute('icon')).toBe('solar:bookmark-linear');
        expect(freshBadge1.classList.contains('is-hidden')).toBe(true);
        expect(DOM.clearClassNoteBtn.style.display).toBe('none');
        expect(DOM.classNotePopoverMeta.style.display).toBe('none');

        DOM.undoClassNoteBtn.click();
        expect(ClassManager.getClassById(cls1.id).classNote).toBe('Ch. 3 • Act. 2 finie\nInterro pour Thomas');
        expect(DOM.headerClassNoteBtn.classList.contains('has-note')).toBe(true);
        expect(DOM.redoClassNoteBtn.classList.contains('disabled')).toBe(false);
        expect(DOM.classNotePopoverMeta.textContent).toBe('· aujourd\'hui');

        DOM.redoClassNoteBtn.click();
        expect(ClassManager.getClassById(cls1.id).classNote).toBe('');
        expect(DOM.headerClassNoteBtn.classList.contains('is-empty')).toBe(true);

        // 5. Fermeture par Escape
        DOM.classNoteTextarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        expect(ClassUIManager._isNotePopoverOpen).toBe(false);

        // 6. Bascule sur une autre classe -> synchronise le bouton du header
        ClassManager.updateClass(cls2.id, { classNote: 'Séquence 4 commencée' });
        await ClassManager.switchClass(cls2.id);
        ClassUIManager.updateHeaderDisplay();
        expect(DOM.headerClassNoteBtn.classList.contains('has-note')).toBe(true);
        expect(DOM.headerClassNoteBtn.querySelector('iconify-icon').getAttribute('icon')).toBe('solar:bookmark-bold');
        expect(DOM.headerClassNoteBtn.getAttribute('data-tooltip')).toBe('Séquence 4 commencée');

        // 7. Bascule directe en un clic entre le menu « Mes classes » et la bulle Mémo
        ClassUIManager.openDropdown();
        expect(ClassUIManager._isDropdownOpen).toBe(true);
        DOM.headerClassNoteBtn.click();
        expect(ClassUIManager._isDropdownOpen).toBe(false);
        expect(ClassUIManager._isNotePopoverOpen).toBe(true);
        expect(DOM.headerClassNoteBtn.classList.contains('active')).toBe(true);
    });

    it('devrait ancrer la bulle Mémo 8px sous la barre d’en-tête sans jamais chevaucher sa bordure inférieure', () => {
        document.body.insertAdjacentHTML('beforeend', `
            <header class="header"></header>
            <button type="button" id="headerClassNoteBtn" class="header-class-note-btn"></button>
            <div id="classNotePopover" class="class-note-popover"></div>
        `);
        const header = document.querySelector('.header');
        const btn = document.getElementById('headerClassNoteBtn');
        const popover = document.getElementById('classNotePopover');
        DOM.headerClassNoteBtn = btn;
        DOM.classNotePopover = popover;

        Object.defineProperty(btn, 'offsetWidth', { value: 34, configurable: true });
        vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({ bottom: 56, left: 0, right: 1200, top: 0, width: 1200, height: 56 });
        const btnRectSpy = vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue({ bottom: 45, left: 120, right: 154, top: 11, width: 34, height: 34 });

        // Nominal : bouton centré dans le header (bottom 45 < header 56) -> calé à 56 + 8 = 64px
        ClassUIManager._positionNotePopover();
        expect(popover.style.top).toBe('64px');

        // Cas limite : ancre plus basse que le header -> suit l'ancre (72 + 8 = 80px)
        btnRectSpy.mockReturnValue({ bottom: 72, left: 120, right: 154, top: 38, width: 34, height: 34 });
        ClassUIManager._positionNotePopover();
        expect(popover.style.top).toBe('80px');

        // Repli : absence de header ou rect vide -> fallback sûr à 64px
        header.remove();
        btnRectSpy.mockReturnValue({ bottom: 0, left: 0, right: 0, top: 0, width: 0, height: 0 });
        ClassUIManager._positionNotePopover();
        expect(popover.style.top).toBe('64px');
    });

    it('propose « Nouvelle année scolaire… » avec sauvegarde JSON pré-cochée exécutée avant resetAllClasses()', async () => {
        userSettings.academic.classes = [{ id: 'c-ny', name: '3e A', createdAt: 1 }];
        appState.currentClassId = 'c-ny';
        appState.generatedResults = [{ id: 'st-ny', nom: 'DUPONT', prenom: 'Léo', classId: 'c-ny' }];

        const callOrder = [];
        const exportSpy = vi.spyOn(StorageManager, 'exportToJson').mockImplementation(() => {
            callOrder.push('export');
        });
        const resetSpy = vi.spyOn(ClassManager, 'resetAllClasses').mockImplementation(async () => {
            callOrder.push('reset');
            userSettings.academic.classes = [];
            appState.generatedResults = [];
        });
        const showChoicesSpy = vi.fn(async (_title, _msg, choices, opts) => {
            expect(choices[0].id).toBe('backupFirst');
            expect(choices[0].checked).toBe(true);
            expect(opts.allowEmpty).toBe(true);
            return { confirmed: true, values: { backupFirst: true } };
        });

        ClassUIManager._ui = {
            openModal: vi.fn(),
            closeModal: vi.fn(),
            showNotification: vi.fn(),
            showChoicesModal: showChoicesSpy,
            updateStats: vi.fn()
        };

        try {
            ClassUIManager.showManageClassesModal();
            const moreBtn = document.getElementById('classManageMoreBtn');
            moreBtn?.click();

            const resetBtn = document.getElementById('resetAllClassesBtn');
            expect(resetBtn).not.toBeNull();
            expect(resetBtn.textContent).toContain('Nouvelle année scolaire');

            resetBtn.click();
            await new Promise(r => setTimeout(r, 10));

            expect(showChoicesSpy).toHaveBeenCalledTimes(1);
            expect(callOrder).toEqual(['export', 'reset']);
        } finally {
            exportSpy.mockRestore();
            resetSpy.mockRestore();
            document.getElementById('classManagementModal')?.remove();
        }
    });
});


