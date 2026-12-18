/**
 * @fileoverview Tests unitaires pour la configuration et helpers des modèles IA.
 * @module config/models.test
 */

import { describe, it, expect } from 'vitest';
import {
    getProviderForModel,
    buildFallbackQueue,
    FALLBACK_CONFIG,
    PROVIDER_DEFAULT_MODELS,
    MODEL_SHORT_NAMES,
    MODEL_SELECTOR_CONFIG,
    getApiModelName
} from './models.js';

describe('models.js configuration & helpers', () => {
    describe('getProviderForModel()', () => {
        it('should correctly identify mistral direct models', () => {
            expect(getProviderForModel('mistral-direct-small-latest')).toBe('mistral');
            expect(getProviderForModel('mistral-direct-large-latest')).toBe('mistral');
        });

        it('should correctly identify google gemini models', () => {
            expect(getProviderForModel('gemini-3.8-flash')).toBe('google');
            expect(getProviderForModel('gemini-helium')).toBe('google');
            expect(getProviderForModel('gemini-4-argon')).toBe('google');
            expect(getProviderForModel('gemini-3.5-flash-lite')).toBe('google');
        });

        it('should correctly identify groq models', () => {
            expect(getProviderForModel('groq-gpt-oss-120b')).toBe('groq');
            expect(getProviderForModel('groq-gpt-oss-20b')).toBe('groq');
            expect(getProviderForModel('groq-llama-3.3-70b')).toBe('groq');
            expect(getProviderForModel('groq-gemma-2-9b')).toBe('groq');
            expect(getProviderForModel('groq-llama-3.1-8b')).toBe('groq');
        });

        it('should correctly identify openai models', () => {
            expect(getProviderForModel('openai-gpt-6-luna')).toBe('openai');
            expect(getProviderForModel('openai-gpt-6.1-terra')).toBe('openai');
            expect(getProviderForModel('openai-gpt-6.1-sol')).toBe('openai');
            expect(getProviderForModel('openai-o3-mini')).toBe('openai');
        });

        it('should correctly identify anthropic models', () => {
            expect(getProviderForModel('anthropic-claude-sonnet-5-5')).toBe('anthropic');
            expect(getProviderForModel('anthropic-claude-haiku-5-5')).toBe('anthropic');
            expect(getProviderForModel('anthropic-claude-opus-5-5')).toBe('anthropic');
            expect(getProviderForModel('anthropic-claude-3-7-sonnet-latest')).toBe('anthropic');
        });

        it('should correctly identify ollama local models', () => {
            expect(getProviderForModel('ollama-qwen2.5:7b')).toBe('ollama');
            expect(getProviderForModel('ollama-mistral:7b')).toBe('ollama');
        });

        it('should route -free and openrouter-hosted models to openrouter', () => {
            expect(getProviderForModel('llama-3.3-70b-free')).toBe('openrouter');
            expect(getProviderForModel('claude-sonnet-5.5')).toBe('openrouter');
            expect(getProviderForModel('deepseek-v4-flash')).toBe('openrouter');
            expect(getProviderForModel('openrouter')).toBe('openrouter');
            expect(getProviderForModel('deepseek-r1')).toBe('openrouter');
            expect(getProviderForModel('ministral-3b')).toBe('openrouter');
            expect(getProviderForModel('mistral-small')).toBe('openrouter');
        });

        it('should default to openrouter when model is undefined or null', () => {
            expect(getProviderForModel(null)).toBe('openrouter');
            expect(getProviderForModel(undefined)).toBe('openrouter');
        });
    });

    describe('FALLBACK_CONFIG derived from MODEL_SELECTOR_CONFIG', () => {
        it('should contain only models that exist in MODEL_SELECTOR_CONFIG', () => {
            const allSelectorModelIds = MODEL_SELECTOR_CONFIG.flatMap(g => g.models.map(m => m.id));

            Object.entries(FALLBACK_CONFIG).forEach(([provider, models]) => {
                if (provider === 'providerOrder') return;
                models.forEach(modelId => {
                    expect(allSelectorModelIds).toContain(modelId);
                });
            });
        });

        it('should NOT contain deprecated or unlisted models in google', () => {
            expect(FALLBACK_CONFIG.google).not.toContain('gemini-4-hydrogen');
            expect(FALLBACK_CONFIG.google).not.toContain('gemini-3.6-flash');
            expect(FALLBACK_CONFIG.google).not.toContain('gemini-4-argon');
            expect(FALLBACK_CONFIG.google).not.toContain('gemini-3.5-flash');
            expect(FALLBACK_CONFIG.google).not.toContain('gemini-3.7-flash');
            expect(FALLBACK_CONFIG.google).not.toContain('gemini-2.5-flash');
            expect(FALLBACK_CONFIG.google).not.toContain('gemini-2.5-pro');
            expect(FALLBACK_CONFIG.google).not.toContain('gemini-3.1-pro-preview');
            expect(FALLBACK_CONFIG.google).toEqual([
                'gemini-helium',
                'gemini-3.8-flash',
                'gemini-3.5-flash-lite'
            ]);
        });

        it('should correctly configure groq fallback models', () => {
            expect(FALLBACK_CONFIG.groq).toEqual([
                'groq-gpt-oss-120b',
                'groq-gpt-oss-20b'
            ]);
        });

        it('should prioritize generous free providers in providerOrder (with sovereign Albert first)', () => {
            expect(FALLBACK_CONFIG.providerOrder[0]).toBe('albert');
            expect(FALLBACK_CONFIG.providerOrder[1]).toBe('google');
            expect(FALLBACK_CONFIG.providerOrder[2]).toBe('groq');
            expect(FALLBACK_CONFIG.providerOrder[3]).toBe('openrouter');
            expect(FALLBACK_CONFIG.providerOrder[4]).toBe('mistral');
        });

        it('should order openrouter fallback models by cost/quality priority', () => {
            expect(FALLBACK_CONFIG.openrouter[0]).toBe('llama-3.3-70b-free');
            expect(FALLBACK_CONFIG.openrouter.indexOf('deepseek-v4-flash'))
                .toBeLessThan(FALLBACK_CONFIG.openrouter.indexOf('mistral-small'));
            expect(FALLBACK_CONFIG.openrouter.indexOf('mistral-small'))
                .toBeLessThan(FALLBACK_CONFIG.openrouter.indexOf('claude-haiku-5.5'));
            expect(FALLBACK_CONFIG.openrouter.indexOf('claude-haiku-5.5'))
                .toBeLessThan(FALLBACK_CONFIG.openrouter.indexOf('claude-sonnet-5.5'));
        });

        it('should exclude expensive frontier models (excludeFromFallback) from FALLBACK_CONFIG', () => {
            expect(FALLBACK_CONFIG.openrouter).not.toContain('claude-opus-5.5');
            expect(FALLBACK_CONFIG.anthropic).not.toContain('anthropic-claude-opus-5-5');
            expect(FALLBACK_CONFIG.openai).not.toContain('openai-gpt-6.1-sol');
        });
    });

    describe('PROVIDER_DEFAULT_MODELS', () => {
        it('should map each provider to its primary recommended model', () => {
            expect(PROVIDER_DEFAULT_MODELS.google).toBe('gemini-helium');
            expect(PROVIDER_DEFAULT_MODELS.albert).toBe('albert-openweight-medium');
            expect(PROVIDER_DEFAULT_MODELS.groq).toBe('groq-gpt-oss-120b');
            expect(PROVIDER_DEFAULT_MODELS.mistral).toBe('mistral-direct-small-latest');
            expect(PROVIDER_DEFAULT_MODELS.openrouter).toBe('llama-3.3-70b-free');
            expect(PROVIDER_DEFAULT_MODELS.openai).toBe('openai-gpt-6-luna');
            expect(PROVIDER_DEFAULT_MODELS.anthropic).toBe('anthropic-claude-sonnet-5-5');
            expect(PROVIDER_DEFAULT_MODELS.ollama).toBe('ollama-qwen2.5:7b');
        });
    });

    describe('buildFallbackQueue()', () => {
        it('should place current active model first', () => {
            const queue = buildFallbackQueue('gemini-helium');
            expect(queue[0]).toBe('gemini-helium');
        });

        it('should prioritize other models from the same provider before switching providers', () => {
            const queue = buildFallbackQueue('gemini-helium');
            expect(queue[1]).toBe('gemini-3.8-flash');
            expect(queue[2]).toBe('gemini-3.5-flash-lite');
            // Next provider should be albert (since albert is next in providerOrder after google)
            expect(queue[3]).toBe('albert-openweight-medium');
        });

        it('should contain no duplicates', () => {
            const queue = buildFallbackQueue('mistral-direct-small-latest');
            const uniqueQueue = [...new Set(queue)];
            expect(queue.length).toBe(uniqueQueue.length);
        });

        it('should handle undefined model gracefully', () => {
            const queue = buildFallbackQueue(undefined);
            expect(Array.isArray(queue)).toBe(true);
            expect(queue.length).toBeGreaterThan(0);
        });

        it('should keep an excluded frontier model first when manually selected without duplicating it', () => {
            const queue = buildFallbackQueue('claude-opus-5.5');
            expect(queue[0]).toBe('claude-opus-5.5');
            expect(queue.filter(id => id === 'claude-opus-5.5')).toHaveLength(1);
            expect(queue).not.toContain('openai-gpt-6.1-sol');
            expect(queue).not.toContain('anthropic-claude-opus-5-5');
        });
    });

    describe('MODEL_SHORT_NAMES display clarity', () => {
        it('should distinguish OpenRouter models from direct API models to avoid duplicates', () => {
            expect(MODEL_SHORT_NAMES['mistral-direct-small-latest']).toBe('Mistral Small');
            expect(MODEL_SHORT_NAMES['mistral-small']).toBe('Mistral Small (OR)');
            expect(MODEL_SHORT_NAMES['mistral-direct-large-latest']).toBe('Mistral Large');
            expect(MODEL_SHORT_NAMES['mistral-large']).toBe('Mistral Large (OR)');
            expect(MODEL_SHORT_NAMES['anthropic-claude-sonnet-5-5']).toBe('Claude Sonnet 5.5');
            expect(MODEL_SHORT_NAMES['claude-sonnet-5.5']).toBe('Claude Sonnet 5.5 (OR)');
        });
    });

    describe('getApiModelName()', () => {
        it('should map Albert API models to their API identifiers', () => {
            expect(getApiModelName('albert-openweight-medium')).toBe('openweight-medium');
            expect(getApiModelName('albert-gemma-4-31b')).toBe('gemma-4-31b-it');
            expect(getApiModelName('albert-openweight-small')).toBe('openweight-small');
            expect(getApiModelName('albert-openweight-large')).toBe('openweight-large');
        });

        it('should map Groq models to their technical API model names', () => {
            expect(getApiModelName('groq-gpt-oss-120b')).toBe('openai/gpt-oss-120b');
            expect(getApiModelName('groq-gpt-oss-20b')).toBe('openai/gpt-oss-20b');
            expect(getApiModelName('groq-llama-3.3-70b')).toBe('openai/gpt-oss-120b');
            expect(getApiModelName('groq-gemma-2-9b')).toBe('openai/gpt-oss-20b');
            expect(getApiModelName('groq-llama-3.1-8b')).toBe('openai/gpt-oss-20b');
        });

        it('should map OpenRouter models to their technical API model names', () => {
            expect(getApiModelName('openrouter')).toBe('deepseek/deepseek-chat');
            expect(getApiModelName('deepseek-v4-flash')).toBe('deepseek/deepseek-v4-flash-latest');
            expect(getApiModelName('deepseek-r1')).toBe('deepseek/deepseek-r1');
            expect(getApiModelName('claude-sonnet-5.5')).toBe('anthropic/claude-sonnet-5.5');
            expect(getApiModelName('amazon-nova-v1-lite')).toBe('amazon/nova-lite-v1');
            expect(getApiModelName('mistral-small')).toBe('mistralai/mistral-small-3.2-24b-instruct');
            expect(getApiModelName('mistral-large')).toBe('mistralai/mistral-large-4-0');
            expect(getApiModelName('llama-3.3-70b-free')).toBe('meta-llama/llama-3.3-70b-instruct:free');
            expect(getApiModelName('ministral-3b')).toBe('mistralai/ministral-3b-2512');
        });

        it('should strip prefixes for direct providers', () => {
            expect(getApiModelName('openai-gpt-6-luna')).toBe('gpt-6-luna');
            expect(getApiModelName('openai-gpt-6.1-terra')).toBe('gpt-6.1-terra');
            expect(getApiModelName('mistral-direct-small-latest')).toBe('mistral-small-latest');
            expect(getApiModelName('anthropic-claude-sonnet-5-5')).toBe('claude-sonnet-5-5');
            expect(getApiModelName('ollama-qwen2.5:7b')).toBe('qwen2.5:7b');
        });

        it('should preserve model name if already in target format', () => {
            expect(getApiModelName('gemini-3.8-flash')).toBe('gemini-3.8-flash');
            expect(getApiModelName('gemini-helium')).toBe('gemini-helium');
            expect(getApiModelName('gemini-3.5-flash-lite')).toBe('gemini-3.5-flash-lite');
        });

        it('should return default model if model is null or undefined', () => {
            expect(getApiModelName(null)).toBe('deepseek/deepseek-chat');
            expect(getApiModelName(undefined)).toBe('deepseek/deepseek-chat');
        });
    });
});

