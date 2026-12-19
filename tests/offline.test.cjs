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

test('classification keeps the Inbox Sonnet tier and respects explicit selections', async () => {
  const calls = [];
  const { AIService } = load('src/core/application/services/ai-service.ts', {
    requestUrl: async req => { calls.push(req); return { json: { content: [{ type: 'text', text: 'ok' }] } }; },
  });
  const { AI_PROVIDERS } = load('src/adapters/llm/base-provider.ts');
  assert.deepEqual(Object.keys(AI_PROVIDERS).sort(), ['claude', 'gemini', 'openai']);
  assert.equal(AI_PROVIDERS.claude.defaultModel, 'claude-sonnet-5-5');
  const { getProviderConfig } = load('src/core/domain/constants/model-configs.ts');
  assert.equal(getProviderConfig('claude').defaultModel, 'claude-sonnet-5-5');
  assert.equal(getProviderConfig('anthropic').defaultModel, 'claude-sonnet-5-5');
  assert.equal(AI_PROVIDERS.openai.defaultModel, 'gpt-6-luna');
  assert.equal(AI_PROVIDERS.gemini.defaultModel, 'gemini-3.5-flash-lite');
  for (const [model, expected] of [
    [undefined, 'claude-sonnet-5-5'],
    ['', 'claude-sonnet-5-5'],
    ['claude-sonnet-4-6', 'claude-sonnet-5-5'],
    ['claude-haiku-4-5', 'claude-haiku-5-5'],
    ['claude-haiku-5-5', 'claude-haiku-5-5'],
    ['claude-opus-5-5', 'claude-opus-5-5'],
    ['custom/id', 'custom/id'],
    ['gpt-5.5', 'gpt-5.5'],
  ]) {
    const service = new AIService({ provider: 'claude', model, apiKeys: { claude: 'fixture' } });
    const result = await service.simpleGenerate('hello', 'classify');
    assert.equal(result.content, 'ok');
    const body = JSON.parse(calls.at(-1).body);
    assert.equal(body.system, 'classify');
    assert.equal(body.model, expected);
  }
});

test('HTTP errors retain their category after a failed request', async () => {
  const { AIService } = load('src/core/application/services/ai-service.ts', {
    requestUrl: async () => { throw new Error('429'); },
  });
  const service = new AIService({ provider: 'openai', apiKeys: { openai: 'fixture' } });
  assert.equal((await service.simpleGenerate('hello')).errorCode, 'RATE_LIMIT');
});

test('persist only mapped selections and reject blocked Gemini classification', async () => {
  const calls = [];
  const { default: Plugin } = load('src/main.ts', {
    Plugin: class {}, ItemView: class {}, Modal: class {}, PluginSettingTab: class {}, FuzzySuggestModal: class {},
    requestUrl: async req => {
      calls.push(req);
      return { json: { models: [], candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'partial' }] } }] } };
    },
  });
  let saved = { ai: { provider: 'gemini', model: 'gemini-2.5-pro', apiKeys: { gemini: 'fixture' } }, other: 42 };
  const plugin = new Plugin();
  let writes = 0;
  plugin.loadData = async () => structuredClone(saved);
  plugin.saveData = async data => { saved = structuredClone(data); writes++; };
  await plugin.loadSettings();
  await plugin.loadSettings();
  assert.equal(writes, 1);
  assert.equal(saved.other, 42);
  assert.equal(saved.ai.model, 'gemini-helium');
  plugin.initializeClassifier();
  assert.ok(await plugin.aiService.testCurrentApiKey());
  const result = await plugin.aiService.simpleGenerate('hello');
  assert.equal(result.success, false);
  assert.equal(result.content, '');
  assert.equal(calls.length, 2);
  for (const req of calls) {
    assert.equal(req.headers['x-goog-api-key'], 'fixture');
    assert.ok(!req.url.includes('fixture'));
  }
});

test('new Inbox settings show Sonnet by default without saving an explicit choice', async () => {
  const menus = {};
  class Setting {
    setName(name) { this.name = name; return this; }
    setDesc() { return this; }
    addText() { return this; }
    addButton() { return this; }
    addDropdown(render) {
      const menu = menus[this.name] = {
        options: new Map(),
        addOption(key, label) { this.options.set(key, label); return this; },
        setValue(value) { this.value = value; return this; },
        onChange(handler) { this.change = handler; return this; },
      };
      render(menu);
      return this;
    }
  }
  const obsidian = {
    Setting, Plugin: class {}, ItemView: class {}, Modal: class {}, PluginSettingTab: class {}, FuzzySuggestModal: class {},
  };
  const { default: Plugin } = load('src/main.ts', obsidian);
  const { InboxProcessorSettingTab } = load('src/views/settings/inbox-processor-setting-tab.ts', obsidian);
  const plugin = new Plugin();
  let saved = null;
  plugin.loadData = async () => structuredClone(saved);
  plugin.saveData = async data => { saved = structuredClone(data); };
  await plugin.loadSettings();
  const tab = new InboxProcessorSettingTab({}, plugin);
  tab.renderAISettings({});
  assert.equal(saved, null);
  assert.equal(menus.Model.value, '');
  assert.equal(menus.Model.options.get(''), 'Default (claude-sonnet-5-5)');
  await menus.Model.change('claude-haiku-5-5');
  await plugin.loadSettings();
  tab.renderAISettings({});
  assert.equal(menus.Model.value, 'claude-haiku-5-5');
  await menus.Model.change('');
  assert.equal(saved.ai.model, '');
  assert.equal(plugin.aiService.getCurrentProvider().config.defaultModel, 'claude-sonnet-5-5');
});
