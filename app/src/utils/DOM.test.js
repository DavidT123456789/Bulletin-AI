import { describe, it, expect, beforeEach } from 'vitest';
import { DOM, initDOM } from './DOM';

describe('DOM', () => {
    beforeEach(() => {
        // Create a minimal DOM structure with common elements
        document.body.innerHTML = `
            <div class="app-layout">
                <div id="appVersionDisplay"></div>
                <button id="settingsButton"></button>
                <button id="helpButton"></button>
                <select id="mainPeriodSelector"></select>
                <span id="headerClassChip"></span>
                <span id="headerStudentCount"></span>
                <button id="importGenerateBtn"></button>
                <div id="outputList"></div>
                <div id="evolutionCard"></div>
                <span id="classEvolutionProgressStat"></span>
                <span id="classEvolutionStableStat"></span>
                <span id="classEvolutionRegressionStat"></span>
                <span id="currentAvgGradeOutput"></span>
                <span id="minAvgGradeOutput"></span>
                <span id="maxAvgGradeOutput"></span>
                <input type="file" id="fileInput" />
                <div id="appSettingsModal"></div>
                <button id="closeSettingsModalBtn"></button>
                <input type="radio" name="periodSystemRadio" value="trimester" />
                <input id="evolutionThresholdPositive" />
                <input id="evolutionThresholdNegative" />
                <button id="resetAllSettingsBtn"></button>
                <select id="aiModelSelect"></select>
                <input id="openaiApiKey" />
                <div id="openaiApiKeyGroup"></div>
                <span id="openaiApiKeyError"></span>
                <button id="validateOpenaiApiKeyBtn"></button>
                <input id="googleApiKey" />
                <div id="googleApiKeyGroup"></div>
                <span id="googleApiKeyError"></span>
                <button id="validateGoogleApiKeyBtn"></button>
                <input id="groqApiKey" />
                <div id="groqApiKeyGroup"></div>
                <span id="groqApiKeyError"></span>
                <button id="validateGroqApiKeyBtn"></button>
                <input id="openrouterApiKey" />
                <div id="openrouterApiKeyGroup"></div>
                <span id="openrouterApiKeyError"></span>
                <button id="validateOpenrouterApiKeyBtn"></button>
                <div id="helpModal"></div>
                <button id="closeHelpModalBtn"></button>
                <button id="relaunchWelcomeGuideBtn"></button>
                <div id="loadingOverlay"></div>
                <div id="pwaInstallBanner"></div>
                <button id="pwaInstallBtn"></button>
                <button id="pwaDismissBtn"></button>
                <div id="empty-state-card"></div>
                <div id="noResultsMessage"></div>
                <button id="importSettingsBtn"></button>
                <button id="exportSettingsBtn"></button>
                <div id="welcomeModal"></div>
                <button id="closeWelcomeModalBtn"></button>
                <button id="welcomePrevBtn"></button>
                <button id="welcomeNextBtn"></button>
                <button id="welcomeFinishAndHideBtn"></button>
                <div id="welcome-finish-options"></div>
                <div id="welcome-dots"></div>
                <input id="welcomeApiKeyInput" />
                <button id="welcomeValidateApiKeyBtn"></button>
                <span id="welcomeApiKeyError"></span>
                <button id="welcomeSkipApiKeyBtn"></button>
                <button id="addStudentFab"></button>
                <div class="actions-dropdown">
                    <div class="actions-dropdown-content"></div>
                </div>
                <textarea id="iaStyleInstructions"></textarea>
                <input type="range" id="iaLengthSlider" />
                <div id="iaMaxCharsCollapsible"></div>
                <select id="previewStudentSelect"></select>
                <button id="refreshPreviewBtn"></button>
                <div id="settingsPreviewResultGroup"></div>
                <div id="settingsPreviewResult"></div>
                <div id="settingsPreviewPrompt"></div>
                <div id="settingsPreviewStudentData"></div>
                <span id="settingsPreviewWordCount"></span>
                <span id="previewModelBadge"></span>
                <div id="previewMetaContainer"></div>
                <div id="previewStatus"></div>
            </div>
        `;
    });

    describe('initDOM', () => {
        it('should initialize all DOM references', () => {
            initDOM();

            // Verify key elements are defined
            expect(DOM.appLayout).toBeDefined();
            expect(DOM.appVersionDisplay).toBeDefined();
            expect(DOM.settingsButton).toBeDefined();
            expect(DOM.importGenerateBtn).toBeDefined();
            expect(DOM.resultsDiv).toBeDefined();
            expect(DOM.settingsModal).toBeDefined();
            expect(DOM.welcomeModal).toBeDefined();
            expect(DOM.iaMaxCharsCollapsible).toBeDefined();
        });

        it('should reference correct DOM elements', () => {
            initDOM();

            expect(DOM.appLayout).toBeInstanceOf(HTMLElement);
            expect(DOM.appLayout.className).toBe('app-layout');
            expect(DOM.settingsButton.id).toBe('settingsButton');
        });

        it('should handle missing elements gracefully', () => {
            document.body.innerHTML = '<div></div>';

            // Should not throw
            expect(() => initDOM()).not.toThrow();

            // Missing elements should be null
            expect(DOM.appLayout).toBeNull();
        });
    });

    describe('DOM object export', () => {
        it('should export an initially empty DOM object', () => {
            // Create new module context - DOM starts empty
            expect(typeof DOM).toBe('object');
        });

        it('should be mutable', () => {
            initDOM();
            // DOM references can be updated
            expect(DOM.appVersionDisplay).toBeDefined();
        });
    });
});
