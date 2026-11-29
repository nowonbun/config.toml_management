'use strict';
// 실행 전 Edge를 --headless=new --remote-debugging-port=9333 옵션으로 시작합니다.
const assert = require('node:assert/strict');
const {writeFileSync} = require('node:fs');
const {join} = require('node:path');

async function main() {
  const pages=await (await fetch('http://127.0.0.1:9333/json/list')).json();
  const page=pages.find(item=>item.type==='page'&&item.url.includes('/prototype/index.html')) || await (await fetch('http://127.0.0.1:9333/json/new?file:///D:/work/config.toml_management/prototype/index.html',{method:'PUT'})).json();
  assert.ok(page,'프로토타입 탭이 필요합니다.');
  const ws=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  let id=0;const pending=new Map();const errors=[];
  ws.onmessage=event=>{const msg=JSON.parse(event.data);if(msg.method==='Runtime.exceptionThrown')errors.push(msg.params.exceptionDetails);if(msg.id){const job=pending.get(msg.id);if(job){pending.delete(msg.id);msg.error?job.reject(msg.error):job.resolve(msg.result);}}};
  function send(method,params={}){return new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});ws.send(JSON.stringify({id:key,method,params}));});}
  async function evaluate(expression){const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails));return result.result.value;}
  async function check(label,expression){assert.equal(await evaluate(expression),true,label);console.log('PASS',label);}
  try {
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1050,deviceScaleFactor:1,mobile:false});
    await send('Page.navigate',{url:'file:///D:/work/config.toml_management/prototype/index.html'});
    for(let tries=0;tries<30;tries++){if(await evaluate("!!document.querySelector('h1')"))break;await new Promise(resolve=>setTimeout(resolve,150));}
    await check('대시보드 로드',"document.querySelector('h1').textContent==='대시보드'");
    await check('CSS 로드',"getComputedStyle(document.querySelector('.sidebar')).position==='fixed'");
    await check('데스크톱 가로 넘침 없음','document.documentElement.scrollWidth<=innerWidth');
    const screenshot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
    writeFileSync(join(process.env.TEMP,'codex-control-center-dashboard.png'),Buffer.from(screenshot.data,'base64'));
    await evaluate("document.querySelector('[data-action=\"nav:settings\"]').click()");
    await evaluate("const f=document.querySelector('[data-setting=\"model\"]');f.value='edited-demo';f.dispatchEvent(new Event('input',{bubbles:true}))");
    await check('편집 초안과 TOML 갱신',"document.querySelector('#toml-preview').textContent.includes('edited-demo')&&!document.querySelector('#dirty').hidden");
    await evaluate("document.querySelector('#scope').value='project';document.querySelector('#scope').dispatchEvent(new Event('change',{bubbles:true}))");
    await check('미저장 변경 이탈 확인',"document.querySelector('#modal').open&&document.querySelector('#modal-title').textContent.includes('저장하지 않은')");
    await evaluate("document.querySelector('#modal button[value=cancel]').click()");
    await check('취소 시 초안 유지',"document.querySelector('[data-setting=model]').value==='edited-demo'&&document.querySelector('#scope').value==='global'");
    await evaluate("document.querySelector('[data-action=\"nav:review\"]').click()");
    await check('변경 검토 표시',"document.querySelector('main').textContent.includes('edited-demo')");
    await evaluate("document.querySelector('[data-action=commit]').click()");
    await check('데모 저장 후 clean 상태',"document.querySelector('#dirty').hidden");
    await evaluate("document.querySelector('[data-action=\"nav:backup\"]').click()");
    await check('저장 전 자동 백업 생성',"document.querySelector('main').textContent.includes('데모 저장 전 자동 백업')");
    await evaluate("document.querySelector('[data-action=\"restore:0\"]').click();document.querySelector('[data-action=\"confirm-restore:0\"]').click();document.querySelector('[data-action=\"nav:settings\"]').click()");
    await check('복원 후 원래 값 유지',"document.querySelector('[data-setting=model]').value==='demo-model'");
    await evaluate("document.querySelector('[data-action=\"nav:mcp\"]').click();document.querySelector('[data-action=add-server]').click();document.querySelector('#new-server').value='developer-docs';document.querySelector('[data-action=confirm-add-server]').click()");
    await check('서버 이름 중복 차단',"document.querySelector('#modal').open&&document.querySelector('#server-error').textContent.includes('중복')");
    await evaluate("document.querySelector('#new-server').value='new-demo';document.querySelector('[data-action=confirm-add-server]').click()");
    await check('서버 추가 초안',"document.querySelector('main').textContent.includes('new-demo')&&!document.querySelector('#dirty').hidden");
    await evaluate("document.querySelector('[data-server=transport]').value='http';document.querySelector('[data-server=transport]').dispatchEvent(new Event('change',{bubbles:true}))");
    await check('전송 전환 확인',"document.querySelector('#modal').open&&document.querySelector('#modal-body').textContent.includes('command, args')");
    await evaluate("document.querySelector('#modal button[value=cancel]').click()");
    await check('전환 취소 시 STDIO 유지',"document.querySelector('[data-server=transport]').value==='stdio'");
    await evaluate("document.querySelector('[data-action=\"nav:skills\"]').click();document.querySelector('#skill-search').value='no-match';document.querySelector('#skill-search').dispatchEvent(new Event('input',{bubbles:true}))");
    await check('스킬 빈 검색 상태',"document.querySelector('main').textContent.includes('검색 결과가 없습니다.')");
    await evaluate("document.querySelector('[data-action=\"nav:compare\"]').click();document.querySelector('[data-action=\"compare-filter:변경됨\"]').click()");
    await check('비교 차이 필터',"document.querySelector('tbody').rows.length===2");
    await evaluate("document.querySelector('[data-action=\"nav:app\"]').click();document.querySelector('[data-action=\"app-tab:MCP 연결\"]').click();document.querySelector('#bridge').click()");
    await check('MCP 기본 비활성 및 활성화 확인',"document.querySelector('#modal').open&&!document.querySelector('#bridge').checked");
    await evaluate("document.querySelector('#modal button[value=cancel]').click()");
    for(const route of ['dashboard','settings','mcp','skills','compare','review','backup','app']){
      await evaluate(`location.hash=${JSON.stringify(route)};new Promise(resolve=>setTimeout(resolve,60))`);
      await check('화면 렌더링 '+route,"!!document.querySelector('h1')&&document.querySelector('h1').textContent.length>0");
    }
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    for(const route of ['dashboard','settings','mcp','skills','compare','review','backup','app']){
      await evaluate(`location.hash=${JSON.stringify(route)};new Promise(resolve=>setTimeout(resolve,60))`);
      await check('모바일 가로 넘침 없음 '+route,'document.documentElement.scrollWidth<=innerWidth');
    }
    assert.equal(errors.length,0,JSON.stringify(errors));console.log('PASS 브라우저 런타임 오류 없음');
  } finally {ws.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
