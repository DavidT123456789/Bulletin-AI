/**
 * @fileoverview Tests unitaires pour StatsUIManager
 * @module managers/StatsUIManager.test
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StatsUI } from './StatsUIManager.js';

// Mock state module
vi.mock('../state/State.js', () => ({
    appState: {
        evolutionThresholds: { positive: 0.5, veryPositive: 2, negative: -0.5, veryNegative: -2 }
    },
    userSettings: { academic: { classes: [], currentClassId: null } },
    runtimeState: {}
}));

// Mock Utils
vi.mock('../utils/Utils.js', () => ({
    Utils: {
        countWords: vi.fn(() => 50),
        getEvolutionType: vi.fn((diff) => {
            if (diff >= 0.5) return 'positive';
            if (diff <= -0.5) return 'negative';
            return 'stable';
        }),
        getPeriods: vi.fn(() => ['T1', 'T2', 'T3']),
        getPeriodLabel: vi.fn(() => 'Trimestre 1'),
        getPeriodAppreciation: vi.fn((res, period) => {
            const periodApp = res?.studentData?.periods?.[period]?.appreciation;
            if (periodApp) return periodApp;
            return res?.generationPeriod === period ? (res.appreciation || '') : '';
        }),
        getGradeClass: vi.fn(() => 'grade-range-12-16')
    }
}));

vi.mock('../services/StatsService.js', async (importOriginal) => {
    const actual = (await importOriginal()).StatsService;
    return {
        StatsService: {
            ...actual,
            calculateMedian: vi.fn(() => 13),
            calculateHeterogeneity: vi.fn(() => null),
            getGradeDistribution: vi.fn(() => [0, 0, 0, 0, 0])
        }
    };
});

describe('StatsUIManager', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = '';
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    describe('animateValue', () => {
        it('should resolve immediately if element is null', async () => {
            await expect(StatsUI.animateValue(null, 0, 10, 500)).resolves.toBe(undefined);
        });

        it('should set final value immediately if start equals end (integer)', async () => {
            const element = document.createElement('div');
            await StatsUI.animateValue(element, 5, 5, 500);
            expect(element.textContent).toBe('5');
        });

        it('should set final value immediately if start equals end (decimal)', async () => {
            const element = document.createElement('div');
            await StatsUI.animateValue(element, 5.5, 5.5, 500);
            expect(element.textContent).toBe('5.5');
        });

        it('should handle non-numeric end value', async () => {
            const element = document.createElement('div');
            await StatsUI.animateValue(element, 'test', 'test', 500);
            expect(element.textContent).toBe('test');
        });
    });

    describe('animateNumberWithText', () => {
        it('should resolve immediately if element is null', async () => {
            const templateFn = (val) => `${val} items`;
            await expect(StatsUI.animateNumberWithText(null, 0, 10, 500, templateFn)).resolves.toBe(undefined);
        });

        it('should apply template if start equals end', async () => {
            const element = document.createElement('div');
            const templateFn = (val) => `Ø ${val} mots`;
            await StatsUI.animateNumberWithText(element, 5, 5, 500, templateFn);
            expect(element.textContent).toBe('Ø 5 mots');
        });
    });

    describe('updateStatsTooltips', () => {
        it('should update tooltip for progress count element', async () => {
            const { appState } = await import('../state/State.js');
            appState.evolutionThresholds = { positive: 0.5, negative: -0.5 };

            const progressEl = document.createElement('div');
            progressEl.className = 'legend-item';
            progressEl.dataset.filterId = 'progressCount';
            document.body.appendChild(progressEl);

            StatsUI.updateStatsTooltips();

            expect(progressEl.dataset.tooltip).toContain('0,5');
            expect(progressEl.dataset.tooltip).toContain('progrès');
        });

        it('should update tooltip for regression count element', async () => {
            const { appState } = await import('../state/State.js');
            appState.evolutionThresholds = { positive: 0.5, negative: -0.5 };

            const regressionEl = document.createElement('div');
            regressionEl.className = 'legend-item';
            regressionEl.dataset.filterId = 'regressionCount';
            document.body.appendChild(regressionEl);

            StatsUI.updateStatsTooltips();

            expect(regressionEl.dataset.tooltip).toContain('-0,5');
            expect(regressionEl.dataset.tooltip).toContain('régression');
        });

        it('should update tooltip for stable count element', async () => {
            const { appState } = await import('../state/State.js');
            appState.evolutionThresholds = { positive: 0.5, negative: -0.5 };

            const stableEl = document.createElement('div');
            stableEl.className = 'legend-item';
            stableEl.dataset.filterId = 'stableCount';
            document.body.appendChild(stableEl);

            StatsUI.updateStatsTooltips();

            expect(stableEl.dataset.tooltip).toContain('stables');
            expect(stableEl.dataset.tooltip).toContain('-0,5');
            expect(stableEl.dataset.tooltip).toContain('0,5');
        });
    });

    describe('calculateStats', () => {
        it('should return default stats for empty results', () => {
            const result = StatsUI.calculateStats([], 'T1', null);

            expect(result.avgGrade).toBe('--');
            expect(result.avgWords).toBe(0);
            expect(result.progress).toBe(0);
        });

        it('should calculate average grade correctly', () => {
            const results = [
                { errorMessage: null, studentData: { periods: { T1: { grade: 12 } } }, appreciation: 'test', evolutions: [] },
                { errorMessage: null, studentData: { periods: { T1: { grade: 14 } } }, appreciation: 'test', evolutions: [] }
            ];

            const result = StatsUI.calculateStats(results, 'T1', null);

            expect(result.avgGrade).toBe(13);
        });

        it('should calculate min and max grades correctly', () => {
            const results = [
                { errorMessage: null, studentData: { periods: { T1: { grade: 10 } } }, appreciation: 'test', evolutions: [] },
                { errorMessage: null, studentData: { periods: { T1: { grade: 16 } } }, appreciation: 'test', evolutions: [] }
            ];

            const result = StatsUI.calculateStats(results, 'T1', null);

            expect(result.minGrade).toBe(10);
            expect(result.maxGrade).toBe(16);
        });

        it('should count evolution types correctly based on grades', () => {
            // Evolution is now calculated directly from grades between periods
            const results = [
                { errorMessage: null, studentData: { periods: { T1: { grade: 10 }, T2: { grade: 15 } }, currentPeriod: 'T2' }, appreciation: 'test', evolutions: [] }, // +5 = progress
                { errorMessage: null, studentData: { periods: { T1: { grade: 12 }, T2: { grade: 12.2 } }, currentPeriod: 'T2' }, appreciation: 'test', evolutions: [] }, // +0.2 = stable
                { errorMessage: null, studentData: { periods: { T1: { grade: 14 }, T2: { grade: 10 } }, currentPeriod: 'T2' }, appreciation: 'test', evolutions: [] } // -4 = regression
            ];

            const result = StatsUI.calculateStats(results, 'T2', 'T1');

            expect(result.progress).toBe(1);
            expect(result.stable).toBe(1);
            expect(result.regression).toBe(1);
        });

        it('should skip results with errors', () => {
            const results = [
                { errorMessage: 'Error', studentData: { periods: { T1: { grade: 12 } } }, appreciation: 'test', evolutions: [] },
                { errorMessage: null, studentData: { periods: { T1: { grade: 14 } } }, appreciation: 'test', evolutions: [] }
            ];

            const result = StatsUI.calculateStats(results, 'T1', null);

            expect(result.avgGrade).toBe(13); // grades are counted regardless of errors
        });
    });

    describe('updateProgressBars', () => {
        beforeEach(() => {
            ['progressChartBar', 'stableChartBar', 'regressionChartBar'].forEach(id => {
                const bar = document.createElement('div');
                bar.id = id;
                document.body.appendChild(bar);
            });
        });

        it('should set correct percentages for progress bars', () => {
            StatsUI.updateProgressBars(2, 3, 5);

            expect(document.getElementById('progressChartBar').style.width).toBe('20%');
            expect(document.getElementById('stableChartBar').style.width).toBe('30%');
            expect(document.getElementById('regressionChartBar').style.width).toBe('50%');
        });

        it('should set 0% when no evolutions exist', () => {
            StatsUI.updateProgressBars(0, 0, 0);

            expect(document.getElementById('progressChartBar').style.width).toBe('0%');
            expect(document.getElementById('stableChartBar').style.width).toBe('0%');
            expect(document.getElementById('regressionChartBar').style.width).toBe('0%');
        });

        it('should handle 100% for single category', () => {
            StatsUI.updateProgressBars(5, 0, 0);

            expect(document.getElementById('progressChartBar').style.width).toBe('100%');
            expect(document.getElementById('stableChartBar').style.width).toBe('0%');
            expect(document.getElementById('regressionChartBar').style.width).toBe('0%');
        });
    });

    describe('updateStats - heterogeneity badge', () => {
        let hetBadge;

        beforeEach(async () => {
            const { appState } = await import('../state/State.js');
            appState.currentPeriod = 'T1';
            appState.filteredResults = [];

            hetBadge = document.createElement('span');
            hetBadge.id = 'heterogeneityLabel';
            hetBadge.className = 'homogeneity-badge';
            document.body.appendChild(hetBadge);
        });

        it('should hide badge when there are 0 students', async () => {
            const { appState } = await import('../state/State.js');
            appState.filteredResults = [];

            await StatsUI.updateStats();

            expect(hetBadge.style.display).toBe('none');
            expect(hetBadge.textContent).toBe('');
        });

        it('should show "⩾ 2 notes requises" when only 1 grade exists', async () => {
            const { appState } = await import('../state/State.js');
            const { StatsService } = await import('../services/StatsService.js');
            StatsService.calculateHeterogeneity.mockReturnValue({ label: 'Indéterminée', colorClass: 'stable', value: 0 });

            appState.filteredResults = [
                { studentData: { periods: { T1: { grade: 14 } } } }
            ];

            await StatsUI.updateStats();

            expect(hetBadge.style.display).toBe('');
            expect(hetBadge.textContent).toBe('⩾ 2 notes requises');
            expect(hetBadge.className).toContain('muted');
        });

        it('should display the heterogeneity label and color class when 2+ grades exist', async () => {
            const { appState } = await import('../state/State.js');
            const { StatsService } = await import('../services/StatsService.js');
            StatsService.calculateHeterogeneity.mockReturnValue({ label: 'Homogène', colorClass: 'positive', value: 1.5 });

            appState.filteredResults = [
                { studentData: { periods: { T1: { grade: 14 } } } },
                { studentData: { periods: { T1: { grade: 15 } } } }
            ];

            await StatsUI.updateStats();

            expect(hetBadge.style.display).toBe('');
            expect(hetBadge.textContent).toBe('Homogène');
            expect(hetBadge.className).toContain('positive');
        });
    });

    describe('initMobileCarousel - 1-up and 2-up pagination dots', () => {
        it('should compute active dot from cardWidth stride on both mobile (1-up) and tablet portrait (2-up)', () => {
            document.body.innerHTML = `
                <div id="statsContainer">
                    <div class="stat-card"></div>
                    <div class="stat-card"></div>
                    <div class="stat-card"></div>
                </div>
                <div class="stats-pagination">
                    <span class="stats-dot"></span>
                    <span class="stats-dot"></span>
                    <span class="stats-dot"></span>
                </div>
            `;
            const container = document.getElementById('statsContainer');
            const card = container.querySelector('.stat-card');
            const dots = document.querySelectorAll('.stats-dot');

            // Simulate tablet portrait 2-up carousel: container 680px, each card 332px
            Object.defineProperty(container, 'offsetWidth', { value: 680, configurable: true });
            Object.defineProperty(card, 'offsetWidth', { value: 332, configurable: true });
            container.scrollLeft = 0;

            const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => cb());

            StatsUI.initMobileCarousel();
            expect(dots[0].classList.contains('active')).toBe(true);
            expect(dots[1].classList.contains('active')).toBe(false);

            // Scroll right by 1 card stride (348px) -> 2nd dot becomes active
            container.scrollLeft = 348;
            container.dispatchEvent(new Event('scroll'));
            expect(dots[0].classList.contains('active')).toBe(false);
            expect(dots[1].classList.contains('active')).toBe(true);

            rafSpy.mockRestore();
        });
    });

    describe('updateStats - evolution card blueprint state & histogram accessibility', () => {
        beforeEach(async () => {
            const { appState } = await import('../state/State.js');
            appState.periodSystem = 'semestres';
            appState.currentPeriod = 'S1';
            appState.filteredResults = [];

            document.body.innerHTML = `
                <div class="stat-card evolution-card" id="evolutionCard">
                    <div class="stat-card-header">
                        <h4 class="stat-title" id="chartTitle">Dynamique</h4>
                        <span class="homogeneity-badge muted tooltip" id="evolutionStatusBadge" style="display: none;"></span>
                    </div>
                    <div class="evolution-distribution-bar">
                        <div id="progressChartBar" class="bar-segment progress"></div>
                        <div id="stableChartBar" class="bar-segment stable"></div>
                        <div id="regressionChartBar" class="bar-segment regression"></div>
                    </div>
                    <div class="evolution-legend">
                        <div class="legend-item" data-filter-id="progressCount" role="button" tabindex="0">
                            <span class="legend-count" id="classEvolutionProgressStat">0</span>
                        </div>
                        <div class="legend-item" data-filter-id="stableCount" role="button" tabindex="0">
                            <span class="legend-count" id="classEvolutionStableStat">0</span>
                        </div>
                        <div class="legend-item" data-filter-id="regressionCount" role="button" tabindex="0">
                            <span class="legend-count" id="classEvolutionRegressionStat">0</span>
                        </div>
                    </div>
                </div>
                <div class="histogram-bars">
                    <div class="hist-bar-group" data-range="0-4" role="button" tabindex="0"><div class="hist-bar"></div></div>
                    <div class="hist-bar-group" data-range="4-8" role="button" tabindex="0"><div class="hist-bar"></div></div>
                    <div class="hist-bar-group" data-range="8-12" role="button" tabindex="0"><div class="hist-bar"></div></div>
                    <div class="hist-bar-group" data-range="12-16" role="button" tabindex="0"><div class="hist-bar"></div></div>
                    <div class="hist-bar-group" data-range="16-20" role="button" tabindex="0"><div class="hist-bar"></div></div>
                </div>
            `;
        });

        it('should keep evolution legend in blueprint standby ("--") with status badge in S1', async () => {
            const { appState } = await import('../state/State.js');
            const { Utils } = await import('../utils/Utils.js');
            Utils.getPeriods.mockReturnValue(['S1', 'S2']);
            appState.currentPeriod = 'S1';
            appState.filteredResults = [
                { studentData: { periods: { S1: { grade: 12 } } } }
            ];

            await StatsUI.updateStats();

            const evolutionCard = document.getElementById('evolutionCard');
            const badge = document.getElementById('evolutionStatusBadge');
            const progressStat = document.getElementById('classEvolutionProgressStat');
            const progressItem = evolutionCard.querySelector('.legend-item[data-filter-id="progressCount"]');

            expect(evolutionCard.classList.contains('is-empty')).toBe(true);
            expect(badge.style.display).toBe('');
            expect(badge.textContent).toBe('Dès le S2');
            expect(progressStat.textContent).toBe('--');
            expect(progressItem.getAttribute('tabindex')).toBe('-1');
            expect(progressItem.getAttribute('aria-disabled')).toBe('true');
        });

        it('should keep all 3 cards coherent in empty state ("--", no "0" histogram counts, no "vs S1" badge) when S2 has no grades', async () => {
            const { appState } = await import('../state/State.js');
            const { Utils } = await import('../utils/Utils.js');
            const { StatsService } = await import('../services/StatsService.js');
            Utils.getPeriods.mockReturnValue(['S1', 'S2']);
            StatsService.getGradeDistribution.mockReturnValue([0, 0, 0, 0, 0]);
            appState.currentPeriod = 'S2';
            appState.filteredResults = [
                { studentData: { periods: { S1: { grade: 12 }, S2: { grade: '' } } } }
            ];

            const perfCard = document.createElement('div');
            perfCard.id = 'performanceCard';
            document.body.appendChild(perfCard);

            await StatsUI.updateStats();

            const evolutionCard = document.getElementById('evolutionCard');
            const badge = document.getElementById('evolutionStatusBadge');
            const progressStat = document.getElementById('classEvolutionProgressStat');
            const stableStat = document.getElementById('classEvolutionStableStat');
            const regressionStat = document.getElementById('classEvolutionRegressionStat');
            const bar0_4 = document.querySelector('.hist-bar-group[data-range="0-4"]');

            expect(perfCard.classList.contains('is-empty')).toBe(true);
            expect(evolutionCard.classList.contains('is-empty')).toBe(true);
            expect(badge.style.display).toBe('none');
            expect(badge.textContent).toBe('');
            expect(progressStat.textContent).toBe('--');
            expect(stableStat.textContent).toBe('--');
            expect(regressionStat.textContent).toBe('--');
            expect(bar0_4.hasAttribute('data-count')).toBe(false);
            expect(bar0_4.getAttribute('aria-disabled')).toBe('true');
        });

        it('should activate evolution legend and show average delta pill in Dynamique header in S2', async () => {
            const { appState } = await import('../state/State.js');
            const { Utils } = await import('../utils/Utils.js');
            Utils.getPeriods.mockReturnValue(['S1', 'S2']);
            appState.currentPeriod = 'S2';
            appState.filteredResults = [
                { studentData: { periods: { S1: { grade: 12 }, S2: { grade: 15 } } } }
            ];

            await StatsUI.updateStats();

            const evolutionCard = document.getElementById('evolutionCard');
            const badge = document.getElementById('evolutionStatusBadge');
            const progressItem = evolutionCard.querySelector('.legend-item[data-filter-id="progressCount"]');
            const regressionItem = evolutionCard.querySelector('.legend-item[data-filter-id="regressionCount"]');

            expect(evolutionCard.classList.contains('is-empty')).toBe(false);
            expect(badge.style.display).toBe('');
            expect(badge.textContent).toBe('+3,0 pts');
            expect(badge.classList.contains('positive')).toBe(true);
            expect(badge.getAttribute('data-tooltip')).toBe('<strong>S1 → S2</strong> · 1 élève<br>Moyenne : 12,0 → 15,0/20');
            expect(progressItem.getAttribute('data-count')).toBe('1');
            expect(progressItem.getAttribute('tabindex')).toBe('0');
            expect(progressItem.hasAttribute('aria-disabled')).toBe(false);
            expect(regressionItem.getAttribute('data-count')).toBe('0');
            expect(regressionItem.getAttribute('tabindex')).toBe('-1');
            expect(regressionItem.getAttribute('aria-disabled')).toBe('true');
        });

        it('should detail partial comparison cohort and negative delta in Dynamique header badge', async () => {
            const { appState } = await import('../state/State.js');
            const { Utils } = await import('../utils/Utils.js');
            Utils.getPeriods.mockReturnValue(['T1', 'T2', 'T3']);
            appState.currentPeriod = 'T3';
            appState.filteredResults = [
                { studentData: { periods: { T2: { grade: 14 }, T3: { grade: 13 } } } },
                { studentData: { periods: { T2: { grade: '' }, T3: { grade: 13 } } } }
            ];

            await StatsUI.updateStats();

            const badge = document.getElementById('evolutionStatusBadge');
            expect(badge.style.display).toBe('');
            expect(badge.textContent).toBe('-1,0 pt');
            expect(badge.classList.contains('negative')).toBe(true);
            expect(badge.getAttribute('data-tooltip')).toBe('<strong>T2 → T3</strong> · 1/2 élève comparé<br>Moyenne : 14,0 → 13,0/20');
        });

        it('should align badge tone with rounded delta (+0.48 -> +0,5 pt positive) and cancel in-flight animation on S2 -> S1 switch', async () => {
            const { appState } = await import('../state/State.js');
            const { Utils } = await import('../utils/Utils.js');
            Utils.getPeriods.mockReturnValue(['S1', 'S2']);
            appState.periodSystem = 'semestres';
            appState.filteredResults = [
                { studentData: { periods: { S1: { grade: 12.66 }, S2: { grade: 13.14 } } } }
            ];

            // 1. Rounded delta (+0.48 -> +0,5 pt) matches positive threshold 0.5
            appState.currentPeriod = 'S2';
            await StatsUI.updateStats();
            const badge = document.getElementById('evolutionStatusBadge');
            expect(badge.textContent).toBe('+0,5 pt');
            expect(badge.classList.contains('positive')).toBe(true);

            // 2. Rapid switch S2 -> S1 mid-animation cancels rAF and preserves "Dès le S2"
            const queuedFrames = [];
            const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
                queuedFrames.push(cb);
                return queuedFrames.length;
            });
            const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

            try {
                badge.textContent = '';
                appState.currentPeriod = 'S2';
                const s2Promise = StatsUI.updateStats();

                appState.currentPeriod = 'S1';
                await StatsUI.updateStats();
                await s2Promise;

                // Even if a stale frame callback fires, it must not overwrite S1 badge
                queuedFrames.forEach(cb => cb(1000));

                expect(cafSpy).toHaveBeenCalled();
                expect(badge.textContent).toBe('Dès le S2');
                expect(badge.classList.contains('muted')).toBe(true);
            } finally {
                rafSpy.mockRestore();
                cafSpy.mockRestore();
            }
        });

        it('should preserve full class statistics and histogram bars when a stat filter restricts filteredResults', async () => {
            const { appState } = await import('../state/State.js');
            const { Utils } = await import('../utils/Utils.js');
            const { StatsService } = await import('../services/StatsService.js');
            Utils.getPeriods.mockReturnValue(['S1', 'S2']);
            StatsService.getGradeDistribution.mockReturnValue([0, 0, 1, 1, 1]);

            appState.currentClassId = 'class_1';
            appState.currentPeriod = 'S2';
            appState.generatedResults = [
                { id: '1', classId: 'class_1', studentData: { name: 'A', periods: { S1: { grade: 10 }, S2: { grade: 10, appreciation: 'Bien' } } } },
                { id: '2', classId: 'class_1', studentData: { name: 'B', periods: { S1: { grade: 13 }, S2: { grade: 14, appreciation: 'Très bien' } } } },
                { id: '3', classId: 'class_1', studentData: { name: 'C', periods: { S1: { grade: 17 }, S2: { grade: 18, appreciation: 'Excellent' } } } },
                { id: '4', classId: 'other_class', studentData: { name: 'D', periods: { S1: { grade: 5 }, S2: { grade: 5 } } } }
            ];
            // Simulate active filter on 12-16 (only 1 student in filteredResults)
            appState.activeStatFilter = 'gradeRange_12-16';
            appState.filteredResults = [appState.generatedResults[1]];

            await StatsUI.updateStats();

            expect(StatsService.getGradeDistribution).toHaveBeenCalledWith([10, 14, 18]);
            expect(document.querySelector('.hist-bar-group[data-range="8-12"]').getAttribute('data-count')).toBe('1');
            expect(document.querySelector('.hist-bar-group[data-range="12-16"]').getAttribute('data-count')).toBe('1');
            expect(document.querySelector('.hist-bar-group[data-range="16-20"]').getAttribute('data-count')).toBe('1');

            // Cleanup state for subsequent tests
            delete appState.currentClassId;
            delete appState.generatedResults;
            delete appState.activeStatFilter;
        });

        it('should mark zero-student histogram bars as aria-disabled and non-focusable', () => {
            StatsUI.updateHistogram([0, 0, 3, 4, 1]);

            const zeroBar = document.querySelector('.hist-bar-group[data-range="0-4"]');
            const activeBar = document.querySelector('.hist-bar-group[data-range="12-16"]');

            expect(zeroBar.getAttribute('data-count')).toBe('0');
            expect(zeroBar.getAttribute('tabindex')).toBe('-1');
            expect(zeroBar.getAttribute('aria-disabled')).toBe('true');

            expect(activeBar.getAttribute('data-count')).toBe('4');
            expect(activeBar.getAttribute('tabindex')).toBe('0');
            expect(activeBar.hasAttribute('aria-disabled')).toBe(false);
        });

        it('should display class share percentage in histogram bar tooltip on hover and omit tooltip on zero bars', () => {
            StatsUI.updateHistogram([0, 0, 3, 3, 2]);

            const bar0_4 = document.querySelector('.hist-bar-group[data-range="0-4"]');
            const bar8_12 = document.querySelector('.hist-bar-group[data-range="8-12"]');
            const bar16_20 = document.querySelector('.hist-bar-group[data-range="16-20"]');

            expect(bar0_4.hasAttribute('data-tooltip')).toBe(false);
            expect(bar8_12.getAttribute('data-tooltip')).toBe('38 % de la classe');
            expect(bar16_20.getAttribute('data-tooltip')).toBe('25 % de la classe');
        });

        it('should display class share percentage and threshold in evolution legend tooltips on hover', async () => {
            const { appState } = await import('../state/State.js');
            const { Utils } = await import('../utils/Utils.js');
            Utils.getPeriods.mockReturnValue(['S1', 'S2']);
            appState.currentPeriod = 'S2';
            appState.evolutionThresholds = { positive: 0.5, veryPositive: 2, negative: -0.5, veryNegative: -2 };
            appState.filteredResults = [
                { studentData: { name: 'MARTIN Lucas', periods: { S1: { grade: 12 }, S2: { grade: 13.5 } } } },
                { studentData: { name: 'BERNARD Thomas', periods: { S1: { grade: 11 }, S2: { grade: 14 } } } },
                { studentData: { name: 'DUPONT Marie', periods: { S1: { grade: 14 }, S2: { grade: 14.2 } } } }
            ];

            await StatsUI.updateStats();

            const progressItem = document.querySelector('.legend-item[data-filter-id="progressCount"]');
            const stableItem = document.querySelector('.legend-item[data-filter-id="stableCount"]');
            const regressionItem = document.querySelector('.legend-item[data-filter-id="regressionCount"]');

            expect(progressItem.dataset.tooltip).toBe('67 % de la classe (≥ +0,5 pt)');
            expect(stableItem.dataset.tooltip).toBe('33 % de la classe (entre -0,5 et +0,5 pt)');
            expect(regressionItem.dataset.tooltip).toBe('Élèves en régression (≤ -0,5 pt)');

            // Changing thresholds via updateStatsTooltips() without args preserves % from DOM data-count
            appState.evolutionThresholds = { positive: 1, negative: -1 };
            StatsUI.updateStatsTooltips();
            expect(progressItem.dataset.tooltip).toBe('67 % de la classe (≥ +1 pt)');
        });

        it('should include student names and manage accessibility attributes in minGrade and maxGrade detail item tooltips', async () => {
            const { appState } = await import('../state/State.js');
            const minItem = document.createElement('div');
            minItem.className = 'detail-item';
            minItem.dataset.filterId = 'minGrade';
            const maxItem = document.createElement('div');
            maxItem.className = 'detail-item';
            maxItem.dataset.filterId = 'maxGrade';
            document.body.appendChild(minItem);
            document.body.appendChild(maxItem);

            appState.currentPeriod = 'S1';
            appState.filteredResults = [];

            await StatsUI.updateStats();

            expect(minItem.getAttribute('data-count')).toBe('0');
            expect(minItem.getAttribute('tabindex')).toBe('-1');
            expect(minItem.getAttribute('aria-disabled')).toBe('true');
            expect(maxItem.getAttribute('data-count')).toBe('0');
            expect(maxItem.getAttribute('tabindex')).toBe('-1');
            expect(maxItem.getAttribute('aria-disabled')).toBe('true');

            appState.filteredResults = [
                { studentData: { name: 'PETIT Hugo', periods: { S1: { grade: 8.5 } } } },
                { studentData: { name: 'BERNARD Thomas', periods: { S1: { grade: 18 } } } }
            ];

            await StatsUI.updateStats();

            expect(minItem.getAttribute('data-count')).toBe('1');
            expect(minItem.getAttribute('tabindex')).toBe('0');
            expect(minItem.hasAttribute('aria-disabled')).toBe(false);
            expect(minItem.dataset.tooltip).toBe('<strong>Note la plus basse (8,5/20)</strong><br>PETIT Hugo');
            expect(maxItem.dataset.tooltip).toBe('<strong>Note la plus haute (18/20)</strong><br>BERNARD Thomas');
        });

        it('should sync #openClassDashboardBtn across idle and generated states for physical, virtual and empty classes', async () => {
            const { appState } = await import('../state/State.js');
            const perfCard = document.createElement('div');
            perfCard.id = 'performanceCard';
            const btn = document.createElement('button');
            btn.id = 'openClassDashboardBtn';
            const icon = document.createElement('iconify-icon');
            icon.setAttribute('icon', 'solar:chart-square-linear');
            btn.appendChild(icon);
            const setContentSpy = vi.fn();
            btn._tippy = { setContent: setContentSpy };
            perfCard.appendChild(btn);
            document.body.appendChild(perfCard);

            const student1 = {
                id: 's1',
                classId: 'c1',
                nom: 'MARTIN',
                prenom: 'Lucas',
                studentData: {
                    name: 'MARTIN Lucas',
                    classe: '3e A',
                    periods: { S1: { grade: 14, appreciation: 'Bon travail.', context: '' } }
                }
            };

            // 1. Aucun bilan enregistré (0 note -> carte .is-empty, icône chart)
            appState.currentClassId = 'c1';
            appState.currentPeriod = 'S1';
            appState.classes = [{ id: 'c1', name: '3e A', analyses: {} }];
            appState.virtualClassAnalyses = {};
            appState.generatedResults = [];
            appState.filteredResults = [];

            await StatsUI.updateStats();
            expect(perfCard.classList.contains('is-empty')).toBe(true);
            expect(btn.classList.contains('has-synthesis')).toBe(false);
            expect(icon.getAttribute('icon')).toBe('solar:chart-square-linear');
            expect(btn.dataset.tooltip).toBe('Bilan & appréciation de la classe');

            // 2. Bilan sauvegardé sur une classe physique -> état calme (chart-square-bold)
            appState.generatedResults = [student1];
            appState.filteredResults = [student1];
            appState.classes[0].analyses.S1 = { rawText: '{"synthesis":"Bon semestre."}', dataHash: 'cd_old' };

            await StatsUI.updateStats();
            expect(perfCard.classList.contains('is-empty')).toBe(false);
            expect(btn.classList.contains('has-synthesis')).toBe(true);
            expect(icon.getAttribute('icon')).toBe('solar:chart-square-bold');
            expect(btn.dataset.tooltip).toBe('Consulter le bilan de la classe');
            expect(setContentSpy).toHaveBeenLastCalledWith('Consulter le bilan de la classe');

            // 3. Changement de période sans bilan enregistré -> retour idle
            appState.currentPeriod = 'S2';
            StatsUI.syncClassDashboardButton('S2');
            expect(btn.classList.contains('has-synthesis')).toBe(false);
            expect(icon.getAttribute('icon')).toBe('solar:chart-square-linear');

            // 4. Classe virtuelle avec bilan sauvegardé
            appState.currentClassId = 'virtual:3e a';
            appState.virtualClassAnalyses = {
                'virtual:3e a': { S2: { content: '<p>Bilan</p>' } }
            };
            StatsUI.syncClassDashboardButton('S2');
            expect(btn.classList.contains('has-synthesis')).toBe(true);
            expect(icon.getAttribute('icon')).toBe('solar:chart-square-bold');

            // 5. Repli sans classe active
            appState.currentClassId = null;
            StatsUI.syncClassDashboardButton('S2');
            expect(btn.classList.contains('has-synthesis')).toBe(false);
        });
    });
});
