import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ClassManager } from './ClassManager';
import { appState, userSettings, runtimeState } from '../state/State';
import { bus, EVENTS } from '../core/EventBus';
import { DBService } from '../services/DBService';

describe('ClassManager - isDemoClass and Demo Handling', () => {
    beforeEach(() => {
        userSettings.academic.classes = [];
        userSettings.academic.currentClassId = null;
        appState.currentClassId = null;
    });

    it('should correctly identify "Classe Exemple" and "Classe Démo" as demo classes', () => {
        const demoClass = ClassManager.createClass('Classe Exemple');
        const demoClassAlt = ClassManager.createClass('Classe Démo');
        expect(ClassManager.isDemoClass(demoClass.id)).toBe(true);
        expect(ClassManager.isDemoClass(demoClassAlt.id)).toBe(true);
    });

    it('should correctly identify a standard class as not a demo class', () => {
        const realClass = ClassManager.createClass('3ème B');
        expect(ClassManager.isDemoClass(realClass.id)).toBe(false);
    });

    it('should check the current active class when no classId is passed', () => {
        const demoClass = ClassManager.createClass('Classe Exemple');
        appState.currentClassId = demoClass.id;
        userSettings.academic.currentClassId = demoClass.id;

        expect(ClassManager.isDemoClass()).toBe(true);

        const realClass = ClassManager.createClass('6ème A');
        appState.currentClassId = realClass.id;
        userSettings.academic.currentClassId = realClass.id;

        expect(ClassManager.isDemoClass()).toBe(false);
    });

    it('should return false if no class is found', () => {
        expect(ClassManager.isDemoClass('non-existent-id')).toBe(false);
        expect(ClassManager.isDemoClass(null)).toBe(false);
    });

    it('should still identify a flagged demo class after rename', () => {
        const demoClass = ClassManager.createClass('Classe Exemple');
        demoClass.isDemo = true;
        ClassManager.updateClass(demoClass.id, { name: 'Ma 3ème test' });
        expect(ClassManager.isDemoClass(demoClass.id)).toBe(true);
    });
});

