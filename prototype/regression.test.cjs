'use strict';

// 전제: src/frontend의 기존 devDependency jsdom이 설치되어 있어야 합니다.
// 설치·브라우저·OS 모달 없이 로컬 HTML과 app.js의 DOM 이벤트만 검사합니다.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createRequire} = require('node:module');
const {join} = require('node:path');
const frontendRequire = createRequire(join(__dirname, '../src/frontend/package.json'));
const {JSDOM, VirtualConsole} = frontendRequire('jsdom');
const html = readFileSync(join(__dirname, 'index.html'), 'utf8');
const script = readFileSync(join(__dirname, 'app.js'), 'utf8');

function app(t, hash = 'dashboard') {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => { errors.push(error); });
  const dom = new JSDOM(html, {
    url: `http://127.0.0.1/#${hash}`,
    runScripts: 'outside-only',
    virtualConsole,
  });
  const {window} = dom;
  t.after(() => { window.close(); });
  // jsdom이 구현하지 않은 시각적 창 동작만 대체합니다.
  window.scrollTo = () => {};
  window.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  window.HTMLDialogElement.prototype.close = function() { this.open = false; };
  window.eval(script);
  const find = selector => {
    const element = window.document.querySelector(selector);
    assert.ok(element, `실제 DOM 요소가 필요합니다: ${selector}`);
    return element;
  };
  const click = action => { find(`[data-action="${action}"]`).click(); };
  const input = (selector, value, change = true) => {
    const element = find(selector);
    element.value = value;
    element.dispatchEvent(new window.Event('input', {bubbles: true}));
    if (change) element.dispatchEvent(new window.Event('change', {bubbles: true}));
  };
  const route = page => {
    window.history.replaceState(null, '', `#${page}`);
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  };
  return {window, find, click, input, route, errors};
}

test('자유 문자열 __unset은 미리보기·검토·저장 후에도 문자 그대로 유지한다', t => {
  const ui = app(t, 'settings');
  ui.input('[data-setting="model"]', '__unset');
  assert.match(ui.find('#toml-preview').textContent, /^model = "__unset"$/m);
  ui.click('nav:review');
  assert.match(ui.find('#main pre').textContent, /\+ model = "__unset"/);
  ui.click('commit');
  assert.equal(ui.find('[data-action="commit"]').disabled, true);
  ui.click('nav:settings');
  assert.equal(ui.find('[data-setting="model"]').value, '__unset');
  assert.equal(ui.find('#dirty').hidden, true);
  assert.deepEqual(ui.errors, []);
});

test('select의 __unset 선택은 기존 키를 제거하며 저장 후에도 미설정이다', t => {
  const ui = app(t, 'settings');
  ui.input('[data-setting="model_reasoning_effort"]', '__unset');
  assert.doesNotMatch(ui.find('#toml-preview').textContent, /model_reasoning_effort\s*=/);
  ui.click('nav:review');
  const row = [...ui.window.document.querySelectorAll('#main tr')].find(row => row.textContent.includes('model_reasoning_effort'));
  assert.ok(row);
  assert.match(row.textContent, /삭제/);
  ui.click('commit');
  ui.click('nav:settings');
  assert.equal(ui.find('[data-setting="model_reasoning_effort"]').value, '__unset');
  assert.deepEqual(ui.errors, []);
});

test('HTTP 인증 환경변수 이름을 이스케이프하여 미리보기·검토에 포함하고 저장한다', t => {
  const ui = app(t, 'mcp');
  ui.click('server:2');
  const value = 'MCP_"TOKEN\\LINE_이름';
  const expected = `bearer_token_env_var = ${JSON.stringify(value)}`;
  ui.input('[data-server="bearer_token_env_var"]', value, false);
  assert.ok(ui.find('#main pre').textContent.includes(expected));
  ui.click('nav:review');
  assert.ok(ui.find('#main pre').textContent.includes(expected));
  ui.click('commit');
  ui.click('nav:mcp');
  assert.equal(ui.find('[data-server="bearer_token_env_var"]').value, value);
  assert.deepEqual(ui.errors, []);
});

