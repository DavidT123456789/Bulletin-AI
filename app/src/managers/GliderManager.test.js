/**
 * @fileoverview Tests unitaires pour GliderManager
 * @module managers/GliderManager.test
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GliderManager } from './GliderManager.js';

describe('GliderManager', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        GliderManager._observer = null;
        vi.restoreAllMocks();
    });

    it('devrait positionner le glider en GPU transform sur l\'élément avec la classe .active', () => {
        const container = document.createElement('div');
        container.className = 'ui-segmented-control';

        const btn1 = document.createElement('button');
        btn1.className = 'seg-btn';
        Object.defineProperty(btn1, 'offsetWidth', { value: 60, configurable: true });
        Object.defineProperty(btn1, 'offsetLeft', { value: 0, configurable: true });

        const btn2 = document.createElement('button');
        btn2.className = 'seg-btn active';
        Object.defineProperty(btn2, 'offsetWidth', { value: 80, configurable: true });
        Object.defineProperty(btn2, 'offsetLeft', { value: 60, configurable: true });

        const glider = document.createElement('div');
        glider.className = 'ui-glider';

        container.appendChild(glider);
        container.appendChild(btn1);
        container.appendChild(btn2);
        document.body.appendChild(container);

        GliderManager.update(container, false);

        expect(glider.style.width).toBe('80px');
        expect(glider.style.transform).toBe('translate3d(60px, 0, 0)');
    });

    it('devrait positionner le glider sur le radio coché et restaurer la transition après un déplacement immédiat', () => {
        const container = document.createElement('div');
        container.className = 'ui-segmented-control';

        const radio1 = document.createElement('input');
        radio1.type = 'radio';
        radio1.id = 'opt1';
        radio1.name = 'opt';

        const label1 = document.createElement('label');
        label1.htmlFor = 'opt1';
        Object.defineProperty(label1, 'offsetWidth', { value: 50, configurable: true });
        Object.defineProperty(label1, 'offsetLeft', { value: 0, configurable: true });

        const radio2 = document.createElement('input');
        radio2.type = 'radio';
        radio2.id = 'opt2';
        radio2.name = 'opt';
        radio2.checked = true;

        const label2 = document.createElement('label');
        label2.htmlFor = 'opt2';
        Object.defineProperty(label2, 'offsetWidth', { value: 70, configurable: true });
        Object.defineProperty(label2, 'offsetLeft', { value: 50, configurable: true });

        const glider = document.createElement('div');
        glider.className = 'ui-glider';

        container.appendChild(glider);
        container.appendChild(radio1);
        container.appendChild(label1);
        container.appendChild(radio2);
        container.appendChild(label2);
        document.body.appendChild(container);

        GliderManager.update(container, true);

        expect(glider.style.width).toBe('70px');
        expect(glider.style.transform).toBe('translate3d(50px, 0, 0)');
        expect(glider.style.transition).toContain('transform 0.35s');
    });

    it('devrait retenter une fois en requestAnimationFrame si la largeur initiale est 0 mais le conteneur visible', () => {
        const container = document.createElement('div');
        container.className = 'ui-segmented-control visible';
        Object.defineProperty(container, 'offsetWidth', { value: 120, configurable: true });

        const btn = document.createElement('button');
        btn.className = 'active';
        let width = 0;
        Object.defineProperty(btn, 'offsetWidth', { get: () => width, configurable: true });
        Object.defineProperty(btn, 'offsetLeft', { value: 10, configurable: true });

        const glider = document.createElement('div');
        glider.className = 'ui-glider';

        container.appendChild(glider);
        container.appendChild(btn);
        document.body.appendChild(container);

        let rafCallback;
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            rafCallback = cb;
            return 1;
        });

        GliderManager.update(container, false);

        expect(glider.style.width).toBe('0px');
        expect(rafCallback).toBeDefined();

        // Simuler l'apparition / le calcul de dimensions après reflow
        width = 90;
        rafCallback();

        expect(glider.style.width).toBe('90px');
        expect(glider.style.transform).toBe('translate3d(10px, 0, 0)');
    });

    it('devrait mettre la largeur à 0 si aucun élément actif n\'est trouvé', () => {
        const container = document.createElement('div');
        container.className = 'ui-segmented-control';
        const glider = document.createElement('div');
        glider.className = 'ui-glider';
        container.appendChild(glider);

        GliderManager.update(container);
        expect(glider.style.width).toBe('0px');
    });

    it('devrait gérer gracieusement un conteneur null ou sans glider', () => {
        expect(() => GliderManager.update(null)).not.toThrow();
        const emptyContainer = document.createElement('div');
        expect(() => GliderManager.update(emptyContainer)).not.toThrow();
    });

    it('devrait ré-attacher les écouteurs radio si le HTML du conteneur est reconstruit', () => {
        global.ResizeObserver = class {
            observe() {}
            disconnect() {}
        };

        const container = document.createElement('div');
        container.className = 'ui-segmented-control';
        container.innerHTML = `
            <input type="radio" id="r1" name="p" value="T1" checked>
            <label for="r1">Trimestre 1</label>
        `;
        document.body.appendChild(container);

        GliderManager.init();
        expect(container.dataset.gliderListenersAttached).toBe('true');

        // Simuler une reconstruction du DOM (ex: passage Trimestres -> Semestres)
        container.innerHTML = `
            <input type="radio" id="s1" name="p" value="S1" checked>
            <label for="s1">Semestre 1</label>
            <input type="radio" id="s2" name="p" value="S2">
            <label for="s2">S2</label>
        `;
        const s2Label = container.querySelector('label[for="s2"]');
        Object.defineProperty(s2Label, 'offsetWidth', { value: 95, configurable: true });
        Object.defineProperty(s2Label, 'offsetLeft', { value: 45, configurable: true });

        GliderManager.init();

        const s2Radio = container.querySelector('#s2');
        s2Radio.checked = true;
        s2Radio.dispatchEvent(new Event('change'));

        const glider = container.querySelector('.ui-glider');
        expect(glider.style.width).toBe('95px');
        expect(glider.style.transform).toBe('translate3d(45px, 0, 0)');
    });

    it('ne devrait pas interrompre l\'animation de glissé si ResizeObserver signale une variation sous-pixel', () => {
        let observerCb;
        global.ResizeObserver = class {
            constructor(cb) { observerCb = cb; }
            observe() {}
            disconnect() {}
        };

        const container = document.createElement('div');
        container.className = 'ui-segmented-control';
        Object.defineProperty(container, 'offsetWidth', { value: 140, configurable: true });
        Object.defineProperty(container, 'offsetHeight', { value: 32, configurable: true });

        const btn1 = document.createElement('button');
        btn1.className = 'ui-segment active';
        Object.defineProperty(btn1, 'offsetWidth', { value: 68, configurable: true });
        Object.defineProperty(btn1, 'offsetLeft', { value: 2, configurable: true });

        container.appendChild(btn1);
        document.body.appendChild(container);

        GliderManager.init();

        const updateSpy = vi.spyOn(GliderManager, 'update');
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            cb();
            return 1;
        });

        // Variation sous-pixel (140.2px -> arrondi à 140) : ne doit PAS déclencher update(container, true)
        observerCb([{ target: container, contentRect: { width: 140.2, height: 32 } }]);
        expect(updateSpy).not.toHaveBeenCalled();

        // Vrai redimensionnement (breakpoint mobile : 140 -> 76) : doit déclencher update(container, true)
        observerCb([{ target: container, contentRect: { width: 76, height: 40 } }]);
        expect(updateSpy).toHaveBeenCalledWith(container, true);
    });

    it('devrait positionner immédiatement un nouveau glider lors de init() si le conteneur est déjà visible', () => {
        global.ResizeObserver = class {
            observe() {}
            disconnect() {}
        };

        const container = document.createElement('div');
        container.className = 'ui-segmented-control';
        Object.defineProperty(container, 'offsetWidth', { value: 180, configurable: true });
        Object.defineProperty(container, 'offsetHeight', { value: 32, configurable: true });

        const btn = document.createElement('button');
        btn.className = 'ui-segment active';
        Object.defineProperty(btn, 'offsetWidth', { value: 84, configurable: true });
        Object.defineProperty(btn, 'offsetLeft', { value: 2, configurable: true });

        container.appendChild(btn);
        document.body.appendChild(container);

        GliderManager.init();

        const glider = container.querySelector('.ui-glider');
        expect(glider.style.width).toBe('84px');
        expect(glider.style.transform).toBe('translate3d(2px, 0, 0)');
    });

    it('devrait préserver la largeur du glider quand le conteneur passe à 0x0 puis repositionner de façon synchrone', () => {
        let observerCb;
        global.ResizeObserver = class {
            constructor(cb) { observerCb = cb; }
            observe() {}
            disconnect() {}
        };

        const container = document.createElement('div');
        container.className = 'ui-segmented-control';
        Object.defineProperty(container, 'offsetWidth', { value: 160, configurable: true });
        Object.defineProperty(container, 'offsetHeight', { value: 32, configurable: true });

        const btn = document.createElement('button');
        btn.className = 'ui-segment active';
        Object.defineProperty(btn, 'offsetWidth', { value: 72, configurable: true });
        Object.defineProperty(btn, 'offsetLeft', { value: 4, configurable: true });

        container.appendChild(btn);
        document.body.appendChild(container);

        GliderManager.init();

        const glider = container.querySelector('.ui-glider');
        expect(glider.style.width).toBe('72px');

        const updateSpy = vi.spyOn(GliderManager, 'update');

        // Fermeture de modale : le conteneur passe à 0x0, le glider ne doit pas être remis à 0px
        observerCb([{ target: container, contentRect: { width: 0, height: 0 } }]);
        expect(updateSpy).not.toHaveBeenCalled();
        expect(glider.style.width).toBe('72px');

        // Réouverture : ResizeObserver repositionne immédiatement sans attendre requestAnimationFrame
        Object.defineProperty(btn, 'offsetWidth', { value: 96, configurable: true });
        observerCb([{ target: container, contentRect: { width: 200, height: 32 } }]);
        expect(updateSpy).toHaveBeenCalledWith(container, true);
        expect(glider.style.width).toBe('96px');
    });

    it('devrait initialiser et positionner immédiatement les gliders dans syncIn(root) en ignorant .css-driven', () => {
        global.ResizeObserver = class {
            observe() {}
            disconnect() {}
        };

        const modal = document.createElement('div');

        const control = document.createElement('div');
        control.className = 'ui-segmented-control';
        Object.defineProperty(control, 'offsetWidth', { value: 200, configurable: true });
        Object.defineProperty(control, 'offsetHeight', { value: 32, configurable: true });

        const btn = document.createElement('button');
        btn.className = 'ui-segment active';
        Object.defineProperty(btn, 'offsetWidth', { value: 90, configurable: true });
        Object.defineProperty(btn, 'offsetLeft', { value: 12, configurable: true });
        control.appendChild(btn);

        const cssDriven = document.createElement('div');
        cssDriven.className = 'ui-segmented-control css-driven';
        const cssGlider = document.createElement('div');
        cssGlider.className = 'ui-glider';
        cssDriven.appendChild(cssGlider);

        modal.appendChild(control);
        modal.appendChild(cssDriven);
        document.body.appendChild(modal);

        GliderManager.syncIn(modal);

        const glider = control.querySelector('.ui-glider');
        expect(control.classList.contains('has-glider')).toBe(true);
        expect(glider.style.width).toBe('90px');
        expect(glider.style.transform).toBe('translate3d(12px, 0, 0)');
        expect(cssDriven.classList.contains('has-glider')).toBe(false);
    });
});
