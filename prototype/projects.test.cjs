'use strict';

// 전제: src/frontend의 기존 jsdom devDependency. OS/브라우저/네트워크 없이 DOM 이벤트만 검사.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createRequire} = require('node:module');
const {join} = require('node:path');
const {JSDOM, VirtualConsole} = createRequire(join(__dirname, '../src/frontend/package.json'))('jsdom');

function app(t) {
  const errors = [];
  const console = new VirtualConsole();
  console.on('jsdomError', error => { errors.push(error); });
  const dom = new JSDOM(readFileSync(join(__dirname, 'index.html'), 'utf8'), {
    url: 'http://127.0.0.1/#dashboard', runScripts: 'outside-only', virtualConsole: console,
  });
  const w = dom.window;
  const style = w.document.createElement('style');
  style.textContent = readFileSync(join(__dirname, 'styles.css'), 'utf8');
  w.document.head.append(style);
  t.after(() => { w.close(); });
  w.scrollTo = () => {};
  w.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  w.HTMLDialogElement.prototype.close = function() { this.open = false; };
  w.eval(readFileSync(join(__dirname, 'app.js'), 'utf8'));
  const find = selector => { const el = w.document.querySelector(selector); assert.ok(el, selector); return el; };
  const click = action => { find(`[data-action="${action}"]`).click(); };
  const input = (selector, value) => {
    const el = find(selector); el.value = value;
    el.dispatchEvent(new w.Event('input', {bubbles: true}));
    el.dispatchEvent(new w.Event('change', {bubbles: true}));
  };
  const cancel = () => { find('#modal').close(); };
  const select = id => { input('#scope', id); };
  function register(name, path) {
    click('add-project'); input('#project-name', name); input('#project-root', path); click('confirm-add-project');
  }
  const idFor = name => [...find('#scope').options].find(option => option.textContent.includes(name))?.value;
  const clean = () => { assert.deepEqual(errors, []); };
  return {w, find, click, input, cancel, select, register, idFor, clean};
}

test('dashboard 전역 카드와 서로 다른 등록 프로젝트 및 설정 유무를 표시한다', t => {
  const ui = app(t);
  assert.ok(ui.find('[data-target-card="global"]'));
  assert.ok(ui.w.document.querySelectorAll('[data-project-row]').length >= 2);
  assert.ok(ui.find('[data-action="create-target:project-empty"]'));
  assert.match(ui.find('#main').textContent, /실제.*(?:폴더|파일).*않/);
  ui.clean();
});

test('등록 프로젝트의 세 동작 버튼은 간격이 있는 줄바꿈 액션 그룹이다', t => {
  const ui = app(t);
  const group = ui.find('.target-overview .project-card-actions');
  assert.deepEqual([...group.querySelectorAll('button')].map(button => button.textContent.trim()), ['프로젝트 등록', '설정 관리', '설정 비교']);
  const style = ui.w.getComputedStyle(group);
  assert.equal(style.display, 'flex');
  assert.equal(style.gap, '10px');
  assert.equal(style.flexWrap, 'wrap');
  ui.clean();
});

test('프로젝트 여러 개 등록 후 대상 이름·입력 경로·toolbar·status 동기화', t => {
  const ui = app(t);
  ui.register('Alpha', 'D:/demo/alpha'); ui.register('Beta', '/home/demo/beta');
  const alpha = ui.idFor('Alpha'); const beta = ui.idFor('Beta');
  assert.ok(alpha && beta && alpha !== beta);
  ui.click(`open:${alpha}`);
  assert.match(ui.find('.toolbar').textContent, /Alpha/);
  assert.match(ui.find('.toolbar').textContent, /D:\/demo\/alpha\/\.codex\/config.toml/);
  assert.equal(ui.find('#current-path').textContent, 'D:/demo/alpha/.codex/config.toml');
  ui.select(beta);
  assert.equal(ui.find('#scope').value, beta);
  assert.equal(ui.find('#current-path').textContent, '/home/demo/beta/.codex/config.toml');
  ui.clean();
});

