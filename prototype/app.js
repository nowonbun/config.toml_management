'use strict';

// 모든 데이터는 브라우저 메모리의 데모 상태입니다. 파일/명령/네트워크 API를 사용하지 않습니다.
const DemoModel = (() => {
  const initial = { model: 'demo-model', model_reasoning_effort: 'medium', approval_policy: 'on-request', sandbox_mode: 'workspace-write', web_search: 'disabled' };
  const clone = value => JSON.parse(JSON.stringify(value));
  const diff = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key])).map(key => ({ key, before: before[key], after: after[key], kind: !(key in before) ? '추가' : !(key in after) ? '삭제' : '수정' }));
  const toml = values => Object.entries(values).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join('\n');
  const validate = values => Object.entries(values).filter(([key, value]) => typeof value === 'string' && !value.trim()).map(([key]) => `${key}: 빈 값을 입력할 수 없습니다.`);
  return { initial, clone, diff, toml, validate };
})();
if (typeof module !== 'undefined') module.exports = DemoModel;

if (typeof document !== 'undefined') {
  const $ = selector => document.querySelector(selector);
  const escape = value => String(value ?? '미설정').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const icons = {
    home: '<path d="m3 10 9-7 9 7v10H15v-7H9v7H3z"/>',
    settings: '<path d="M3 6h18M3 12h18M3 18h18"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
    server: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01M12 6.5h5M12 17.5h5"/>',
    layers: '<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>',
    compare: '<path d="M3 7h18m-4-4 4 4-4 4M21 17H3m4-4-4 4 4 4"/>',
    database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0"/>',
    gear: '<path d="m9 3 1-1h4l1 3 3 1 3 2-1 3v3l1 3-3 2-3 1-1 2h-4l-1-2-3-1-3-2 1-3v-3L3 8l3-2z"/><circle cx="12" cy="12" r="3"/>',
    folder: '<path d="M3 5h7l2 3h9v12H3z"/>',
    file: '<path d="M5 2h9l5 5v15H5zM14 2v6h5M8 13h8M8 17h6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 3"/>',
    shield: '<path d="m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6zM8 12l3 3 5-6"/>',
    cube: '<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10"/>',
    chart: '<path d="M5 21V13M12 21V8M19 21V3"/>',
    code: '<path d="m8 5-6 7 6 7m8-14 6 7-6 7M14 3l-4 18"/>',
    plus: '<path d="M12 4v16M4 12h16"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m7 12 3 3 7-7"/>',
    save: '<path d="M3 3h15l3 3v15H3zM7 3v6h10V3M7 21v-8h10v8"/>',
    lock: '<rect x="5" y="10" width="14" height="12" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4M12 15v3"/>'
  };
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.settings}</svg>`;
  const button = (label, action, type = '', symbol = '') => `<button type="button" class="${type}" data-action="${action}">${symbol ? icon(symbol) : ''}${label}</button>`;
  const badge = (text, color = '') => `<span class="badge ${color}">${text}</span>`;
  const routes = { dashboard: ['대시보드','home','Codex 설정, 프로젝트, 스킬을 한곳에서 관리하세요.'], settings: ['설정 관리','settings','설정값을 시각적으로 편집하고 변경사항을 검토하세요.'], mcp: ['MCP 서버 관리','server','Codex에 사용할 MCP 서버의 연결 설정을 관리하세요.'], skills: ['스킬 탐색기','layers','스킬의 구조와 문서를 읽기 전용으로 탐색하세요.'], compare: ['설정 비교','compare','Global과 Project의 설정값 및 상속 관계를 비교하세요.'], review: ['변경 검토','file','변경 내용을 확인한 뒤 데모 상태에 적용하세요.'], backup: ['백업 및 복원','database','설정의 변경 이력을 확인하고 이전 상태로 되돌리세요.'], app: ['앱 설정','gear','앱 환경과 자체 MCP 연결 설정을 관리하세요.'] };
  const state = { page: 'dashboard', scope: 'global', originals: { global: DemoModel.clone(DemoModel.initial), project: { ...DemoModel.initial, model_reasoning_effort: 'high', sandbox_mode: 'read-only' } }, drafts: {}, category: 'models', settingQuery: '', serverQuery: '', server: 0, mcpTab: '기본 설정', skill: 0, skillTab: '문서', skillQuery: '', compareFilter: '전체', compareQuery: '', compareKey: 'model_reasoning_effort', appTab: '일반', bridge: false, backups: [], recent: ['global','project'], historyIndex: 0 };
  state.drafts = DemoModel.clone(state.originals);
  let servers = [{ name: 'developer-docs', transport: 'stdio', command: 'uvx', args: ['demo-docs-mcp','--read-only'], enabled: true, timeout: 60 }, { name: 'filesystem', transport: 'stdio', command: 'npx', args: ['demo-filesystem'], enabled: true, timeout: 60 }, { name: 'database', transport: 'http', url: 'http://localhost:3001/mcp', args: [], enabled: false, timeout: 60 }];
  let savedServers = DemoModel.clone(servers);
  const scopedServers = {global:{draft:servers,saved:savedServers},project:{draft:[],saved:[]}};
  const targets = {
    global: {id:'global',scope:'global',name:'전역 설정',root:'D:/demo/home',configPath:'D:/demo/home/.codex/config.toml',exists:true,registered:true},
    project: {id:'project',scope:'project',name:'my-project',root:'D:/demo/my-project',configPath:'D:/demo/my-project/.codex/config.toml',exists:true,registered:true},
    'project-two': {id:'project-two',scope:'project',name:'second-project',root:'D:/demo/second-project',configPath:'D:/demo/second-project/.codex/config.toml',exists:true,registered:true},
    'project-empty': {id:'project-empty',scope:'project',name:'empty-project',root:'D:/demo/empty-project',configPath:'D:/demo/empty-project/.codex/config.toml',exists:false,registered:true}
  };
  let nextTarget = 1;
  let proposedTransition = null;
  let pendingTransition = null;
  state.compareTarget = 'project';
  for (const id of ['project-two','project-empty']) {
    state.originals[id] = targets[id].exists?DemoModel.clone(DemoModel.initial):{};
    state.drafts[id] = DemoModel.clone(state.originals[id]);
    scopedServers[id] = {draft:[],saved:[]};
  }
  const registeredProjects = () => Object.values(targets).filter(target=>target.registered&&target.scope==='project');
  const available = id => Object.hasOwn(targets,id)&&targets[id].registered;
  function switchScope(scope) {
    if(!available(scope))return;
    scopedServers[state.scope]={draft:servers,saved:savedServers};
    state.scope=scope;servers=scopedServers[scope].draft;savedServers=scopedServers[scope].saved;
    if(targets[scope].scope==='project')state.compareTarget=scope;
    state.server=0;state.category='models';
  }
  function normalizePath(value) {
    const raw=value.trim().replace(/\\/g,'/');
    if(!/^(?:[a-z]:\/|\/)/i.test(raw)||/[\x00-\x1f]/.test(raw))return null;
    const prefix=/^[a-z]:/i.test(raw)?raw.slice(0,2)+'/':'/';
    const parts=[];
    for(const part of raw.slice(prefix.length).split('/')) {
      if(!part||part==='.')continue;
      if(part==='..'){if(!parts.length)return null;parts.pop();}else parts.push(part);
    }
    return prefix+parts.join('/');
  }
  const pathKey = value => /^[a-z]:/i.test(value)?value.toLowerCase():value;
  const scopeLabel = scope => ({global:'Global',project:'Project',file:'File'})[scope];
  const targetOptions = selected => Object.values(targets).filter(t=>t.registered).map(t=>`<option value="${t.id}" ${selected===t.id?'selected':''}>${scopeLabel(t.scope)} · ${escape(t.name)}${t.exists?'':' · 설정 없음'}</option>`).join('');
  function registerTarget(name,root,configPath,scope='project') {
    const previous=Object.values(targets).find(t=>pathKey(t.configPath)===pathKey(configPath));
    if(previous){
      previous.registered=true;previous.name=name;
      if(scope==='project'){
        previous.scope='project';previous.root=root;
        if(previous.id===state.scope)state.compareTarget=previous.id;
      }
      return previous.id;
    }
    const id=`target-${nextTarget++}`;
    targets[id]={id,scope,name,root,configPath,exists:true,registered:true};
    state.originals[id]=DemoModel.clone(DemoModel.initial);
    state.drafts[id]=DemoModel.clone(state.originals[id]);scopedServers[id]={draft:[],saved:[]};
    return id;
  }
  function removeRegistration(id) {
    if(id==='global'||!available(id))return;
    targets[id].registered=false;state.recent=state.recent.filter(target=>target!==id);
    if(state.compareTarget===id)state.compareTarget=registeredProjects().find(t=>t.exists)?.id||'';
  }
  function finishTransition(transition) {
    if(!transition)return;
    switchScope(transition.target);
    if(transition.remove)removeRegistration(transition.remove);
    pendingTransition=null;proposedTransition=null;navigate(transition.remove?'dashboard':'settings');
  }
  const skills = [{ name:'code-review', description:'코드 품질, 보안, 성능, 유지보수성을 검토합니다.', tags:['code','review','quality'], icon:'code' },{ name:'docs', description:'프로젝트 문서 작성과 업데이트를 지원합니다.', tags:['documentation','markdown'], icon:'file' },{ name:'refactor', description:'코드 구조를 분석하고 점진적인 개선을 제안합니다.', tags:['refactor','cleanup'], icon:'settings' },{ name:'test-generation', description:'단위 테스트와 경계 조건의 테스트를 설계합니다.', tags:['test','automation'], icon:'check' },{ name:'architecture', description:'시스템 설계와 의존성 경계를 검토합니다.', tags:['architecture','design'], icon:'layers' },{ name:'api-client', description:'API 계약을 분석하고 클라이언트를 설계합니다.', tags:['api','integration'], icon:'cube' }];
  const path = scope => targets[scope]?.configPath||'선택된 대상 없음';
  const current = () => state.drafts[state.scope];
  const changes = () => [...DemoModel.diff(state.originals[state.scope], current()), ...(JSON.stringify(savedServers) !== JSON.stringify(servers) ? [{key:'mcp_servers',before:`${savedServers.length}개 서버`,after:`${servers.length}개 서버 (설정 변경)`,kind:'수정'}] : [])];
  const anyDirty = () => Object.keys(targets).some(id=>targets[id].registered&&(DemoModel.diff(state.originals[id],state.drafts[id]).length||JSON.stringify(id===state.scope?servers:scopedServers[id].draft)!==JSON.stringify(id===state.scope?savedServers:scopedServers[id].saved)));
  const dataRow = (label,value,symbol='settings') => `<div class="data-row"><span>${icon(symbol)}${label}</span><strong>${value}</strong></div>`;
  const head = (title, symbol, description, actions='') => `<div class="page-heading"><div class="heading-title"><span class="heading-icon">${icon(symbol)}</span><div><h1>${title}</h1><p>${description}</p></div></div><div class="actions">${actions}</div></div>`;
  const panelHead = (title,symbol,extra='') => `<div class="panel-head"><h2>${icon(symbol)}${title}</h2>${extra}</div>`;
  const stat = (label,value,symbol,suffix='') => `<div class="stat"><span class="stat-icon">${icon(symbol)}</span><div><small>${label}</small><strong>${value}<small>${suffix}</small></strong></div></div>`;
  const scopeBar = () => `<div class="toolbar"><strong>편집 대상</strong>${badge(scopeLabel(targets[state.scope].scope),'blue')}<strong>${escape(targets[state.scope].name)}</strong><span class="path mono">${escape(path(state.scope))}</span>${button('대상 변경','change-target','small')}${button('파일 경로 입력','choose-file','small')}<span class="path">실제 파일 확인 없음 · 휘발성 메모리</span></div>`;
  function toast(message, error=false) { const el=$('#toast');el.textContent=message;el.classList.toggle('error',error);el.hidden=false;clearTimeout(toast.timer);if(!error)toast.timer=setTimeout(()=>{el.hidden=true;},4000);else el.onclick=()=>{el.hidden=true;}; }
  function modal(title,body,actions) { pendingTransition=null;$('#modal-title').textContent=title;$('#modal-body').innerHTML=body;$('#modal-actions').innerHTML=actions;$('#modal').showModal();$('#modal button[value="cancel"]')?.focus(); }
  const closeModal = () => $('#modal').close();
  function updateStatus() { $('#dirty').hidden=!anyDirty();$('#current-path').textContent=targets[state.scope].configPath;const count=$('#change-count');if(count) count.textContent=`${changes().length}개 변경사항`; }
  function navigate(page) { if(!Object.hasOwn(routes,page))page='dashboard';if(page!=='review')pendingTransition=null;state.page=page;history.replaceState(null,'',`#${page}`);render();window.scrollTo(0,0); }
  function render() {
    $('#navigation').innerHTML=`<div class="nav-label">OVERVIEW</div>${['dashboard','settings','mcp','skills','compare','backup','app'].map((page,i)=>`${i===1?'<div class="nav-label">MANAGEMENT</div>':''}<button class="nav-item ${state.page===page?'active':''}" data-action="nav:${page}" ${state.page===page?'aria-current="page"':''} title="${routes[page][0]}">${icon(routes[page][1])}<span>${routes[page][0]}</span><span>›</span></button>`).join('')}`;
    $('#breadcrumb').textContent=routes[state.page][0];$('#scope').innerHTML=targetOptions(state.scope);$('#scope').value=state.scope;
    const views={dashboard,settings,mcp,skills:skillsPage,compare,review,backup,app:appSettings};
    $('#main').innerHTML=!targets[state.scope].exists&&['settings','mcp','review','backup'].includes(state.page)?`${head(...routes[state.page])}${scopeBar()}<section class="panel empty">이 대상에는 데모 설정이 없습니다. ${button('설정 생성 검토',`create-target:${state.scope}`,'primary')}</section>`:views[state.page]();updateStatus();
  }
  function dashboard() {
    const global=targets.global;
    const projects=registeredProjects();
    const row=target=>`<tr data-project-row="${target.id}"><td><strong>${escape(target.name)}</strong><small class="project-root mono">${escape(target.root)}</small></td><td class="project-path mono">${escape(path(target.id))}</td><td>${badge(target.exists?'예시 설정 있음':'설정 없음',target.exists?'green':'gray')}</td><td><div class="actions">${target.exists?button('설정 열기',`open:${target.id}`,'small','settings'):button('설정 생성',`create-target:${target.id}`,'small primary','plus')}${button('등록 해제',`remove-target:${target.id}`,'small danger')}</div></td></tr>`;
    return `${head(...routes.dashboard,button('파일 경로 입력','choose-file','','file')+button('프로젝트 등록','add-project','primary','plus'))}
      <section class="hero"><div class="stack-art" aria-hidden="true"><i></i><i></i><i></i></div><div><div class="eyebrow">YOUR CONFIGURATION, IN CONTROL</div><h2>Codex <span>Control Center</span></h2><p>전역 설정과 여러 프로젝트를 분리하여 검토합니다.<br>인터랙티브 프로토타입 · 입력한 경로는 이 탭의 메모리에서만 보관합니다.</p></div>${badge('DEMO · 휘발성')}</section>
      <div class="notice warning">실제 폴더나 파일을 읽거나 존재 여부를 확인하지 않습니다. 모든 등록·생성·저장·복원은 브라우저 메모리의 데모이며 새로고침하면 초기화됩니다.</div>
      <div class="target-overview"><section class="panel blue-border" data-target-card="global"><div class="panel-body"><div class="config-title"><span class="tile-icon blue">${icon('home')}</span><div><h2>전역 설정 <small>Global</small></h2><small class="mono">${escape(path('global'))}</small></div></div>${dataRow('모델',escape(state.drafts.global.model),'cube')}${dataRow('승인 정책',escape(state.drafts.global.approval_policy),'shield')}${button('전역 설정 편집','open:global','full outline-blue','settings')}</div></section>
      <section class="panel">${panelHead('등록된 프로젝트','folder',badge(`${projects.length}개`))}<div class="panel-body"><p>프로젝트별 설정·MCP·백업을 독립적으로 보관합니다. 등록 해제는 실파일 삭제가 아닙니다.</p><div class="summary-grid">${stat('등록 프로젝트',projects.length,'folder','개')}${stat('설정 없는 대상',projects.filter(t=>!t.exists).length,'file','개')}</div><div class="project-card-actions">${button('프로젝트 등록','add-project','','plus')}${button('설정 관리','nav:settings','','settings')}${button('설정 비교','nav:compare','','compare')}</div></div></section></div>
      <section class="panel project-list">${panelHead('프로젝트 목록','layers',button('프로젝트 등록','add-project','small'))}<div class="table-wrap"><table><thead><tr><th>프로젝트 / 입력 루트</th><th>설정 경로 (미확인)</th><th>데모 상태</th><th>작업</th></tr></thead><tbody>${projects.map(row).join('')||'<tr><td colspan="4" class="empty">등록된 프로젝트가 없습니다. 전역 설정을 계속 사용하거나 프로젝트를 등록하세요.</td></tr>'}</tbody></table></div></section>
      <section class="panel project-list">${panelHead('최근 데모 대상','clock')}<div class="panel-body">${state.recent.filter(available).map(id=>`<div class="recent-target"><strong>${escape(targets[id].name)}</strong><span class="mono">${escape(path(id))}</span>${button('열기',`open:${id}`,'small')}${button('목록에서 제거',`recent-remove:${id}`,'small')}</div>`).join('')||'<p>최근 대상이 없습니다.</p>'}</div></section>`;
  }
  const fieldMeta = { model:['Model','사용할 모델의 식별자입니다. 데모에서는 자유롭게 입력할 수 있습니다.'],model_reasoning_effort:['Reasoning Effort','모델의 추론 강도를 설정합니다.'],approval_policy:['Approval Policy','작업 실행 시 승인 방식을 선택합니다.'],sandbox_mode:['Sandbox Mode','파일 시스템의 접근 범위를 지정합니다.'],web_search:['Web Search','웹 검색 모드의 예시 설정입니다.'] };
  const choices={model_reasoning_effort:['minimal','low','medium','high','xhigh'],approval_policy:['on-request','untrusted','never'],sandbox_mode:['read-only','workspace-write','danger-full-access'],web_search:['disabled','cached','live']};
  function field(key) { const [label,desc]=fieldMeta[key];const value=current()[key];return `<div class="field-row"><label for="field-${key}">${label}<small>${desc}<br><code>${key}</code></small></label>${key==='model'?`<input id="field-${key}" data-setting="${key}" value="${escape(value??'')}" placeholder="모델 식별자 입력">`:`<select id="field-${key}" data-setting="${key}"><option value="__unset" ${value===undefined?'selected':''}>미설정 · 상속</option>${choices[key].map(v=>`<option ${v===value?'selected':''}>${v}</option>`).join('')}</select>`}</div>`; }
  function settings() {
    const categories=[['models','Models & Providers','모델, 추론, 모델 공급자','cube'],['permissions','Permissions','승인 정책과 샌드박스','shield'],['general','General','일반 동작 및 검색','gear'],['all','All Settings','모든 데모 설정 검색','settings']];const active=categories.find(c=>c[0]===state.category);const keys=state.category==='models'?['model','model_reasoning_effort']:state.category==='permissions'?['approval_policy','sandbox_mode']:state.category==='general'?['web_search']:Object.keys(fieldMeta);const filtered=keys.filter(k=>`${k} ${fieldMeta[k].join(' ')}`.toLowerCase().includes(state.settingQuery.toLowerCase()));
    return `${head(...routes.settings,button('비교 보기','nav:compare','','compare')+button('변경 검토','nav:review','primary','save'))}${scopeBar()}<div class="editor-layout"><aside class="panel categories">${panelHead('설정 카테고리','layers')}${categories.map(([id,label,desc,symbol])=>`<button data-action="category:${id}" class="${state.category===id?'active':''}">${icon(symbol)}<span>${label}<small>${desc}</small></span></button>`).join('')}${button('MCP Servers','nav:mcp','', 'server')}</aside><section class="panel">${panelHead(active[1],active[3],badge('데모 설정'))}<div class="panel-body"><div class="search-row"><input class="search" id="setting-search" aria-label="설정 검색" placeholder="설정 키 또는 설명 검색…" value="${escape(state.settingQuery)}"></div><div class="editor-content"><div class="form-section"><h3>설정 편집</h3>${filtered.map(field).join('')||'<div class="empty">일치하는 설정이 없습니다.</div>'}<div class="notice">변경사항은 초안에만 반영됩니다. 미설정은 해당 키를 제거하고 상위 설정을 사용합니다.</div><div id="validation-message"></div></div><aside><div class="info-box"><h3>ⓘ 설정 정보</h3><code>model_reasoning_effort</code><p>추론 강도를 지정하는 예시 필드입니다.</p><div class="chips">${['minimal','low','medium','high','xhigh'].map(v=>badge(v,'gray')).join('')}</div><p>적용 범위 <b>Global / Project</b></p></div><div class="info-box"><h3>현재 초안</h3>${Object.entries(current()).map(([key,val])=>dataRow(key,badge(escape(val)))).join('')}</div><div class="notice warning">공식 스키마 전체 지원 및 실제 CLI 연동은 이 프로토타입의 범위 밖입니다.</div></aside></div><div class="code-header"><strong>${icon('file')} 생성될 설정 · TOML 미리보기</strong>${button('복사','copy-toml','small')}</div><pre id="toml-preview">${escape(DemoModel.toml(current()))}</pre></div><div class="editor-footer"><span id="change-count">${changes().length}개 변경사항</span><div class="actions">${button('변경 초기화','reset')}${button('변경 검토','nav:review','primary','save')}</div></div></section></div>`;
  }
  function mcp() {
    const s=servers[state.server];const filtered=servers.map((v,i)=>[v,i]).filter(([v])=>v.name.toLowerCase().includes(state.serverQuery.toLowerCase()));
    return `${head(...routes.mcp,button('서버 추가','add-server','primary','plus')+button('변경 검토','nav:review','','save'))}${scopeBar()}<div class="split"><section class="panel server-list"><input id="server-search" class="search" aria-label="서버 검색" placeholder="서버 이름 검색…" value="${escape(state.serverQuery)}"><div class="page-caption">${servers.length}개 서버 · 실제 연결하지 않음</div>${filtered.map(([v,i])=>`<button class="server-item ${i===state.server?'active':''}" data-action="server:${i}"><span class="dot"></span><span><strong>${escape(v.name)}</strong><small>${v.enabled?'활성화 설정':'비활성화 설정'} · 데모 서버</small></span>${badge(v.transport.toUpperCase(),'gray')}</button>`).join('')||'<div class="empty">일치하는 서버가 없습니다.</div>'}</section><section class="panel">${s?`${panelHead(escape(s.name),'server',badge('연결 테스트 미지원','gray'))}<div class="panel-body"><div class="tabs">${['기본 설정','도구 권한','고급 설정'].map(tab=>button(tab,`mcp-tab:${tab}`,state.mcpTab===tab?'active':'')).join('')}</div>${state.mcpTab==='기본 설정'?`<div class="two-columns"><div><label class="input-stack">서버 이름<input data-server="name" value="${escape(s.name)}" required></label><label class="input-stack">전송 방식<select data-server="transport"><option value="stdio" ${s.transport==='stdio'?'selected':''}>로컬 (STDIO)</option><option value="http" ${s.transport==='http'?'selected':''}>원격 (HTTP)</option></select></label>${s.transport==='stdio'?`<label class="input-stack">명령어 (Command)<input data-server="command" value="${escape(s.command||'')}" required></label><div class="code-header"><strong>인수 (Arguments)</strong>${button('+ 인수 추가','add-arg','small')}</div>${s.args.map((arg,i)=>`<div class="array-row"><input aria-label="인수 ${i+1}" data-arg="${i}" value="${escape(arg)}">${button('↑',`up-arg:${i}`,'small')}${button('×',`remove-arg:${i}`,'small')}</div>`).join('')}`:`<label class="input-stack">서버 URL<input data-server="url" type="url" value="${escape(s.url||'')}" placeholder="http://localhost:3001/mcp"></label><label class="input-stack">인증 환경변수 이름<input data-server="bearer_token_env_var" value="${escape(s.bearer_token_env_var||'')}" placeholder="예: MCP_API_TOKEN"></label>`}</div><div><label class="input-stack">도구 타임아웃 (초)<input data-server="timeout" type="number" min="1" max="3600" value="${s.timeout}"></label><label class="switch"><input type="checkbox" data-server="enabled" ${s.enabled?'checked':''}> 활성화 (Enabled)</label><div class="notice success">명령이나 서버를 실행하지 않습니다.<br>편집된 값은 브라우저 메모리의 초안입니다.</div><div class="notice warning">환경변수 비밀값은 이 데모에서 입력받지 않습니다.</div></div></div>`:state.mcpTab==='도구 권한'?'<div class="notice">도구 권한 스키마와 실제 도구 목록은 연결되지 않았습니다. 프로토타입에서는 권한을 부여하거나 도구를 실행할 수 없습니다.</div>':'<div class="notice">고급 필드는 실제 버전별 스키마 연결 후 제공됩니다. 현재 구현 범위는 기본 연결 설정 및 인수 편집입니다.</div>'}<div class="code-header"><strong>서버 설정 미리보기</strong>${badge('실행 안 함','green')}</div><pre id="server-toml-preview">${escape(serverToml(s))}</pre></div><div class="editor-footer"><div class="actions">${button('서버 복제','duplicate-server','small')}${button('서버 삭제','delete-server','small danger')}</div>${button('변경 검토','nav:review','primary','save')}</div>`:'<div class="empty">서버가 없습니다. 새 서버를 추가하세요.</div>'}</section></div>`;
  }
  function serverToml(s) { return `[mcp_servers.${JSON.stringify(s.name)}]\n${s.transport==='stdio'?`command = ${JSON.stringify(s.command||'')}\nargs = ${JSON.stringify(s.args)}`:`url = ${JSON.stringify(s.url||'')}${s.bearer_token_env_var?`\nbearer_token_env_var = ${JSON.stringify(s.bearer_token_env_var)}`:''}`}\nenabled = ${s.enabled}\ntool_timeout_sec = ${s.timeout}`; }
  function updateServerPreview() { const preview=$('#server-toml-preview');if(preview)preview.textContent=serverToml(servers[state.server]); }
  function skillsPage() {
    const selected=skills[state.skill];const filtered=skills.map((v,i)=>[v,i]).filter(([v])=>`${v.name} ${v.description} ${v.tags.join(' ')}`.toLowerCase().includes(state.skillQuery.toLowerCase()));
    return `${head(...routes.skills,badge('읽기 전용 · 예시 카탈로그','green'))}<div class="toolbar">${icon('folder')}<strong>~/.agents/skills</strong><span class="path">예시 루트 · 실제 폴더 스캔 없음</span></div><div class="skills-layout"><section class="panel">${panelHead('폴더 구조','folder')}<div class="tree">▾ .agents<div class="indent">▾ skills${skills.map((v,i)=>`<button class="${state.skill===i?'active':''}" data-action="skill:${i}">▸ ${icon('folder')} ${v.name}</button>`).join('')}<div class="indent">└ SKILL.md</div></div></div></section><section class="panel">${panelHead('스킬 카탈로그','layers',badge(`${skills.length}개`))}<div class="panel-body"><div class="search-row"><input id="skill-search" class="search" aria-label="스킬 검색" placeholder="이름, 설명, 태그 검색…" value="${escape(state.skillQuery)}"></div><div class="skill-grid">${filtered.map(([v,i])=>`<button class="skill-card ${state.skill===i?'active':''}" data-action="skill:${i}">${icon(v.icon)}<strong>${v.name}</strong><p>${v.description}</p>${v.tags.map(tag=>badge(`#${tag}`)).join(' ')}</button>`).join('')||'<div class="empty">검색 결과가 없습니다.</div>'}</div></div></section><section class="panel">${panelHead('스킬 상세','file',badge('읽기 전용','gray'))}<div class="panel-body"><div class="tabs">${['문서','메타데이터','파일','참조'].map(tab=>button(tab,`skill-tab:${tab}`,state.skillTab===tab?'active':'')).join('')}</div><article class="skill-document">${state.skillTab==='문서'?`<h2>${icon(selected.icon)} ${selected.name}</h2><p>${selected.description}</p><div class="notice">디자인 확인용 예시 문서입니다. 실제 SKILL.md 내용이 아닙니다.</div><h3>개요</h3><p>프로젝트의 문맥과 제약을 확인하고 작업 범위를 정의합니다. 변경 내용을 근거와 함께 검토합니다.</p><h3>주요 기능</h3><ul><li>입력과 작업 범위 확인</li><li>위험 요소와 경계 조건 식별</li><li>검증 가능한 결과와 개선 방향 제안</li></ul><h3>사용 방법</h3><pre>@${selected.name}\n작업 대상과 요구사항을 전달합니다.</pre>`:state.skillTab==='메타데이터'?`<pre>name: ${selected.name}\ndescription: ${selected.description}\nmode: read-only\nsource: demo-fixture</pre>`:state.skillTab==='파일'?'<pre>SKILL.md  · 예시 파일\n\n실제 파일 시스템에 접근하지 않습니다.</pre>':'<div class="notice">예시 문서에 명시된 상대 경로 참조가 없습니다. 확인되지 않은 참조는 그래프에 표시하지 않습니다.</div>'}</article></div></section></div>`;
  }
  function compareRows() {const left=state.drafts.global,right=state.drafts[state.compareTarget];if(!available(state.compareTarget)||!targets[state.compareTarget].exists)return [];return [...new Set([...Object.keys(left),...Object.keys(right)])].map(key=>({key,left:left[key],right:right[key],status:!(key in right)?'상속':!(key in left)?'추가됨':left[key]===right[key]?'동일':'변경됨'}));}
  function compare() {
    const projects=registeredProjects();
    if(!available(state.compareTarget))state.compareTarget=projects[0]?.id||'';
    const target=targets[state.compareTarget];
    const rows=compareRows();
    const filtered=rows.filter(row=>(state.compareFilter==='전체'||row.status===state.compareFilter)&&row.key.toLowerCase().includes(state.compareQuery.toLowerCase()));
    return `${head(...routes.compare,target?.exists?button('프로젝트에서 편집',`open:${target.id}`,'','settings'):'')}
      <div class="toolbar"><strong>Global</strong><span class="path">${escape(path('global'))}</span>${icon('compare')}<label for="compare-target">비교 프로젝트</label><select id="compare-target" ${projects.length?'':'disabled'}>${projects.length?projects.map(project=>`<option value="${project.id}" ${project.id===state.compareTarget?'selected':''}>${escape(project.name)}${project.exists?'':' · 설정 없음'}</option>`).join(''):'<option value="">등록 프로젝트 없음</option>'}</select><span class="path">${target?escape(path(target.id)):''}</span></div>
      <div class="notice">편집 대상과 비교 대상은 별개입니다. 전역 설정을 선택한 상태에서도 프로젝트를 비교할 수 있습니다. 최종 런타임 적용값은 확정하지 않습니다.</div>
      <div class="search-row"><input id="compare-search" class="search" placeholder="설정 키 검색…" aria-label="비교 설정 검색" value="${escape(state.compareQuery)}"></div><div class="chips">${['전체','변경됨','추가됨','상속','동일'].map(filter=>button(filter,`compare-filter:${filter}`,`chip ${state.compareFilter===filter?'active':''}`)).join('')}</div>
      <section class="panel table-wrap"><table><thead><tr><th>상태</th><th>설정 키</th><th>Global 값</th><th>선택 프로젝트 값</th></tr></thead><tbody>${filtered.map(row=>`<tr><td>${badge(row.status)}</td><td><button class="text-button" data-action="compare-key:${row.key}">${escape(row.key)}</button></td><td>${escape(row.left)}</td><td class="value-highlight">${escape(row.right)}</td></tr>`).join('')||`<tr><td colspan="4" class="empty">${!projects.length?'등록된 프로젝트가 없습니다.':!target?.exists?'이 대상에는 비교할 데모 설정이 없습니다.':'일치하는 항목이 없습니다.'}</td></tr>`}</tbody></table></section>`;
  }
  function review() {const diff=changes();const errors=[...DemoModel.validate(current()),...serverErrors()];return `${head(...routes.review,button('편집으로 돌아가기','nav:settings'))}${scopeBar()}<div class="summary-grid">${stat('추가',diff.filter(d=>d.kind==='추가').length,'plus','개')}${stat('수정',diff.filter(d=>d.kind==='수정').length,'settings','개')}${stat('삭제',diff.filter(d=>d.kind==='삭제').length,'file','개')}${stat('입력 오류',errors.length,'shield','개')}</div><section class="panel">${panelHead('변경사항','compare',badge('메모리 상태 비교'))}<div class="table-wrap"><table><thead><tr><th>변경 유형</th><th>설정 키</th><th>이전 값</th><th>변경 값</th></tr></thead><tbody>${diff.map(d=>`<tr><td>${badge(d.kind,d.kind==='삭제'?'red':'')}</td><td><code>${escape(d.key)}</code></td><td>${escape(d.before)}</td><td class="value-highlight">${escape(d.after)}</td></tr>`).join('')||'<tr><td colspan="4" class="empty">변경사항이 없습니다. 설정을 편집하면 여기에 표시됩니다.</td></tr>'}</tbody></table></div><div class="panel-body"><div class="notice ${errors.length?'warning':'success'}">${errors.length?errors.map(escape).join('<br>'):'데모 필수값 검사를 통과했습니다. 공식 TOML 파서·스키마·revision 검증은 연결되지 않았습니다.'}</div><h3 class="code-header">TOML 변경 미리보기</h3><pre>${escape(diff.filter(d=>d.key!=='mcp_servers').map(d=>`${d.before===undefined?'':`- ${d.key} = ${JSON.stringify(d.before)}\n`}${d.after===undefined?'':`+ ${d.key} = ${JSON.stringify(d.after)}`}`).join('\n')||'# 일반 설정 변경 없음')}${diff.some(d=>d.key==='mcp_servers')?'\n\n'+escape(servers.map(serverToml).join('\n\n')):''}</pre><div class="notice warning">적용 시 현재 상태를 메모리 백업으로 보관합니다. 실제 config.toml 및 SQLite에는 저장되지 않으며 새로고침하면 초기화됩니다.</div></div><div class="editor-footer"><span>대상: ${scopeLabel(targets[state.scope].scope)}</span><button class="primary" data-action="commit" ${!diff.length||errors.length?'disabled':''}>${icon('save')}데모 저장 확정</button></div></section>`;}
  function backup() {return `${head(...routes.backup,button('백업 생성','create-backup','primary','plus'))}${scopeBar()}<div class="two-columns"><section class="panel">${panelHead('현재 대상 설정 파일','file')}<div class="panel-body">${dataRow('대상',escape(path(state.scope)),'folder')}${dataRow('백업 수',`${state.backups.filter(b=>b.scope===state.scope).length}개`,'database')}${dataRow('저장 위치','브라우저 메모리 · 휘발성','shield')}</div></section><section class="panel">${panelHead('백업 정책','gear')}<div class="panel-body">${dataRow('저장 전 자동 백업',badge('항상 켜짐','green'))}${dataRow('보관 방식','이 탭을 새로고침할 때까지')}${dataRow('보호 범위','데모 상태만 보관')}</div></section></div><div class="notice warning">복원 전 변경사항을 비교하고 현재 상태를 백업합니다. 실제 파일 백업 및 복원 기능이 아닙니다.</div><section class="panel">${panelHead('백업 이력','clock',badge('메모리 전용','gray'))}<div class="table-wrap"><table><thead><tr><th>백업 시각</th><th>범위</th><th>설명</th><th>설정 항목</th><th>작업</th></tr></thead><tbody>${state.backups.map((b,i)=>[b,i]).filter(([b])=>b.scope===state.scope).map(([b,i])=>`<tr><td>${escape(b.time)}</td><td>${badge(scopeLabel(targets[b.scope].scope))}</td><td>${escape(b.reason)}</td><td>${Object.keys(b.values).length}개</td><td><div class="actions">${button('비교 및 복원',`restore:${i}`,'small')}${button('삭제',`delete-backup:${i}`,'small danger')}</div></td></tr>`).join('')||'<tr><td colspan="5" class="empty">아직 백업이 없습니다. 백업을 생성하거나 변경사항을 저장하세요.</td></tr>'}</tbody></table></div></section>`;}
  function appSettings() {return `${head(...routes.app)}<section class="panel setting-card">${panelHead('애플리케이션 환경','gear',badge('프로토타입'))}<div class="panel-body"><div class="tabs">${['일반','MCP 연결'].map(tab=>button(tab,`app-tab:${tab}`,state.appTab===tab?'active':'')).join('')}</div>${state.appTab==='일반'?`${dataRow('Codex CLI 버전','미감지 · 네이티브 연동 필요','cube')}${dataRow('설정 스키마','데모 필드 집합 · 공식 검증 미연결','file')}${dataRow('데이터 보관','탭 새로고침 시 초기화','database')}${dataRow('외부 통신','사용하지 않음','shield')}<div class="notice">이 프로토타입은 외부 의존성 없이 실행됩니다. 실제 파일 선택, 버전 감지, 스키마 다운로드 및 DB 저장은 연결되지 않았습니다.</div>${button('실행 범위 안내','about','','file')}`:`<div class="field-row"><label for="bridge">자체 MCP 연결<small>기본 비활성 · 활성화 UI의 데모입니다.</small></label><label class="switch"><input id="bridge" type="checkbox" ${state.bridge?'checked':''}>${state.bridge?'데모 활성화':'비활성화'}</label></div>${dataRow('연결 방식','STDIO · 로컬 전용','server')}${dataRow('연결 클라이언트','없음','cube')}${dataRow('대기 중 변경 요청','없음','clock')}<div class="notice warning">실제 브리지 프로세스를 실행하거나 권한을 부여하지 않습니다. AI 변경 제안·승인·감사 이력은 백엔드 연결 후 제공됩니다.</div><h3 class="code-header">등록 설정 예시</h3><pre>[mcp_servers.codex_control_center]\ncommand = "/absolute/path/codex-control-center"\nargs = ["mcp", "--stdio"]</pre><div class="code-header">${button('등록 예시 복사','copy-registration')}</div>`}</div></section>`;}
  function addBackup(reason) {state.backups.unshift({scope:state.scope,values:DemoModel.clone(state.originals[state.scope]),servers:DemoModel.clone(savedServers),time:new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}),reason});}
  function resetDraft() {state.drafts[state.scope]=DemoModel.clone(state.originals[state.scope]);servers.splice(0,servers.length,...DemoModel.clone(savedServers));state.server=0;render();}
  async function copy(text) {try{if(!navigator.clipboard)throw new Error('unavailable');await navigator.clipboard.writeText(text);toast('클립보드에 복사했습니다.');}catch{modal('복사할 내용',`<p>클립보드 권한을 사용할 수 없습니다. 아래 내용을 선택해 복사하세요.</p><textarea readonly aria-label="복사할 내용">${escape(text)}</textarea>`,'<button value="cancel">닫기</button>');}}
  function serverErrors(){return servers.flatMap((s,i)=>[...(!s.name.trim()?['서버 이름을 입력하세요.']:[]),...(servers.some((v,j)=>j!==i&&v.name===s.name)?['서버 이름이 중복됩니다.']:[]),...(!Number.isFinite(s.timeout)||s.timeout<1||s.timeout>3600?['타임아웃은 1~3600초로 입력하세요.']:[]),...(s.transport==='stdio'&&!s.command?.trim()?['명령어를 입력하세요.']:[]),...(s.transport==='http'&&!/^https?:\/\/[^\s/]+(?:\/[^\s]*)?$/.test(s.url||'')?['올바른 HTTP URL을 입력하세요.']:[])]);}
  function guardScope(scope,remove=null) {
    if(!available(scope))return;
    if(scope===state.scope&&!remove){if(targets[scope].scope==='project')state.compareTarget=scope;navigate('settings');return;}
    if(changes().length){
      proposedTransition={target:scope,remove};
      modal('저장하지 않은 변경사항이 있습니다.','<p>현재 초안을 검토해 저장한 뒤 이동하거나, 변경을 버리고 이동하거나 취소하세요. 등록 해제는 실제 파일을 삭제하지 않습니다.</p>','<button value="cancel">취소</button>'+button('버리고 이동',`discard-scope:${scope}`,'danger')+button('검토 저장 후 이동','review-scope','primary'));
      $('#scope').value=state.scope;
    }else finishTransition({target:scope,remove});
  }
  document.addEventListener('click',event=>{const target=event.target.closest('[data-action]');if(!target)return;const [action,...rest]=target.dataset.action.split(':');const arg=rest.join(':');const server=servers[state.server];
    if(action==='nav'){if(arg==='review'&&serverErrors().length){toast(serverErrors()[0],true);return;}navigate(arg);}
    else if(action==='open'){if(available(arg))guardScope(arg);}
    else if(action==='add-project')modal('프로젝트 등록 데모','<p>실제 폴더를 확인하지 않습니다. 입력 경로와 예시 설정은 이 탭의 메모리에만 보관합니다.</p><label for="project-name">프로젝트 이름</label><input id="project-name" autocomplete="off"><label for="project-root">프로젝트 루트 절대 경로</label><input id="project-root" placeholder="D:/demo/my-project" autocomplete="off"><p class="error-text" id="target-error" role="alert"></p>','<button value="cancel">취소</button>'+button('데모 등록','confirm-add-project','primary'));
    else if(action==='confirm-add-project'){
      const name=$('#project-name').value.trim();const root=normalizePath($('#project-root').value);
      if(!name||!$('#project-root').value.trim()){$('#target-error').textContent='이름과 경로를 입력하세요.';return;}
      if(!root){$('#target-error').textContent='올바른 절대 경로를 입력하세요.';return;}
      const configPath=root.replace(/\/$/,'')+'/.codex/config.toml';
      if(Object.values(targets).some(t=>t.registered&&t.scope!=='file'&&pathKey(t.configPath)===pathKey(configPath))){$('#target-error').textContent='이미 등록된 설정 경로입니다.';return;}
      const id=registerTarget(name,root,configPath);if(!state.recent.includes(id))state.recent.push(id);
      closeModal();render();toast('프로젝트를 메모리에 등록했습니다. 실제 폴더 확인은 하지 않았습니다.');
    }
    else if(action==='change-target')modal('편집 대상 변경',`<p>등록된 데모 대상 중 하나를 선택하세요.</p><label for="target-choice">편집 대상</label><select id="target-choice">${targetOptions(state.scope)}</select>`,'<button value="cancel">취소</button>'+button('대상 선택','confirm-target','primary'));
    else if(action==='confirm-target'){const id=$('#target-choice').value;closeModal();guardScope(id);}
    else if(action==='confirm-file'){
      const configPath=normalizePath($('#config-path').value);
      if(!configPath||!configPath.toLowerCase().endsWith('.toml')||/[\\/]$/.test($('#config-path').value.trim())){$('#target-error').textContent='파일명이 포함된 TOML 설정 파일의 절대 경로를 입력하세요.';return;}
      const existing=Object.values(targets).find(t=>pathKey(t.configPath)===pathKey(configPath));
      const id=existing?existing.id:registerTarget('파일 · '+configPath.split('/').pop(),configPath.slice(0,configPath.lastIndexOf('/'))||'/',configPath,'file');
      targets[id].registered=true;if(!state.recent.includes(id))state.recent.push(id);
      closeModal();$('#scope').innerHTML=targetOptions(state.scope);guardScope(id);
    }
    else if(action==='create-target'&&available(arg))modal('설정 생성 확인',`<p>대상: <strong>${escape(targets[arg].name)}</strong><br><span class="mono">${escape(path(arg))}</span></p><p>확인한 뒤에만 비어 있는 데모 설정을 메모리에 생성합니다. 실제 파일의 존재 여부 확인이나 생성은 하지 않습니다.</p>`,'<button value="cancel">취소</button>'+button('메모리 설정 생성',`confirm-create:${arg}`,'primary'));
    else if(action==='confirm-create'&&available(arg)){
      if(!targets[arg].exists)targets[arg].exists=true;
      closeModal();guardScope(arg);
    }
    else if(action==='remove-target'&&available(arg)&&arg!=='global')modal('프로젝트 등록 해제',`<p><strong>${escape(targets[arg].name)}</strong> 등록만 해제합니다. 실제 파일은 삭제하지 않습니다.</p><p>이 탭의 저장 상태와 백업은 같은 경로를 다시 등록하면 재사용합니다.</p>`,'<button value="cancel">취소</button>'+button('등록만 해제',`confirm-remove:${arg}`,'danger'));
    else if(action==='confirm-remove'&&available(arg)&&arg!=='global'){
      closeModal();if(arg===state.scope)guardScope('global',arg);else{removeRegistration(arg);render();}
    }
    else if(action==='category'){state.category=arg;state.settingQuery='';render();}
    else if(action==='server'){state.server=Number(arg);render();}
    else if(action==='mcp-tab'){state.mcpTab=arg;render();}
    else if(action==='skill'){state.skill=Number(arg);render();}
    else if(action==='skill-tab'){state.skillTab=arg;render();}
    else if(action==='compare-filter'){state.compareFilter=arg;render();}
    else if(action==='compare-key'){state.compareKey=arg;render();}
    else if(action==='app-tab'){state.appTab=arg;render();}
    else if(action==='copy-toml')void copy(DemoModel.toml(current()));
    else if(action==='copy-registration')void copy('[mcp_servers.codex_control_center]\ncommand = "/absolute/path/codex-control-center"\nargs = ["mcp", "--stdio"]');
    else if(action==='choose-file')modal('설정 파일 경로 입력 데모','<p>실제 파일을 선택하거나 존재 여부를 검사하지 않습니다. 임의 절대 경로의 휘발성 예시 설정을 만듭니다.</p><label for="config-path">설정 파일 절대 경로</label><input id="config-path" placeholder="/home/demo/.codex/config.toml" autocomplete="off"><p class="error-text" id="target-error" role="alert"></p>', '<button value="cancel">취소</button>'+button('데모 대상 열기','confirm-file','primary'));
    else if(action==='modal-open'){closeModal();if(state.scope!==arg){guardScope(arg);if(state.scope!==arg)return;}navigate('settings');}
    else if(action==='reset')modal('초안을 초기화하시겠습니까?','<p>현재 대상의 일반 설정 초안과 MCP 변경사항을 마지막 데모 저장 상태로 되돌립니다.</p>','<button value="cancel">취소</button>'+button('초기화','confirm-reset','danger'));
    else if(action==='confirm-reset'){closeModal();resetDraft();toast('초안을 초기화했습니다.');}
    else if(action==='discard-scope'){const transition=proposedTransition||{target:arg};closeModal();resetDraft();finishTransition(transition);}
    else if(action==='review-scope'){const transition=proposedTransition;closeModal();pendingTransition=transition;navigate('review');}
    else if(action==='recent-remove'){state.recent=state.recent.filter(scope=>scope!==arg);render();toast('최근 예시 목록에서 제거했습니다.');}
    else if(action==='add-server'||action==='duplicate-server')modal(action==='add-server'?'MCP 서버 추가':'MCP 서버 복제',`<label for="new-server">새 서버 이름</label><input id="new-server" required placeholder="예: my-server" value="${action==='duplicate-server'?escape(server.name+'-copy'):''}"><p class="error-text" id="server-error"></p><p>추가 후 연결 설정을 편집하세요. 실제 서버는 실행하지 않습니다.</p>`,'<button value="cancel">취소</button>'+button('초안에 추가',action==='add-server'?'confirm-add-server':'confirm-duplicate-server','primary'));
    else if(action==='confirm-add-server'||action==='confirm-duplicate-server'){const name=$('#new-server').value.trim();if(!name||servers.some(s=>s.name===name)){$('#server-error').textContent='이름을 입력하거나 중복되지 않는 이름을 사용하세요.';return;}servers.push(action==='confirm-duplicate-server'?{...DemoModel.clone(server),name}:{name,transport:'stdio',command:'',args:[],enabled:true,timeout:60});state.server=servers.length-1;closeModal();navigate('mcp');}
    else if(action==='delete-server')modal('서버 설정 삭제',`<p><strong>${escape(server.name)}</strong> 서버를 초안에서 삭제하시겠습니까? 실제 파일에는 영향을 주지 않습니다.</p>`,'<button value="cancel">취소</button>'+button('삭제','confirm-delete-server','danger'));
    else if(action==='confirm-delete-server'){servers.splice(state.server,1);state.server=Math.max(0,state.server-1);closeModal();render();}
    else if(action==='add-arg'){server.args.push('');render();}
    else if(action==='remove-arg'){server.args.splice(Number(arg),1);render();}
    else if(action==='up-arg'){const i=Number(arg);if(i>0)[server.args[i-1],server.args[i]]=[server.args[i],server.args[i-1]];render();}
    else if(action==='confirm-transport'){const next=target.dataset.transport;if(next==='http'){delete server.command;server.args=[];server.url='';}else{delete server.url;delete server.bearer_token_env_var;server.command='';server.args=[];}server.transport=next;closeModal();render();}
    else if(action==='commit'){if(!changes().length)return;const errors=[...DemoModel.validate(current()),...serverErrors()];if(errors.length){toast(errors[0],true);return;}target.disabled=true;addBackup('데모 저장 전 자동 백업');state.originals[state.scope]=DemoModel.clone(current());savedServers=DemoModel.clone(servers);if(pendingTransition)finishTransition(pendingTransition);else render();toast('데모 상태를 저장했습니다. 실제 파일은 변경되지 않았습니다.');}
    else if(action==='create-backup'){addBackup('수동 데모 백업');render();toast('메모리 백업을 생성했습니다.');}
    else if(action==='restore'){const b=state.backups[Number(arg)];const diff=DemoModel.diff(current(),b.values);modal('백업 비교 및 복원',`<p>대상: ${escape(path(b.scope))}<br>백업 시각: ${escape(b.time)}</p><pre>${escape(diff.map(d=>`${d.key}: ${d.before??'미설정'} → ${d.after??'미설정'}`).join('\n')||'일반 설정 차이 없음')}\nMCP 서버: ${servers.length}개 → ${b.servers.length}개</pre><div class="notice warning">현재 초안은 대체됩니다. 현재 저장 상태는 복원 전에 메모리 백업으로 남깁니다.</div>`,'<button value="cancel">취소</button>'+button('데모 복원',`confirm-restore:${arg}`,'primary'));}
    else if(action==='confirm-restore'){const b=DemoModel.clone(state.backups[Number(arg)]);addBackup('복원 전 자동 백업');state.originals[state.scope]=DemoModel.clone(b.values);state.drafts[state.scope]=DemoModel.clone(b.values);servers.splice(0,servers.length,...b.servers);savedServers=DemoModel.clone(servers);state.server=0;closeModal();render();toast('데모 상태를 복원했습니다.');}
    else if(action==='delete-backup')modal('백업 삭제','<p>선택한 메모리 백업만 삭제합니다. 원본이나 다른 백업에는 영향을 주지 않습니다.</p>','<button value="cancel">취소</button>'+button('삭제',`confirm-delete-backup:${arg}`,'danger'));
    else if(action==='confirm-delete-backup'){state.backups.splice(Number(arg),1);closeModal();render();}
    else if(action==='enable-bridge'){state.bridge=true;closeModal();render();toast('데모 스위치만 활성화했습니다. 실제 MCP는 연결되지 않습니다.');}
    else if(action==='about')showHelp();
  });
  document.addEventListener('submit',event=>{if(event.target.closest('#modal')&&event.submitter?.dataset.action)event.preventDefault();});
  document.addEventListener('input',event=>{const el=event.target;if(el.dataset.setting){const key=el.dataset.setting;if(el.tagName==='SELECT'&&el.value==='__unset')delete current()[key];else current()[key]=el.value;updateStatus();if($('#toml-preview'))$('#toml-preview').textContent=DemoModel.toml(current());const errors=DemoModel.validate(current());$('#validation-message').textContent=errors.join(' ');$('#validation-message').className='error-text';}
    if(el.dataset.server&&el.dataset.server!=='transport'){servers[state.server][el.dataset.server]=el.type==='checkbox'?el.checked:el.type==='number'?Number(el.value):el.value;updateStatus();updateServerPreview();}
    if(el.dataset.arg!==undefined){servers[state.server].args[Number(el.dataset.arg)]=el.value;updateStatus();updateServerPreview();}
    const searches={'setting-search':'settingQuery','server-search':'serverQuery','skill-search':'skillQuery','compare-search':'compareQuery'};if(searches[el.id]){const id=el.id,pos=el.selectionStart;state[searches[id]]=el.value;render();const next=$('#'+id);next.focus();next.setSelectionRange(pos,pos);}
  });
  document.addEventListener('change',event=>{const el=event.target;if(el.id==='scope')guardScope(el.value);if(el.id==='compare-target'){state.compareTarget=el.value;render();}if(el.dataset.server==='transport'){const server=servers[state.server],next=el.value;el.value=server.transport;modal('전송 방식을 변경하시겠습니까?',`<p>${next==='http'?'command, args':'url, bearer_token_env_var'} 필드가 제거됩니다. 취소하면 기존 방식을 유지합니다.</p>`,'<button value="cancel">취소</button>'+`<button type="button" class="primary" data-action="confirm-transport" data-transport="${next}">변경</button>`);}
    else if(el.dataset.server)render();if(el.id==='bridge'){if(el.checked){el.checked=false;modal('MCP 연결 데모 활성화','<p>실제 연결은 생성하지 않습니다. 제품에서는 사용자 승인과 대상별 권한 설정이 필요합니다.</p>','<button value="cancel">취소</button>'+button('데모 활성화','enable-bridge','primary'));}else{state.bridge=false;render();}}
  });
  function showHelp(){modal('프로토타입 실행 범위','<p>제공된 사양과 이미지에 맞춘 HTML·CSS·JavaScript 인터랙티브 프로토타입입니다.</p><div class="notice">설정 편집 → 변경 검토 → 데모 저장 → 백업 복원을 체험할 수 있습니다.</div><p>모든 경로·스킬·서버는 예시입니다. 실제 파일 접근, CLI 실행, 네트워크 요청, SQLite 저장 및 공식 스키마 검증은 수행하지 않습니다. 새로고침하면 데모 상태가 초기화됩니다.</p>','<button value="cancel">확인</button>');}
  $('#help').addEventListener('click',showHelp);
  window.addEventListener('beforeunload',event=>{if(anyDirty()){event.preventDefault();event.returnValue='';}});
  window.addEventListener('hashchange',()=>navigate(location.hash.slice(1)));
  navigate(location.hash.slice(1)||'dashboard');
}