describe('ClassManager - Virtual Classes (Classes complètes)', () => {
    beforeEach(() => {
        userSettings.academic.classes = [];
        userSettings.academic.currentClassId = null;
        appState.currentClassId = null;
        appState.generatedResults = [];
        appState.filteredResults = [];
    });

    it('devrait identifier correctement un ID de classe virtuelle', () => {
        expect(ClassManager.isVirtualClass('virtual_31')).toBe(true);
        expect(ClassManager.isVirtualClass('class-123')).toBe(false);
        expect(ClassManager.isVirtualClass(null)).toBe(false);
    });

    it('devrait reconstituer dynamiquement les classes virtuelles complètes à partir des groupes', () => {
        // Simuler deux groupes : 3 G1 et 3 G2
        const group1 = ClassManager.createClass('3 TECHNOLOGIE G1');
        const group2 = ClassManager.createClass('3 TECHNOLOGIE G2');

        appState.generatedResults = [
            // Élèves de 3 1 dans G1
            { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: group1.id, studentData: { classe: '3 1' } },
            { id: 's2', nom: 'MARTIN', prenom: 'Bob', classId: group1.id, studentData: { classe: '3 1' } },
            // Élèves de 3 1 et 3 2 dans G2
            { id: 's3', nom: 'BERNARD', prenom: 'Chloe', classId: group2.id, studentData: { classe: '3 1' } },
            { id: 's4', nom: 'DURAND', prenom: 'David', classId: group2.id, studentData: { classe: '3 2' } }
        ];

        const virtuals = ClassManager.getVirtualClasses();
        expect(virtuals.length).toBe(2);

        // 3 1 doit rassembler s1, s2 et s3 (3 élèves issus de 3ᵉG1 et 3ᵉG2)
        const v31 = virtuals.find(v => v.normName === '31');
        expect(v31).toBeDefined();
        expect(v31.id).toBe('virtual_31');
        expect(v31.name).toBe('3ᵉ1');
        expect(v31.studentCount).toBe(3);
        expect(v31.sourceGroupIds).toContain(group1.id);
        expect(v31.sourceGroupIds).toContain(group2.id);

        // 3 2 doit contenir s4 (1 élève issu de 3ᵉG2)
        const v32 = virtuals.find(v => v.normName === '32');
        expect(v32).toBeDefined();
        expect(v32.studentCount).toBe(1);
    });

    it('ne devrait pas créer de classe virtuelle si la classe physique non-groupe existe déjà', () => {
        // Classe complète 5 1 déjà existante
        const realClass = ClassManager.createClass('5 1');
        appState.generatedResults = [
            { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: realClass.id, studentData: { classe: '5 1' } }
        ];

        const virtuals = ClassManager.getVirtualClasses();
        expect(virtuals.length).toBe(0);
    });

    it('devrait basculer (switchClass) sur une classe virtuelle et filtrer appState.filteredResults', async () => {
        const group1 = ClassManager.createClass('3 G1');
        const group2 = ClassManager.createClass('3 G2');

        const student1 = { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: group1.id, studentData: { classe: '3 1' } };
        const student2 = { id: 's2', nom: 'MARTIN', prenom: 'Bob', classId: group2.id, studentData: { classe: '3 1' } };
        const student3 = { id: 's3', nom: 'DURAND', prenom: 'David', classId: group2.id, studentData: { classe: '3 2' } };

        appState.generatedResults = [student1, student2, student3];

        await ClassManager.switchClass('virtual_31');

        expect(appState.currentClassId).toBe('virtual_31');
        expect(userSettings.academic.currentClassId).toBe('virtual_31');
        expect(appState.filteredResults.length).toBe(2);
        expect(appState.filteredResults.map(s => s.id)).toEqual(['s1', 's2']);

        const current = ClassManager.getCurrentClass();
        expect(current).toBeDefined();
        expect(current.name).toBe('3ᵉ1');
        expect(current.isVirtual).toBe(true);
    });

    it('devrait retourner les bons élèves via getStudentsForClass pour les classes réelles et reconstituées', () => {
        const group1 = ClassManager.createClass('3 G1');
        const group2 = ClassManager.createClass('3 G2');

        const student1 = { id: 's1', nom: 'DUPONT', prenom: 'Alice', classId: group1.id, studentData: { classe: '3 1' } };
        const student2 = { id: 's2', nom: 'MARTIN', prenom: 'Bob', classId: group2.id, studentData: { classe: '3 1' } };
        const student3 = { id: 's3', nom: 'DURAND', prenom: 'David', classId: group2.id, studentData: { classe: '3 2' } };

        appState.generatedResults = [student1, student2, student3];

        // Groupe physique 3 G1 -> student1
        expect(ClassManager.getStudentsForClass(group1.id).map(s => s.id)).toEqual(['s1']);
        // Groupe physique 3 G2 -> student2, student3
        expect(ClassManager.getStudentsForClass(group2.id).map(s => s.id)).toEqual(['s2', 's3']);
        // Classe reconstituée 3 1 -> student1, student2
        expect(ClassManager.getStudentsForClass('virtual_31').map(s => s.id)).toEqual(['s1', 's2']);
        // Classe reconstituée 3 2 -> student3
        expect(ClassManager.getStudentsForClass('virtual_32').map(s => s.id)).toEqual(['s3']);
    });

    it('ne devrait pas dupliquer un élève dans une classe reconstituée lorsqu\'il est copié dans un groupe projet (ex: Groupe PAD)', () => {
        const group1 = ClassManager.createClass('3 G1');
        const projectGroup = ClassManager.createClass('Groupe PAD');

        // Copie projet d'abord dans le tableau pour vérifier que la fiche principale (!isCopiedProfile) gagne toujours
        const copiedInPad = {
            id: 's1-copy',
            nom: 'BOUKHARI',
            prenom: 'Sami',
            classId: projectGroup.id,
            originClass: '3 1',
            isCopiedProfile: true,
            studentData: { classe: '3 1' }
        };
        const primaryInG1 = {
            id: 's1-main',
            nom: 'BOUKHARI',
            prenom: 'Sami',
            classId: group1.id,
            originClass: '3 1',
            studentData: { classe: '3 1', periods: { T1: { grade: 15 } } }
        };

        appState.generatedResults = [copiedInPad, primaryInG1];

        const virtuals = ClassManager.getVirtualClasses();
        expect(virtuals.length).toBe(1);
        expect(virtuals[0].id).toBe('virtual_31');
        expect(virtuals[0].studentCount).toBe(1);
        expect(virtuals[0].sourceGroupIds).toEqual([group1.id]);

        const virtualStudents = ClassManager.getStudentsForClass('virtual_31');
        expect(virtualStudents.length).toBe(1);
        expect(virtualStudents[0].id).toBe('s1-main');

        // Et dans Groupe PAD, la fiche copiée est bien présente avec son badge d'origine
        const padStudents = ClassManager.getStudentsForClass(projectGroup.id);
        expect(padStudents.length).toBe(1);
        expect(padStudents[0].id).toBe('s1-copy');
    });

    it('devrait détecter correctement si d\'autres classes (hors démo) contiennent des élèves via hasStudentsInOtherClasses', () => {
        const demoClass = ClassManager.createClass('Classe Exemple');
        const classA = ClassManager.createClass('4e A');
        const groupPad = ClassManager.createClass('Groupe PAD');

        // Aucun élève
        expect(ClassManager.hasStudentsInOtherClasses(groupPad.id)).toBe(false);

        // Élève uniquement dans la classe démo -> false
        appState.generatedResults = [
            { id: 'd1', nom: 'DEMO', prenom: 'Test', classId: demoClass.id }
        ];
        expect(ClassManager.hasStudentsInOtherClasses(groupPad.id)).toBe(false);

        // Élève dans 4e A -> true pour Groupe PAD, mais false si on interroge depuis 4e A seule
        appState.generatedResults.push(
            { id: 's1', nom: 'MARTIN', prenom: 'Lucas', classId: classA.id }
        );
        expect(ClassManager.hasStudentsInOtherClasses(groupPad.id)).toBe(true);
        expect(ClassManager.hasStudentsInOtherClasses(classA.id)).toBe(false);
    });
});