test('등록 이름·경로 escaping, 빈 값·상대경로·중복 경로 거부와 취소', t => {
  const ui = app(t);
  ui.click('add-project'); ui.click('confirm-add-project');
  assert.match(ui.find('#target-error').textContent, /입력/);
  ui.input('#project-name', 'Bad'); ui.input('#project-root', 'relative/path'); ui.click('confirm-add-project');
  assert.match(ui.find('#target-error').textContent, /절대/);
  ui.cancel();
  const name = '<img src=x onerror=alert(1)> "팀"';
  const path = 'D:/demo/<team>&"name"';
  ui.register(name, path);
  assert.ok(ui.idFor(name));
  assert.equal(ui.w.document.querySelector('#main img'), null);
  const count = ui.find('#scope').options.length;
  ui.register('Duplicate', path + '/');
  assert.match(ui.find('#target-error').textContent, /이미/);
  ui.cancel();
  assert.equal(ui.find('#scope').options.length, count);
  ui.click(`open:${ui.idFor(name)}`);
  assert.equal(ui.find('#current-path').textContent, path + '/.codex/config.toml');
  assert.equal(ui.w.document.querySelector('#main img'), null);
  ui.clean();
});

test('설정 없는 대상 생성은 취소하면 그대로이며 확인한 뒤에만 편집한다', t => {
  const ui = app(t);
  ui.click('create-target:project-empty');
  assert.match(ui.find('#modal-body').textContent, /메모리/);
  ui.cancel();
  assert.equal(ui.find('#scope').value, 'global');
  ui.click('create-target:project-empty'); ui.click('confirm-create:project-empty');
  assert.equal(ui.find('#scope').value, 'project-empty');
  assert.ok(ui.find('[data-setting="model"]'));
  assert.equal(ui.find('#current-path').textContent, 'D:/demo/empty-project/.codex/config.toml');
  ui.clean();
});

test('미저장 대상 변경 취소·버리고 이동·검토 저장후 이동 및 검증 실패 차단', t => {
  const ui = app(t);
  ui.click('open:global'); ui.input('[data-setting="model"]', 'dirty');
  ui.select('project');
  assert.equal(ui.find('#scope').value, 'global'); ui.cancel();
  assert.equal(ui.find('[data-setting="model"]').value, 'dirty');
  ui.select('project'); ui.click('discard-scope:project');
  assert.equal(ui.find('#scope').value, 'project');
  ui.input('[data-setting="model"]', 'saved-project');
  ui.select('global'); ui.click('review-scope'); ui.click('commit');
  assert.equal(ui.find('#scope').value, 'global');
  assert.equal(ui.find('[data-setting="model"]').value, 'demo-model');
  ui.select('project'); assert.equal(ui.find('[data-setting="model"]').value, 'saved-project');
  ui.input('[data-setting="model"]', ' '); ui.select('global'); ui.click('review-scope');
  assert.equal(ui.find('#scope').value, 'project');
  assert.equal(ui.find('[data-action="commit"]').disabled, true);
  ui.clean();
});

test('대상 변경 모달과 임의 absolute 파일 선택도 dirty guard 및 중복 상태 방지', t => {
  const ui = app(t);
  ui.click('open:global'); ui.click('change-target');
  ui.input('#target-choice', 'project'); ui.click('confirm-target');
  assert.equal(ui.find('#scope').value, 'project');
  ui.input('[data-setting="model"]', 'keep-project');
  ui.click('choose-file'); ui.input('#config-path', '/tmp/custom/config.toml'); ui.click('confirm-file');
  assert.equal(ui.find('#scope').value, 'project'); ui.cancel();
  assert.equal(ui.find('[data-setting="model"]').value, 'keep-project');
  ui.click('choose-file'); ui.input('#config-path', '/tmp/custom/config.toml'); ui.click('confirm-file');
  const before = ui.find('#scope').options.length;
  const next = ui.find('[data-action^="discard-scope:"]').dataset.action;
  ui.click(next);
  assert.equal(ui.find('#current-path').textContent, '/tmp/custom/config.toml');
  ui.click('choose-file'); ui.input('#config-path', '/tmp/custom/config.toml'); ui.click('confirm-file');
  assert.equal(ui.find('#scope').options.length, before);
  ui.clean();
});

