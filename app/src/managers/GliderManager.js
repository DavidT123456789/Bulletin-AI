/**
 * @fileoverview Glider Manager — Animated sliding indicator for segmented controls
 * Extracted from UIManager.js (Phase 2 — God Object Decomposition)
 * @module managers/GliderManager
 */

const GLIDER_TRANSITION = 'transform 0.35s cubic-bezier(0.32, 0.72, 0, 1), width 0.35s cubic-bezier(0.32, 0.72, 0, 1)';

export const GliderManager = {

    /** @type {ResizeObserver|null} */
    _observer: null,

    /** @type {boolean} */
    _resizeListenerAdded: false,

    /**
     * Calcule les dimensions internes (content-box) arrondies d'un conteneur pour comparaison homogène avec ResizeObserver.
     * @private
     * @param {HTMLElement} container
     * @param {ResizeObserverEntry} [entry]
     * @returns {{ w: number, h: number }}
     */
    _getObservedContentSize(container, entry = null) {
        if (entry?.contentRect) {
            return {
                w: Math.round(entry.contentRect.width),
                h: Math.round(entry.contentRect.height)
            };
        }
        const cs = typeof window !== 'undefined' && window.getComputedStyle ? window.getComputedStyle(container) : null;
        const padX = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
        const padY = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 0;
        return {
            w: Math.max(0, Math.round((container.offsetWidth || 0) - padX)),
            h: Math.max(0, Math.round((container.offsetHeight || 0) - padY))
        };
    },

    /**
     * Collecte les conteneurs `.ui-segmented-control` dans `root` (en incluant `root` s'il correspond).
     * @private
     * @param {Document|HTMLElement} [root=document]
     * @returns {HTMLElement[]}
     */
    _collectContainers(root = document) {
        if (!root?.querySelectorAll) return [];
        const containers = [...root.querySelectorAll('.ui-segmented-control')];
        if (root instanceof HTMLElement && root.classList.contains('ui-segmented-control')) {
            containers.unshift(root);
        }
        return containers;
    },

    /**
     * Garantit l'existence de `this._observer` et les écouteurs window.resize globaux.
     * @private
     */
    _ensureObserver() {
        if (!this._observer && typeof ResizeObserver !== 'undefined') {
            this._observer = new ResizeObserver((entries) => {
                entries.forEach(entry => {
                    const container = entry.target;
                    const { w, h } = this._getObservedContentSize(container, entry);
                    if (w === 0 && h === 0) {
                        container._gliderObservedW = 0;
                        container._gliderObservedH = 0;
                        return;
                    }
                    if (container._gliderObservedW === w && container._gliderObservedH === h) {
                        return;
                    }
                    container._gliderObservedW = w;
                    container._gliderObservedH = h;
                    this.update(container, true);
                });
            });
        }

        if (!this._resizeListenerAdded && typeof window !== 'undefined') {
            let resizeTimer;
            window.addEventListener('resize', () => {
                clearTimeout(resizeTimer);
                document.querySelectorAll('.has-glider').forEach(c => {
                    this.update(c, true);
                });
                resizeTimer = setTimeout(() => {
                    document.querySelectorAll('.has-glider').forEach(c => this.update(c, true));
                }, 100);
            });
            this._resizeListenerAdded = true;
        }
    },

    /**
     * Prépare un conteneur segmenté (glider, listeners radio, observation ResizeObserver).
     * @private
     * @param {HTMLElement} container
     * @returns {boolean} True si le glider vient d'être créé
     */
    _ensureContainer(container) {
        if (!container || container.classList.contains('css-driven')) return false;

        let glider = container.querySelector('.ui-glider');
        const isNewGlider = !glider;

        if (isNewGlider) {
            glider = document.createElement('div');
            glider.className = 'ui-glider';
            container.prepend(glider);
            container.classList.add('has-glider');
        }

        glider.style.transition = GLIDER_TRANSITION;
        const { w, h } = this._getObservedContentSize(container);
        container._gliderObservedW = w;
        container._gliderObservedH = h;

        this._observer?.observe(container);

        const isRadioSelector = container.querySelector('input[type="radio"]') !== null;
        if (isRadioSelector && (isNewGlider || !container.dataset.gliderListenersAttached)) {
            container.querySelectorAll('input[type="radio"]').forEach(input => {
                input.addEventListener('change', () => this.update(container));
            });
            container.dataset.gliderListenersAttached = 'true';
        }

        return isNewGlider;
    },

    /**
     * Initialise les animations "Glider" pour les sélecteurs.
     * @param {Document|HTMLElement} [root=document]
     */
    init(root = document) {
        this._ensureObserver();
        this._collectContainers(root).forEach(container => {
            const isNewGlider = this._ensureContainer(container);
            if (isNewGlider && container._gliderObservedW > 0) {
                this.update(container, true);
            }
        });
    },

    /**
     * Initialise si besoin et positionne immédiatement tous les gliders d'un sous-arbre DOM.
     * @param {Document|HTMLElement} [root=document]
     */
    syncIn(root = document) {
        this._ensureObserver();
        this._collectContainers(root).forEach(container => {
            this._ensureContainer(container);
            if (container.classList.contains('has-glider')) {
                this.update(container, true);
            }
        });
    },

    /**
     * Résout l'élément actif au sein d'un conteneur segmenté (radio ou boutons à classe .active).
     * @private
     * @param {HTMLElement} container
     * @returns {HTMLElement|null}
     */
    _getActiveElement(container) {
        const isRadio = container.querySelector('input[type="radio"]') !== null;
        if (isRadio) {
            const checked = container.querySelector('input:checked');
            if (checked) {
                return (checked.id ? container.querySelector(`label[for="${checked.id}"]`) : null)
                    ?? checked.nextElementSibling;
            }
            return null;
        }
        return container.querySelector('.active');
    },

    /**
     * Met à jour la position du Glider pour un conteneur donné.
     * @param {HTMLElement} container - Le conteneur du sélecteur
     * @param {boolean} immediate - Si true, désactive la transition pour un déplacement instantané
     * @param {boolean} [isRetry=false] - Indique si cet appel est une tentative de rattrapage
     */
    update(container, immediate = false, isRetry = false) {
        if (!container?.querySelector) return;
        const glider = container.querySelector('.ui-glider');
        if (!glider) return;

        const activeEl = this._getActiveElement(container);

        if (activeEl) {
            const width = activeEl.offsetWidth;
            const left = activeEl.offsetLeft;

            if (width > 0) {
                const { w, h } = this._getObservedContentSize(container);
                container._gliderObservedW = w;
                container._gliderObservedH = h;
                glider.style.transition = immediate ? 'none' : GLIDER_TRANSITION;
                glider.style.width = `${width}px`;
                glider.style.transform = `translate3d(${left}px, 0, 0)`;
                if (immediate) {
                    void glider.offsetWidth;
                    glider.style.transition = GLIDER_TRANSITION;
                }
            } else {
                glider.style.transition = GLIDER_TRANSITION;
                glider.style.width = '0px';
                glider.style.transform = `translate3d(${left}px, 0, 0)`;
                if (!isRetry && (container.offsetWidth > 0 || container.classList.contains('visible'))) {
                    requestAnimationFrame(() => this.update(container, immediate, true));
                }
            }
        } else {
            glider.style.width = '0';
        }
    }
};