describe('ClassManager - Lot 10 (Persistance IndexedDB v2, Tombstones & EventBus)', () => {
    beforeEach(() => {
        userSettings.academic.classes = [];
        userSettings.academic.currentClassId = null;
        appState.currentClassId = null;
        appState.generatedResults = [];
        appState.filteredResults = [];
        runtimeState.data.deletedItems = { students: [], classes: [] };
        vi.restoreAllMocks();
    });

    it('émet les événements EventBus (class:created, class:updated, class:switched, class:deleted) et persiste dans le store classes', async () => {
        const createdSpy = vi.fn();
        const updatedSpy = vi.fn();
        const switchedSpy = vi.fn();
        const deletedSpy = vi.fn();

        const putSpy = vi.spyOn(DBService, 'put').mockResolvedValue(true);
        const deleteSpy = vi.spyOn(DBService, 'delete').mockResolvedValue(true);
        const replaceAllSpy = vi.spyOn(DBService, 'replaceAll').mockResolvedValue(true);
        vi.spyOn(DBService, 'getAll').mockImplementation(async () => appState.generatedResults);

        const unsubs = [
            bus.on(EVENTS.CLASS_CREATED, createdSpy),
            bus.on(EVENTS.CLASS_UPDATED, updatedSpy),
            bus.on(EVENTS.CLASS_SWITCHED, switchedSpy),
            bus.on(EVENTS.CLASS_DELETED, deletedSpy)
        ];

        try {
            const c1 = ClassManager.createClass('4ème A');
            const c2 = ClassManager.createClass('4ème B');

            expect(createdSpy).toHaveBeenCalledTimes(2);
            expect(putSpy).toHaveBeenCalledWith('classes', expect.objectContaining({ id: c1.id, name: '4ème A' }));

            ClassManager.updateClass(c1.id, { name: '4ème A Euro' });
            expect(updatedSpy).toHaveBeenCalledWith(expect.objectContaining({
                classObj: expect.objectContaining({ id: c1.id, name: '4ème A Euro' })
            }));

            await ClassManager.switchClass(c1.id);
            expect(switchedSpy).toHaveBeenCalledWith(expect.objectContaining({ classId: c1.id }));

            appState.generatedResults = [
                { id: 's-c1', classId: c1.id, studentData: { prenom: 'Alice' } },
                { id: 's-c2', classId: c2.id, studentData: { prenom: 'Bob' } }
            ];

            await ClassManager.deleteClass(c1.id);

            expect(deleteSpy).toHaveBeenCalledWith('classes', c1.id);
            expect(replaceAllSpy).toHaveBeenCalledWith('generatedResults', [
                expect.objectContaining({ id: 's-c2', classId: c2.id })
            ]);
            expect(deletedSpy).toHaveBeenCalledWith(expect.objectContaining({ classId: c1.id }));

            // Vérifie l'enregistrement du tombstone de classe pour la synchronisation Cloud / multi-onglets
            expect(runtimeState.data.deletedItems.classes).toEqual([
                expect.objectContaining({ id: c1.id, deletedAt: expect.any(Number) })
            ]);
        } finally {
            unsubs.forEach(fn => fn());
        }
    });

    it('duplicateClass clone en profondeur les données imbriquées sans partager les références avec la classe source', async () => {
        vi.spyOn(DBService, 'put').mockResolvedValue(true);
        const putAllSpy = vi.spyOn(DBService, 'putAll').mockResolvedValue(true);

        const sourceClass = ClassManager.createClass('3ème C', '2025-2026', 'Maths');
        const originalStudent = {
            id: 'stu-orig-1',
            nom: 'DUPONT',
            prenom: 'Alice',
            classId: sourceClass.id,
            studentData: {
                classId: sourceClass.id,
                statuses: ['DYS'],
                periods: {
                    T1: { grade: 14, appreciation: 'Bon trimestre.', context: 'Sérieuse' }
                }
            },
            journal: [{ id: 'j1', text: 'Participation orale active' }],
            historyPerPeriod: { T1: [{ text: 'Bon trimestre.', source: 'original' }] }
        };
        appState.generatedResults = [originalStudent];

        const duplicatedClass = await ClassManager.duplicateClass(sourceClass.id);

        expect(duplicatedClass.id).not.toBe(sourceClass.id);
        expect(putAllSpy).toHaveBeenCalledTimes(1);
        const copiedStudent = appState.generatedResults.find(r => r.classId === duplicatedClass.id);
        expect(copiedStudent).toBeDefined();
        expect(copiedStudent.id).not.toBe(originalStudent.id);
        expect(copiedStudent.studentData.classId).toBe(duplicatedClass.id);

        // Mutate nested structures on the copy
        copiedStudent.studentData.periods.T1.grade = 5;
        copiedStudent.studentData.periods.T1.appreciation = 'Modifiée';
        copiedStudent.studentData.statuses.push('PAP');
        copiedStudent.journal.push({ id: 'j2', text: 'Nouvelle note' });
        copiedStudent.historyPerPeriod.T1.push({ text: 'Modifiée', source: 'edit' });

        // Original student must remain completely intact
        expect(originalStudent.studentData.classId).toBe(sourceClass.id);
        expect(originalStudent.studentData.periods.T1.grade).toBe(14);
        expect(originalStudent.studentData.periods.T1.appreciation).toBe('Bon trimestre.');
        expect(originalStudent.studentData.statuses).toEqual(['DYS']);
        expect(originalStudent.journal).toHaveLength(1);
        expect(originalStudent.historyPerPeriod.T1).toHaveLength(1);
    });
});