test('일반 설정·MCP·백업은 대상별 격리하고 복원은 현재 대상에만 적용한다', t => {
  const ui = app(t);
  ui.click('open:project'); ui.input('[data-setting="model"]', 'project-value');
  ui.click('nav:mcp'); ui.click('add-server'); ui.input('#new-server', 'project-only'); ui.click('confirm-add-server');
  ui.input('[data-server="command"]', 'project-command'); ui.click('nav:review'); ui.click('commit');
  ui.select('global');
  assert.equal(ui.find('[data-setting="model"]').value, 'demo-model');
  ui.click('nav:mcp'); assert.doesNotMatch(ui.find('#main').textContent, /project-only/);
  ui.click('nav:backup'); assert.equal(ui.w.document.querySelector('[data-action="restore:0"]'), null);
  ui.select('project'); ui.click('nav:mcp');
  assert.match(ui.find('#main').textContent, /project-only/);
  ui.click('nav:backup'); ui.click('restore:0'); ui.click('confirm-restore:0');
  ui.click('nav:settings'); assert.equal(ui.find('[data-setting="model"]').value, 'demo-model');
  ui.click('nav:mcp'); assert.doesNotMatch(ui.find('#main').textContent, /project-only/);
  ui.select('global'); ui.click('nav:mcp'); assert.match(ui.find('#main').textContent, /developer-docs/);
  ui.clean();
});

test('다른 대상 제거는 현재 dirty 보존, 현재 대상 제거는 guard·취소 후 보존한다', t => {
  const ui = app(t);
  ui.click('open:global'); ui.input('[data-setting="model"]', 'global-dirty'); ui.click('nav:dashboard');
  ui.click('remove-target:project-empty'); ui.click('confirm-remove:project-empty');
  assert.equal(ui.find('#scope').value, 'global'); ui.click('nav:settings');
  assert.equal(ui.find('[data-setting="model"]').value, 'global-dirty');
  ui.select('project'); ui.click('discard-scope:project');
  ui.input('[data-setting="model"]', 'project-dirty'); ui.click('nav:dashboard');
  ui.click('remove-target:project'); ui.click('confirm-remove:project'); ui.cancel();
  assert.equal(ui.find('#scope').value, 'project'); ui.click('nav:settings');
  assert.equal(ui.find('[data-setting="model"]').value, 'project-dirty');
  ui.clean();
});

test('프로젝트 제거 후 같은 경로 재등록은 보존된 원본·백업을 다시 사용한다', t => {
  const ui = app(t);
  ui.click('open:project'); ui.input('[data-setting="model"]', 'saved'); ui.click('nav:review'); ui.click('commit');
  ui.click('nav:dashboard'); ui.click('remove-target:project'); ui.click('confirm-remove:project');
  assert.equal(ui.find('#scope').value, 'global');
  ui.register('Restored registration', 'D:/demo/my-project');
  assert.equal(ui.idFor('Restored registration'), 'project');
  ui.click('open:project'); assert.equal(ui.find('[data-setting="model"]').value, 'saved');
  ui.click('nav:backup'); assert.ok(ui.find('[data-action="restore:0"]'));
  ui.clean();
});

test('Compare는 global과 선택 프로젝트를 비교하고 전역 선택 중 비교 대상을 바꿀 수 있다', t => {
  const ui = app(t);
  ui.click('open:project'); ui.input('[data-setting="model"]', 'compared'); ui.click('nav:review'); ui.click('commit');
  ui.select('global'); ui.click('nav:compare');
  ui.input('#compare-target', 'project'); assert.match(ui.find('#main').textContent, /compared/);
  ui.input('#compare-target', 'project-two'); assert.doesNotMatch(ui.find('#main').textContent, /compared/);
  ui.click('open:project-two'); assert.equal(ui.find('#scope').value, 'project-two');
  ui.clean();
});

test('취소한 전환과 검토에서 돌아간 목적지는 후속 수동 저장에 따라오지 않는다', t => {
  const ui = app(t);
  ui.click('open:global'); ui.input('[data-setting="model"]', 'stay-global');
  ui.select('project'); ui.cancel();
  ui.click('nav:review'); ui.click('commit');
  assert.equal(ui.find('#scope').value, 'global');
  ui.click('nav:settings'); ui.input('[data-setting="model"]', 'still-global');
  ui.select('project-two'); ui.click('review-scope'); ui.click('nav:settings');
  ui.click('nav:review'); ui.click('commit');
  assert.equal(ui.find('#scope').value, 'global');
  ui.click('nav:settings'); assert.equal(ui.find('[data-setting="model"]').value, 'still-global');
  ui.clean();
});