test('STDIO 명령·인수 입력 직후 포커스를 유지하며 현재 미리보기를 갱신한다', t => {
  const ui = app(t, 'mcp');
  const command = ui.find('[data-server="command"]');
  command.focus();
  ui.input('[data-server="command"]', 'updated-command', false);
  assert.match(ui.find('#main pre').textContent, /command = "updated-command"/);
  assert.equal(ui.window.document.activeElement, command);
  const argument = ui.find('[data-arg="0"]');
  argument.focus();
  ui.input('[data-arg="0"]', 'updated-argument', false);
  assert.match(ui.find('#main pre').textContent, /args = \["updated-argument",/);
  assert.equal(ui.window.document.activeElement, argument);
  assert.deepEqual(ui.errors, []);
});

test('HTTP 인증 환경변수의 빈 값은 선택적으로 생략한다', t => {
  const ui = app(t, 'mcp');
  ui.click('server:2');
  ui.input('[data-server="bearer_token_env_var"]', '');
  assert.doesNotMatch(ui.find('#main pre').textContent, /bearer_token_env_var/);
  ui.click('nav:review');
  assert.doesNotMatch(ui.find('#main pre').textContent, /bearer_token_env_var/);
  assert.deepEqual(ui.errors, []);
});

test('HTTP에서 STDIO 전환하면 인증 환경변수와 URL을 직렬화하지 않는다', t => {
  const ui = app(t, 'mcp');
  ui.click('server:2');
  ui.input('[data-server="bearer_token_env_var"]', 'MCP_TOKEN');
  ui.input('[data-server="transport"]', 'stdio');
  ui.click('confirm-transport');
  ui.input('[data-server="command"]', 'demo-command');
  assert.match(ui.find('#main pre').textContent, /command = "demo-command"/);
  assert.doesNotMatch(ui.find('#main pre').textContent, /bearer_token_env_var|url =/);
  ui.click('nav:review');
  assert.doesNotMatch(ui.find('#main pre').textContent, /bearer_token_env_var|url =/);
  assert.deepEqual(ui.errors, []);
});

for (const hash of ['unknown-route', 'constructor', '__proto__', 'toString']) {
  test(`초기 hash ${hash}는 오류 없이 dashboard로 대체한다`, t => {
    const ui = app(t, hash);
    assert.equal(ui.window.location.hash, '#dashboard');
    assert.equal(ui.find('#breadcrumb').textContent, '대시보드');
    assert.match(ui.find('#main').textContent, /인터랙티브 프로토타입/);
    assert.deepEqual(ui.errors, []);
  });
  test(`hashchange ${hash}는 기존 화면을 비우지 않고 dashboard로 대체한다`, t => {
    const ui = app(t, 'settings');
    ui.route(hash);
    assert.equal(ui.window.location.hash, '#dashboard');
    assert.equal(ui.find('#breadcrumb').textContent, '대시보드');
    assert.match(ui.find('#main').textContent, /인터랙티브 프로토타입/);
    assert.deepEqual(ui.errors, []);
  });
}

test('정상 8개 hash route가 각 본문을 렌더링한다', t => {
  const ui = app(t);
  const routes = {
    dashboard: '대시보드', settings: '설정 관리', mcp: 'MCP 서버 관리',
    skills: '스킬 탐색기', compare: '설정 비교', review: '변경 검토',
    backup: '백업 및 복원', app: '앱 설정',
  };
  for (const [page, title] of Object.entries(routes)) {
    ui.route(page);
    assert.equal(ui.window.location.hash, `#${page}`);
    assert.equal(ui.find('#main h1').textContent, title);
    assert.equal(ui.find('#breadcrumb').textContent, title);
  }
  assert.deepEqual(ui.errors, []);
});

test('설정 편집 → 검토 → 메모리 저장 → 백업 복원의 정상 흐름을 유지한다', t => {
  const ui = app(t, 'settings');
  ui.input('[data-setting="model"]', 'edited-model');
  assert.equal(ui.find('#dirty').hidden, false);
  ui.click('nav:review');
  assert.match(ui.find('#main pre').textContent, /\+ model = "edited-model"/);
  ui.click('commit');
  assert.equal(ui.find('#dirty').hidden, true);
  ui.click('nav:backup');
  ui.click('restore:0');
  assert.equal(ui.find('#modal').open, true);
  assert.match(ui.find('#modal-body').textContent, /edited-model → demo-model/);
  ui.click('confirm-restore:0');
  assert.equal(ui.find('#modal').open, false);
  ui.click('nav:settings');
  assert.equal(ui.find('[data-setting="model"]').value, 'demo-model');
  assert.equal(ui.find('#dirty').hidden, true);
  assert.deepEqual(ui.errors, []);
});
