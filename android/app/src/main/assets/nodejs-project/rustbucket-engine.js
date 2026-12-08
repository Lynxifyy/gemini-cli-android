'use strict';

const DEFAULT_RUSTBUCKET_MODEL = 'gemini-3.5-flash-lite';

function hasText(value) {
  return String(value == null ? '' : value).trim().length > 0;
}

function usesGemini(options = {}) {
  return (
    options.mode === 'rustbucket' &&
    options.useModel !== false &&
    hasText(options.apiKey) &&
    !hasText(options.localModelUrl)
  );
}

function workerFor(options = {}) {
  if (options.mode !== 'rustbucket') return 'chat-worker.js';
  return usesGemini(options) ? 'chat-worker.js' : 'rustbucket-chat-worker.js';
}

function modelFor(options = {}) {
  const model = String(options.model || '');
  if (!usesGemini(options)) return model;
  if (!model || !/^(?:gemini-|gemma-)/i.test(model)) {
    return DEFAULT_RUSTBUCKET_MODEL;
  }
  return model;
}

module.exports = {
  DEFAULT_RUSTBUCKET_MODEL,
  usesGemini,
  workerFor,
  modelFor,
};