test('검토 이동 대기 중 다른 모달을 열어 취소하면 후속 저장은 현재 대상만 저장한다', t => {
  const ui = app(t);
  ui.click('open:global'); ui.input('[data-setting="model"]', 'no-stale-modal');
  ui.select('project'); ui.click('review-scope');
  ui.click('choose-file'); ui.cancel(); ui.click('commit');
  assert.equal(ui.find('#scope').value, 'global');
  ui.clean();
});

test('모든 프로젝트 등록 해제 후 전역 편집과 빈 Compare는 정상이다', t => {
  const ui = app(t);
  for (const id of ['project', 'project-two', 'project-empty']) {
    ui.click(`remove-target:${id}`); ui.click(`confirm-remove:${id}`);
  }
  assert.equal(ui.find('#scope').options.length, 1);
  assert.equal(ui.w.document.querySelectorAll('[data-project-row]').length, 0);
  ui.click('nav:compare');
  assert.equal(ui.find('#compare-target').disabled, true);
  assert.match(ui.find('#main').textContent, /등록된 프로젝트가 없습니다/);
  ui.select('global'); assert.ok(ui.find('[data-setting="model"]'));
  ui.clean();
});

test('이름과 경로의 HTML은 dashboard·편집·비교·백업·복원 모달에서 실행되지 않는다', t => {
  const ui = app(t);
  const name = '<img src=x onerror=alert(1)>';
  const path = '/demo/<img src=x onerror=alert(1)>/p';
  ui.register(name, path); const id = ui.idFor(name);
  const inert = () => assert.equal(ui.w.document.querySelector('img'), null);
  inert(); ui.click(`open:${id}`); inert();
  assert.equal(ui.find('#current-path').textContent, path + '/.codex/config.toml');
  ui.input('[data-setting="model"]', 'saved-html-path');
  ui.click('nav:review'); inert(); ui.click('commit');
  ui.click('nav:backup'); inert(); ui.click('restore:0'); inert();
  assert.ok(ui.find('#modal-body').textContent.includes(path)); ui.cancel();
  ui.click('nav:compare'); ui.input('#compare-target', id); inert();
  assert.ok(ui.find('#main').textContent.includes(path));
  ui.clean();
});

test('없는 설정 생성 후에는 빈 TOML과 미설정 폼을 유지한다', t => {
  const ui = app(t);
  ui.click('create-target:project-empty'); ui.click('confirm-create:project-empty');
  assert.equal(ui.find('[data-setting="model"]').value, '');
  assert.equal(ui.find('[data-setting="model_reasoning_effort"]').value, '__unset');
  assert.equal(ui.find('#toml-preview').textContent.trim(), '');
  assert.equal(ui.find('#dirty').hidden, true);
  ui.clean();
});

test('프로젝트를 열면 해당 비교 대상을 선택하고 전역을 열어도 선택을 유지한다', t => {
  const ui = app(t);
  ui.click('open:project-two'); ui.click('nav:compare');
  assert.equal(ui.find('#compare-target').value, 'project-two');
  ui.select('global'); ui.click('nav:compare');
  assert.equal(ui.find('#compare-target').value, 'project-two');
  ui.input('#compare-target', 'project');
  assert.equal(ui.find('#scope').value, 'global');
  ui.click('open:project'); ui.click('nav:compare');
  ui.input('#compare-target', 'project-two');
  ui.select('project'); ui.click('nav:compare');
  assert.equal(ui.find('#compare-target').value, 'project');
  ui.clean();
});

test('임의 파일은 File 대상으로 표시하고 프로젝트 목록과 비교 후보에 섞지 않는다', t => {
  const ui = app(t);
  const projectCount = ui.w.document.querySelectorAll('[data-project-row]').length;
  ui.click('choose-file'); ui.input('#config-path', '/tmp/custom/config.toml'); ui.click('confirm-file');
  const id = ui.find('#scope').value;
  assert.match(ui.find('#scope').selectedOptions[0].textContent, /File/);
  assert.match(ui.find('.toolbar').textContent, /File/);
  ui.click('nav:dashboard');
  assert.equal(ui.w.document.querySelectorAll('[data-project-row]').length, projectCount);
  ui.click('nav:compare');
  assert.equal([...ui.find('#compare-target').options].some(option => option.value === id), false);
  ui.clean();
});

test('임의 설정 경로에 파일명이 없는 루트는 등록하지 않는다', t => {
  const ui = app(t);
  const count = ui.find('#scope').options.length;
  for (const path of ['/', 'D:/', 'D:\\']) {
    ui.click('choose-file'); ui.input('#config-path', path); ui.click('confirm-file');
    assert.match(ui.find('#target-error').textContent, /파일|TOML/);
    assert.equal(ui.find('#scope').options.length, count); ui.cancel();
  }
  ui.clean();
});

