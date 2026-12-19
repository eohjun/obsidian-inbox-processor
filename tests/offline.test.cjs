const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');

function load(entry, obsidian = {}) {
  const { outputFiles } = buildSync({
    entryPoints: [entry], bundle: true, write: false,
    format: 'cjs', external: ['obsidian'],
  });
  const mod = {};
  new Function('module', 'require', outputFiles[0].text)(mod, id => {
    assert.equal(id, 'obsidian');
    return obsidian;
  });
  return mod.exports;
}

test('unrelated vault events do not rerun classification, inbox moves and folders do', async () => {
  const events = {};
  class TFolder {}
  let scans = 0;
  const { InboxProcessorView } = load('src/views/inbox-view.ts', {
    ItemView: class { registerEvent() {} }, Modal: class {}, FuzzySuggestModal: class {},
    SuggestModal: class {}, TFolder, normalizePath: p => p, debounce: fn => Object.assign(fn, { cancel() {} }),
  });
  const view = new InboxProcessorView({}, {
    settings: { inboxFolder: 'Inbox', autoAnalyze: false },
    repository: { getInboxNotes: async () => { scans++; return []; } },
  });
  view.app = { vault: { on: (name, fn) => { events[name] = fn; } } };
  view.render = () => {};
  await view.onOpen();
  await events.create({ path: 'Inbox2/a.md' });
  await events.delete({ path: 'Inbox/image.png' });
  await events.rename({ path: 'Out/b.md' }, 'Out/a.md');
  assert.equal(scans, 1);
  await events.rename({ path: 'Out/a.md' }, 'Inbox/sub/a.md');
  await events.create({ path: 'Inbox/new.md' });
  await events.delete(new TFolder());
  assert.equal(scans, 4);
});

test('classification uses shared defaults and preserves matching saved models', async () => {
  const calls = [];
  const { AIService } = load('src/core/application/services/ai-service.ts', {
    requestUrl: async req => { calls.push(req); return { json: { content: [{ type: 'text', text: 'ok' }] } }; },
  });
  const { AI_PROVIDERS } = load('src/adapters/llm/base-provider.ts');
  assert.deepEqual(Object.keys(AI_PROVIDERS).sort(), ['claude', 'gemini', 'openai']);
  const shared = load('src/core/domain/constants/model-configs.ts');
  for (const [id, config] of Object.entries(AI_PROVIDERS)) {
    assert.equal(config.defaultModel, shared.AI_PROVIDERS[id].defaultModel);
  }
  for (const model of ['', 'gpt-5.5', 'retired', 'claude-sonnet-4-6']) {
    const service = new AIService({ provider: 'claude', model, apiKeys: { claude: 'fixture' } });
    const result = await service.simpleGenerate('hello', 'classify');
    assert.equal(result.content, 'ok');
    const body = JSON.parse(calls.at(-1).body);
    assert.equal(body.system, 'classify');
    assert.equal(body.model, model === 'claude-sonnet-4-6' ? model : shared.AI_PROVIDERS.claude.defaultModel);
  }
});

test('HTTP errors retain their category after a failed request', async () => {
  const { AIService } = load('src/core/application/services/ai-service.ts', {
    requestUrl: async () => { throw new Error('429'); },
  });
  const service = new AIService({ provider: 'openai', apiKeys: { openai: 'fixture' } });
  assert.equal((await service.simpleGenerate('hello')).errorCode, 'RATE_LIMIT');
});
