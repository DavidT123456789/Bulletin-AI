/**
 * @fileoverview List View Renderer
 * Handles HTML rendering and DOM updates for the List View
 */

import { appState } from '../../state/State.js';
import { Utils } from '../../utils/Utils.js';
import { StudentPhotoManager } from '../StudentPhotoManager.js';
import { ListSelectionManager } from './ListSelectionManager.js';
import { FocusPanelStatus } from '../FocusPanelStatus.js';
import { PromptService } from '../../services/PromptService.js';
import { ResultsUIManager } from '../ResultsUIManager.js';
import { StudentDataManager } from '../StudentDataManager.js';
import { TooltipsUI } from '../TooltipsManager.js';
import { resolveStudentStatus, STUDENT_STATUS_REGISTRY } from '../../config/academicConstants.js';

export const ListViewRenderer = {

    callbacks: {
        attachEventListeners: () => { }
    },

    init(callbacks) {
        this.callbacks = { ...this.callbacks, ...callbacks };
    },

    /**
     * Génère le HTML interne des cellules <td> d'une ligne élève
     * @param {Object} result - Données de l'élève
     * @param {Array} periods - Périodes
     * @param {number} currentPeriodIndex - Index période courante
     * @param {Object} [context={}] - Contexte de rendu (searchQuery, currentClassName, isSelected, renderOptions)
     * @returns {string} HTML des cellules <td>
     * @private
     */
    _renderRowCellsHTML(result, periods, currentPeriodIndex, context = {}) {
        const studentData = result.studentData || {};
        if (!result.studentData) result.studentData = studentData;
        const isSelected = context.isSelected ?? ListSelectionManager.selectedIds.has(result.id);
        const searchQuery = context.searchQuery ?? (appState.searchQuery || '');
        const currentClassName = context.currentClassName || Utils.getCurrentClassName();
        const originInfo = Utils.getStudentOriginInfo(result, currentClassName);
        const avatarHTML = StudentPhotoManager.getAvatarHTML(result, 'sm', isSelected);
        const appreciationCell = this.getAppreciationCell(result);

        return `
            <td class="student-name-cell">
                <div class="student-identity-wrapper">
                    ${avatarHTML}
                    <span class="student-nom-prenom">${Utils.formatStudentName(result.nom, result.prenom, true, searchQuery, originInfo)}</span>
                </div>
            </td>
            <td class="status-cell">${this.getStudentStatusCellContent(result)}</td>
            ${this.renderGradeCells(studentData.periods || {}, periods, currentPeriodIndex, context.renderOptions)}
            <td class="appreciation-cell">${appreciationCell}</td>
            <td class="action-cell">
                <div class="action-dropdown">
                    <button type="button" class="btn-action-menu" data-action="toggle-menu" aria-label="Actions" aria-haspopup="menu" aria-expanded="false" data-tooltip="Actions">
                        <iconify-icon icon="solar:menu-dots-bold" style="transform: rotate(90deg);"></iconify-icon>
                    </button>
                    ${this.generateActionMenuHTML(result.id)}
                </div>
            </td>
        `;
    },

    /**
     * Crée un élément TR pour une ligne d'élève
     * @param {Object} result - Données de l'élève
     * @param {Array} periods - Périodes
     * @param {number} currentPeriodIndex - Index période courante
     * @returns {HTMLElement} Élément TR
     * @private
     */
    createRowElement(result, periods, currentPeriodIndex, context = {}) {
        const tr = document.createElement('tr');
        tr.dataset.studentId = result.id;
        const isDeparted = Utils.isStudentDeparted(result, appState.currentPeriod);
        const isSelected = ListSelectionManager.selectedIds.has(result.id);
        tr.className = `${isDeparted ? 'student-row student-row-departed' : 'student-row'}${isSelected ? ' selected' : ''}`;
        // Only make focusable on desktop to prevent mobile/touch focus highlight artifacts
        if (!window.matchMedia?.('(pointer: coarse)')?.matches) {
            tr.tabIndex = 0;
        }

        tr.innerHTML = this._renderRowCellsHTML(result, periods, currentPeriodIndex, { ...context, isSelected });
        return tr;
    },

    /**
     * Génère le HTML de la ligne d'état vide lors d'une recherche sans résultat
     * @param {number} [colCount=7] - Nombre de colonnes du tableau
     * @param {string} [extraClass=''] - Classes CSS additionnelles (ex: animation d'entrée)
     * @param {string} [styleAttr=''] - Attribut style optionnel
     * @returns {string} HTML de la ligne .empty-state-row
     */
    getEmptyStateRowHTML(colCount = 7, extraClass = '', styleAttr = '') {
        const cls = extraClass ? `empty-state-row ${extraClass}` : 'empty-state-row';
        return `
            <tr class="${cls}"${styleAttr}>
                <td colspan="${colCount}">
                    <div class="empty-state">
                        <iconify-icon icon="solar:magnifer-linear"></iconify-icon>
                        <span>Aucun élève trouvé</span>
                    </div>
                </td>
            </tr>
        `;
    },

    /**
     * Génère la section HTML partagée « Élève » (Liste + menu contextuel du Plan).
     * @param {string|string[]} studentIds - ID ou tableau d'IDs d'élèves ciblés
     * @param {Object} [options={}]
     * @param {string} [options.headerLabel='Élève'] - Titre de section
     * @param {string} [options.countSuffix=''] - Suffixe optionnel ex. " (3)"
     * @param {boolean} [options.deferDeleteMeta=false] - Évite le calcul d'affectations au rendu initial d'un menu fermé (rafraîchi à l'ouverture)
     * @returns {string} HTML des entrées de gestion de l'élève
     */
    generateStudentMenuSectionHTML(studentIds, options = {}) {
        const { headerLabel = 'Élève', countSuffix = '', deferDeleteMeta = false } = options;
        const deleteMeta = deferDeleteMeta
            ? { menuIcon: 'solar:trash-bin-trash-linear', menuLabel: "Supprimer l'élève" }
            : StudentDataManager.getDeleteActionMeta(studentIds);
        const escapedSuffix = Utils.escapeHtml(countSuffix);
        return `
                <h5 class="dropdown-header">${Utils.escapeHtml(headerLabel)}</h5>
                <button type="button" class="action-dropdown-item" role="menuitem" data-action="move-student">
                    <iconify-icon icon="solar:transfer-horizontal-linear"></iconify-icon> Copier / Déplacer${escapedSuffix}…
                </button>
                <button type="button" class="action-dropdown-item" role="menuitem" data-action="reset-student">
                    <iconify-icon icon="solar:eraser-linear"></iconify-icon> Effacer le contenu${escapedSuffix}…
                </button>
                <div class="dropdown-divider" role="separator"></div>
                <button type="button" class="action-dropdown-item danger" role="menuitem" data-action="delete-student">
                    <iconify-icon icon="${deleteMeta.menuIcon}"></iconify-icon> <span class="delete-action-label">${Utils.escapeHtml(deleteMeta.menuLabel)}</span>
                </button>`;
    },

    /**
     * Génère le HTML du menu d'actions pour une ligne élève
     * @param {string} studentId - ID de l'élève
     * @returns {string} HTML du menu
     * @private
     */
    generateActionMenuHTML(studentId) {
        return `
            <div class="action-dropdown-menu" role="menu" tabindex="-1">
                <h5 class="dropdown-header">Appréciation</h5>
                <button type="button" class="action-dropdown-item" role="menuitem" data-action="regenerate-student">
                    <iconify-icon icon="solar:refresh-linear"></iconify-icon> Régénérer
                </button>
                <button type="button" class="action-dropdown-item" role="menuitem" data-action="copy-appreciation">
                    <iconify-icon icon="solar:copy-linear"></iconify-icon> Copier
                </button>
                ${this.generateStudentMenuSectionHTML(studentId, { deferDeleteMeta: true })}
            </div>
        `;
    },

    /**
     * Met à jour dynamiquement le libellé et l'icône de l'action de suppression/retrait
     * juste avant l'ouverture du menu (ex: si l'élève vient d'être copié vers un groupe).
     * @param {HTMLElement} menu - Élément `.action-dropdown-menu`
     * @param {string} studentId - ID de l'élève
     */
    refreshDeleteMenuItem(menu, studentId) {
        if (!menu || !studentId) return;
        const deleteBtn = menu.querySelector('[data-action="delete-student"]');
        if (!deleteBtn) return;

        const meta = StudentDataManager.getDeleteActionMeta(studentId);
        const iconEl = deleteBtn.querySelector('iconify-icon');
        if (iconEl && meta.menuIcon) {
            iconEl.setAttribute('icon', meta.menuIcon);
        }
        const labelEl = deleteBtn.querySelector('.delete-action-label');
        if (labelEl) {
            labelEl.textContent = meta.menuLabel;
        }
    },

    /**
     * Met à jour le contenu d'une ligne existante
     * @param {HTMLElement} row - Ligne à mettre à jour
     * @param {Object} result - Nouvelles données
     * @private
     */
    clearCellCollapseTimers(appreciationCell) {
        if (!appreciationCell) return;
        if (appreciationCell._collapseTimer) {
            clearTimeout(appreciationCell._collapseTimer);
            appreciationCell._collapseTimer = null;
        }
        if (appreciationCell._collapseInnerTimer) {
            clearTimeout(appreciationCell._collapseInnerTimer);
            appreciationCell._collapseInnerTimer = null;
        }
        if (appreciationCell._collapseCleanupTimer) {
            clearTimeout(appreciationCell._collapseCleanupTimer);
            appreciationCell._collapseCleanupTimer = null;
        }
        appreciationCell.style.height = '';
        appreciationCell.style.overflow = '';
        appreciationCell.style.boxSizing = '';
        appreciationCell.style.transition = '';
    },

    updateRowContent(row, result) {
        // Update appreciation cell (cleanup Tippy instances before replacing DOM)
        // Preserve active post-generation collapse animation if the underlying text hasn't changed
        const appreciationCell = row.querySelector('.appreciation-cell');
        if (appreciationCell) {
            const hasActiveCollapse = Boolean(
                appreciationCell._collapseTimer ||
                appreciationCell._collapseInnerTimer ||
                appreciationCell._collapseCleanupTimer
            );
            let preserveActiveCollapse = false;
            const hasCurrentPeriodError = Boolean(result?.errorMessage && result?.errorPeriod === appState.currentPeriod);
            if (hasActiveCollapse && !hasCurrentPeriodError) {
                const currentPreviewText = appreciationCell.querySelector('.appreciation-preview')?.textContent?.trim() || '';
                const rawApp = result?.studentData?.periods?.[appState.currentPeriod]?.appreciation || result?.appreciation || '';
                const targetCleanText = rawApp ? Utils.decodeHtmlEntities(rawApp).replace(/<[^>]*>/g, '').trim() : '';
                preserveActiveCollapse = Boolean(currentPreviewText) && (
                    currentPreviewText === targetCleanText ||
                    currentPreviewText === Utils.stripMarkdown(targetCleanText)
                );
            }
            if (!preserveActiveCollapse) {
                this.clearCellCollapseTimers(appreciationCell);
                TooltipsUI.cleanupTooltipsIn?.(appreciationCell);
                appreciationCell.innerHTML = this.getAppreciationCell(result);
                TooltipsUI.initTooltips?.(appreciationCell);
            }
        }

        // Update status cell
        const statusCell = row.querySelector('.status-cell');
        if (statusCell) {
            TooltipsUI.cleanupTooltipsIn?.(statusCell);
            statusCell.innerHTML = this.getStudentStatusCellContent(result);
            TooltipsUI.initTooltips?.(statusCell);
        }
        const isSelected = ListSelectionManager.selectedIds.has(result.id);
        row.classList.toggle('student-row-departed', Utils.isStudentDeparted(result, appState.currentPeriod));
        row.classList.toggle('selected', isSelected);

        // Update Identity (Name + Avatar)
        const identityWrapper = row.querySelector('.student-identity-wrapper');
        if (identityWrapper) {
            const avatarHTML = StudentPhotoManager.getAvatarHTML(result, 'sm', isSelected);
            const searchQuery = appState.searchQuery || '';
            const currentClassName = Utils.getCurrentClassName();
            const originInfo = Utils.getStudentOriginInfo(result, currentClassName);
            TooltipsUI.cleanupTooltipsIn?.(identityWrapper);
            identityWrapper.innerHTML = `
                ${avatarHTML}
                <span class="student-nom-prenom">${Utils.formatStudentName(result.nom, result.prenom, true, searchQuery, originInfo)}</span>
            `;
            TooltipsUI.initTooltips?.(identityWrapper);
        }

        // Update Grades (replace all cells between status and appreciation)
        const currentPeriod = appState.currentPeriod;
        const periods = Utils.getPeriods() || ['T1', 'T2', 'T3'];
        const currentPeriodIndex = Math.max(0, periods.indexOf(currentPeriod));

        // Re-generate grade cells HTML
        const newGradeCellsHtml = this.renderGradeCells(result.studentData.periods || {}, periods, currentPeriodIndex);

        // Replace existing grade cells
        if (statusCell && appreciationCell) {
            // Remove all siblings between statusCell and appreciationCell
            let next = statusCell.nextElementSibling;
            while (next && next !== appreciationCell) {
                const toRemove = next;
                next = next.nextElementSibling;
                TooltipsUI.cleanupTooltipsIn?.(toRemove);
                toRemove.remove();
            }

            // Insert new cells after status cell and initialize their tooltips in place
            statusCell.insertAdjacentHTML('afterend', newGradeCellsHtml);
            let inserted = statusCell.nextElementSibling;
            while (inserted && inserted !== appreciationCell) {
                TooltipsUI.initTooltips?.(inserted);
                inserted = inserted.nextElementSibling;
            }
        }

        // Re-enable action button if it was disabled during generation and refresh delete label
        const actionBtn = row.querySelector('.btn-action-menu');
        if (actionBtn) {
            actionBtn.disabled = false;
        }
        const menu = row.querySelector('.action-dropdown-menu');
        if (menu?.classList.contains('open')) {
            this.refreshDeleteMenuItem(menu, result.id);
        }
    },

    /**
     * Updates a specific student row in the list view (Reactive Update)
     * Called when data changes in Focus Panel
     * @param {string} studentId
     */
    updateStudentRow(studentId, options = {}) {
        if (!studentId) return false;
        const row = document.querySelector(`.student-row[data-student-id="${studentId}"]`);
        if (!row) return false;

        // CRITICAL: Always use generatedResults as source of truth
        // filteredResults contains shallow copies that may be stale after journal modifications
        const result = appState.generatedResults.find(r => r.id === studentId);

        if (result) {
            const appreciationCell = row.querySelector('.appreciation-cell');

            // Surgical path for copy-only state changes: preserves DOM & keyboard focus on .btn-row-quick-copy
            if (options?.copiedOnly && appreciationCell) {
                const isCopied = Utils.isAppreciationCopied?.(result, appState.currentPeriod) ?? false;
                if (this.updateCopiedIndicatorOnly(appreciationCell, isCopied)) {
                    return true;
                }
            }

            // CRITICAL: If the cell shows a skeleton (generating/pending) or queued state, always do a full update
            // The dirty-only optimization would otherwise add an indicator on top of the skeleton
            const hasSkeleton = !!appreciationCell?.querySelector('.appreciation-skeleton, .generating-badge, .is-queued');

            if (hasSkeleton) {
                this.updateRowContent(row, result);
            } else {
                const existingIndicator = appreciationCell?.querySelector('.dirty-indicator:not(.dirty-indicator-leave)');
                const status = FocusPanelStatus.getAppreciationStatus(result, appState.currentPeriod);
                const shouldBeOnlyDirty = status.isDirty && !status.hasError;
                const isErrorIndicator = existingIndicator?.classList.contains('error-indicator');
                const canPatchDirtyCell = Boolean(appreciationCell && !status.hasError && !isErrorIndicator);

                if (options?.dirtyOnly && canPatchDirtyCell) {
                    // Surgical path for dirty-only refreshes (e.g. journal threshold, Indications):
                    // no-op when unchanged, toggle indicator in place when changed, never rebuilds row icons.
                    if (status.hasContent) {
                        if (Boolean(existingIndicator) !== shouldBeOnlyDirty) {
                            this.updateDirtyIndicatorOnly(appreciationCell, shouldBeOnlyDirty, status.tooltip, status.isReview);
                        } else if (shouldBeOnlyDirty && existingIndicator) {
                            const wasReview = existingIndicator.classList.contains('is-review');
                            if (wasReview !== status.isReview) {
                                existingIndicator.classList.toggle('is-review', status.isReview);
                                existingIndicator.innerHTML = this._getDirtyIndicatorMarkup(status.isReview);
                            }
                            if (existingIndicator.getAttribute('data-tooltip') !== status.tooltip) {
                                TooltipsUI.updateTooltip?.(existingIndicator, status.tooltip);
                            }
                        }
                    }
                } else {
                    // Optimization: Skip full update when toggling a simple dirty indicator
                    // while appreciation content, overflow badge and copied state are unchanged.
                    const hasOverflowBadge = Boolean(appreciationCell?.querySelector('.char-limit-overflow-badge'));
                    const previewEl = appreciationCell?.querySelector('.appreciation-preview');
                    const expectedPreviewHtml = status.hasContent
                        ? Utils.cleanMarkdown(status.appreciation).replace(/&#0?39;/g, "'").replace(/&quot;/g, '"')
                        : null;
                    const isPreviewUnchanged = Boolean(previewEl) && previewEl.innerHTML === expectedPreviewHtml;
                    const isCopiedUnchanged = Boolean(appreciationCell?.querySelector('.copied-indicator'))
                        === (Utils.isAppreciationCopied?.(result, appState.currentPeriod) ?? false);

                    if (
                        canPatchDirtyCell
                        && !hasOverflowBadge
                        && isPreviewUnchanged
                        && isCopiedUnchanged
                        && Boolean(existingIndicator) !== shouldBeOnlyDirty
                    ) {
                        this.updateDirtyIndicatorOnly(appreciationCell, shouldBeOnlyDirty, status.tooltip, status.isReview);
                    } else {
                        this.updateRowContent(row, result);
                    }
                }
            }

            // Also update the global generate button state as dirty counts may have changed
            if (!options?.skipGenerateButtonUpdate) {
                ResultsUIManager.updateGenerateButtonState();
            }
            return true;
        }
        return false;
    },

    /**
     * Retourne le balisage d'icônes d'une pastille « données modifiées » :
     * - Texte IA : flèche de rafraîchissement (clic = régénérer)
     * - Texte manuel/importé : alerte qui bascule en coche au survol (clic = marquer comme vérifiée)
     * @param {boolean} isReview
     * @returns {string}
     * @private
     */
    _getDirtyIndicatorMarkup(isReview) {
        if (isReview) {
            return '<iconify-icon class="badge-icon-default" icon="solar:danger-circle-bold" aria-hidden="true"></iconify-icon><iconify-icon class="badge-icon-confirm" icon="solar:check-circle-bold" aria-hidden="true"></iconify-icon>';
        }
        return '<iconify-icon icon="solar:refresh-circle-bold" aria-hidden="true"></iconify-icon>';
    },

    /**
     * Optimized update for dirty indicator only (no flash, subtle animation)
     * @param {HTMLElement} cell - The appreciation-cell element
     * @param {boolean} shouldBeDirty - Whether dirty indicator should be shown
     * @param {string} [tooltip=''] - Status tooltip from FocusPanelStatus.getAppreciationStatus
     * @param {boolean} [isReview=false] - True for manual/imported review indicator
     * @private
     */
    updateDirtyIndicatorOnly(cell, shouldBeDirty, tooltip = 'Données modifiées depuis la génération<br><span class="kbd-hint">Cliquer pour régénérer</span>', isReview = false) {
        const existingIndicator = cell.querySelector('.dirty-indicator:not(.dirty-indicator-leave)');

        if (shouldBeDirty && !existingIndicator) {
            cell.querySelectorAll('.dirty-indicator-leave').forEach(el => el.remove());
            // ADD dirty indicator with fade-in animation
            const indicator = document.createElement('span');
            indicator.className = `dirty-indicator${isReview ? ' is-review' : ''} tooltip dirty-indicator-enter`;
            indicator.setAttribute('data-tooltip', tooltip);
            indicator.innerHTML = this._getDirtyIndicatorMarkup(isReview);

            const wrapper = cell.querySelector('.appreciation-preview-wrapper');
            if (wrapper) {
                wrapper.insertBefore(indicator, wrapper.firstChild);
            } else {
                cell.insertBefore(indicator, cell.firstChild); // Fallback
            }

            TooltipsUI.updateTooltip?.(indicator, tooltip);

            // Trigger animation
            requestAnimationFrame(() => {
                indicator.classList.remove('dirty-indicator-enter');
            });
        } else if (!shouldBeDirty && existingIndicator) {
            // REMOVE dirty indicator with fade-out animation
            TooltipsUI.cleanupTooltipsIn?.(existingIndicator);
            existingIndicator.classList.add('dirty-indicator-leave');

            // Remove after animation
            setTimeout(() => {
                existingIndicator.remove();
            }, 250);
        }
    },

    /**
     * Retourne le libellé accessible du bouton de copie rapide selon l'état copié.
     * @param {boolean} isCopied
     * @returns {string}
     * @private
     */
    _getQuickCopyLabel(isCopied) {
        return isCopied ? 'Copier à nouveau (déjà copiée)' : "Copier l'appréciation";
    },

    /**
     * Retourne le HTML de l'indicateur « copié » pour la cellule d'appréciation.
     * @returns {string}
     * @private
     */
    _getCopiedIndicatorHTML() {
        return '<span class="copied-indicator tooltip" data-tooltip="Copiée pour cette période" aria-label="Copiée pour cette période"><iconify-icon icon="ph:check-bold" aria-hidden="true"></iconify-icon></span>';
    },

    /**
     * Mise à jour chirurgicale de l'indicateur « copié » sans reconstruire la cellule
     * ni détruire `.btn-row-quick-copy` (préserve le focus clavier).
     * @param {HTMLElement} cell - Cellule `.appreciation-cell`
     * @param {boolean} isCopied - État copié pour la période active
     * @returns {boolean} true si la mise à jour en place a pu être effectuée
     * @private
     */
    updateCopiedIndicatorOnly(cell, isCopied) {
        const wrapper = cell.querySelector('.appreciation-preview-wrapper');
        if (!wrapper) return false;

        const existingCopied = wrapper.querySelector('.copied-indicator');
        const quickCopyBtn = wrapper.querySelector('.btn-row-quick-copy');

        if (isCopied && !existingCopied) {
            const indicatorHtml = this._getCopiedIndicatorHTML();
            if (quickCopyBtn) {
                quickCopyBtn.insertAdjacentHTML('beforebegin', indicatorHtml);
            } else {
                wrapper.insertAdjacentHTML('beforeend', indicatorHtml);
            }
            TooltipsUI.initTooltips?.(wrapper);
        } else if (!isCopied && existingCopied) {
            existingCopied._tippy?.destroy?.();
            existingCopied.remove();
        }

        if (quickCopyBtn) {
            const quickCopyLabel = this._getQuickCopyLabel(isCopied);
            quickCopyBtn.setAttribute('data-tooltip', quickCopyLabel);
            quickCopyBtn.setAttribute('aria-label', quickCopyLabel);
            quickCopyBtn._tippy?.setContent?.(quickCopyLabel);
        }

        return true;
    },

    /**
     * Rendu initial complet de la liste
     * @param {HTMLElement} container - Conteneur
     * @param {Array} results - Résultats
     * @param {Array} periods - Périodes
     * @param {number} currentPeriodIndex - Index période courante
     * @param {Object} [options={}] - Options de rendu (isPeriodSwitch, etc.)
     * @private
     */
    renderFresh(container, results, periods, currentPeriodIndex, options = {}) {
        if (!container) return;

        // Read view preference
        const isExpanded = appState.isAppreciationFullView;
        const tableClass = isExpanded ? 'student-list-table appreciation-full-view' : 'student-list-table';
        const headerClass = isExpanded ? 'appreciation-header appreciation-toggle-header sortable-header expanded-view' : 'appreciation-header appreciation-toggle-header sortable-header';
        // Solar icons for expand/compress
        const iconClass = isExpanded ? 'solar:minimize-square-linear appreciation-toggle-icon' : 'solar:maximize-square-linear appreciation-toggle-icon';
        const title = isExpanded ? 'Réduire' : 'Voir tout le texte';

        const isPeriodSwitch = !!options.isPeriodSwitch;
        const previousIndex = options.previousPeriod ? periods.indexOf(options.previousPeriod) : -1;
        const isAdvancing = options.isAdvancing ?? (isPeriodSwitch && previousIndex !== -1 && currentPeriodIndex > previousIndex);
        const isRetreating = options.isRetreating ?? (isPeriodSwitch && previousIndex !== -1 && currentPeriodIndex < previousIndex);
        const headerPeriodCount = isRetreating ? (previousIndex + 1) : (currentPeriodIndex + 1);

        const renderOptions = {
            isPeriodSwitch,
            isAdvancing,
            isRetreating,
            currentPeriodIndex,
            previousIndex,
            headerPeriodCount
        };

        const activePeriodKey = (periods && periods[currentPeriodIndex]) || appState.currentPeriod || 'S1';
        const activePeriodLabel = Utils.getPeriodLabel(activePeriodKey, false) || activePeriodKey;

        const theadContent = `
            <tr>
                <th class="name-header-with-search sortable-header" data-sort-field="name" data-tooltip="Trier par nom">
                    <div class="header-content-wrapper" id="nameHeaderContent">
                        Nom
                        <span class="sort-icon-placeholder name-sort-icon"></span>
                    </div>
                </th>
                <th class="sortable-header status-header" data-sort-field="status" data-tooltip="Trier par statut">
                    <div class="header-content-wrapper">
                        Statut<span class="sort-icon-placeholder"></span>
                    </div>
                </th>
                ${this.renderGradeHeaders(periods.slice(0, headerPeriodCount), renderOptions)}
                <th class="${headerClass}">
                    <button type="button" class="appreciation-toggle-btn header-action-trigger" id="appreciationToggleBtn" aria-label="${title}" data-tooltip="${title}">
                        <iconify-icon icon="${iconClass.split(' ')[0]}" class="appreciation-toggle-icon"></iconify-icon>
                    </button>
                    <span id="avgWordsChip" class="detail-chip header-action-trigger" role="button" tabindex="-1" data-tooltip="Nombre moyen de mots" style="display:none;"></span>
                    <div class="header-content-wrapper">
                        <span>
                            Appréciation ${activePeriodLabel}
                        </span>
                        <span class="mobile-list-title">Élèves</span>
                        <div class="appreciation-header-actions" id="appreciationHeaderActions">
                            <button type="button" class="btn-mobile-compact-toggle header-action-trigger tooltip" id="mobileCompactToggleBtn" style="display: none;" aria-label="${title}" data-tooltip="${title}">
                                <iconify-icon icon="${iconClass.split(' ')[0]}"></iconify-icon>
                            </button>
                            <button type="button" class="btn-smart-action-inline mode-generate tooltip" id="generateBtnInline" style="display: none;" data-tooltip="Générer les appréciations en attente (${activePeriodLabel})" aria-label="Générer les appréciations en attente (${activePeriodLabel})">
                                <iconify-icon icon="solar:stars-bold-duotone" class="smart-action-icon"></iconify-icon>
                                ${Utils.getStopSquareHTML(12)}
                                <span class="smart-action-badge" id="generateBadgeInline">0</span>
                            </button>
                            <button type="button" class="btn-smart-action-inline mode-update tooltip" id="updateBtnInline" style="display: none;" data-tooltip="Actualiser les appréciations modifiées (${activePeriodLabel})" aria-label="Actualiser les appréciations modifiées (${activePeriodLabel})">
                                <iconify-icon icon="solar:refresh-bold" class="smart-action-icon"></iconify-icon>
                                ${Utils.getStopSquareHTML(12)}
                                <span class="smart-action-badge" id="updateBadgeInline">0</span>
                            </button>
                        </div>
                    </div>
                </th>
                <th class="action-header">
                    <div class="header-content-wrapper global-actions-dropdown">
                        <button type="button" class="btn-action-menu-header" id="tableActionsBtnToggle" aria-label="Actions" aria-haspopup="menu" aria-expanded="false" data-tooltip="Actions">
                            <iconify-icon icon="solar:menu-dots-bold" style="transform: rotate(90deg);"></iconify-icon>
                        </button>
                        <div class="global-actions-dropdown-menu" id="tableActionsDropdown">
                            <div class="mobile-sort-section">
                                <h5 class="dropdown-header">Trier par</h5>
                                <button type="button" class="action-dropdown-item mobile-sort-btn" data-mobile-sort="name">
                                    <iconify-icon icon="solar:sort-by-alphabet-linear"></iconify-icon>
                                    <span>Nom</span>
                                    <span class="mobile-sort-indicator"></span>
                                </button>
                                <button type="button" class="action-dropdown-item mobile-sort-btn" data-mobile-sort="grade" data-sort-param="${activePeriodKey}">
                                    <iconify-icon icon="solar:diploma-linear"></iconify-icon>
                                    <span>Moyenne (${activePeriodLabel})</span>
                                    <span class="mobile-sort-indicator"></span>
                                </button>
                                <button type="button" class="action-dropdown-item mobile-sort-btn" data-mobile-sort="status">
                                    <iconify-icon icon="solar:tag-horizontal-linear"></iconify-icon>
                                    <span>Statut</span>
                                    <span class="mobile-sort-indicator"></span>
                                </button>
                                <div class="dropdown-divider"></div>
                            </div>
                            <!-- SECTION SELECTION -->
                            <button type="button" class="action-dropdown-item" id="selectAllBtn-global">
                                <iconify-icon icon="solar:checklist-linear"></iconify-icon> Tout sélectionner
                            </button>
                            
                            <!-- SECTION VUE -->
                            <button type="button" class="action-dropdown-item action-analyze-class" id="analyzeClassBtn-shortcut">
                                <iconify-icon icon="solar:chart-square-linear"></iconify-icon> Analyse de la classe
                            </button>

                            <!-- SECTION COPIER -->
                            <h5 class="dropdown-header">Copier</h5>
                            <button type="button" class="action-dropdown-item" id="copyAllAppreciationsBtn">
                                <iconify-icon icon="solar:copy-linear"></iconify-icon> Toutes les appréciations
                            </button>
                            <button type="button" class="action-dropdown-item" id="copyStudentNamesBtn">
                                <iconify-icon icon="solar:users-group-rounded-linear"></iconify-icon> Uniquement les noms
                            </button>

                            <!-- SECTION EXPORT -->
                            <h5 class="dropdown-header">Exporter</h5>
                            <button type="button" class="action-dropdown-item" id="exportPdfBtn">
                                <iconify-icon icon="solar:printer-linear"></iconify-icon> Imprimer / PDF
                            </button>
                            <button type="button" class="action-dropdown-item" id="exportCsvBtn">
                                <iconify-icon icon="solar:file-text-linear"></iconify-icon> Tableau (CSV)
                            </button>
                            <button type="button" class="action-dropdown-item" id="exportJsonBtn">
                                <iconify-icon icon="solar:code-square-linear"></iconify-icon> Données (JSON)
                            </button>
                        </div>
                    </div>
                </th>
            </tr>
        `;

        const currentClassName = Utils.getCurrentClassName();
        const searchQuery = appState.searchQuery || '';
        const importReveal = options.importReveal;
        const shouldAnimateEntrance = !isPeriodSwitch && Boolean(importReveal);
        const photoIds = importReveal?.photoIds;
        const totalRows = results.length;
        const baseDelay = importReveal?.startDelay ?? 0;
        const staggerStep = totalRows > 1 ? Math.min(28, Math.max(14, Math.floor(480 / totalRows))) : 0;

        let tbodyContent = '';
        const tabIndexAttr = window.matchMedia?.('(pointer: coarse)')?.matches ? '' : ' tabindex="0"';
        results.forEach((result, index) => {
            try {
                const isSelected = ListSelectionManager.selectedIds.has(result.id);
                const rowDelay = shouldAnimateEntrance ? (baseDelay + Math.min(index * staggerStep, 520)) : 0;
                const isDeparted = Utils.isStudentDeparted(result, appState.currentPeriod);
                const rowClass = `${shouldAnimateEntrance ? 'student-row row-animate-in' : 'student-row'}${isDeparted ? ' student-row-departed' : ''}${isSelected ? ' selected' : ''}`;
                const rowStyleAttr = shouldAnimateEntrance ? ` style="--row-delay: ${rowDelay}ms"` : '';

                tbodyContent += `
                    <tr data-student-id="${Utils.escapeHtml(String(result.id ?? ''))}" class="${rowClass}"${tabIndexAttr}${rowStyleAttr}>
                        ${this._renderRowCellsHTML(result, periods, currentPeriodIndex, { searchQuery, currentClassName, isSelected, renderOptions })}
                    </tr>
                `;
            } catch (e) {
                console.error("Erreur rendu élève:", result?.nom, e);
                tbodyContent += `
                    <tr class="error-row">
                        <td colspan="${headerPeriodCount * 2 + 3}">Erreur d'affichage pour ${Utils.escapeHtml(String(result?.nom || 'Élève inconnu'))}</td>
                    </tr>
                `;
            }
        });

        if (results.length === 0) {
            tbodyContent = this.getEmptyStateRowHTML(headerPeriodCount * 2 + 3);
        }

        const existingView = container?.querySelector?.('.student-list-view');
        const existingTable = existingView ? existingView.querySelector('.student-list-table') : null;

        if (isPeriodSwitch && existingView && existingTable) {
            // PERIOD SWITCH: Preserve .student-list-view container to avoid ANY background destroy/recreate
            // ZERO black flash: solid surface color remains continuously visible on screen
            existingView.classList.remove('table-fade-in');
            container.style.opacity = '1';
            container.style.transition = '';
            existingTable.className = tableClass;
            existingTable.innerHTML = `
                <thead>
                    ${theadContent}
                </thead>
                <tbody>
                    ${tbodyContent}
                </tbody>
            `;

            this.callbacks.attachEventListeners(existingView);
            this.updateHeaderSortIcons(existingView);

            // Clean up entrance/exit animation classes once transition completes to leave DOM pristine
            if (isAdvancing) {
                setTimeout(() => {
                    existingTable.querySelectorAll('.period-column-enter').forEach(el => {
                        el.classList.remove('period-column-enter');
                    });
                }, 320);
            }
            if (isRetreating) {
                setTimeout(() => {
                    existingTable.querySelectorAll('.period-column-exit').forEach(el => {
                        el.remove();
                    });
                }, 290);
            }
        } else {
            const fullHtml = `
                <div class="student-list-view">
                    <table class="${tableClass}">
                        <thead>
                            ${theadContent}
                        </thead>
                        <tbody>
                            ${tbodyContent}
                        </tbody>
                    </table>
                </div>
            `;

            const hadSkeleton = !!container.querySelector('.skeleton-table-view, #initialTableSkeleton');

            container.style.opacity = '1';
            container.style.transition = '';
            container.innerHTML = fullHtml;

            const viewElement = container.querySelector('.student-list-view');
            if (viewElement) {
                if (hadSkeleton && !shouldAnimateEntrance) {
                    viewElement.classList.add('table-fade-in');
                    setTimeout(() => {
                        viewElement.classList.remove('table-fade-in');
                    }, 350);
                }

                if (shouldAnimateEntrance) {
                    if (photoIds?.size > 0) {
                        viewElement.querySelectorAll('.student-row').forEach((row, idx) => {
                            const id = row.dataset.studentId;
                            if (photoIds.has(id)) {
                                const avatar = row.querySelector('.student-avatar');
                                if (avatar) {
                                    const rowDelay = baseDelay + Math.min(idx * staggerStep, 520);
                                    avatar.classList.add('avatar-import-pop');
                                    avatar.style.setProperty('--avatar-delay', `${rowDelay + 60}ms`);
                                }
                            }
                        });
                    }

                    const maxDelay = baseDelay + Math.min(Math.max(0, totalRows - 1) * staggerStep, 520);
                    setTimeout(() => {
                        viewElement.querySelectorAll('.row-animate-in').forEach(row => {
                            row.classList.remove('row-animate-in');
                            row.style.removeProperty('--row-delay');
                        });
                        viewElement.querySelectorAll('.avatar-import-pop').forEach(avatar => {
                            avatar.classList.remove('avatar-import-pop');
                            avatar.style.removeProperty('--avatar-delay');
                        });
                    }, maxDelay + 500);
                }
                this.callbacks.attachEventListeners(viewElement);
                this.updateHeaderSortIcons(viewElement);
            }
        }
    },


    /**
     * Génère les headers de notes avec colonnes d'évolution
     * @param {Array} periods - Périodes à afficher
     * @param {Object} [options={}] - Options de micro-animation
     * @returns {string} HTML des headers
     * @private
     */
    renderGradeHeaders(periods, options = {}) {
        let html = '';
        const isPeriodSwitch = !!options.isPeriodSwitch;
        const isAdvancing = !!options.isAdvancing;
        const isRetreating = !!options.isRetreating;
        const currentPeriodIndex = options.currentPeriodIndex ?? (periods.length - 1);
        const lastIdx = periods.length - 1;

        periods.forEach((p, i) => {
            let colClass = 'grade-header sortable-header';
            if (isPeriodSwitch) {
                if (isAdvancing && i === lastIdx && lastIdx > 0) {
                    colClass += ' period-column-enter';
                } else if (isRetreating && i > currentPeriodIndex) {
                    colClass += ' period-column-exit';
                }
            }

            // Colonne de note - Sortable
            html += `<th class="${colClass}" data-period="${p}" data-sort-field="grade" data-sort-param="${p}" data-tooltip="Trier par notes ${p}">
                        <div class="header-content-wrapper">
                             ${Utils.getPeriodLabel(p, false)} <span class="sort-icon-placeholder"></span>
                        </div>
                     </th>`;

            // Colonne d'évolution (sauf après la dernière période)
            if (i < periods.length - 1) {
                // Evolution is relevant to the NEXT period (target period)
                const nextP = periods[i + 1];
                let evoClass = 'evolution-header sortable-header';
                if (isPeriodSwitch) {
                    if (isAdvancing && (i + 1) === lastIdx && lastIdx > 0) {
                        evoClass += ' period-column-enter';
                    } else if (isRetreating && (i + 1) > currentPeriodIndex) {
                        evoClass += ' period-column-exit';
                    }
                }

                html += `<th class="${evoClass}" data-period="${nextP}" data-sort-field="evolution" data-sort-param="${nextP}" data-tooltip="Trier par évolution vers ${nextP}">
                             <div class="header-content-wrapper">
                                 <iconify-icon icon="solar:chart-2-bold" class="evolution-icon"></iconify-icon> <span class="sort-icon-placeholder"></span>
                             </div>
                         </th>`;
            }
        });
        return html;
    },

    /**
     * Updates sort icons based on current state
     */
    updateHeaderSortIcons(viewElement) {
        const { field, direction, param } = appState.sortState;

        viewElement.querySelectorAll('.sortable-header').forEach(th => {
            const sortField = th.dataset.sortField;
            const sortParam = th.dataset.sortParam;

            const isSorted = sortField === field && (sortParam === undefined || sortParam === param || (sortParam && param && sortParam === param));

            th.classList.toggle('active-sort', isSorted);

            const placeholder = th.querySelector('.sort-icon-placeholder');
            if (placeholder) {
                if (isSorted) {
                    const iconName = direction === 'asc'
                        ? 'solar:sort-from-bottom-to-top-linear'
                        : 'solar:sort-from-top-to-bottom-linear';
                    const existingIcon = placeholder.querySelector('iconify-icon');
                    if (existingIcon) {
                        existingIcon.setAttribute('icon', iconName);
                    } else {
                        placeholder.innerHTML = `<iconify-icon icon="${iconName}"></iconify-icon>`;
                    }
                } else if (placeholder.firstChild) {
                    placeholder.innerHTML = '';
                }
            }
        });

        viewElement.querySelectorAll('.mobile-sort-btn').forEach(btn => {
            const sortField = btn.dataset.mobileSort;
            const sortParam = btn.dataset.sortParam;
            const isSorted = sortField === field && (sortParam === undefined || sortParam === param);
            btn.classList.toggle('active-sort', isSorted);
            const indicator = btn.querySelector('.mobile-sort-indicator');
            if (indicator) {
                if (isSorted) {
                    const iconName = direction === 'asc'
                        ? 'solar:sort-from-bottom-to-top-linear'
                        : 'solar:sort-from-top-to-bottom-linear';
                    indicator.innerHTML = `<iconify-icon icon="${iconName}"></iconify-icon>`;
                } else if (indicator.firstChild) {
                    indicator.innerHTML = '';
                }
            }
        });
    },

    /**
     * Rend les cellules de notes pour un élève avec colonnes d'évolution séparées
     * @param {Object} periodsData - Données par période
     * @param {Array} allPeriods - Liste de toutes les périodes
     * @param {number} currentIndex - Index de la période courante
     * @param {Object} [options={}] - Options de micro-animation
     * @returns {string} HTML des cellules
     * @private
     */
    renderGradeCells(periodsData, allPeriods, currentIndex, options = {}) {
        let html = '';
        const safePeriodsData = periodsData || {}; // Ensure object (renamed for clarity)
        const isPeriodSwitch = !!options.isPeriodSwitch;
        const isAdvancing = !!options.isAdvancing;
        const isRetreating = !!options.isRetreating;
        const activeIndex = options.currentPeriodIndex ?? currentIndex;
        const maxIndex = options.headerPeriodCount ? (options.headerPeriodCount - 1) : currentIndex;

        for (let i = 0; i <= maxIndex; i++) {
            try {
                const p = allPeriods[i];
                if (!p) continue; // Skip if period name is somehow missing

                const data = safePeriodsData[p] || {};
                const grade = (data && typeof data.grade === 'number') ? data.grade : null;
                const evalCount = data.evaluationCount;
                let gradeClass = '';

                if (grade !== null) {
                    gradeClass = Utils.getGradeClass(grade);
                }

                // Build tooltip for evaluation count if available
                const tooltipAttr = (typeof evalCount === 'number')
                    ? ` class="tooltip" data-tooltip="Moyenne sur ${evalCount} évaluation${evalCount > 1 ? 's' : ''}"`
                    : '';

                let cellClass = 'grade-cell';
                if (isPeriodSwitch) {
                    if (isAdvancing && i === currentIndex && currentIndex > 0) {
                        cellClass += ' period-column-enter';
                    } else if (isRetreating && i > activeIndex) {
                        cellClass += ' period-column-exit';
                    }
                }

                const isPastPeriod = (i < activeIndex);
                const periodStateClass = isPastPeriod ? 'past-period-grade' : 'current-period-grade';
                const emptyGradeText = isPastPeriod ? 'NC' : '--';
                const emptyTooltipAttr = isPastPeriod && !tooltipAttr
                    ? ' class="tooltip" data-tooltip="Non communiqué"'
                    : tooltipAttr;

                // Cellule de note
                html += `
                    <td class="${cellClass}" data-period="${p}">
                        <div class="grade-content-wrapper"${grade !== null ? tooltipAttr : emptyTooltipAttr}>
                        ${grade !== null
                        ? `<span class="grade-value ${gradeClass} ${periodStateClass}">${grade.toFixed(1).replace('.', ',')}</span>`
                        : `<span class="grade-empty ${periodStateClass}">${emptyGradeText}</span>`
                    }
                        </div>
                    </td>
                `;

                // Cellule d'évolution (entre cette note et la suivante)
                if (i < maxIndex) {
                    let evolutionHtml = '';
                    try {
                        const nextP = allPeriods[i + 1];
                        if (nextP) {
                            const nextData = safePeriodsData[nextP] || {};
                            const nextGrade = (nextData && typeof nextData.grade === 'number') ? nextData.grade : null;

                            if (grade !== null && nextGrade !== null) {
                                const diff = nextGrade - grade;
                                const diffText = diff >= 0 ? `+${diff.toFixed(1).replace('.', ',')}` : diff.toFixed(1).replace('.', ',');
                                const unit = Math.abs(diff) >= 2 ? 'pts' : 'pt';
                                const evoType = Utils.getEvolutionType(diff);

                                if (['very-positive', 'positive'].includes(evoType)) {
                                    evolutionHtml = `<span class="grade-evolution positive tooltip" data-tooltip="${diffText} ${unit}"><iconify-icon icon="ph:arrow-up-right-bold"></iconify-icon></span>`;
                                } else if (['very-negative', 'negative'].includes(evoType)) {
                                    evolutionHtml = `<span class="grade-evolution negative tooltip" data-tooltip="${diffText} ${unit}"><iconify-icon icon="ph:arrow-down-right-bold"></iconify-icon></span>`;
                                } else {
                                    evolutionHtml = `<span class="grade-evolution stable tooltip" data-tooltip="${diffText} ${unit}"><iconify-icon icon="ph:arrow-right-bold"></iconify-icon></span>`;
                                }
                            }
                        }
                    } catch (evoErr) {
                        console.warn("Evolution render error", evoErr);
                    }
                    let evoCellClass = 'evolution-cell';
                    if (isPeriodSwitch) {
                        if (isAdvancing && (i + 1) === currentIndex) {
                            evoCellClass += ' period-column-enter';
                        } else if (isRetreating && (i + 1) > activeIndex) {
                            evoCellClass += ' period-column-exit';
                        }
                    }
                    const nextP = allPeriods[i + 1];
                    html += `<td class="${evoCellClass}" data-period="${nextP}">${evolutionHtml}</td>`;
                }
            } catch (cellErr) {
                console.error("Cell render error", allPeriods[i], cellErr);
                html += `<td class="grade-cell error">?</td>`;
                if (i < maxIndex) html += `<td class="evolution-cell"></td>`;
            }
        }

        return html;
    },


    /**
     * Checks if result data has changed since generation (Harmonized with FocusPanelStatus)
     * @param {Object} result - Student result
     * @returns {boolean} True if dirty
     * @private
     */
    isResultDirty(result) {
        // Use the centralized Source of Truth from FocusPanelStatus
        return FocusPanelStatus.checkDirtyState(result);
    },

    /**
     * Génère le contenu de la cellule d'appréciation.
     * Affiche l'appréciation tronquée si disponible, sinon le badge de statut.
     * Utilise FocusPanelStatus.getAppreciationStatus comme source unique de vérité.
     * @param {Object} result - Données de l'élève
     * @returns {string} HTML de la cellule
     * @private
     */
    getAppreciationCell(result) {
        const status = FocusPanelStatus.getAppreciationStatus(result, appState.currentPeriod);

        if (status.state === 'generating') {
            return this.getAppreciationSkeletonHTML();
        }

        // Error state without prior appreciation (1st generation failure)
        if (status.state === 'error' && !status.hasContent) {
            return this.getStatusBadge('error', status.errorMessage);
        }

        // Valid appreciation content exists
        if (status.hasContent) {
            let indicatorBadge = '';

            if (status.state === 'error') {
                // REGENERATION ERROR: Keep previous appreciation visible, show red error indicator
                indicatorBadge = `<span class="dirty-indicator error-indicator tooltip" data-tooltip="${Utils.escapeHtml(status.tooltip)}"><iconify-icon icon="solar:danger-circle-bold"></iconify-icon></span>`;
            } else if (status.isDirty) {
                // DIRTY DATA: Refresh icon for AI-generated text, review-to-check indicator for human/imported text
                const reviewClass = status.isReview ? ' is-review' : '';
                indicatorBadge = `<span class="dirty-indicator${reviewClass} tooltip" data-tooltip="${Utils.escapeHtml(status.tooltip)}">${this._getDirtyIndicatorMarkup(status.isReview)}</span>`;
            }

            let overflowBadge = '';
            const maxChars = PromptService.getActiveMaxChars?.() ?? null;
            if (maxChars) {
                const plainText = Utils.stripMarkdown(Utils.decodeHtmlEntities(status.appreciation));
                const charCount = Utils.countCharacters(plainText);
                const limitInfo = Utils.getCharLimitState?.(charCount, maxChars);
                if (limitInfo?.state === 'over') {
                    const overTooltip = `Dépasse la limite de ${maxChars} car. (+${limitInfo.overBy} car.)`;
                    overflowBadge = `<span class="char-limit-overflow-badge tooltip" data-tooltip="${Utils.escapeHtml(overTooltip)}">${charCount}/${maxChars}</span>`;
                }
            }

            const isCopied = Utils.isAppreciationCopied?.(result, appState.currentPeriod) ?? false;
            const copiedBadge = isCopied ? this._getCopiedIndicatorHTML() : '';
            const quickCopyLabel = this._getQuickCopyLabel(isCopied);
            const quickCopyBtn = `<button type="button" class="btn-row-quick-copy tooltip" data-action="quick-copy-appreciation" data-tooltip="${quickCopyLabel}" aria-label="${quickCopyLabel}"><iconify-icon icon="solar:copy-linear" aria-hidden="true"></iconify-icon></button>`;

            return `<div class="appreciation-preview-wrapper">
                ${indicatorBadge}
                <div class="appreciation-preview">${Utils.cleanMarkdown(status.appreciation)}</div>
                ${overflowBadge}
                ${copiedBadge}
                ${quickCopyBtn}
            </div>`;
        }

        return this.getStatusBadge('pending');
    },

    /**
     * Génère le badge de statut HTML
     * @param {string} status - Statut ('pending', 'error', 'done')
     * @param {string} [tooltip=''] - Message d'erreur pour le tooltip
     * @returns {string} HTML du badge
     * @private
     */
    getStatusBadge(status, tooltip = '') {
        const labels = {
            'pending': 'En attente',
            'error': 'Erreur',
            'done': 'Terminé',
            'generating': 'Génération...'
        };

        // Icons usually handled by CSS or unnecessary for simple badges, 
        // but adding icons for visual consistency if needed.
        const icons = {
            'pending': '<iconify-icon icon="solar:clock-circle-linear"></iconify-icon>',
            'error': '<iconify-icon icon="solar:danger-triangle-bold"></iconify-icon>',
            'done': '<iconify-icon icon="solar:check-circle-bold"></iconify-icon>',
            'generating': '<iconify-icon icon="ph:spinner-gap-bold" class="rotate-icon"></iconify-icon>'
        };

        const label = labels[status] || status;
        const icon = icons[status] ? icons[status] + ' ' : '';

        if (status === 'error' && tooltip) {
            return `<span class="status-badge ${status} tooltip" data-tooltip="${Utils.escapeHtml(tooltip)}">${icon}${label}</span>`;
        }

        return `<span class="status-badge ${status}">${icon}${label}</span>`;
    },
    getStudentStatusCellContent(result) {
        // Statuts élève (PPRE, Délégué, Nouveau, ULIS, etc.) actifs sur la période courante
        const studentStatuses = Utils.getActiveStatuses(result, appState.currentPeriod);
        const getStatusPriority = (s) => {
            const meta = resolveStudentStatus(s);
            if (meta?.id === STUDENT_STATUS_REGISTRY.DEPART.id) return 0;
            if (meta?.id === STUDENT_STATUS_REGISTRY.NOUVEAU.id) return 1;
            if (meta?.isDevice) return 2;
            if (meta?.id === STUDENT_STATUS_REGISTRY.DELEGUE.id) return 3;
            return 4;
        };
        const uniqueStatuses = [...new Set(studentStatuses.filter(Boolean))]
            .sort((a, b) => getStatusPriority(a) - getStatusPriority(b));

        if (uniqueStatuses.length === 0) {
            return '<span class="status-empty-dash">&mdash;</span>';
        }

        if (uniqueStatuses.length === 1) {
            const badgeInfo = Utils.getStatusBadgeInfo(uniqueStatuses[0]);
            return `<div class="status-badges-container"><span class="${badgeInfo.className}">${Utils.escapeHtml(badgeInfo.label)}</span></div>`;
        }

        // Multiple statuses: 1st badge + (+N) pill in compact view, all in expanded view
        const firstBadge = Utils.getStatusBadgeInfo(uniqueStatuses[0]);
        const remainingCount = uniqueStatuses.length - 1;
        const allLabelsEscaped = uniqueStatuses.map(s => Utils.escapeHtml(s)).join(' • ');

        let html = `
            <span class="${firstBadge.className}">${Utils.escapeHtml(firstBadge.label)}</span>
            <span class="tag-more-count tooltip" data-tooltip="${allLabelsEscaped}">+${remainingCount}</span>
        `;

        for (let i = 1; i < uniqueStatuses.length; i++) {
            const badgeInfo = Utils.getStatusBadgeInfo(uniqueStatuses[i]);
            html += `<span class="${badgeInfo.className}">${Utils.escapeHtml(badgeInfo.label)}</span>`;
        }

        return `<div class="status-badges-container">${html}</div>`;
    },

    /**
         * Generates the HTML for the appreciation skeleton loader.
         * @param {string} [label] - Optional custom label for the skeleton badge.
         * @param {boolean} [pending=false] - Whether it shows pending state.
         * @returns {string} HTML string.
         * @private
         */
    getAppreciationSkeletonHTML(label, pending = false) {
        return Utils.getSkeletonHTML(true, label, pending);
    },
};
