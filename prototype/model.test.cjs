'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const model = require('./app.js');

test('설정 수정, 추가, 삭제를 구분한다', () => {
  assert.deepEqual(model.diff({a:1,b:false},{a:2,c:0}),[
    {key:'a',before:1,after:2,kind:'수정'},
    {key:'b',before:false,after:undefined,kind:'삭제'},
    {key:'c',before:undefined,after:0,kind:'추가'}
  ]);
});
test('동일 상태는 변경사항이 없다', () => {
  assert.equal(model.diff(model.initial,model.clone(model.initial)).length,0);
});
test('미설정, false, 0, 빈 문자열은 서로 다르다', () => {
  for(const value of [false,0,'']) assert.equal(model.diff({},{key:value}).length,1);
});
test('복제한 초안 수정은 원본에 영향을 주지 않는다', () => {
  const original={args:['a']};const draft=model.clone(original);draft.args.push('b');
  assert.deepEqual(original,{args:['a']});
});
test('TOML 예시 문자열의 따옴표와 역슬래시를 이스케이프한다', () => {
  assert.equal(model.toml({path:'C:\\demo\\"a"',enabled:false,count:0}),
    'path = "C:\\\\demo\\\\\\"a\\""\nenabled = false\ncount = 0');
});
test('필수 문자열의 공백 입력을 차단한다', () => {
  assert.equal(model.validate({model:' '}).length,1);
  assert.equal(model.validate({enabled:false,count:0}).length,0);
});
test('결과 파일은 UTF-8이며 한글 및 로컬 자산 참조를 보존한다', () => {
  for(const name of ['index.html','styles.css','app.js']) {
    const bytes=readFileSync(join(__dirname,name));
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    assert.ok(!text.includes('\ufffd'));
    assert.ok(!/\?{3,}/.test(text));
  }
  const html=readFileSync(join(__dirname,'index.html'),'utf8');
  assert.ok(html.includes('대시보드'));
  assert.ok(html.includes('href="styles.css"'));
  assert.ok(html.includes('src="app.js"'));
  assert.ok(!/https?:\/\//.test(html));
});
