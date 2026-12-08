
import { appState, userSettings } from '../state/State.js';
import { MODEL_SHORT_NAMES } from '../config/models.js';
import { MAX_CHARS_CONFIG } from '../config/defaults.js';
import { DOMHelper } from './DOMHelper.js';
import { mergeHistoryPerPeriod } from './HistoryUtils.js';
import { resolveStudentStatus, filterAiEligibleStatuses, getPeriodsForSystem, getGradeCssClass } from '../config/academicConstants.js';
import {
    EPICENE_FIRST_NAMES,
    FEMININ_FIRST_NAMES,
    MASCULIN_FIRST_NAMES,
    FEMININ_ENDINGS,
    MASCULIN_ENDINGS
} from '../config/frenchFirstNames.js';

const lookupExactGender = (token) => {
    if (!token) return null;
    if (EPICENE_FIRST_NAMES.has(token)) return 'neutre';
    if (FEMININ_FIRST_NAMES.has(token)) return 'féminin';
    if (MASCULIN_FIRST_NAMES.has(token)) return 'masculin';
    return null;
};

const lookupEndingGender = (token) => {
    if (!token || token.length < 4) return 'neutre';
    for (const ending of FEMININ_ENDINGS) {
        if (token.length > ending.length && token.endsWith(ending)) return 'féminin';
    }
    for (const ending of MASCULIN_ENDINGS) {
        if (token.length > ending.length && token.endsWith(ending)) return 'masculin';
    }
    return 'neutre';
};

/**
 * @typedef {Object} StudentPeriodData
 * @property {number|null} grade - Note de l'élève (0-20)
 * @property {string} appreciation - Appréciation textuelle
 */

/**
 * @typedef {Object} StudentData
 * @property {string} nom - Nom de famille
 * @property {string} prenom - Prénom
 * @property {string[]} statuses - Statuts (Nouveau, Départ, PPRE, etc.)
 * @property {Object.<string, StudentPeriodData>} periods - Données par période
 * @property {string} currentPeriod - Période actuelle (T1, T2, T3 ou S1, S2)
 */

/**
 * @typedef {Object} Evolution
 * @property {string} periode - Format "T1-T2" ou "S1-S2"
 * @property {string} type - "positive", "negative", "stable", "very-positive", "very-negative"
 * @property {number} delta - Différence de note
 */

