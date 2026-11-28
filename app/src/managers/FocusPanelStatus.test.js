/**
 * @fileoverview Tests unitaires pour FocusPanelStatus
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FocusPanelStatus } from './FocusPanelStatus.js';
import { appState } from '../state/State.js';
import { UI } from './UIManager.js';
import { PromptService } from '../services/PromptService.js';
import { SpeechSynthesisManager } from './SpeechSynthesisManager.js';
import { FocusPanelHistory } from './FocusPanelHistory.js';

// Mock dependencies
vi.mock('../state/State.js', () => ({
    appState: {
        currentPeriod: 'T1',
        useSubjectPersonalization: false,
        currentSubject: 'Générique'
    }
}));

vi.mock('./UIManager.js', () => ({
    UI: {
        showNotification: vi.fn(),
        updateTooltip: vi.fn()
    }
}));

vi.mock('./StatsUIManager.js', () => ({
    StatsUI: {}
}));

vi.mock('./FocusPanelHistory.js', () => ({
    FocusPanelHistory: {
        getCurrentVersion: vi.fn(() => null)
    }
}));

vi.mock('./JournalManager.js', () => ({
    JournalManager: {
        isNotesIncludedInAI: vi.fn(() => true),
        isTagsIncludedInAI: vi.fn(() => true)
    }
}));

vi.mock('../services/PromptService.js', () => ({
    PromptService: {
        PROMPT_HASH_PREFIX: 'hash_',
        getActiveMaxChars: vi.fn(() => null),
        getPromptHash: vi.fn((data) => {
            if (data.context === 'MODIFIED') return 'hash_new';
            return 'hash_initial';
        })
    }
}));

vi.mock('./SpeechSynthesisManager.js', () => ({
    SpeechSynthesisManager: {
        isSupported: vi.fn(() => true),
        isPlaying: vi.fn(() => false),
        cancel: vi.fn()
    }
}));

describe('FocusPanelStatus', () => {
    let activeGenerations;

    beforeEach(() => {
        appState.currentPeriod = 'T1';
        activeGenerations = new Set();
        FocusPanelStatus.init({
            getCurrentStudentId: () => 'student-1',
            getActiveGenerations: () => activeGenerations,
            onUpdateGenerateButton: vi.fn()
        });
    });

    describe('hasRealContent', () => {
        it('devrait retourner false pour des valeurs vides ou nulles', () => {
            expect(FocusPanelStatus.hasRealContent(null)).toBe(false);
            expect(FocusPanelStatus.hasRealContent(undefined)).toBe(false);
            expect(FocusPanelStatus.hasRealContent('')).toBe(false);
            expect(FocusPanelStatus.hasRealContent('   ')).toBe(false);
        });

        it('devrait retourner false pour des placeholders', () => {
            expect(FocusPanelStatus.hasRealContent('Aucune appréciation enregistrée')).toBe(false);
            expect(FocusPanelStatus.hasRealContent('Cliquez sur générer pour créer...')).toBe(false);
            expect(FocusPanelStatus.hasRealContent('<span class="empty">Placeholder</span>')).toBe(false);
        });

        it('devrait retourner true pour du vrai contenu', () => {
            expect(FocusPanelStatus.hasRealContent('Très bon trimestre, travail sérieux et régulier.')).toBe(true);
        });
    });

    describe('getAppreciationStatus', () => {
        it('devrait identifier un élève sans appréciation (state: empty)', () => {
            const student = {
                id: 'student-1',
                studentData: { periods: { T1: { appreciation: '' } } }
            };

            const status = FocusPanelStatus.getAppreciationStatus(student, 'T1');
            expect(status.state).toBe('empty');
            expect(status.hasContent).toBe(false);
            expect(status.hasError).toBe(false);
            expect(status.isRegenerationError).toBe(false);
        });

        it('devrait identifier une génération en cours (state: generating)', () => {
            activeGenerations.add('student-1');
            const student = {
                id: 'student-1',
                studentData: { periods: { T1: { appreciation: 'Texte existant' } } }
            };

            const status = FocusPanelStatus.getAppreciationStatus(student, 'T1');
            expect(status.state).toBe('generating');
            expect(status.isGenerating).toBe(true);
            expect(status.tooltip).toBe('Génération en cours...');
        });

        it('devrait gérer l\'échec de 1ère génération (state: error, hasContent: false)', () => {
            const student = {
                id: 'student-1',
                errorMessage: 'Quota API dépassé',
                errorPeriod: 'T1',
                studentData: { periods: { T1: { appreciation: '' } } }
            };

            const status = FocusPanelStatus.getAppreciationStatus(student, 'T1');
            expect(status.state).toBe('error');
            expect(status.hasError).toBe(true);
            expect(status.hasContent).toBe(false);
            expect(status.isRegenerationError).toBe(false);
            expect(status.errorMessage).toBe('Quota API dépassé');
            expect(status.tooltip).toBe('Quota API dépassé');
        });

        it('devrait gérer l\'échec de régénération avec préservation du texte existant (state: error, isRegenerationError: true)', () => {
            const student = {
                id: 'student-1',
                errorMessage: 'Échec après 1 modèle (gemini-3.7-flash)',
                errorPeriod: 'T1',
                appreciation: 'Excellent travail ce trimestre.',
                generationPeriod: 'T1',
                studentData: {
                    periods: {
                        T1: { appreciation: 'Excellent travail ce trimestre.' }
                    }
                }
            };

            const status = FocusPanelStatus.getAppreciationStatus(student, 'T1');
            expect(status.state).toBe('error');
            expect(status.hasError).toBe(true);
            expect(status.hasContent).toBe(true);
            expect(status.isRegenerationError).toBe(true);
            expect(status.appreciation).toBe('Excellent travail ce trimestre.');
            expect(status.tooltip).toContain('Échec de la régénération');
            expect(status.tooltip).toContain('Ancienne version conservée');
        });

        it('devrait donner la priorité à l\'erreur sur le flag de génération active', () => {
            activeGenerations.add('student-1');
            const student = {
                id: 'student-1',
                errorMessage: 'Quota API dépassé',
                errorPeriod: 'T1',
                appreciation: 'Texte conservé.',
                studentData: {
                    periods: {
                        T1: { appreciation: 'Texte conservé.' }
                    }
                }
            };

            const status = FocusPanelStatus.getAppreciationStatus(student, 'T1');
            expect(status.state).toBe('error');
            expect(status.hasError).toBe(true);
            expect(status.isGenerating).toBe(false);
            expect(status.isRegenerationError).toBe(true);
        });

        it('ne doit pas propager une erreur d\'une période à une autre', () => {
            const student = {
                id: 'student-1',
                errorMessage: 'Erreur T1',
                errorPeriod: 'T1',
                studentData: {
                    periods: {
                        T1: { appreciation: '' },
                        T2: { appreciation: 'Appréciation T2 valide.' }
                    }
                }
            };

            const statusT2 = FocusPanelStatus.getAppreciationStatus(student, 'T2');
            expect(statusT2.hasError).toBe(false);
            expect(statusT2.state).toBe('uptodate');
            expect(statusT2.appreciation).toBe('Appréciation T2 valide.');
        });

        it('devrait ignorer une ancienne erreur de génération si l\'appréciation est manuelle/dictée', () => {
            const student = {
                id: 'student-1',
                errorMessage: 'Clé API Mistral manquante. Veuillez la configurer dans les paramètres.',
                errorPeriod: 'T1',
                wasGenerated: false,
                appreciationSource: 'manual',
                appreciation: 'Travail sérieux et régulier ce trimestre.',
                generationPeriod: 'T1',
                studentData: {
                    periods: {
                        T1: { appreciation: 'Travail sérieux et régulier ce trimestre.' }
                    }
                }
            };

            const status = FocusPanelStatus.getAppreciationStatus(student, 'T1');
            expect(status.hasError).toBe(false);
            expect(status.state).toBe('uptodate');
            expect(status.appreciation).toBe('Travail sérieux et régulier ce trimestre.');
        });

        it('devrait détecter un état dirty lorsque le promptHash diffère', () => {
            const student = {
                id: 'student-1',
                promptHash: 'hash_initial',
                generationPeriod: 'T1',
                appreciation: 'Texte initial.',
                wasGenerated: false,
                studentData: {
                    context: 'MODIFIED',
                    periods: {
                        T1: { appreciation: 'Texte initial.' }
                    }
                }
            };

            const status = FocusPanelStatus.getAppreciationStatus(student, 'T1');
            expect(status.state).toBe('dirty');
            expect(status.isDirty).toBe(true);
            expect(status.hasContent).toBe(true);
            expect(status.tooltip).toContain('Cliquer pour marquer comme vérifiée');
        });

        it('devrait identifier une appréciation à jour (state: uptodate)', () => {
            const student = {
                id: 'student-1',
                promptHash: 'hash_initial',
                generationPeriod: 'T1',
                appreciation: 'Texte parfait.',
                studentData: {
                    periods: {
                        T1: { appreciation: 'Texte parfait.' }
                    }
                }
            };

            const status = FocusPanelStatus.getAppreciationStatus(student, 'T1');
            expect(status.state).toBe('uptodate');
            expect(status.hasContent).toBe(true);
            expect(status.isDirty).toBe(false);
            expect(status.hasError).toBe(false);
        });

        it('devrait redevenir uptodate lorsque le promptHash est resynchronisé après réécriture manuelle', () => {
            // Contexte modifié (génère 'hash_new')
            const student = {
                id: 'student-1',
                promptHash: 'hash_new',
                generationPeriod: 'T1',
                appreciation: 'Texte réécrit manuellement après modification du contexte.',
                wasGenerated: false,
                appreciationSource: 'manual',
                studentData: {
                    context: 'MODIFIED',
                    periods: {
                        T1: { appreciation: 'Texte réécrit manuellement après modification du contexte.' }
                    }
                }
            };

            const status = FocusPanelStatus.getAppreciationStatus(student, 'T1');
            expect(status.state).toBe('uptodate');
            expect(status.isDirty).toBe(false);
        });

        it('ne devrait pas signaler dirty une empreinte d\'ancien format (migration du prompt sans fausse alerte)', () => {
            const student = {
                id: 'student-1',
                promptHash: '1a2b3c4d',
                generationPeriod: 'T1',
                appreciation: 'Texte généré avant la mise à jour du prompt.',
                studentData: {
                    context: 'MODIFIED',
                    periods: {
                        T1: { appreciation: 'Texte généré avant la mise à jour du prompt.' }
                    }
                }
            };

            expect(FocusPanelStatus.checkDirtyState(student)).toBe(false);
            expect(FocusPanelStatus.getAppreciationStatus(student, 'T1').state).toBe('uptodate');
        });
    });

    describe('isBulkRefreshable', () => {
        it('devrait inclure les appréciations IA non retouchées dont les données ont changé et les erreurs de génération', () => {
            const dirtyAiStudent = {
                id: 'student-ai',
                promptHash: 'hash_initial',
                generationPeriod: 'T1',
                appreciation: 'Texte généré par IA.',
                wasGenerated: true,
                appreciationSource: 'ai',
                studentData: {
                    context: 'MODIFIED',
                    periods: { T1: { appreciation: 'Texte généré par IA.' } }
                }
            };
            const errorStudent = {
                id: 'student-err',
                errorMessage: 'Erreur réseau',
                errorPeriod: 'T1',
                studentData: { periods: { T1: { appreciation: '' } } }
            };

            expect(FocusPanelStatus.isBulkRefreshable(dirtyAiStudent, 'T1')).toBe(true);
            expect(FocusPanelStatus.isBulkRefreshable(errorStudent, 'T1')).toBe(true);
        });

        it('devrait exclure de l\'actualisation de masse les appréciations manuelles, retouchées ou importées', () => {
            const dirtyManualStudent = {
                id: 'student-manual',
                promptHash: 'hash_initial',
                generationPeriod: 'T1',
                appreciation: 'Texte retouché par le professeur.',
                wasGenerated: false,
                appreciationSource: 'manual',
                studentData: {
                    context: 'MODIFIED',
                    periods: { T1: { appreciation: 'Texte retouché par le professeur.' } }
                }
            };
            const dirtyImportedStudent = {
                id: 'student-imported',
                promptHash: 'hash_initial',
                generationPeriod: 'T1',
                appreciation: 'Texte importé depuis Pronote.',
                wasGenerated: false,
                appreciationSource: 'imported',
                studentData: {
                    context: 'MODIFIED',
                    periods: { T1: { appreciation: 'Texte importé depuis Pronote.' } }
                }
            };
            const manualOverOldError = {
                ...dirtyManualStudent,
                promptHash: 'hash_new',
                errorMessage: 'Ancienne erreur IA',
                errorPeriod: 'T1'
            };

            expect(FocusPanelStatus.checkDirtyState(dirtyManualStudent)).toBe(true);
            expect(FocusPanelStatus.isBulkRefreshable(dirtyManualStudent, 'T1')).toBe(false);
            expect(FocusPanelStatus.checkDirtyState(dirtyImportedStudent)).toBe(true);
            expect(FocusPanelStatus.isBulkRefreshable(dirtyImportedStudent, 'T1')).toBe(false);
            expect(FocusPanelStatus.isBulkRefreshable(manualOverOldError, 'T1')).toBe(false);
        });
    });

    describe('updateWordCount', () => {
        beforeEach(() => {
            SpeechSynthesisManager.isPlaying.mockReturnValue(false);
            SpeechSynthesisManager.cancel.mockClear();
            document.body.innerHTML = `
                <div id="focusAppreciationText" contenteditable="true"></div>
                <span id="focusWordCount"></span>
            `;
        });

        it('devrait purger les balises résiduelles (<br>, <div><br></div>) et masquer le compteur de mots quand le champ contenteditable devient vide', () => {
            const appreciationEl = document.getElementById('focusAppreciationText');
            const wordCountEl = document.getElementById('focusWordCount');
            wordCountEl.textContent = '12 mots';
            appreciationEl.innerHTML = '<div><br></div>';

            FocusPanelStatus.updateWordCount();

            expect(appreciationEl.innerHTML).toBe('');
            expect(appreciationEl.classList.contains('empty')).toBe(true);
            expect(wordCountEl.textContent).toBe('');
        });

        it('ne devrait pas vider le DOM ni ajouter .empty lorsqu\'un squelette de chargement est affiché', () => {
            const appreciationEl = document.getElementById('focusAppreciationText');
            appreciationEl.innerHTML = '<div class="appreciation-skeleton"><div class="skeleton-line"></div></div>';

            FocusPanelStatus.updateWordCount();

            expect(appreciationEl.querySelector('.appreciation-skeleton')).not.toBeNull();
            expect(appreciationEl.classList.contains('empty')).toBe(false);
        });

        it('bascule #focusCopyBtn entre le mode Prompt (vide, actif) et Copier (rempli) sans écraser un feedback actif', () => {
            document.body.innerHTML += `
                <button id="focusCopyBtn"><iconify-icon icon="solar:copy-linear"></iconify-icon><span class="btn-copy-label">Copier</span></button>
            `;
            const appreciationEl = document.getElementById('focusAppreciationText');
            const copyBtn = document.getElementById('focusCopyBtn');
            const labelEl = copyBtn.querySelector('.btn-copy-label');

            // État vide : mode prompt actif (non désactivé)
            appreciationEl.textContent = '';
            FocusPanelStatus.updateWordCount();

            expect(copyBtn.dataset.copyMode).toBe('prompt');
            expect(copyBtn.disabled).toBe(false);
            expect(copyBtn.classList.contains('disabled')).toBe(false);
            expect(copyBtn.getAttribute('aria-label')).toBe('Copier le prompt');
            expect(labelEl.textContent).toBe('Prompt');

            // Transition vers rempli pendant un flash .copied-prompt : met à jour le mode sans écraser le libellé temporaire
            copyBtn.classList.add('copied-prompt');
            labelEl.textContent = 'Prompt copié !';
            appreciationEl.textContent = 'Très bon trimestre.';
            FocusPanelStatus.updateWordCount();

            expect(copyBtn.dataset.copyMode).toBe('appreciation');
            expect(labelEl.textContent).toBe('Prompt copié !');
            expect(FocusPanelStatus.getCopyButtonDefaultLabel(copyBtn)).toBe('Copier');

            // Sans flash actif : affiche le libellé Copier et désactive visuellement/ARIA pendant une génération (sans native disabled pour préserver les tooltips)
            copyBtn.classList.remove('copied-prompt');
            FocusPanelStatus.syncCopyButton({ isEmpty: false, isGenerating: true });

            expect(copyBtn.disabled).toBe(false);
            expect(copyBtn.classList.contains('disabled')).toBe(true);
            expect(copyBtn.getAttribute('aria-disabled')).toBe('true');
            expect(labelEl.textContent).toBe('Copier');

            // Si l'appréciation a déjà été copiée pour la période, le tooltip et l'aria-label le signalent tout en gardant le clic droit prompt
            appState.currentPeriod = 'T1';
            appState.generatedResults = [{
                id: 'stu-copied',
                studentData: { periods: { T1: { appreciation: 'Très bon trimestre.', copied: true } } }
            }];
            FocusPanelStatus.init({ getCurrentStudentId: () => 'stu-copied' });
            UI.updateTooltip.mockClear();
            FocusPanelStatus.syncCopyButton({ isEmpty: false, isGenerating: false });

            expect(UI.updateTooltip).toHaveBeenCalledWith(copyBtn, "Copier l'appréciation (déjà copiée)<br><span class=\"kbd-hint\">Clic droit : copier le prompt</span>");
            expect(copyBtn.getAttribute('aria-label')).toBe('Copier à nouveau (déjà copiée)');
            expect(copyBtn.classList.contains('is-primary-action')).toBe(true);
        });

        it('met en avant Peaufiner après saisie manuelle/dictée et réinitialise cet état après peaufinage IA', () => {
            document.body.innerHTML = `
                <div id="focusAppreciationText" contenteditable="true">Texte rédigé.</div>
                <span id="focusWordCount"></span>
                <button id="focusPolishBtn" data-refine-type="polish" style="display: none;"></button>
            `;
            const appreciationEl = document.getElementById('focusAppreciationText');
            const polishBtn = document.getElementById('focusPolishBtn');

            const aiStudent = {
                id: 'stu-ai',
                wasGenerated: true,
                appreciationSource: 'ai',
                appreciation: 'Texte rédigé.',
                studentData: { periods: { T1: { appreciation: 'Texte rédigé.' } } }
            };
            appState.generatedResults = [aiStudent];
            FocusPanelStatus.init({ getCurrentStudentId: () => 'stu-ai', getActiveGenerations: () => new Set() });

            FocusPanelStatus.syncRefinementStates(aiStudent);
            expect(polishBtn.style.display).toBe('inline-flex');
            expect(polishBtn.classList.contains('is-polish-recommended')).toBe(false);

            const manualStudent = { ...aiStudent, wasGenerated: false, appreciationSource: 'manual' };
            FocusPanelStatus.syncRefinementStates(manualStudent);
            expect(polishBtn.classList.contains('is-polish-recommended')).toBe(true);

            // Une fois Peaufiner appliqué, appreciationSource reste 'manual' (protection contre l'actualisation de masse),
            // mais la version courante est 'polish' : la mise en avant doit s'éteindre.
            const getVersionSpy = vi.spyOn(FocusPanelHistory, 'getCurrentVersion').mockReturnValue({
                content: 'Texte peaufiné.',
                source: 'polish'
            });
            appreciationEl.textContent = 'Texte peaufiné.';
            FocusPanelStatus.syncRefinementStates({ ...manualStudent, appreciation: 'Texte peaufiné.' });
            expect(polishBtn.classList.contains('is-polish-recommended')).toBe(false);

            // Nouvelle retouche clavier en direct (avant le debounce d'historique) : se rallume immédiatement
            appreciationEl.textContent = 'Texte peaufiné. Ajout manuel.';
            FocusPanelStatus.syncRefinementStates({ ...manualStudent, appreciation: 'Texte peaufiné. Ajout manuel.' });
            expect(polishBtn.classList.contains('is-polish-recommended')).toBe(true);

            getVersionSpy.mockRestore();
        });

        it('affiche le compteur caractères/limite avec alertes near/over et met en avant Concise en cas de dépassement', () => {
            PromptService.getActiveMaxChars.mockReturnValue(255);
            document.body.innerHTML = `
                <div id="focusAppreciationText" contenteditable="true"></div>
                <span id="focusWordCount"></span>
                <div id="focusRefinementOptions">
                    <button type="button" data-refine-type="concise">Concise</button>
                </div>
            `;
            const appreciationEl = document.getElementById('focusAppreciationText');
            const wordCountEl = document.getElementById('focusWordCount');
            const conciseBtn = document.querySelector('[data-refine-type="concise"]');

            // Sous le seuil (< 92 %)
            appreciationEl.textContent = 'A'.repeat(120);
            FocusPanelStatus.updateWordCount();
            expect(wordCountEl.textContent).toBe('120/255 car.');
            expect(wordCountEl.getAttribute('tabindex')).toBe('0');
            expect(wordCountEl.getAttribute('aria-label')).toBe('Ajuster la limite de caractères');
            expect(UI.updateTooltip).toHaveBeenLastCalledWith(wordCountEl, expect.stringContaining('Ajuster la limite'));
            expect(wordCountEl.classList.contains('is-limit-near')).toBe(false);
            expect(wordCountEl.classList.contains('is-limit-over')).toBe(false);
            expect(conciseBtn.classList.contains('is-limit-recommended')).toBe(false);

            // Proche de la limite (92 %–100 %)
            appreciationEl.textContent = 'A'.repeat(240);
            FocusPanelStatus.updateWordCount();
            expect(wordCountEl.textContent).toBe('240/255 car.');
            expect(wordCountEl.classList.contains('is-limit-near')).toBe(true);
            expect(wordCountEl.classList.contains('is-limit-over')).toBe(false);
            expect(conciseBtn.classList.contains('is-limit-recommended')).toBe(false);

            // Dépassement (> 255)
            appreciationEl.textContent = 'A'.repeat(270);
            FocusPanelStatus.updateWordCount();
            expect(wordCountEl.textContent).toBe('270/255 car.');
            expect(wordCountEl.classList.contains('is-limit-over')).toBe(true);
            expect(conciseBtn.classList.contains('is-limit-recommended')).toBe(true);

            // Mode sans limite : libellé et aria-label standards
            PromptService.getActiveMaxChars.mockReturnValue(null);
            appreciationEl.textContent = 'Trois petits mots';
            FocusPanelStatus.updateWordCount();
            expect(wordCountEl.getAttribute('aria-label')).toBe('Ajuster la longueur cible');
            expect(UI.updateTooltip).toHaveBeenLastCalledWith(wordCountEl, expect.stringContaining('Ajuster la longueur'));

            // Retour à vide : réinitialise toutes les classes d'alerte et retire le focus clavier
            appreciationEl.textContent = '';
            FocusPanelStatus.updateWordCount();
            expect(wordCountEl.textContent).toBe('');
            expect(wordCountEl.getAttribute('tabindex')).toBe('-1');
            expect(wordCountEl.hasAttribute('aria-label')).toBe(false);
            expect(wordCountEl.classList.contains('is-limit-over')).toBe(false);
            expect(conciseBtn.classList.contains('is-limit-recommended')).toBe(false);
        });
    });

    describe('updateAppreciationStatus', () => {
        beforeEach(() => {
            document.body.innerHTML = `<span id="focusAppreciationBadge" class="appreciation-status-badge tooltip"></span>`;
        });

        it('masque la pastille dirty quand la source est IA (déjà portée par le bouton Actualiser)', () => {
            const aiDirtyStudent = {
                id: 'student-1',
                promptHash: 'hash_initial',
                generationPeriod: 'T1',
                appreciation: 'Appréciation générée par IA.',
                wasGenerated: true,
                appreciationSource: 'ai',
                studentData: {
                    context: 'MODIFIED',
                    periods: { T1: { appreciation: 'Appréciation générée par IA.' } }
                }
            };

            FocusPanelStatus.updateAppreciationStatus(aiDirtyStudent);

            const badge = document.getElementById('focusAppreciationBadge');
            expect(badge.classList.contains('visible')).toBe(false);
            expect(badge.classList.contains('modified')).toBe(false);
            expect(badge.getAttribute('data-tooltip')).toBeNull();
        });

        it('affiche la pastille modified (alerte -> coche) avec tooltip adapté pour les sources manuelles ou importées', () => {
            const expectedOrigin = {
                manual: "depuis l'écriture",
                imported: "depuis l'import"
            };
            for (const source of ['manual', 'imported']) {
                const student = {
                    id: 'student-1',
                    promptHash: 'hash_initial',
                    generationPeriod: 'T1',
                    appreciation: 'Appréciation enseignant.',
                    wasGenerated: false,
                    appreciationSource: source,
                    studentData: {
                        context: 'MODIFIED',
                        periods: { T1: { appreciation: 'Appréciation enseignant.' } }
                    }
                };

                const status = FocusPanelStatus.getAppreciationStatus(student, 'T1');
                expect(status.isDirty).toBe(true);
                expect(status.isReview).toBe(true);
                expect(status.tooltip).toContain(expectedOrigin[source]);

                FocusPanelStatus.updateAppreciationStatus(student);

                const badge = document.getElementById('focusAppreciationBadge');
                expect(badge.classList.contains('visible')).toBe(true);
                expect(badge.classList.contains('modified')).toBe(true);
                expect(badge.getAttribute('role')).toBe('button');
                expect(badge.getAttribute('tabindex')).toBe('0');
                expect(badge.getAttribute('data-tooltip')).toContain('Cliquer pour marquer comme vérifiée');
                expect(badge.querySelector('.badge-icon-default')?.getAttribute('icon')).toBe('ph:exclamation-mark-bold');
                expect(badge.querySelector('.badge-icon-confirm')?.getAttribute('icon')).toBe('ph:check-bold');

                FocusPanelStatus.updateAppreciationStatus(student, { state: 'uptodate' });
                expect(badge.classList.contains('visible')).toBe(false);
                expect(badge.hasAttribute('role')).toBe(false);
                expect(badge.hasAttribute('tabindex')).toBe(false);
            }
        });

        it('préserve le nœud <iconify-icon> existant quand l\'état du badge ou de la source ne change pas', () => {
            document.body.innerHTML = `
                <span id="focusAppreciationBadge" class="appreciation-status-badge tooltip"></span>
                <span id="focusAiIndicator" class="ai-indicator tooltip" style="display: none;"></span>
            `;

            const manualDirtyStudent = {
                id: 'student-1',
                promptHash: 'hash_initial',
                generationPeriod: 'T1',
                appreciation: 'Appréciation enseignant.',
                wasGenerated: false,
                appreciationSource: 'manual',
                studentData: {
                    context: 'MODIFIED',
                    periods: { T1: { appreciation: 'Appréciation enseignant.' } }
                }
            };

            FocusPanelStatus.updateAppreciationStatus(manualDirtyStudent);
            FocusPanelStatus.updateSourceIndicator(manualDirtyStudent);

            const badgeIconBefore = document.querySelector('#focusAppreciationBadge iconify-icon');
            const sourceIconBefore = document.querySelector('#focusAiIndicator iconify-icon');
            expect(badgeIconBefore).not.toBeNull();
            expect(sourceIconBefore).not.toBeNull();

            // Appels répétés avec le même état : aucune reconstruction DOM des icônes
            FocusPanelStatus.updateAppreciationStatus(manualDirtyStudent);
            FocusPanelStatus.updateSourceIndicator(manualDirtyStudent);

            expect(document.querySelector('#focusAppreciationBadge iconify-icon')).toBe(badgeIconBefore);
            expect(document.querySelector('#focusAiIndicator iconify-icon')).toBe(sourceIconBefore);

            // Ré-affichage garanti après masquage temporaire (ex: showAppreciationSkeleton pendant régénération)
            const sourceIndicator = document.getElementById('focusAiIndicator');
            sourceIndicator.style.display = 'none';
            FocusPanelStatus.updateSourceIndicator(manualDirtyStudent);
            expect(sourceIndicator.style.display).toBe('inline-flex');
            expect(document.querySelector('#focusAiIndicator iconify-icon')).toBe(sourceIconBefore);
        });
    });
});
