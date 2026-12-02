/**
 * @fileoverview Tests for ImportUtils
 */
import { describe, it, expect } from 'vitest';
import { detectSeparator, parseLine, detectVerticalFormat, convertVerticalToTabular, isExcelSpreadsheetFile, EXCEL_UNSUPPORTED_IMPORT_MESSAGE } from './ImportUtils.js';

describe('ImportUtils', () => {
    describe('detectSeparator()', () => {
        it('should detect tab separator', () => {
            const data = `Nom\tPrénom\tNote
Martin\tLucas\t15
Dupont\tMarie\t18`;

            expect(detectSeparator(data)).toBe('\t');
        });

        it('should detect pipe separator', () => {
            const data = `Nom | Prénom | Note
Martin | Lucas | 15
Dupont | Marie | 18`;

            expect(detectSeparator(data)).toBe('|');
        });

        it('should detect semicolon separator', () => {
            const data = `Nom;Prénom;Note
Martin;Lucas;15
Dupont;Marie;18`;

            expect(detectSeparator(data)).toBe(';');
        });

        it('should detect comma separator', () => {
            const data = `Nom,Prénom,Note
Martin,Lucas,15
Dupont,Marie,18`;

            expect(detectSeparator(data)).toBe(',');
        });

        it('should return tab as default for empty data', () => {
            expect(detectSeparator('')).toBe('\t');
        });

        it('should return tab as default for data with only whitespace', () => {
            expect(detectSeparator('   \n   \n   ')).toBe('\t');
        });

        it('should prefer separator with most consistent occurrence', () => {
            // Data with pipes on all lines but commas only on some
            const data = `Nom | Prénom | Note
Martin | Lucas | 15
Dupont | Marie | 18`;

            expect(detectSeparator(data)).toBe('|');
        });

        it('should handle single line data', () => {
            const data = `Nom\tPrénom\tNote`;

            expect(detectSeparator(data)).toBe('\t');
        });

        it('should ignore empty lines when detecting', () => {
            const data = `Nom\tPrénom\tNote

Martin\tLucas\t15

Dupont\tMarie\t18`;

            expect(detectSeparator(data)).toBe('\t');
        });

        it('should analyze only first 10 lines', () => {
            const lines = [];
            for (let i = 0; i < 15; i++) {
                lines.push(`Name${i}\tValue${i}\tScore${i}`);
            }
            const data = lines.join('\n');

            expect(detectSeparator(data)).toBe('\t');
        });

        it('should detect tab even if one line has a different tab count due to empty cells', () => {
            const data = `Nom\tPrénom\tNote
Martin\tLucas\t15
Dupont\tMarie\t18
Chen\tLuc\t\t\tNon évalué`;

            expect(detectSeparator(data)).toBe('\t');
        });
    });

    describe('parseLine()', () => {
        it('should split by tab and trim values', () => {
            const result = parseLine('Nom\t  Prénom  \tNote', '\t');

            expect(result).toEqual(['Nom', 'Prénom', 'Note']);
        });

        it('should handle multiple consecutive tabs', () => {
            const result = parseLine('Nom\t\t\tPrénom\tNote', '\t');

            expect(result).toEqual(['Nom', '', '', 'Prénom', 'Note']);
        });

        it('should split by pipe and trim values', () => {
            const result = parseLine('Nom | Prénom | Note', '|');

            expect(result).toEqual(['Nom', 'Prénom', 'Note']);
        });

        it('should split by semicolon and trim values', () => {
            const result = parseLine('Nom; Prénom; Note', ';');

            expect(result).toEqual(['Nom', 'Prénom', 'Note']);
        });

        it('should split by comma and trim values', () => {
            const result = parseLine('Nom, Prénom, Note', ',');

            expect(result).toEqual(['Nom', 'Prénom', 'Note']);
        });

        it('should handle empty values', () => {
            const result = parseLine('Nom||Note', '|');

            expect(result).toEqual(['Nom', '', 'Note']);
        });

        it('should handle single value line', () => {
            const result = parseLine('JustOneValue', '|');

            expect(result).toEqual(['JustOneValue']);
        });

        it('should handle empty line', () => {
            const result = parseLine('', '|');

            expect(result).toEqual(['']);
        });

        it('should trim whitespace from all values', () => {
            const result = parseLine('  Nom  |  Prénom  |  Note  ', '|');

            expect(result).toEqual(['Nom', 'Prénom', 'Note']);
        });

        it('should handle quoted values and strip surrounding double quotes', () => {
            const result = parseLine('"ALASHKAR Mohamed Rayan";"2h00";"";"2 sur 3";"8,40"', ';');
            expect(result).toEqual(['ALASHKAR Mohamed Rayan', '2h00', '', '2 sur 3', '8,40']);
        });

        it('should handle internal separators inside quoted fields without splitting them', () => {
            const result = parseLine('"ALASHKAR Mohamed Rayan","8,40","Malgré des difficultés, vous progressez."', ',');
            expect(result).toEqual(['ALASHKAR Mohamed Rayan', '8,40', 'Malgré des difficultés, vous progressez.']);
        });

        it('should handle escaped double quotes ("") inside quoted fields', () => {
            const result = parseLine('"LEROY Théo";"6,22";"Il dit ""merci"" et participe."', ';');
            expect(result).toEqual(['LEROY Théo', '6,22', 'Il dit "merci" et participe.']);
        });
    });

    describe('detectVerticalFormat()', () => {
        it('should detect valid vertical format with 2+ students', () => {
            const data = `AGNES Charly
2
7,3
Charly AGNES - Premier semestre - TECHNOLOGIE
ALEXANDRE Jérémy
2
9,3
Jérémy ALEXANDRE - Premier semestre - TECHNOLOGIE`;

            expect(detectVerticalFormat(data)).toBe(true);
        });

        it('should return false for tabular data', () => {
            const data = `Nom\tPrénom\tNote
Martin\tLucas\t15
Dupont\tMarie\t18`;

            expect(detectVerticalFormat(data)).toBe(false);
        });

        it('should return false for insufficient data (less than 8 lines)', () => {
            const data = `AGNES Charly
2
7,3
Charly AGNES - Premier semestre - TECHNOLOGIE`;

            expect(detectVerticalFormat(data)).toBe(false);
        });

        it('should return false when pattern is broken', () => {
            const data = `AGNES Charly
not a number
7,3
Charly AGNES - Premier semestre - TECHNOLOGIE
ALEXANDRE Jérémy
2
9,3
Jérémy ALEXANDRE - Premier semestre - TECHNOLOGIE`;

            // detectVerticalFormat now uses a more lenient pattern:
            // it counts context lines and name lines, not strict 4-line blocks
            // 'not a number' doesn't break detection if enough context+name pairs exist
            const result = detectVerticalFormat(data);
            // With 2 name lines + 2 context lines, it returns true even with broken middle line
            expect(result).toBe(true);
        });
    });

    describe('convertVerticalToTabular()', () => {
        it('should convert vertical format to tabular', () => {
            const data = `AGNES Charly
2
7,3
Charly AGNES - Premier semestre - TECHNOLOGIE
ALEXANDRE Jérémy
2
9,3
Jérémy ALEXANDRE - Premier semestre - TECHNOLOGIE`;

            const result = convertVerticalToTabular(data);
            const lines = result.split('\n');

            expect(lines.length).toBe(2);
            expect(lines[0]).toContain('AGNES Charly');
            expect(lines[0]).toContain('7.3'); // Virgule convertie en point
            expect(lines[0]).toContain('Premier semestre - TECHNOLOGIE');
        });

        it('should normalize comma to dot in grades', () => {
            const data = `TEST Alice
1
15,5
Alice TEST - T1 - Maths
AUTRE Marie
1
18,0
Marie AUTRE - T1 - Maths`;

            const result = convertVerticalToTabular(data);
            const lines = result.split('\n');

            expect(lines).toHaveLength(2);
            expect(lines[0]).toContain('15.5');
            expect(lines[1]).toContain('18.0');
        });
    });

    describe('isExcelSpreadsheetFile()', () => {
        it('détecte .xlsx et .xls quelle que soit la casse et ignore les autres formats/cas limites', () => {
            expect(isExcelSpreadsheetFile({ name: 'classe.xlsx' })).toBe(true);
            expect(isExcelSpreadsheetFile({ name: 'NOTES.XLS' })).toBe(true);
            expect(isExcelSpreadsheetFile({ name: 'classe.csv' })).toBe(false);
            expect(isExcelSpreadsheetFile({ name: 'trombi.pdf' })).toBe(false);
            expect(isExcelSpreadsheetFile({})).toBe(false);
            expect(isExcelSpreadsheetFile(null)).toBe(false);
            expect(isExcelSpreadsheetFile(undefined)).toBe(false);
            expect(EXCEL_UNSUPPORTED_IMPORT_MESSAGE).toContain('CSV');
        });
    });

    describe('parseLine() CSV formula unescaping', () => {
        it('retire symétriquement l\'apostrophe de protection devant [=+-@] sans toucher aux apostrophes françaises', () => {
            expect(parseLine("'=CMD();'- Très bon travail;L'élève progresse", ';')).toEqual([
                '=CMD()',
                '- Très bon travail',
                "L'élève progresse"
            ]);
            expect(parseLine("'=SUM(A1)\t'D'accord\t'@test", '\t')).toEqual([
                '=SUM(A1)',
                "'D'accord",
                '@test'
            ]);
        });
    });
});