test('Windows 대소문자와 슬래시 차이만 있는 프로젝트 경로는 중복으로 거부한다', t => {
  const ui = app(t);
  ui.register('Windows demo', 'D:\\Demo\\Windows');
  const count = ui.find('#scope').options.length;
  ui.register('Duplicate windows', 'd:/demo/windows/');
  assert.match(ui.find('#target-error').textContent, /이미/);
  assert.equal(ui.find('#scope').options.length, count);
  ui.cancel(); ui.clean();
});

test('기존 프로젝트 config 경로를 입력하면 동일 ID와 Project 구분을 재사용한다', t => {
  const ui = app(t);
  const count = ui.find('#scope').options.length;
  ui.click('choose-file'); ui.input('#config-path', 'd:\\demo\\my-project\\.codex\\config.toml'); ui.click('confirm-file');
  assert.equal(ui.find('#scope').value, 'project');
  assert.equal(ui.find('#scope').options.length, count);
  assert.match(ui.find('#scope').selectedOptions[0].textContent, /Project/);
  ui.clean();
});

test('기존 설정에 중복 생성 확정이 도착해도 저장 값과 백업을 덮어쓰지 않는다', t => {
  const ui = app(t);
  ui.click('create-target:project-empty'); ui.click('confirm-create:project-empty');
  ui.input('[data-setting="model"]', 'created-and-saved'); ui.click('nav:review'); ui.click('commit');
  // 닫힌 생성 모달에 남은 이전 확정 버튼으로 중복 이벤트를 재현한다.
  ui.click('confirm-create:project-empty');
  assert.equal(ui.find('[data-setting="model"]').value, 'created-and-saved');
  ui.click('nav:backup'); assert.ok(ui.find('[data-action="restore:0"]'));
  ui.clean();
});

test('File을 같은 config identity의 Project로 등록하면 ID·저장값·MCP·백업을 보존한다', t => {
  const ui = app(t);
  ui.click('choose-file'); ui.input('#config-path', 'D:/demo/new/.codex/config.toml'); ui.click('confirm-file');
  const id = ui.find('#scope').value;
  const count = ui.find('#scope').options.length;
  ui.input('[data-setting="model"]', 'file-saved');
  ui.click('nav:mcp'); ui.click('add-server'); ui.input('#new-server', 'file-server'); ui.click('confirm-add-server');
  ui.input('[data-server="command"]', 'file-command'); ui.click('nav:review'); ui.click('commit');
  ui.click('nav:dashboard'); ui.register('Promoted project', 'D:/demo/new');
  assert.equal(ui.find('#modal').open, false);
  assert.equal(ui.find('#scope').options.length, count);
  assert.equal(ui.idFor('Promoted project'), id);
  assert.ok(ui.find(`[data-project-row="${id}"]`));
  ui.click(`open:${id}`); assert.equal(ui.find('[data-setting="model"]').value, 'file-saved');
  assert.match(ui.find('#scope').selectedOptions[0].textContent, /Project/);
  ui.click('nav:mcp'); assert.match(ui.find('#main').textContent, /file-server/);
  ui.click('nav:backup'); assert.ok(ui.find('[data-action="restore:0"]'));
  ui.clean();
});

test('dirty File의 프로젝트 메타데이터 등록은 초안을 보존하고 이후 프로젝트 중복은 거부한다', t => {
  const ui = app(t);
  ui.click('choose-file'); ui.input('#config-path', '/demo/pending/.codex/config.toml'); ui.click('confirm-file');
  const id = ui.find('#scope').value;
  ui.input('[data-setting="model"]', 'file-dirty'); ui.click('nav:dashboard');
  ui.register('Pending project', '/demo/pending');
  assert.equal(ui.find('#modal').open, false);
  assert.equal(ui.find('#scope').value, id);
  assert.equal(ui.find('#dirty').hidden, false);
  ui.click('nav:settings'); assert.equal(ui.find('[data-setting="model"]').value, 'file-dirty');
  ui.click('nav:dashboard'); ui.register('Duplicate project', '/demo/pending/');
  assert.match(ui.find('#target-error').textContent, /이미/); ui.cancel();
  ui.clean();
});