export const Utils = {
    /**
     * Retourne les informations de classe et de label pour un badge de statut
     * @param {string} status - Le statut brut (ex: "ULIS", "Nouveau T1")
     * @returns {{className: string, label: string}} Informations pour le rendu
     */
    getStatusBadgeInfo(status) {
        const meta = resolveStudentStatus(status);
        if (meta?.badgeClass) {
            return { className: meta.badgeClass, label: status };
        }
        return { className: 'tag-badge', label: status };
    },

    /**
     * Analyse un statut de mouvement ("Nouveau T2", "Départ", ...)
     * @param {string} status - Statut brut
     * @returns {{kind: 'new'|'depart', period: string|null}|null} null si ce n'est pas un statut de mouvement
     * @private
     */
    _parseMovementStatus(status) {
        const raw = String(status || '').trim();
        const meta = resolveStudentStatus(raw);
        const kind = meta?.category === 'movement' ? meta.movementKind : null;
        if (!kind) return null;

        const periodToken = raw.split(/\s+/)[1];
        const period = periodToken && this.getPeriods().includes(periodToken) ? periodToken : null;
        return { kind, period };
    },

    /**
     * Indique si un statut de mouvement s'applique à la période active.
     * Sans période : toujours actif. "Nouveau Tx" : actif uniquement en Tx. "Départ Tx" : actif à partir de Tx.
     * @private
     */
    _isMovementActive(movement, activePeriod) {
        if (!movement.period) return true;
        if (movement.kind === 'new') return movement.period === activePeriod;
        const periods = this.getPeriods();
        const activeIndex = periods.indexOf(activePeriod);
        return activeIndex === -1 || activeIndex >= periods.indexOf(movement.period);
    },

    /** @private */
    _getStatusList(studentResult) {
        const statuses = studentResult?.studentData?.statuses || studentResult?.statuses;
        return Array.isArray(statuses) ? statuses : [];
    },

    /** @private */
    _hasMovement(studentResult, kind, activePeriod) {
        return this._getStatusList(studentResult).some(s => {
            const movement = this._parseMovementStatus(s);
            return movement?.kind === kind && this._isMovementActive(movement, activePeriod);
        });
    },

    /**
     * Détermine si un élève est en statut Départ sur la période active
     * @param {Object} studentResult - Données de l'élève
     * @param {string} [activePeriod] - Période active (ex: 'T1', 'S1')
     * @returns {boolean}
     */
    isStudentDeparted(studentResult, activePeriod = appState.currentPeriod || 'T1') {
        if (!studentResult) return false;
        if (this._getStatusList(studentResult).length === 0) return Boolean(studentResult.isDeparted);
        return this._hasMovement(studentResult, 'depart', activePeriod);
    },

    /**
     * Détermine si un élève a quitté la classe lors d'une période strictement antérieure à la période active
     * @param {Object} studentResult - Données de l'élève
     * @param {string} [activePeriod] - Période active (ex: 'T2', 'T3', 'S2')
     * @returns {boolean}
     */
    isStudentDepartedBeforePeriod(studentResult, activePeriod = appState.currentPeriod || 'T1') {
        const periods = this.getPeriods();
        const activeIndex = periods.indexOf(activePeriod);
        if (activeIndex === -1) return false;
        return this._getStatusList(studentResult).some(s => {
            const movement = this._parseMovementStatus(s);
            return movement?.kind === 'depart' && movement.period !== null && periods.indexOf(movement.period) < activeIndex;
        });
    },

    /**
     * Détermine si un élève est en statut Nouveau sur la période active
     * @param {Object} studentResult - Données de l'élève
     * @param {string} [activePeriod] - Période active (ex: 'T1', 'S1')
     * @returns {boolean}
     */
    isStudentNew(studentResult, activePeriod = appState.currentPeriod || 'T1') {
        if (!studentResult) return false;
        if (this._getStatusList(studentResult).length === 0) return Boolean(studentResult.isNew);
        return this._hasMovement(studentResult, 'new', activePeriod);
    },

    /**
     * Filtre la liste des statuts d'un élève pour ne retenir que ceux applicables à la période active
     * (ex: "Nouveau T2" n'est actif qu'en T2 ; "Départ T2" n'est actif qu'à partir de T2)
     * @param {Object|string[]} studentResultOrStatuses - Objet élève ou tableau de statuts
     * @param {string} [activePeriod] - Période active (ex: 'T1', 'S1')
     * @returns {string[]} Statuts actifs sur la période
     */
    getActiveStatuses(studentResultOrStatuses, activePeriod = appState.currentPeriod || 'T1') {
        const statuses = Array.isArray(studentResultOrStatuses)
            ? studentResultOrStatuses
            : this._getStatusList(studentResultOrStatuses);
        return statuses.filter(s => {
            if (!String(s || '').trim()) return false;
            const movement = this._parseMovementStatus(s);
            return !movement || this._isMovementActive(movement, activePeriod);
        });
    },

    /**
     * Indique si un texte d'appréciation est vide ou un simple placeholder
     * @param {string} appreciation - Texte (HTML accepté)
     * @returns {boolean}
     */
    isPlaceholderAppreciation(appreciation) {
        if (!appreciation || typeof appreciation !== 'string') return true;
        const text = appreciation.replace(/<[^>]*>/g, '').trim().toLowerCase();
        return text === '' ||
            text.includes('en attente') ||
            text.includes('aucune appréciation') ||
            text.includes('cliquez sur') ||
            text.startsWith('remplissez');
    },

    /**
     * Retourne l'appréciation d'un élève pour une période
     * (le champ racine n'est retenu que s'il a été généré pour cette période)
     * @param {Object} result - Résultat élève
     * @param {string} period - Période (ex: 'T2')
     * @returns {string}
     */
    getPeriodAppreciation(result, period) {
        const periodApp = result?.studentData?.periods?.[period]?.appreciation;
        if (periodApp) return periodApp;
        return result?.generationPeriod === period ? (result.appreciation || '') : '';
    },

    /**
     * Indique si l'appréciation d'un élève a déjà été copiée pour la période donnée.
     * Priorité à `studentData.periods[period].copied` (isolé par période), avec repli
     * rétro-compatible sur `result.copied` uniquement pour la période générée.
     * @param {Object} result - Résultat élève
     * @param {string} [period=appState.currentPeriod] - Période
     * @returns {boolean}
     */
    isAppreciationCopied(result, period = appState.currentPeriod) {
        if (!result || !period) return false;
        const periods = result.studentData?.periods;
        const periodData = periods?.[period];
        if (periodData && typeof periodData.copied === 'boolean') {
            return periodData.copied;
        }
        if (periods) {
            const hasPerPeriodCopiedState = Object.values(periods).some(
                p => p && typeof p.copied === 'boolean'
            );
            if (hasPerPeriodCopiedState) {
                return false;
            }
            return Boolean(result.copied) && result.generationPeriod === period;
        }
        return Boolean(result.copied) && (!result.generationPeriod || result.generationPeriod === period);
    },

    /**
     * Met à jour l'état « copié » pour une période donnée tout en synchronisant
     * le champ racine `result.copied` pour la rétro-compatibilité.
     * @param {Object} result - Résultat élève
     * @param {string} [period=appState.currentPeriod] - Période ciblée
     * @param {boolean} [copied=false] - Nouvel état copié
     */
    setAppreciationCopied(result, period = appState.currentPeriod, copied = false) {
        if (!result) return;
        const boolVal = Boolean(copied);
        if (period) {
            if (!result.studentData) result.studentData = { periods: {} };
            if (!result.studentData.periods) result.studentData.periods = {};
            if (!result.studentData.periods[period]) result.studentData.periods[period] = {};
            result.studentData.periods[period].copied = boolVal;
        }
        if (!period || !result.generationPeriod || result.generationPeriod === period) {
            result.copied = boolVal;
        }
    },

    /**
     * Indique si un élève attend une génération d'appréciation sur la période.
     * Exclut : erreur bloquante sur la période, élève parti avant la période,
     * élève parti sur la période sans note ni contexte (rien à évaluer).
     * @param {Object} result - Résultat élève
     * @param {string} [period] - Période (défaut : période active)
     * @returns {boolean}
     */
    isPendingForPeriod(result, period = appState.currentPeriod) {
        if (!result) return false;
        if (result.errorMessage && result.errorPeriod === period) return false;
        if (this.isStudentDepartedBeforePeriod(result, period)) return false;
        if (this.isStudentDeparted(result, period)) {
            const periodData = result.studentData?.periods?.[period];
            const hasGrade = periodData?.grade !== undefined && periodData?.grade !== null && periodData?.grade !== '';
            const hasContext = Boolean(String(periodData?.context || '').trim());
            if (!hasGrade && !hasContext) return false;
        }
        if (result.isPending) return true;
        return this.isPlaceholderAppreciation(this.getPeriodAppreciation(result, period));
    },

    /**
     * Valide un champ de saisie (nom, prénom, ou nom de matière)
     * @param {HTMLInputElement} input - L'élément input à valider
     * @returns {boolean} true si valide
     */
    validateInput(input) {
        const value = input.value.trim(); const errEl = document.getElementById(input.id + 'Error');
        let isValid = true, msg = '';
        if (input.id === 'nom' || input.id === 'prenom') {
            if (value.length === 0) { isValid = false; msg = 'Champ requis'; }
            else if (!/^[a-zA-ZÀ-ÿ\s\-']+$/.test(value)) { isValid = false; msg = 'Caractères invalides'; }
        } else if (input.id === 'addSubjectInput' || input.id === 'newSubjectNameInput') {
            if (value.length === 0) { isValid = false; msg = 'Champ requis'; }
            else if (Object.keys(appState.subjects).some(k => k.toLowerCase() === value.toLowerCase())) { isValid = false; msg = 'Matière existante'; }
        }
        input.classList.toggle('input-error', !isValid);
        if (errEl) { errEl.textContent = isValid ? '' : `⚠️ ${msg}`; errEl.style.display = isValid ? 'none' : 'block'; }
        return isValid;
    },

    /**
     * Valide un champ de note (0-20)
     * @param {HTMLInputElement} input - L'élément input contenant la note
     * @returns {boolean} true si valide ou vide
     */
    validateGrade(input) {
        const valueStr = input.value.trim().replace(',', '.'); const errEl = document.getElementById(input.id + 'Error');
        if (valueStr === '') { input.classList.remove('input-error'); if (errEl) errEl.style.display = 'none'; return true; }
        const value = parseFloat(valueStr);
        const isValid = !isNaN(value) && value >= 0 && value <= 20;
        input.classList.toggle('input-error', !isValid);
        if (errEl) { errEl.textContent = isValid ? '' : '⚠️ Note entre 0 et 20'; errEl.style.display = isValid ? 'none' : 'block'; }
        return isValid;
    },

    /**
     * Compte le nombre de mots dans un texte
     * @param {string} text - Le texte à analyser
     * @returns {number} Nombre de mots
     */
    countWords(text) { return typeof text !== 'string' ? 0 : text.trim().split(/\s+/).filter(Boolean).length; },

    /**
     * Compte le nombre de caractères dans un texte (espaces inclus, sans espaces de début/fin)
     * @param {string} text - Le texte à analyser
     * @returns {number} Nombre de caractères
     */
    countCharacters(text) { return typeof text !== 'string' ? 0 : text.trim().length; },

    /**
     * Normalise une limite maximale de caractères (Pronote / ÉcoleDirecte / LSU).
     * Retourne un entier borné dans [min, max] ou null si la limite est désactivée/invalide.
     * @param {number|string|null|undefined} value
     * @returns {number|null}
     */
    normalizeMaxChars(value) {
        if (value === null || value === undefined || value === '' || value === false) return null;
        const parsed = typeof value === 'number' ? value : parseInt(String(value).trim(), 10);
        if (!Number.isFinite(parsed) || parsed <= 0) return null;
        return Math.min(MAX_CHARS_CONFIG.max, Math.max(MAX_CHARS_CONFIG.min, Math.round(parsed)));
    },

    /**
     * Traduit un budget de caractères en plafond indicatif de mots avec marge de sécurité (~14 %)
     * afin d'éviter les consignes contradictoires sur les modèles 7B–24B.
     * Source unique de vérité partagée entre PromptService et FormUIManager.
     * @param {number} charBudget
     * @returns {number}
     */
    computeSafeWordCap(charBudget) {
        const budget = Number(charBudget);
        if (!Number.isFinite(budget) || budget <= 0) return 8;
        return Math.max(8, Math.floor((budget * 0.86) / 6.5));
    },

    /**
     * Évalue l'état d'une appréciation vis-à-vis de la limite de caractères active.
     * Source unique de vérité partagée (Focus Panel, Vue Liste, Laboratoire de style).
     * @param {number} charCount - Nombre de caractères mesurés
     * @param {number|string|null|undefined} maxChars - Limite configurée
     * @returns {{ limit: number|null, state: 'none'|'ok'|'near'|'over', overBy: number }}
     */
    getCharLimitState(charCount, maxChars) {
        const limit = this.normalizeMaxChars(maxChars);
        if (!limit) return { limit: null, state: 'none', overBy: 0 };
        const count = Math.max(0, Number(charCount) || 0);
        if (count > limit) {
            return { limit, state: 'over', overBy: count - limit };
        }
        if (count >= Math.ceil(limit * MAX_CHARS_CONFIG.nearRatio)) {
            return { limit, state: 'near', overBy: 0 };
        }
        return { limit, state: 'ok', overBy: 0 };
    },

    /**
     * Vérifie si une valeur est une note valide (0-20)
     * @param {string|number} str - La valeur à tester
     * @returns {boolean} true si c'est un nombre entre 0 et 20
     */
    isNumeric(str) {
        if (typeof str !== 'string' && typeof str !== 'number') return false;
        const num = parseFloat(String(str).replace(',', '.'));
        return !isNaN(num) && num >= 0 && num <= 20;
    },

    /**
     * Parse le nombre d'évaluations depuis une valeur d'import
     * @param {string} value - La valeur brute (ex: "6", "12")
     * @returns {number|null} Nombre d'évaluations (0-50) ou null si invalide
     * @private
     */
    _parseEvaluationCount(value) {
        if (!value || typeof value !== 'string') return null;
        const num = parseInt(value.trim(), 10);
        return (!isNaN(num) && num >= 0 && num <= 50) ? num : null;
    },

    /**
     * Crée une fonction debounced qui retarde l'exécution
     * @param {Function} func - La fonction à exécuter
     * @param {number} wait - Délai en millisecondes
     * @returns {Function} La fonction debounced
     */
    debounce(func, wait) { let timeout; return (...args) => { clearTimeout(timeout); timeout = setTimeout(() => func(...args), wait); }; },

    /**
     * Parse une ligne de données import en objet StudentData
     * @param {string[]} lineValues - Valeurs de la ligne splitée
     * @param {Object.<string, number>} formatMap - Mapping colonne → index
     * @param {string} currentPeriod - Période actuelle
     * @returns {StudentData|null} Données élève ou null si invalide
     */
    parseStudentLine(lineValues, formatMap, currentPeriod) {
        const mappedData = {};
        for (const [key, index] of Object.entries(formatMap)) mappedData[key] = lineValues[index] || '';
        const { nom, prenom } = this.parseNomPrenom(mappedData['NOM_PRENOM'] || '');
        if (!nom && !prenom) return null;
        const studentData = { nom, prenom, statuses: mappedData['STATUT'] ? [mappedData['STATUT']] : [], periods: {}, currentPeriod };
        this.getPeriods().forEach(p => {
            const gradeStr = (mappedData[`MOY_${p}`] || '').replace(',', '.');
            const periodContext = mappedData[`CTX_${p}`] || '';
            // Parse evaluation count (DEV_T1, DEV_S1, etc.)
            const evalCountStr = mappedData[`DEV_${p}`] || '';
            const evalCount = this._parseEvaluationCount(evalCountStr);
            studentData.periods[p] = {
                grade: this.isNumeric(gradeStr) ? parseFloat(gradeStr) : null,
                appreciation: mappedData[`APP_${p}`] || '',
                context: periodContext,
                evaluationCount: evalCount
            };
        });
        // Fallback: INSTRUCTIONS (global) → periods[currentPeriod].context
        const globalContext = mappedData['INSTRUCTIONS']?.trim();
        if (globalContext && !studentData.periods[currentPeriod]?.context) {
            studentData.periods[currentPeriod].context = globalContext;
        }
        return studentData;
    },

    /**
     * Parse un nom complet en nom/prénom séparés
     * @param {string} fullName - Nom complet (ex: "MARTIN Lucas" ou "Lucas Martin")
     * @returns {{nom: string, prenom: string}} Objet avec nom et prénom
     */
    parseNomPrenom(fullName) {
        if (!fullName || typeof fullName !== 'string') return { nom: '', prenom: '' };
        const cleanFullName = fullName.replace(/\s*\([^)]+\)\s*$/g, '').trim();
        const words = cleanFullName.split(/\s+/).filter(Boolean);
        if (words.length === 0) return { nom: '', prenom: '' };

        let lastCapIndex = -1;
        for (let i = 0; i < words.length; i++) {
            if (words[i] === words[i].toUpperCase() && /[A-ZÀ-Ÿ]/.test(words[i])) {
                lastCapIndex = i;
            } else {
                break;
            }
        }

        if (lastCapIndex > -1) {
            const nom = words.slice(0, lastCapIndex + 1).join(' ');
            const prenom = words.slice(lastCapIndex + 1).join(' ');
            if (!prenom && words.length > 1) {
                return { nom: words.slice(0, -1).join(' '), prenom: words.slice(-1).join(' ') };
            }
            return { nom, prenom };
        }

        if (words.length === 1) return { nom: words[0], prenom: '' };
        const nom = words.pop();
        const prenom = words.join(' ');
        return { nom, prenom };
    },

    /**
     * Supprime les accents d'une chaîne de caractères pour la recherche
     * @param {string} str - Chaîne source
     * @returns {string} Chaîne sans accents en minuscules
     */
    stripAccents(str) {
        if (!str) return '';
        return String(str)
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim();
    },

    /**
     * Vérifie si un ou plusieurs textes correspondent à une requête de recherche
     * (insensible à la casse, aux accents et à l'ordre des mots).
     * @param {string|Array<string>} textOrFields - Texte ou tableau de champs
     * @param {string} query - Terme recherché
     * @returns {boolean} True si tous les mots de la requête sont trouvés
     */
    matchesSearch(textOrFields, query) {
        if (!query || typeof query !== 'string') return true;
        const cleanQuery = this.stripAccents(query);
        if (!cleanQuery) return true;

        const combinedText = Array.isArray(textOrFields)
            ? textOrFields.filter(Boolean).map(f => this.stripAccents(f)).join(' ')
            : this.stripAccents(textOrFields);

        const queryWords = cleanQuery.split(/\s+/).filter(Boolean);
        return queryWords.every(word => combinedText.includes(word));
    },

    /**
     * Vérifie si un élève correspond à une requête de recherche
     * en inspectant le nom, le prénom, la classe d'origine et optionnellement l'appréciation.
     * Insensible aux accents, à la casse et à l'ordre des mots.
     * @param {Object} student - Objet élève
     * @param {string} query - Terme recherché
     * @param {Object} [options={}] - Options de recherche
     * @param {boolean} [options.includeAppreciation=false] - Inclure l'appréciation dans la recherche
     * @param {string} [options.currentClassName=''] - Nom de la classe courante
     * @returns {boolean} True si l'élève correspond
     */
    matchesStudent(student, query, options = {}) {
        if (!query || typeof query !== 'string' || !query.trim()) return true;
        if (!student) return false;

        const { includeAppreciation = false, currentClassName = '' } = options;
        const { originClass, originGroup } = this.getStudentOriginInfo(student, currentClassName);
        const displayOriginClass = originClass ? this.formatClassDisplayName(originClass) : '';
        const isGroupOrigin = originClass ? (this.isGroupClassName(originClass) || this.isGroupClassName(displayOriginClass)) : false;
        const shortGroupOrigin = isGroupOrigin ? this.formatShortGroupLabel(originClass) : '';
        const displayOriginGroup = originGroup ? this.formatClassDisplayName(originGroup) : '';
        const shortOriginGroup = originGroup ? this.formatShortGroupDisplay(originGroup) : '';

        const searchFields = [
            student.nom,
            student.prenom,
            originClass,
            displayOriginClass,
            this.toKeyboardClass(originClass),
            this.toKeyboardClass(displayOriginClass),
            shortGroupOrigin,
            originClass ? `classe ${originClass}` : '',
            displayOriginClass ? `classe ${displayOriginClass}` : '',
            isGroupOrigin && displayOriginClass ? `groupe ${displayOriginClass}` : '',
            shortGroupOrigin ? `groupe ${shortGroupOrigin}` : '',
            originClass ? this.normalizeClassName(originClass) : '',
            originGroup,
            displayOriginGroup,
            this.toKeyboardClass(originGroup),
            this.toKeyboardClass(displayOriginGroup),
            shortOriginGroup !== displayOriginGroup ? shortOriginGroup : '',
            displayOriginGroup ? `groupe ${displayOriginGroup}` : '',
            shortOriginGroup ? `groupe ${shortOriginGroup}` : '',
            originGroup ? this.normalizeClassName(originGroup) : ''
        ];

        if (includeAppreciation) {
            const appreciationText = student.appreciation || student.studentData?.periods?.[student.studentData?.currentPeriod]?.appreciation;
            if (appreciationText) {
                searchFields.push(this.decodeHtmlEntities(appreciationText));
            }
        }

        return this.matchesSearch(searchFields, query);
    },

    /**
     * Surligne de façon sécurisée les occurrences du terme recherché dans un texte
     * en préservant la casse d'origine et en gérant les accents.
     * @param {string} text - Texte d'origine
     * @param {string} query - Terme recherché
     * @returns {string} HTML avec balises <mark class="search-highlight">
     */
    highlightMatch(text, query) {
        if (!text) return '';
        const escapedText = this.escapeHtml(text);
        if (!query || typeof query !== 'string') return escapedText;

        const cleanQuery = query.trim();
        if (cleanQuery.length < 2) return escapedText;

        const accentMap = {
            'a': '[aàáâãäåAÀÁÂÃÄÅ]',
            'e': '[eéèêëEÉÈÊË]',
            'i': '[iíìîïIÍÌÎÏ]',
            'o': '[oóòôõöOÓÒÔÕÖ]',
            'u': '[uúùûüUÚÙÛÜ]',
            'c': '[cçCÇ]',
            'y': '[yýÿYÝŸ]',
            'n': '[nñNÑ]'
        };

        const words = cleanQuery.split(/\s+/).filter(w => w.length >= 2);
        if (words.length === 0) return escapedText;

        const patterns = words.map(word => {
            return word.split('').map(char => {
                const base = char.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                return accentMap[base] || char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            }).join('');
        });

        try {
            const regex = new RegExp(`(${patterns.join('|')})`, 'gi');
            return escapedText.replace(regex, '<mark class="search-highlight">$1</mark>');
        } catch {
            return escapedText;
        }
    },

    /**
     * Génère la pilule HTML de provenance (classe d'origine et/ou groupe d'enseignement)
     * @param {string|{originClass?: string, originGroup?: string}} [originInfo=''] - Classe ou objet provenance
     * @returns {string} HTML de la pilule `.student-origin-class-tag` (avec espace initial) ou chaîne vide
     */
    buildOriginBadgeHTML(originInfo = '') {
        const rawClass = typeof originInfo === 'string' ? originInfo : (originInfo?.originClass || '');
        const rawGroup = typeof originInfo === 'string' ? '' : this.resolveDistinctGroup(originInfo?.originGroup || '', rawClass);

        const displayClass = rawClass ? this.formatClassDisplayName(rawClass) : '';
        const displayGroup = rawGroup ? this.formatClassDisplayName(rawGroup) : '';

        if (displayClass && displayGroup) {
            const shortGroup = this.formatShortGroupDisplay(rawGroup);
            const badgeText = `${displayClass} · ${shortGroup}`;
            const badgeTitle = `Classe ${displayClass} • Groupe ${displayGroup}`;
            return ` <span class="student-origin-class-tag" title="${this.escapeHtml(badgeTitle)}">${this.escapeHtml(badgeText)}</span>`;
        }

        if (displayClass) {
            const isGroupOrigin = this.isGroupClassName(rawClass) || this.isGroupClassName(displayClass);
            const badgeTitle = isGroupOrigin
                ? `Groupe : ${this.escapeHtml(displayClass)}`
                : `Classe d'origine : ${this.escapeHtml(displayClass)}`;
            return ` <span class="student-origin-class-tag" title="${badgeTitle}">${this.escapeHtml(displayClass)}</span>`;
        }

        if (displayGroup) {
            return ` <span class="student-origin-class-tag" title="Groupe : ${this.escapeHtml(displayGroup)}">${this.escapeHtml(displayGroup)}</span>`;
        }

        return '';
    },

    /**
     * Formate le nom complet d'un élève de manière uniforme
     * Format favorisé : NOM Prénom (Nom en MAJUSCULES, Prénom normalisé)
     * @param {string} nom - Nom de famille
     * @param {string} prenom - Prénom
     * @param {boolean} [html=false] - Si true, retourne du HTML avec le prénom entouré d'un span
     * @param {string} [highlightQuery=''] - Optionnel: requête de recherche pour surligner les correspondances
     * @param {string|{originClass?: string, originGroup?: string}} [originInfo=''] - Optionnel: classe/groupe d'origine
     * @returns {string} Le nom formaté
     */
    formatStudentName(nom, prenom, html = false, highlightQuery = '', originInfo = '') {
        const nomUpper = (nom || '').trim().toUpperCase();
        const prenomClean = (prenom || '').trim();
        if (html) {
            const nomDisplay = highlightQuery ? this.highlightMatch(nomUpper, highlightQuery) : this.escapeHtml(nomUpper);
            const prenomDisplay = highlightQuery ? this.highlightMatch(prenomClean, highlightQuery) : this.escapeHtml(prenomClean);
            const originBadge = this.buildOriginBadgeHTML(originInfo);
            return `<span class="student-nom">${nomDisplay}</span> <span class="student-prenom">${prenomDisplay}${originBadge}</span>`;
        }
        return `${nomUpper} ${prenomClean}`.trim();
    },

    /**
     * Extrait les initiales (2 lettres) à partir du prénom et du nom d'un élève
     * @param {string} nom - Nom de famille
     * @param {string} prenom - Prénom
     * @returns {string} Initiales en majuscules (ex: "JD") ou "??"
     */
    getInitials(nom, prenom) {
        const cleanPrenom = (prenom || '').trim();
        const cleanNom = (nom || '').trim();
        const first = cleanPrenom ? cleanPrenom[0].toUpperCase() : '';
        const last = cleanNom ? cleanNom[0].toUpperCase() : '';
        return (first + last) || '??';
    },

    /**
     * Formate le nom d'un élève en ordre pédagogique / oral (Prénom NOM en majuscules)
     * Recommandé pour les tooltips en vue Plan pour une continuité cognitive avec l'étiquette "Prénom N."
     * @param {string} nom - Nom de famille
     * @param {string} prenom - Prénom
     * @returns {string} Le nom formaté (ex: "Paul VERVY")
     */
    formatStudentFirstLastName(nom, prenom) {
        const nomUpper = (nom || '').trim().toUpperCase();
        const prenomClean = (prenom || '').trim();
        return `${prenomClean} ${nomUpper}`.trim();
    },

    /**
     * Formate l'étiquette courte d'un élève (Prénom + Initiale du nom) pour la vue Plan
     * Permet une micro-hiérarchie visuelle raffinée (initiale stylisée via .sc-cell-initial).
     * Si options.showInitial vaut false, retourne uniquement le prénom (sauf si le prénom est vide).
     * Pour les prénoms longs (≥ 11 caractères, ex. "Justin Nolan"), omet l'initiale du nom
     * afin d'éviter la troncature du prénom lui-même, sauf si forceInitial est activé (homonymes).
     * @param {string} nom - Nom de famille
     * @param {string} prenom - Prénom
     * @param {boolean} [html=false] - Si true, encapsule l'initiale dans un span .sc-cell-initial
     * @param {Object} [options={}] - Options ({ showInitial?: boolean, forceInitial?: boolean, omitLongInitial?: boolean })
     * @returns {string} L'étiquette formatée (ex: "Paul V." ou "Paul <span class=\"sc-cell-initial\">V.</span>")
     */
    formatStudentInitialLabel(nom, prenom, html = false, options = {}) {
        const prenomClean = (prenom || '').trim();
        const initialLetter = (nom || '').trim().charAt(0).toUpperCase();
        const prenomOut = html ? this.escapeHtml(prenomClean) : prenomClean;
        if (!initialLetter) return prenomOut;
        if (options?.showInitial === false && prenomClean) return prenomOut;
        const omitLongInitial = options?.omitLongInitial !== false && !options?.forceInitial && prenomClean.length >= 11;
        if (omitLongInitial) return prenomOut;
        if (html) {
            return `${prenomOut} <span class="sc-cell-initial">${this.escapeHtml(initialLetter)}.</span>`.trim();
        }
        return `${prenomClean} ${initialLetter}.`.trim();
    },

    /**
     * Formate un nom de classe selon les conventions typographiques françaises (ex: "3 1" -> "3ᵉ1", "5°2" -> "5ᵉ2")
     * @param {string} name - Nom brut de la classe
     * @returns {string} Nom de classe formaté de façon conventionnelle
     */
    formatClassDisplayName(name) {
        if (!name || typeof name !== 'string') return '';
        const trimmed = name.trim();
        if (!trimmed) return '';

        // Détection groupe collège : "3 TECHNOLOGIE G1", "3 G1", "4 SCIENCES G2", "3 Groupe 1" -> "3ᵉG1"
        const collegeGroupMatch = trimmed.match(/^([3-6])\s*(?:(?:eme|ème|ieme|ième|e|°|-)\s*)?.*?\b(?:g|gr|grp|groupe)\s*([0-9]+|[a-z]\b)/i);
        if (collegeGroupMatch) {
            const level = collegeGroupMatch[1];
            const groupNum = collegeGroupMatch[2].toUpperCase();
            return `${level}ᵉG${groupNum}`;
        }

        // Détection groupe lycée : "2nde G1", "1ere TECHNOLOGIE G2", "Term G1"
        const lycee2ndeGroup = trimmed.match(/^2\s*(?:nde|de|nd)?.*?\b(?:g|gr|grp|groupe)\s*([0-9]+|[a-z]\b)/i);
        if (lycee2ndeGroup) return `2ⁿᵈG${lycee2ndeGroup[1].toUpperCase()}`;

        const lycee1ereGroup = trimmed.match(/^1\s*(?:ere|ère|er)?.*?\b(?:g|gr|grp|groupe)\s*([0-9]+|[a-z]\b)/i);
        if (lycee1ereGroup) return `1ʳᵉG${lycee1ereGroup[1].toUpperCase()}`;

        const lyceeTermGroup = trimmed.match(/^(?:term(?:inale)?|tle).*?\b(?:g|gr|grp|groupe)\s*([0-9]+|[a-z]\b)/i);
        if (lyceeTermGroup) return `TleG${lyceeTermGroup[1].toUpperCase()}`;

        // Détection collège standard : 6, 5, 4, 3 suivi d'un numéro, d'une lettre ou d'un nom
        // Exemples : "3 1", "3-1", "3°1", "3e1", "3eme 1", "3ème 1", "6 A", "4-B", "3 Picasso", "3"
        const collegeMatch = trimmed.match(/^([3-6])(?:\s*(?:(?:eme|ème|ieme|ième|e|°|-)\s*)?([0-9A-Za-zÀ-ÿ].*))?$/i);
        if (collegeMatch) {
            const level = collegeMatch[1];
            const suffix = collegeMatch[2]?.trim();
            if (!suffix) return `${level}ᵉ`;
            const sep = suffix.length > 2 && !/^\d+$/.test(suffix) ? ' ' : '';
            return `${level}ᵉ${sep}${suffix}`;
        }

        // Détection Seconde : "2nde 1", "2de 1", "2nd 1"
        const secondeMatch = trimmed.match(/^2\s*(?:nde|de|nd)\s*([0-9A-Za-zÀ-ÿ].*)$/i);
        if (secondeMatch) {
            const suffix = secondeMatch[1].trim();
            const sep = suffix.length > 2 && !/^\d+$/.test(suffix) ? ' ' : '';
            return `2ⁿᵈ${sep}${suffix}`;
        }

        // Détection Première : "1ere 1", "1ère 1", "1er 1"
        const premiereMatch = trimmed.match(/^1\s*(?:ere|ère|er)\s*([0-9A-Za-zÀ-ÿ].*)$/i);
        if (premiereMatch) {
            const suffix = premiereMatch[1].trim();
            const sep = suffix.length > 2 && !/^\d+$/.test(suffix) ? ' ' : '';
            return `1ʳᵉ${sep}${suffix}`;
        }

        // Détection Terminale : "Term 1", "Tle 1", "Terminale 1"
        const terminaleMatch = trimmed.match(/^(?:term(?:inale)?|tle)\s*([0-9A-Za-zÀ-ÿ].*)$/i);
        if (terminaleMatch) {
            const suffix = terminaleMatch[1].trim();
            const sep = suffix.length > 2 && !/^\d+$/.test(suffix) ? ' ' : '';
            return `Tle${sep}${suffix}`;
        }

        return trimmed;
    },

    /**
     * Détermine si un nom de classe correspond à un groupe (ex: "3ᵉG1", "3 G1", "3 TECHNOLOGIE G1", "Groupe Techno")
     * @param {string} name - Nom de la classe
     * @returns {boolean} True si la classe est un groupe
     */
    isGroupClassName(name) {
        if (!name || typeof name !== 'string') return false;
        const trimmed = name.trim();
        if (!trimmed) return false;
        return (
            /^[3-6]\s*(?:(?:eme|ème|ieme|ième|e|ᵉ|°|-)\s*)?.*?(?:\b|(?<=[0-9°eèéêᵉ]))(?:g|gr|grp|groupe)\s*([0-9]+|[a-z]\b)/i.test(trimmed) ||
            /^2\s*(?:nde|de|nd|ⁿᵈ)?.*?(?:\b|(?<=[0-9°eèéêᵈ]))(?:g|gr|grp|groupe)\s*([0-9]+|[a-z]\b)/i.test(trimmed) ||
            /^1\s*(?:ere|ère|er|ʳᵉ)?.*?(?:\b|(?<=[0-9°eèéêᵉ]))(?:g|gr|grp|groupe)\s*([0-9]+|[a-z]\b)/i.test(trimmed) ||
            /^(?:term(?:inale)?|tle).*?(?:\b|(?<=[a-zA-Z]))(?:g|gr|grp|groupe)\s*([0-9]+|[a-z]\b)/i.test(trimmed) ||
            /\b(?:groupe|grp)\b/i.test(trimmed)
        );
    },

    /**
     * Extrait un code court de groupe numéroté/lettré (ex: "3 TECHNOLOGIE G1" -> "G1") ou vide sinon.
     * @param {string} name - Nom brut ou formaté du groupe
     * @returns {string} Code court ou chaîne vide
     * @private
     */
    _extractShortGroupCode(name) {
        if (!name || typeof name !== 'string') return '';
        const trimmed = name.trim();
        if (!trimmed) return '';
        const groupMatch = trimmed.match(/(?:^|[\s0-9°eèéêᵉʳᵈⁿ._-])(?:g|gr|grp|groupe)\s*([0-9]+|[a-z]\b)/i);
        return groupMatch ? `G${groupMatch[1].toUpperCase()}` : '';
    },

    /**
     * Formate une étiquette courte de groupe pour les cellules du plan de classe (ex: "3 TECHNOLOGIE G1" -> "G1", "3ᵉG2" -> "G2")
     * @param {string} name - Nom brut ou formaté du groupe
     * @returns {string} Étiquette courte du groupe (ex: "G1")
     */
    formatShortGroupLabel(name) {
        const code = this._extractShortGroupCode(name);
        if (code) return code;
        const formatted = this.formatClassDisplayName(name);
        if (!formatted) return '';
        return formatted.length <= 6 ? formatted : formatted.slice(0, 6);
    },

    /**
     * Formate un nom de groupe pour affichage compact sans tronquer les noms libres
     * (ex: "3ᵉG1" -> "G1", "Atelier Maths" -> "Atelier Maths").
     * @param {string} name - Nom brut ou formaté du groupe
     * @returns {string} Libellé court ou formaté du groupe
     */
    formatShortGroupDisplay(name) {
        return this._extractShortGroupCode(name) || this.formatClassDisplayName(name);
    },

    /**
     * Résout le nom de la classe active (physique ou reconstituée) sans dépendance circulaire
     * @param {string|null} [classId=null] - ID de la classe (par défaut la classe active)
     * @returns {string} Nom de la classe active ou chaîne vide
     */
    getCurrentClassName(classId = null) {
        const activeId = classId || appState?.currentClassId || userSettings?.academic?.currentClassId || '';
        if (!activeId) return '';
        const classes = userSettings?.academic?.classes || appState?.classes || [];
        const realClass = classes.find(c => c.id === activeId);
        if (realClass?.name) return realClass.name;
        if (typeof activeId === 'string' && activeId.startsWith('virtual_')) {
            const normTarget = activeId.slice('virtual_'.length);
            const results = appState?.generatedResults || [];
            for (const r of results) {
                const origin = (r?.studentData?.classe || r?.classe || r?.originClass || '').trim();
                if (origin && this.normalizeClassName(origin) === normTarget) {
                    return this.formatClassDisplayName(origin);
                }
            }
            return normTarget;
        }
        return '';
    },

    /**
     * Récupère la classe d'origine d'un élève si elle est distincte de la classe courante,
     * ou son groupe d'enseignement source lorsqu'on consulte une classe reconstituée.
     * @param {Object} result - Objet élève
     * @param {string} [currentClassName=''] - Nom de la classe active
     * @returns {string} Classe d'origine / groupe source ou chaîne vide
     */
    getOriginClass(result, currentClassName = '') {
        if (!result) return '';
        const normCurrent = currentClassName ? this.normalizeClassName(currentClassName) : '';
        const origin = (result.studentData?.classe || result.classe || result.originClass || '').trim();
        if (origin && (!normCurrent || this.normalizeClassName(origin) !== normCurrent)) {
            return origin;
        }
        if (result.classId || result.sourceGroupName) {
            const classes = userSettings?.academic?.classes || appState?.classes || [];
            const sourceClass = result.classId ? classes.find(c => c.id === result.classId) : null;
            const groupName = (sourceClass?.name || result.sourceGroupName || '').trim();
            if (groupName && (!normCurrent || this.normalizeClassName(groupName) !== normCurrent)) {
                return groupName;
            }
        }
        return '';
    },

    /**
     * Normalise les exposants ordinaux d'un nom de classe pour la saisie clavier (ex: "3ᵉG1" -> "3eG1", "2ⁿᵈ1" -> "2nd1").
     * @param {string} str - Nom formaté ou brut
     * @returns {string} Variante saisissable au clavier
     */
    toKeyboardClass(str) {
        if (!str || typeof str !== 'string') return '';
        return str
            .replace(/ⁿᵈ/g, 'nd')
            .replace(/ʳᵉ/g, 're')
            .replace(/[ᵉ°]/g, 'e');
    },

    /**
     * Valide un nom de groupe source en s'assurant qu'il est distinct de la classe d'origine et de la vue courante.
     * @param {string} rawGroup - Nom brut du groupe candidat
     * @param {string} [originClass=''] - Classe administrative d'origine déjà résolue
     * @param {string} [currentClassName=''] - Nom de la classe active
     * @returns {string} Nom trimmé du groupe s'il est valide et distinct, sinon chaîne vide
     */
    resolveDistinctGroup(rawGroup, originClass = '', currentClassName = '') {
        const trimmed = (rawGroup || '').trim();
        if (!trimmed) return '';
        if (originClass && (this.isGroupClassName(originClass) || this.isGroupClassName(this.formatClassDisplayName(originClass)))) {
            return '';
        }
        const normGroup = this.normalizeClassName(trimmed);
        if (!normGroup) return '';
        const normCurrent = currentClassName ? this.normalizeClassName(currentClassName) : '';
        const normOrigin = originClass ? this.normalizeClassName(originClass) : '';
        if (normCurrent && normGroup === normCurrent) return '';
        if (normOrigin && normGroup === normOrigin) return '';
        return trimmed;
    },

    /**
     * Résout le groupe d'enseignement d'origine d'un élève lorsqu'il est distinct
     * de la vue courante et de sa classe administrative (ex: élève de 3ᵉ1 issu de 3ᵉG1 dans PAPD).
     * @param {Object} result - Objet élève
     * @param {string} [currentClassName=''] - Nom de la classe active
     * @param {string} [resolvedOriginClass] - Classe d'origine déjà résolue via getOriginClass
     * @returns {string} Nom du groupe d'origine ou chaîne vide
     */
    getOriginGroup(result, currentClassName = '', resolvedOriginClass = undefined) {
        if (!result) return '';

        // Fast-path O(1) sans état : les fiches principales dans les groupes d'enseignement/classes standard sortent immédiatement
        const hasExplicitCopyFlag = Boolean(result.isCopiedProfile || result.sourceGroupName);
        if (!hasExplicitCopyFlag && currentClassName && this.isGroupClassName(currentClassName)) {
            return '';
        }

        const classes = (userSettings?.academic?.classes?.length ? userSettings.academic.classes : appState?.classes) || [];
        let isLegacyCustomGroup = false;
        if (!hasExplicitCopyFlag) {
            const currentClassObj = result.classId ? classes.find(c => c.id === result.classId) : null;
            isLegacyCustomGroup = Boolean(
                currentClassObj &&
                (currentClassObj.isGroup || currentClassObj.type === 'group') &&
                !this.isGroupClassName(currentClassObj.name || currentClassName)
            );
            if (!isLegacyCustomGroup) return '';
        }

        const originClass = resolvedOriginClass !== undefined
            ? resolvedOriginClass
            : this.getOriginClass(result, currentClassName);

        if (originClass && (this.isGroupClassName(originClass) || this.isGroupClassName(this.formatClassDisplayName(originClass)))) {
            return '';
        }

        const identityKey = this.getStudentIdentityKey(result.nom, result.prenom);
        const allResults = appState?.generatedResults || [];
        if (identityKey && allResults.length > 0) {
            let fallbackPrimaryName = '';
            for (const r of allResults) {
                if (!r || r.id === result.id || !r.classId || r.classId === result.classId || r.isCopiedProfile) continue;
                if (this.getStudentIdentityKey(r.nom, r.prenom) !== identityKey) continue;

                const srcCls = classes.find(c => c.id === r.classId);
                if (!srcCls || srcCls.isDemo || String(r.classId).startsWith('demo')) continue;
                const validName = this.resolveDistinctGroup(srcCls.name, originClass, currentClassName);
                if (!validName) continue;

                const isTeachingGroup = Boolean(
                    srcCls.isGroup ||
                    srcCls.type === 'group' ||
                    this.isGroupClassName(srcCls.name)
                );
                if (isTeachingGroup) return validName;
                if (!fallbackPrimaryName && result.isCopiedProfile) {
                    fallbackPrimaryName = validName;
                }
            }
            if (fallbackPrimaryName) return fallbackPrimaryName;
        }

        return this.resolveDistinctGroup(result.sourceGroupName, originClass, currentClassName);
    },

    /**
     * Retourne la provenance complète d'un élève (classe administrative + groupe d'enseignement)
     * @param {Object} result - Objet élève
     * @param {string} [currentClassName=''] - Nom de la classe active
     * @returns {{ originClass: string, originGroup: string }}
     */
    getStudentOriginInfo(result, currentClassName = '') {
        const originClass = this.getOriginClass(result, currentClassName);
        const originGroup = this.getOriginGroup(result, currentClassName, originClass);
        return { originClass, originGroup };
    },

    /**
     * Normalise un nom pour comparaison (minuscule, tirets)
     * @param {string} nom - Nom de famille
     * @param {string} prenom - Prénom
     * @returns {string} Clé normalisée (ex: "martin-lucas")
     */
    normalizeName(nom, prenom) {
        const cleanNom = (nom || '').replace(/\s*\([^)]+\)/g, '').trim();
        const cleanPrenom = (prenom || '').replace(/\s*\([^)]+\)/g, '').trim();
        return `${cleanNom} ${cleanPrenom}`.trim().toLowerCase().replace(/\s+/g, '-');
    },

    /**
     * Génère la clé d'identité unique d'une personne (nom + prénom normalisés, insensible aux accents).
     * Retourne une chaîne vide si nom et prénom sont absents.
     * @param {string} nom - Nom de famille
     * @param {string} prenom - Prénom
     * @returns {string}
     */
    getStudentIdentityKey(nom, prenom) {
        const rawNom = (nom || '').trim();
        const rawPrenom = (prenom || '').trim();
        if (!rawNom && !rawPrenom) return '';
        return this.normalizeName(rawNom, rawPrenom)
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
    },

    /**
     * Vérifie si un objet classe correspond à la classe d'exemple/démo.
     * @param {Object|null} cls - Objet classe
     * @returns {boolean}
     */
    isDemoClassObject(cls) {
        if (!cls || cls.isVirtual) return false;
        if (cls.isDemo === true) return true;
        const lowerName = String(cls.name || '').trim().toLowerCase();
        return lowerName === 'classe exemple' || lowerName === 'classe démo' || lowerName === 'classe demo';
    },

    /**
     * Calcule la répartition des élèves distincts (personnes uniques) entre classes/groupes réels
     * et classe exemple/démo, afin de ne pas sur-compter un élève présent dans plusieurs classes ou groupes.
     * Les entrées anonymes (ex: stubs de test sans nom/prénom) sont comptées individuellement.
     * @param {Array<Object>} results - Liste des fiches élèves (`generatedResults`)
     * @param {Array<Object>|null} [classes=null] - Liste optionnelle des classes pour isoler la classe exemple
     * @returns {{ total: number, real: number, demo: number }}
     */
    countUniqueStudentsBreakdown(results, classes = null) {
        if (!Array.isArray(results) || results.length === 0) {
            return { total: 0, real: 0, demo: 0 };
        }

        const demoClassIds = new Set();
        if (Array.isArray(classes)) {
            for (const cls of classes) {
                if (cls?.id && this.isDemoClassObject(cls)) {
                    demoClassIds.add(cls.id);
                }
            }
        }

        const realKeys = new Set();
        const demoKeys = new Set();
        for (let i = 0; i < results.length; i++) {
            const r = results[i];
            if (!r) continue;
            const targetSet = (r.classId && demoClassIds.has(r.classId)) ? demoKeys : realKeys;
            const identityKey = this.getStudentIdentityKey(r.nom, r.prenom);
            if (identityKey) {
                targetSet.add(identityKey);
            } else {
                targetSet.add(`anon:${r.id ?? i}`);
            }
        }

        const real = realKeys.size;
        const demo = demoKeys.size;
        return { total: real + demo, real, demo };
    },

    /**
     * Compte le nombre total d'élèves distincts (personnes uniques) à travers toutes les classes et groupes,
     * afin de ne pas sur-compter un élève inscrit à la fois dans sa classe et dans un groupe.
     * @param {Array<Object>} results - Liste des fiches élèves (`generatedResults`)
     * @param {Array<Object>|null} [classes=null] - Liste optionnelle des classes pour isoler la classe exemple
     * @returns {number}
     */
    countUniqueStudents(results, classes = null) {
        return this.countUniqueStudentsBreakdown(results, classes).total;
    },

    /**
     * Formate le libellé d'effectif unique pour les compteurs UI (« Mes classes »).
     * Met l'effectif réel en avant et précise la classe exemple uniquement lorsque les deux coexistent.
     * @param {Array<Object>} results - Liste des fiches élèves (`generatedResults`)
     * @param {Array<Object>|null} [classes=null] - Liste optionnelle des classes pour isoler la classe exemple
     * @returns {string}
     */
    formatUniqueStudentsLabel(results, classes = null) {
        const { total, real, demo } = this.countUniqueStudentsBreakdown(results, classes);
        if (real > 0 && demo > 0) {
            return `${real} élève${real > 1 ? 's' : ''} (+ ${demo} exemple)`;
        }
        return `${total} élève${total > 1 ? 's' : ''}`;
    },

    /**
     * Normalise un nom de classe pour comparaison tolérante (ex: "5°1", "5 1", "5ème 1", "5-1" -> "51")
     * @param {string} name - Nom de la classe
     * @returns {string} Nom normalisé
     */
    normalizeClassName(name) {
        if (!name || typeof name !== 'string') return '';
        return name
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '') // Enlever accents
            .replace(/[°ᵉⁿᵈʳ]/g, '') // Enlever symboles degré et exposants ordinaux
            .replace(/(?:eme|ieme|\^e|nde|nd|ere|re)(?![a-z])/gi, '') // Enlever suffixes ordinaux
            .replace(/[^a-z0-9]/gi, '') // Ne garder que lettres et chiffres
            .trim();
    },

    /**
     * Déduplique une liste de résultats élèves.
     * Fusionne les entrées d'un même élève en gardant les appréciations les plus récentes
     * pour chaque période.
     * @param {Array} results - Liste des résultats à dédupliquer
     * @returns {Array} Liste dédupliquée avec données fusionnées
     */
    deduplicateResults(results) {
        if (!Array.isArray(results) || results.length === 0) return results;

        const studentMap = new Map();
        let mergeCount = 0;

        // Trier par timestamp croissant pour que les plus récents écrasent les anciens
        const sorted = [...results].sort((a, b) => {
            const timeA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
            const timeB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
            return timeA - timeB;
        });

        for (const result of sorted) {
            // IMPORTANT: Include classId in key to preserve homonyms across different classes
            // "Jean DUPONT" in ClasseA and "Jean DUPONT" in ClasseB are DIFFERENT students
            const classId = result.classId || 'no-class';
            const nom = result.nom || result.studentData?.nom;
            const prenom = result.prenom || result.studentData?.prenom;
            const normalizedName = this.normalizeName(nom, prenom);
            const key = normalizedName ? `${classId}::${normalizedName}` : (result.id || `${classId}::unknown`);

            if (!studentMap.has(key)) {
                // Premier résultat pour cet élève - on le copie
                studentMap.set(key, this.deepClone(result));
            } else {
                // Fusionner avec l'existant
                mergeCount++;
                const existing = studentMap.get(key);

                // Fusionner les périodes en gardant les données les plus complètes/récentes
                if (result.studentData?.periods) {
                    for (const [period, periodData] of Object.entries(result.studentData.periods)) {
                        if (!existing.studentData.periods[period]) {
                            existing.studentData.periods[period] = { grade: null, appreciation: '' };
                        }
                        
                        const existingPeriod = existing.studentData.periods[period];
                        
                        // Fusionner l'appréciation
                        if (periodData.appreciation && periodData.appreciation.trim()) {
                            existingPeriod.appreciation = periodData.appreciation;
                        }
                        
                        // Fusionner la moyenne
                        if (periodData.grade !== null && periodData.grade !== undefined) {
                            existingPeriod.grade = periodData.grade;
                        }
                        
                        // Fusionner le contexte
                        if (periodData.context && periodData.context.trim()) {
                            existingPeriod.context = periodData.context;
                        }
                        
                        // Fusionner le nombre d'évaluations
                        if (periodData.evaluationCount !== null && periodData.evaluationCount !== undefined) {
                            existingPeriod.evaluationCount = periodData.evaluationCount;
                        }
                    }
                }

                // Prendre l'appréciation la plus récente comme principale
                if (result.appreciation && result.appreciation.trim()) {
                    existing.appreciation = result.appreciation;
                    existing.timestamp = result.timestamp;
                    existing.studentData.currentPeriod = result.studentData?.currentPeriod || existing.studentData.currentPeriod;
                }

                // Fusionner les statuts (sans doublons)
                if (result.studentData?.statuses) {
                    const existingStatuses = new Set(existing.studentData.statuses || []);
                    result.studentData.statuses.forEach(s => existingStatuses.add(s));
                    existing.studentData.statuses = [...existingStatuses];
                }

                // Fusionner le journal de bord (sans doublons par id)
                if (result.journal && Array.isArray(result.journal)) {
                    if (!existing.journal) {
                        existing.journal = [];
                    }
                    const journalMap = new Map(existing.journal.map(e => [e.id, e]));
                    result.journal.forEach(entry => {
                        const existingEntry = journalMap.get(entry.id);
                        if (!existingEntry) {
                            existing.journal.push(entry);
                        } else {
                            // Conserver l'entrée la plus récente
                            const timeEntry = entry._lastModified || 0;
                            const timeExisting = existingEntry._lastModified || 0;
                            if (timeEntry > timeExisting) {
                                Object.assign(existingEntry, entry);
                            }
                        }
                    });
                }

                // Fusionner les photos d'élèves
                if (result.studentPhoto) {
                    existing.studentPhoto = result.studentPhoto;
                }

                // Fusionner l'historique d'appréciations (legacy + historyPerPeriod)
                if (result.history && Array.isArray(result.history) && result.history.length > 0) {
                    existing.history = result.history;
                }
                if (result.historyPerPeriod && typeof result.historyPerPeriod === 'object') {
                    existing.historyPerPeriod = mergeHistoryPerPeriod(existing.historyPerPeriod, result.historyPerPeriod);
                }

                // Fusionner le statut d'édition manuelle
                if (result._manualEdits) {
                    existing._manualEdits = result._manualEdits;
                }

                // Fusionner les forces / faiblesses et pistes de progrès par période
                this.mergeAnalysisPerPeriod(existing, result);
                if (result.strengthsWeaknesses && !result.analysisPerPeriod) {
                    existing.strengthsWeaknesses = result.strengthsWeaknesses;
                }
                if (result.nextSteps && !result.analysisPerPeriod) {
                    existing.nextSteps = result.nextSteps;
                }
                this.syncStudentAnalysisRootCache(existing);

                // Conserver classId si présent
                if (result.classId) {
                    existing.classId = result.classId;
                }
            }
        }

        return Array.from(studentMap.values());
    },

    /**
     * Supprime le balisage markdown pour obtenir du texte brut sans astérisques
     * @param {string} text - Texte avec markdown
     * @returns {string} Texte brut
     */
    stripMarkdown(text) {
        if (typeof text !== 'string') return text;
        let res = text
            .replace(/\*\*(.*?)\*\*/g, '$1') // Gras **
            .replace(/__(.*?)__/g, '$1')     // Gras __
            .replace(/\*(.*?)\*/g, '$1')     // Italique *
            .replace(/_(.*?)_/g, '$1')       // Italique _
            .replace(/###\s*(.*)/g, '$1')    // Titres H3
            .replace(/##\s*(.*)/g, '$1')     // Titres H2
            .replace(/^[\*\-]\s+/gm, '• ');  // Listes à puces (remplacer par puce standard ou vide)

        // Remove HTML tags
        res = res.replace(/<[^>]*>/g, '');

        return res;
    },

    /**
     * Convertit le markdown simple en HTML
     * @param {string} text - Texte avec markdown
     * @returns {string} HTML formaté
     */
    cleanMarkdown(text) {
        if (typeof text !== 'string') return text;
        // Correction typographique française : ajouter un espace avant les deux-points si absent
        // Gère : Mot:, **Mot**:, (mot):, "mot":
        let result = (() => { const ta = document.createElement('textarea'); ta.innerHTML = text; return ta.value; })()
            .replace(/([a-zA-Z0-9À-ÿ\*\)\]\"\'\»]):([A-ZÀ-Ÿ0-9])/g, '$1 : $2')   // Mot:Maj, (mot):Maj, Mot:Chiffre etc.
            .replace(/([a-zA-Z0-9À-ÿ\*\)\]\"\'\»]):\s+/g, '$1 : ');            // Mot: suivi d'espace
        // Markdown → HTML
        return this.escapeHtml(result).replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>').replace(/\*(.*?)\*/g, '<em>$1</em>').replace(/###\s*(.*)/g, '<h4>$1</h4>');
    },

    /**
     * Décode les entités HTML
     * @param {string} text - Texte encodé
     * @returns {string} Texte décodé
     */
    decodeHtmlEntities(text) { if (typeof text !== 'string') return text; const ta = document.createElement('textarea'); ta.innerHTML = text; return ta.value.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/&lt;(\/?(?:strong|em|h4|br))&gt;/gi, '<$1>'); },

    /**
     * Traduit un message d'erreur API en français
     * @param {string} msg - Message d'erreur original
     * @returns {string} Message traduit
     */
    translateErrorMessage(msg) {
        if (typeof msg !== 'string') return String(msg);

        // Messages déjà en français (générés par le système de fallback)
        if (msg.includes('Quota atteint')) return msg;
        if (msg.includes('Modèle indisponible')) return msg;
        if (msg.includes('Échec après') && msg.includes('modèle')) return msg;

        // Traductions des messages d'erreur API en anglais
        if (msg.includes('Failed to fetch')) return "Connexion impossible. Vérifiez votre réseau.";
        if (msg.includes('timed out') || msg.includes('expired')) return "Délai dépassé. Réessayez.";
        if (msg.includes('401')) return "Accès refusé. Vérifiez votre clé API.";
        if (msg.includes('402') && msg.includes('more credits')) return "Crédits API insuffisants.";
        if (msg.includes('503') || msg.toLowerCase().includes('overloaded')) return "Service IA surchargé. Patientez.";

        // Erreur quota simple (fallback si pas géré par callAIWithFallback)
        if (msg.includes('quota') || msg.includes('429')) return "Quota atteint. Réessayez dans ~60s.";

        return msg;
    },

    /**
     * Retourne la liste des périodes selon le système actuel
     * @returns {string[]} ['T1', 'T2', 'T3'] ou ['S1', 'S2']
     */
    getPeriods() { return getPeriodsForSystem(appState.periodSystem === 'trimestres' ? 'trimestres' : 'semestres'); },

    /**
     * Horodate une modification utilisateur d'une fiche élève.
     * Ces timestamps arbitrent la fusion Cloud (StorageManager) et alimentent le récapitulatif
     * des modifications locales des modales Sauvegarder / Restaurer.
     * @param {Object} result - L'objet résultat de l'élève
     * @param {string|null} [period=null] - Période modifiée (note, contexte, appréciation)
     */
    markStudentModified(result, period = null) {
        const now = Date.now();
        if (period) {
            if (!result.studentData) result.studentData = {};
            if (!result.studentData.periods) result.studentData.periods = {};
            if (!result.studentData.periods[period]) result.studentData.periods[period] = {};
            result.studentData.periods[period]._lastModified = now;
        }
        result._lastModified = now;
    },

    /**
     * Formate le libellé d'une période
     * @param {string} pKey - Clé de période (T1, S2, etc.)
     * @param {boolean} [long=false] - Format long ("Trimestre 1") ou court ("T1")
     * @returns {string} Libellé formaté
     */
    getPeriodLabel(pKey, long = false) {
        const prefix = appState.periodSystem === 'trimestres' ? (long ? "Trimestre" : "T") : (long ? "Semestre" : "S");
        const separator = long ? " " : "";
        return `${prefix}${separator}${pKey.slice(1)}`;
    },

    /**
     * Trouve l'évolution pertinente pour la période actuelle
     * @param {Evolution[]} evolutions - Liste des évolutions
     * @param {string} currentPeriod - Période actuelle
     * @returns {Evolution|null} L'évolution ou null
     */
    getRelevantEvolution(evolutions, currentPeriod) {
        if (!evolutions || !currentPeriod) return null;
        const periods = this.getPeriods(), index = periods.indexOf(currentPeriod);
        if (index < 1) return null;
        return evolutions.find(e => e.periode === `${periods[index - 1]}-${currentPeriod}`) || null;
    },

    /**
     * Détecte le genre probable d'un prénom (simple ou composé) en privilégiant la sécurité :
     * retourne `'neutre'` en cas de doute plutôt que de risquer un mégenrage.
     * @param {string} prenom - Le prénom à analyser
     * @returns {'masculin'|'féminin'|'neutre'} Le genre détecté
     */
    detectGender(prenom) {
        if (!prenom || typeof prenom !== 'string') return 'neutre';

        const normalized = this.stripAccents(prenom);
        if (!normalized) return 'neutre';

        const direct = lookupExactGender(normalized);
        if (direct !== null) return direct;

        const parts = normalized.split(/[\s-]+/).filter(Boolean);
        if (parts.length > 1) {
            const firstExact = lookupExactGender(parts[0]);
            if (firstExact === 'féminin' || firstExact === 'masculin') return firstExact;

            for (let i = 1; i < parts.length; i++) {
                const partExact = lookupExactGender(parts[i]);
                if (partExact === 'féminin' || partExact === 'masculin') return partExact;
            }

            if (firstExact === 'neutre') return 'neutre';

            const firstEnding = lookupEndingGender(parts[0]);
            if (firstEnding !== 'neutre') return firstEnding;
            return lookupEndingGender(parts[1]);
        }

        return lookupEndingGender(normalized);
    },

    /**
     * Indique si un prénom est connu comme épicène (mixte en France).
     * Utilisé par PromptService pour ne fournir la consigne de tournure impersonnelle
     * en mode non-anonymisé que lorsque le prénom est véritablement ambigu pour le LLM.
     * @param {string} prenom
     * @returns {boolean}
     */
    isEpiceneFirstName(prenom) {
        if (!prenom || typeof prenom !== 'string') return false;
        const normalized = this.stripAccents(prenom);
        if (!normalized) return false;
        if (EPICENE_FIRST_NAMES.has(normalized)) return true;
        const parts = normalized.split(/[\s-]+/).filter(Boolean);
        return parts.length > 1 && parts.every(part => EPICENE_FIRST_NAMES.has(part));
    },

    /**
     * Génère le HTML pour le skeleton de l'appréciation (Source unique de vérité)
     * @param {boolean} [compact=false] - Version liste (true) ou version carte/focus (false)
     * @returns {string} HTML string
     */
    /**
     * Génère le HTML pour le skeleton de l'appréciation (Source unique de vérité)
     * @param {boolean} [compact=false] - Ajoute la classe 'compact' pour la vue liste
     * @param {string} [label='Génération...'] - Texte du badge
     * @param {boolean} [pending=false] - Si true, style "En attente" (gris/horloge) au lieu de "Actif" (bleu/spinner)
     * @returns {string} HTML string
     */
    getSkeletonHTML(compact = false, label = 'Génération...', pending = false, showBadge = true) {
        const compactClass = compact ? ' compact' : '';
        const badgeClass = pending ? 'pending' : 'active';
        const iconHtml = pending
            ? '<iconify-icon icon="solar:clock-circle-linear"></iconify-icon>'
            : this.getSpinnerHTML();
        const badgeHtml = showBadge ? `<span class="generating-badge ${badgeClass}">${iconHtml} ${label}</span>` : '';

        // HTML minifié pour éviter les nœuds de texte (whitespace) qui causent des espacements
        return `<div class="appreciation-skeleton${compactClass}"><div class="skeleton-line"></div><div class="skeleton-line"></div><div class="skeleton-line"></div><div class="skeleton-line"></div>${badgeHtml}</div>`;
    },

    /**
     * Génère le HTML du spinner anneau unifié (Source unique de vérité)
     * @param {''|'xs'|'sm'|'md'|'lg'|'xl'} [size=''] - Variante de taille (.ui-spinner--{size})
     * @param {string} [extraClass=''] - Classes CSS additionnelles optionnelles
     * @returns {string} HTML string
     */
    getSpinnerHTML(size = '', extraClass = '') {
        const sizeClass = size ? ` ui-spinner--${size}` : '';
        const extra = extraClass ? ` ${extraClass}` : '';
        return `<span class="ui-spinner${sizeClass}${extra}" aria-hidden="true"></span>`;
    },

    /**
     * Bascule l'icône <iconify-icon> d'un conteneur (item de menu, bouton) vers le spinner unifié et inversement.
     * Conserve le nœud <iconify-icon> dans le DOM pour préserver les références et les mises à jour concurrentes.
     * @param {HTMLElement|null} container - Conteneur parent
     * @param {boolean} active - true pour afficher le spinner, false pour restaurer l'icône
     * @param {''|'xs'|'sm'|'md'|'lg'|'xl'} [size=''] - Variante de taille optionnelle
     */
    toggleIconSpinner(container, active, size = '') {
        if (!container) return;
        const iconEl = container.querySelector('iconify-icon');
        const host = iconEl?.parentNode || container;
        const existingSpinner = host.querySelector(':scope > .ui-spinner');
        if (active) {
            if (iconEl) iconEl.hidden = true;
            if (!existingSpinner) {
                const spinner = document.createElement('span');
                spinner.className = size ? `ui-spinner ui-spinner--${size}` : 'ui-spinner';
                spinner.setAttribute('aria-hidden', 'true');
                host.insertBefore(spinner, iconEl || host.firstChild);
            }
        } else {
            existingSpinner?.remove();
            if (iconEl) iconEl.hidden = false;
        }
    },

    /**
     * Génère le SVG du carré stop d'annulation de génération (Source unique de vérité)
     * @param {number} [size=13] - Taille du SVG en pixels
     * @returns {string} HTML string
     */
    getStopSquareHTML(size = 13) {
        return `<svg class="cancel-svg stop-square-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" width="${size}" height="${size}" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="2.75"></rect></svg>`;
    },

    /**
     * Détermine la classe CSS associée à une note, alignée sur l'histogramme.
     * @param {number} grade - La note (0-20)
     * @returns {string} Classe CSS ('grade-range-0-4', 'grade-range-4-8', etc.)
     */
    getGradeClass(grade) {
        return getGradeCssClass(grade);
    },

    /**
     * Determine le type d'évolution dynamiquement en fonction des seuils actuels.
     * @param {number} diff - Valeur de l'évolution
     * @returns {string} 'positive', 'negative', 'stable', etc.
     */
    getEvolutionType(diff) {
        if (diff === null || isNaN(diff)) return 'stable';
        const t = appState.evolutionThresholds || { veryPositive: 2, positive: 0.5, negative: -0.5, veryNegative: -2 };

        if (diff >= (t.veryPositive ?? 2)) return 'very-positive';
        if (diff >= (t.positive ?? 0.5)) return 'positive';

        if (diff <= (t.veryNegative ?? -2)) return 'very-negative';
        if (diff <= (t.negative ?? -0.5)) return 'negative';

        return 'stable';
    },

    /**
     * Formate une durée en millisecondes pour un affichage lisible en français :
     * - `< 100 ms` → `< 0,1 s`
     * - `100 ms – 9,9 s` → `0,8 s`, `2,4 s` (1 décimale, virgule française)
     * - `10 s – 59 s` → `14 s` (entier)
     * - `≥ 60 s` → `1 min`, `1 min 15 s`
     * Utilise des espaces insécables (`\u00A0`) entre nombre et unité.
     * @param {number} ms - Durée en millisecondes
     * @returns {string} Durée formatée (ou chaîne vide si invalide ou ≤ 0)
     */
    formatDuration(ms) {
        if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
        if (ms < 100) return '<\u00A00,1\u00A0s';

        const roundedTenths = Math.round(ms / 100) / 10;
        if (roundedTenths < 10) {
            return `${roundedTenths.toFixed(1).replace('.', ',')}\u00A0s`;
        }

        const totalSec = Math.round(ms / 1000);
        if (totalSec < 60) {
            return `${totalSec}\u00A0s`;
        }

        const minutes = Math.floor(totalSec / 60);
        const remainingSec = totalSec % 60;
        return remainingSec > 0
            ? `${minutes}\u00A0min ${remainingSec}\u00A0s`
            : `${minutes}\u00A0min`;
    },

    /**
     * Retourne le tooltip d'informations sur le mode de génération IA.
     * @param {Object} result - Résultat de l'élève
     * @returns {{tooltip: string}}
     */
    getGenerationModeInfo(result) {
        const sd = result?.studentData || {};
        const modelKey = sd.currentAIModel || appState.currentAIModel;
        // Utiliser le nom court s'il existe, sinon la clé brute
        const modelName = MODEL_SHORT_NAMES[modelKey] || modelKey || '';

        // Construire le tooltip selon les données disponibles
        const parts = modelName ? [modelName] : [];

        // Ajouter les tokens seulement s'ils sont disponibles et > 0
        const tokens = result?.tokenUsage?.appreciation?.total_tokens;
        if (typeof tokens === 'number' && Number.isFinite(tokens) && tokens > 0) {
            const formattedTokens = tokens.toLocaleString('fr-FR');
            parts.push(`${formattedTokens}\u00A0${tokens > 1 ? 'tokens' : 'token'}`);
        }

        // Ajouter le temps seulement s'il est disponible et > 0
        // Note: generationTimeMs est toujours mesuré côté client, indépendamment des tokens API
        const timeStr = this.formatDuration(result?.tokenUsage?.generationTimeMs);
        if (timeStr) {
            parts.push(timeStr);
        }

        // Fallback si aucune métadonnée disponible
        let tip;
        if (parts.length > 1) {
            tip = parts.join(' · ');
        } else if (modelName && parts.length === 1) {
            tip = `${modelName} · Généré par IA`;
        } else {
            tip = parts[0] || 'Généré par IA';
        }

        return { tooltip: tip };
    },

    /**
     * Crée une copie profonde d'un objet
     * @param {any} obj - L'objet à copier
     * @returns {any} La copie
     */
    deepClone(obj) {
        if (obj === null || typeof obj !== 'object') return obj;
        if (typeof structuredClone === 'function') {
            try {
                return structuredClone(obj);
            } catch (_) {
                // Fallback for non-serializable objects (DOM nodes, functions)
            }
        }
        if (Array.isArray(obj)) return obj.map(item => this.deepClone(item));

        const clone = {};
        for (const key in obj) {
            if (Object.prototype.hasOwnProperty.call(obj, key)) {
                clone[key] = this.deepClone(obj[key]);
            }
        }
        return clone;
    },

    /**
     * Compare deux objets pour vérifier l'égalité profonde
     * @param {any} obj1 - Premier objet
     * @param {any} obj2 - Second objet
     * @returns {boolean} true si égaux
     */
    isEqual(obj1, obj2) {
        if (obj1 === obj2) return true;
        if (obj1 === null || obj2 === null) return false;
        if (typeof obj1 !== 'object' || typeof obj2 !== 'object') return false;

        if (Array.isArray(obj1) !== Array.isArray(obj2)) return false;

        const keys1 = Object.keys(obj1);
        const keys2 = Object.keys(obj2);

        if (keys1.length !== keys2.length) return false;

        for (const key of keys1) {
            if (!keys2.includes(key)) return false;
            if (!this.isEqual(obj1[key], obj2[key])) return false;
        }

        return true;
    },

    /**
     * Trie une liste de résultats élèves selon l'état de tri visuel actif (sans muter le tableau source).
     * En cas d'égalité sur un critère (note, évolution, statut, date), replie déterministement par ordre alphabétique (A-Z).
     * @param {Array<Object>} results - Liste des résultats à trier
     * @param {Object} [sortState=appState.sortState] - État du tri ({ field, direction, param })
     * @param {string} [activePeriod=appState.currentPeriod] - Période active
     * @returns {Array<Object>} Nouvelle liste triée
     */
    sortResults(results, sortState = appState.sortState, activePeriod = appState.currentPeriod) {
        if (!Array.isArray(results)) return [];
        if (results.length <= 1) return [...results];

        const { field, direction, param } = sortState || { field: 'name', direction: 'asc' };
        const dir = direction === 'asc' ? 1 : -1;
        const p = param || activePeriod;

        const compareNames = (a, b) =>
            `${a.nom || ''} ${a.prenom || ''}`.localeCompare(`${b.nom || ''} ${b.prenom || ''}`, 'fr', { sensitivity: 'base' });

        if (field === 'name') {
            return [...results].sort((a, b) => compareNames(a, b) * dir);
        }

        if (field === 'recent') {
            return [...results].sort((a, b) => {
                const diff = (new Date(b.timestamp) - new Date(a.timestamp)) * dir;
                return diff !== 0 && !isNaN(diff) ? diff : compareNames(a, b);
            });
        }

        if (field === 'grade') {
            const parseGrade = r => {
                const raw = r.studentData?.periods?.[p]?.grade;
                if (raw === null || raw === undefined || raw === '') return -1;
                const num = typeof raw === 'number' ? raw : parseFloat(String(raw).replace(',', '.'));
                return isNaN(num) ? -1 : num;
            };
            return [...results].sort((a, b) => {
                const gA = parseGrade(a);
                const gB = parseGrade(b);
                if (gA === -1 && gB !== -1) return 1;
                if (gA !== -1 && gB === -1) return -1;
                const diff = (gA - gB) * dir;
                return diff !== 0 ? diff : compareNames(a, b);
            });
        }

        if (field === 'evolution') {
            const periodsList = this.getPeriods();
            const pIndex = periodsList.indexOf(p);
            const prevP = pIndex > 0 ? periodsList[pIndex - 1] : null;

            const getDiff = r => {
                if (!prevP) return null;
                const currentGradeRaw = r.studentData?.periods?.[p]?.grade;
                const prevGradeRaw = r.studentData?.periods?.[prevP]?.grade;
                const currentGrade = typeof currentGradeRaw === 'number' ? currentGradeRaw : parseFloat(String(currentGradeRaw ?? '').replace(',', '.'));
                const prevGrade = typeof prevGradeRaw === 'number' ? prevGradeRaw : parseFloat(String(prevGradeRaw ?? '').replace(',', '.'));
                return (!isNaN(currentGrade) && !isNaN(prevGrade)) ? (currentGrade - prevGrade) : null;
            };

            return [...results].sort((a, b) => {
                const dA = getDiff(a);
                const dB = getDiff(b);
                if (dA === null && dB !== null) return 1;
                if (dA !== null && dB === null) return -1;
                if (dA === null && dB === null) return compareNames(a, b);
                const diff = (dA - dB) * dir;
                return diff !== 0 ? diff : compareNames(a, b);
            });
        }

        if (field === 'status') {
            const getStatusStr = r => {
                if (r.errorMessage) return '!';
                const statuses = this.getActiveStatuses(r, activePeriod);
                if (statuses.length > 0) {
                    return statuses.slice().sort().join(' ').toLowerCase();
                }
                return '\uFFFF';
            };

            return [...results].sort((a, b) => {
                const diff = getStatusStr(a).localeCompare(getStatusStr(b)) * dir;
                return diff !== 0 ? diff : compareNames(a, b);
            });
        }

        return [...results];
    },

    /**
     * Extrait les points structurés ('forces' ou 'weaknesses') depuis les données d'analyse IA élève.
     * @param {Object|string|null} data - Données strengthsWeaknesses (objet ou Markdown brut)
     * @param {'forces'|'weaknesses'} type - Section à extraire
     * @returns {string[]} Liste des points extraits
     */
    extractAnalysisItems(data, type) {
        if (!data) return [];

        if (typeof data === 'object') {
            const list = type === 'forces'
                ? (data.strengths || data.forces || [])
                : (data.weaknesses || data.faiblesses || []);
            return Array.isArray(list) ? list.filter(Boolean) : [];
        }

        if (typeof data !== 'string') return [];

        const splitRegex = /(?:^|\n)(?:[-*•]\s+)?(?:#+\s*)?(?:\*\*)?(?:Faiblesses|Axes d'amélioration|Points à améliorer|Fragilités|Axes de progrès|Points faibles|Axes d'effort)[:\s]*(?:\*\*)?[:\s]*(?:\n|$)/i;
        const parts = data.split(splitRegex);
        let relevantText = '';

        if (parts.length > 1) {
            relevantText = type === 'forces' ? parts[0] : parts.slice(1).join('\n');
        } else if (type === 'forces') {
            relevantText = data;
        }

        const headersToRemove = type === 'forces'
            ? ['Points Forts', 'Forces', 'Points forts', 'Atouts', 'Ce qui va bien']
            : ['Faiblesses', 'Axes d\'amélioration', 'Points à améliorer', 'Fragilités'];

        let cleanText = relevantText || '';
        headersToRemove.forEach(header => {
            const regex = new RegExp(`(?:^|\\n)(?:[-*•]\\s+)?(?:#+\\s*)?(?:\\*\\*)?${header}[:\\s]*(?:\\*\\*)?[:\\s]*`, 'gim');
            cleanText = cleanText.replace(regex, '');
        });

        let items = cleanText
            .split(/\n/)
            .map(line => line.trim())
            .filter(line => line.length > 5 && (line.match(/^[-*•]/) || line.match(/^\d+\./) || line.length > 20))
            .map(line => line.replace(/^[-*•]\s*/, '').replace(/^\d+\.\s*/, ''));

        if (items.length === 0 && cleanText.trim().length > 10) {
            items = [cleanText.trim()];
        }

        return items;
    },

    /**
     * Construit l'empreinte normalisée des données pédagogiques d'une période pour détecter
     * si une analyse individuelle doit être actualisée (SSOT).
     * @param {Object|null} result - Objet résultat élève
     * @param {string|null} [period=null] - Période ciblée
     * @returns {Object}
     */
    buildStudentAnalysisSnapshot(result, period = null) {
        const targetPeriod = period || appState.currentPeriod || result?.studentData?.currentPeriod;
        const studentData = result?.studentData || {};
        const periodData = studentData.periods?.[targetPeriod] || {};
        const activeStatuses = filterAiEligibleStatuses(this.getActiveStatuses(studentData.statuses || [], targetPeriod));
        const periodJournalCount = Array.isArray(result?.journal)
            ? result.journal.filter(e => e && (!e.period || e.period === targetPeriod)).length
            : 0;
        return {
            appreciation: (periodData.appreciation || '').trim(),
            statuses: [...activeStatuses].sort(),
            context: (periodData.context || '').trim(),
            grade: periodData.grade ?? null,
            journalCount: periodJournalCount,
            period: targetPeriod
        };
    },

    /**
     * Normalise une liste d'items d'analyse (trim, suppression des puces résiduelles et entrées vides).
     * @param {Array<*>} list
     * @returns {string[]}
     */
    normalizeAnalysisItems(list) {
        if (!Array.isArray(list)) return [];
        return list
            .map(item => String(item ?? '').replace(/\s+/g, ' ').trim().replace(/^(?:[-*•]|\d+[.)])\s+/, ''))
            .filter(Boolean);
    },

    /**
     * Résout l'analyse pédagogique d'un élève pour une période donnée (SSOT).
     * Lit en priorité `result.analysisPerPeriod[period]`, puis retombe sur les anciens champs plats
     * uniquement s'ils correspondent à la même période (évite toute fuite inter-périodes).
     * @param {Object|null} result - Objet résultat élève
     * @param {string|null} [period=null] - Période ciblée (défaut : appState.currentPeriod)
     * @returns {{strengths: string[], weaknesses: string[], nextSteps: string[], source: string, timestamp: string|null, _lastModified: number, snapshot: Object|null, sourceAppreciation: string, model: string|null, isLegacy: boolean}|null}
     */
    getStudentAnalysisForPeriod(result, period = null) {
        if (!result || typeof result !== 'object') return null;
        const targetPeriod = period || appState.currentPeriod || result.studentData?.currentPeriod;
        if (!targetPeriod) return null;

        const periodEntry = result.analysisPerPeriod?.[targetPeriod];
        if (periodEntry && typeof periodEntry === 'object') {
            const strengths = this.normalizeAnalysisItems(periodEntry.strengths || periodEntry.forces || []);
            const weaknesses = this.normalizeAnalysisItems(periodEntry.weaknesses || periodEntry.vigilances || periodEntry.faiblesses || []);
            const nextSteps = this.normalizeAnalysisItems(periodEntry.nextSteps || periodEntry.recommendations || []);
            const hasItems = strengths.length > 0 || weaknesses.length > 0 || nextSteps.length > 0;
            if (hasItems || periodEntry.source === 'ai' || periodEntry.source === 'manual') {
                return {
                    strengths,
                    weaknesses,
                    nextSteps,
                    source: periodEntry.source || 'ai',
                    hasManualEdits: Boolean(periodEntry.hasManualEdits),
                    timestamp: periodEntry.timestamp || null,
                    _lastModified: periodEntry._lastModified || 0,
                    snapshot: periodEntry.snapshot || null,
                    sourceAppreciation: periodEntry.sourceAppreciation || '',
                    model: periodEntry.model || null,
                    isLegacy: false
                };
            }
        }

        // Repli rétrocompatible vers les anciens champs plats
        if (!result.strengthsWeaknesses && !(Array.isArray(result.nextSteps) && result.nextSteps.length > 0)) {
            return null;
        }

        const hasPeriodEntries = Boolean(result.analysisPerPeriod && Object.keys(result.analysisPerPeriod).length > 0);
        const explicitLegacyPeriod = result.analysisGenerationPeriod || result.analysisSnapshot?.period || null;
        if (explicitLegacyPeriod) {
            if (explicitLegacyPeriod !== targetPeriod) return null;
        } else if (hasPeriodEntries) {
            return null;
        } else {
            const fallbackPeriod = result.generationPeriod || result.studentData?.currentPeriod || null;
            if (fallbackPeriod && fallbackPeriod !== targetPeriod) return null;
        }

        const strengths = this.normalizeAnalysisItems(this.extractAnalysisItems(result.strengthsWeaknesses, 'forces'));
        const weaknesses = this.normalizeAnalysisItems(this.extractAnalysisItems(result.strengthsWeaknesses, 'weaknesses'));
        const nextSteps = this.normalizeAnalysisItems(Array.isArray(result.nextSteps) ? result.nextSteps : []);
        if (strengths.length === 0 && weaknesses.length === 0 && nextSteps.length === 0) {
            return null;
        }

        return {
            strengths,
            weaknesses,
            nextSteps,
            source: 'legacy',
            timestamp: result.timestamp || null,
            _lastModified: result._lastModified || 0,
            snapshot: result.analysisSnapshot || null,
            sourceAppreciation: result.analysisSourceAppreciation || '',
            model: result.studentData?.currentAIModel || null,
            isLegacy: true
        };
    },

    /**
     * Indique si une analyse résolue contient au moins un point exploitable.
     * @param {Object|null} analysis
     * @returns {boolean}
     */
    hasStudentAnalysisContent(analysis) {
        if (!analysis) return false;
        return Boolean(
            (analysis.strengths && analysis.strengths.length > 0) ||
            (analysis.weaknesses && analysis.weaknesses.length > 0) ||
            (analysis.nextSteps && analysis.nextSteps.length > 0)
        );
    },

    /**
     * Met à jour le miroir racine (`strengthsWeaknesses`, `nextSteps`, `analysisGenerationPeriod`)
     * à partir de `analysisPerPeriod[period]` pour préserver la compatibilité avec les exports/anciens clients.
     * @param {Object} result - Résultat élève
     * @param {string|null} [period=null] - Période à projeter (défaut : période de l'élève ou active)
     */
    syncStudentAnalysisRootCache(result, period = null) {
        if (!result || !result.analysisPerPeriod || typeof result.analysisPerPeriod !== 'object') return;
        const targetPeriod = period || result.studentData?.currentPeriod || appState.currentPeriod;
        if (!targetPeriod || !result.analysisPerPeriod[targetPeriod]) return;

        const entry = this.getStudentAnalysisForPeriod(result, targetPeriod);
        if (!entry) return;

        const hasItems = this.hasStudentAnalysisContent(entry);
        result.strengthsWeaknesses = (entry.strengths.length > 0 || entry.weaknesses.length > 0)
            ? { strengths: [...entry.strengths], weaknesses: [...entry.weaknesses] }
            : null;
        result.nextSteps = entry.nextSteps.length > 0 ? [...entry.nextSteps] : null;
        result.analysisGenerationPeriod = hasItems ? targetPeriod : null;
        result.analysisSnapshot = entry.snapshot ? this.deepClone(entry.snapshot) : null;
        result.analysisSourceAppreciation = entry.sourceAppreciation || '';
    },

    /**
     * Fusionne `analysisPerPeriod` période par période selon `_lastModified` (LWW par période).
     * @param {Object} targetResult - Élève local cible (muté)
     * @param {Object} sourceResult - Élève distant/doublon source
     * @returns {boolean} true si au moins une période a été adoptée ou mise à jour
     */
    mergeAnalysisPerPeriod(targetResult, sourceResult) {
        if (!targetResult || !sourceResult?.analysisPerPeriod || typeof sourceResult.analysisPerPeriod !== 'object') {
            return false;
        }
        if (!targetResult.analysisPerPeriod) targetResult.analysisPerPeriod = {};
        let updated = false;

        for (const [period, remoteEntry] of Object.entries(sourceResult.analysisPerPeriod)) {
            if (!remoteEntry || typeof remoteEntry !== 'object') continue;
            const localEntry = targetResult.analysisPerPeriod[period];
            const remoteTime = remoteEntry._lastModified || 0;
            const localTime = localEntry?._lastModified || 0;
            const remoteHasItems = Boolean(
                remoteEntry.strengths?.length || remoteEntry.weaknesses?.length || remoteEntry.nextSteps?.length ||
                remoteEntry.source === 'manual' || remoteEntry.source === 'ai'
            );

            if (!localEntry && remoteHasItems) {
                targetResult.analysisPerPeriod[period] = this.deepClone(remoteEntry);
                updated = true;
            } else if (localEntry && remoteTime > localTime && !this.isEqual(localEntry, remoteEntry)) {
                targetResult.analysisPerPeriod[period] = this.deepClone(remoteEntry);
                updated = true;
            }
        }
        return updated;
    },

    /**
     * Enveloppe une promesse avec un délai maximum avant rejet (`TimeoutError`).
     * @param {Promise<*>} promise - Promesse à surveiller
     * @param {number} timeoutMs - Délai maximum en millisecondes
     * @param {string} [message='Délai réseau dépassé.'] - Message d'erreur en cas d'expiration
     * @returns {Promise<*>}
     */
    withTimeout(promise, timeoutMs, message = 'Délai réseau dépassé.') {
        if (!timeoutMs || timeoutMs <= 0) return Promise.resolve(promise);
        let timeoutId;
        const timeoutPromise = new Promise((_, reject) => {
            timeoutId = setTimeout(() => {
                const err = new Error(message);
                err.name = 'TimeoutError';
                reject(err);
            }, timeoutMs);
        });
        return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
            clearTimeout(timeoutId);
        });
    },

    /**
     * Exécute `fetch()` avec un `AbortController` à expiration automatique.
     * Préserve un éventuel `options.signal` externe et nettoie toujours le timer.
     * @param {string} url
     * @param {RequestInit} [options={}]
     * @param {number} [timeoutMs=15000]
     * @returns {Promise<Response>}
     */
    async fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
        if (!timeoutMs || timeoutMs <= 0 || typeof AbortController !== 'function') {
            return fetch(url, options);
        }
        const controller = new AbortController();
        const externalSignal = options.signal;
        let onExternalAbort = null;
        if (externalSignal) {
            if (externalSignal.aborted) {
                controller.abort(externalSignal.reason);
            } else {
                onExternalAbort = () => controller.abort(externalSignal.reason);
                externalSignal.addEventListener('abort', onExternalAbort, { once: true });
            }
        }
        const timeoutId = setTimeout(() => {
            const err = new Error(`La requête a expiré (timeout ${Math.round(timeoutMs / 1000)}s).`);
            err.name = 'TimeoutError';
            controller.abort(err);
        }, timeoutMs);
        try {
            return await fetch(url, { ...options, signal: controller.signal });
        } catch (error) {
            if (!externalSignal?.aborted && controller.signal.aborted && controller.signal.reason?.name === 'TimeoutError') {
                throw controller.signal.reason;
            }
            throw error;
        } finally {
            clearTimeout(timeoutId);
            if (externalSignal && onExternalAbort) {
                externalSignal.removeEventListener('abort', onExternalAbort);
            }
        }
    },

    /**
     * Valide et normalise une URL locale de serveur Ollama vers `http://localhost:11434` ou `http://127.0.0.1:11434`.
     * @param {string} url - URL brute saisie ou stockée
     * @returns {string|null} Origine normalisée ou `null` si non autorisée
     */
    normalizeLocalOllamaUrl(url) {
        if (typeof url !== 'string' || !url.trim()) return null;
        try {
            const parsed = new URL(url.trim());
            const isAllowedHost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
            if (
                parsed.protocol !== 'http:' ||
                !isAllowedHost ||
                parsed.port !== '11434' ||
                parsed.username ||
                parsed.password ||
                parsed.pathname !== '/' ||
                parsed.search !== '' ||
                parsed.hash !== ''
            ) {
                return null;
            }
            return parsed.origin;
        } catch {
            return null;
        }
    },

    /**
     * Échappe les caractères spéciaux HTML pour prévenir les injections XSS
     * @param {string} text - Texte à échapper
     * @returns {string} Texte échappé
     */
    escapeHtml(text) {
        if (!text) return text;
        return DOMHelper.escapeHTML(text);
    }
};
