const $ = id => document.getElementById(id);
const bridge = window.AstrBotPluginView;
const fields = {facts:'事实',preferences:'偏好',relationship:'关系与经历',agreements:'约定待办',notes:'其他 · 灵魂水晶'};
let state, tab=null, dirty=false, busy=false;
function say(text,error=false){if(tab==='life'){$('accessNote').textContent=text;$('accessNote').classList.toggle('error',error);}$('notice').hidden=!error&&(text==='当前仅编辑本机记录。'||text==='处理中…');$('notice').textContent=text; $('notice').classList.toggle('error',error);}
// AstrBot embeds this page without allow-modals. Native confirm silently returns false.
function ask(message,accept='确认',cancel='取消',content=null,canSave=false){
  const dialog=$('decision');
  if(dialog.open)return Promise.resolve(false);
  dialog.classList.toggle('withSave',canSave);
  $('decisionTitle').textContent=canSave?'有未保存的修改':'确认操作';
  $('saveCurrent').hidden=!canSave;
  $('accept').classList.toggle('ghost',canSave);
  $('decisionBody').textContent=message;
  if(content)$('decisionBody').append(content);
  $('accept').textContent=accept;$('decline').textContent=cancel;
  $('decisionBody').scrollTop=0;
  dialog.returnValue='';
  return new Promise(resolve=>{
    const finish=value=>{dialog.close();resolve(value);};
    $('accept').onclick=()=>{if(!content||[...content.querySelectorAll('input')].every(n=>n.reportValidity()))finish(true);};
    $('decline').onclick=()=>finish(false);
    $('saveCurrent').onclick=canSave?()=>finish('save'):null;
    dialog.oncancel=event=>{event.preventDefault();finish(false);};
    dialog.showModal();
  });
}
// Only offer an unambiguous settings save. A draft post, file import,
// pending memory card or alarm must never be published/approved by leaving.
function currentSaveButton(){
  if(tab==='space'&&$('draft').value)return null;
  if(tab==='gallery'&&($('stickerFile').files.length||$('stickerKey').value||hasRowDraft()||!hasSettingDraft()))return null;
  if(tab==='journal'){
    const echo=$('echoPanel').classList.contains('edited'),writing=$('writingPanel').classList.contains('edited');
    return echo?$('saveEcho'):writing?$('saveWriting'):null;
  }
  if(tab==='memory'){
    if(knowledgeDirty)return otherDirty||identityDirty||$('cards').querySelector('[data-edited]')?null:$('saveKnowledge');
    if($('cards').querySelector('[data-edited]'))return null;
    if(identityDirty)return otherDirty?null:$('saveIdentity');
    const textChanged=previewLoaded||Object.keys(fields).some(k=>$(k).value!==(state.book.memory[k]||''));
    return $(textChanged?'saveMemory':'savePolicy');
  }
  const id={life:'settings',personal:'savePersonal',privacy:'savePrivacy',trail:'saveTrail',history:'saveHistory',gallery:'saveGallery',space:'saveZone',profile:'saveSign'}[tab];
  return id?$(id):null;
}
async function discard(leaving=false){
  if(!dirty)return true;
  const button=leaving?currentSaveButton():null;
  if(!button||button.matches(':disabled'))return ask('有未保存的修改，确定要放弃吗？','放弃修改','继续编辑');
  const choice=await ask(`要先保存「${$('currentPage').textContent}」的修改吗？`,'放弃修改','继续编辑',null,true);
  if(choice!=='save')return choice;
  // Reuse the page's validation, consent dialogs and revision checks. Only
  // a successful save clears dirty; cancellation/errors keep the form open.
  await button.onclick();
  if(tab==='journal'&&button===$('saveEcho')&&!$('echoPanel').classList.contains('edited')&&$('writingPanel').classList.contains('edited')){
    await $('saveWriting').onclick();
  }
  return !dirty && !busy;
}
const sections=[...$('rail').querySelectorAll('[data-tab]')];
for(const b of sections)b.setAttribute('aria-controls',b.dataset.tab);
const narrow=matchMedia('(max-width: 720px)');
function closeRail(){
  if(!$('drawer').open)return;
  $('drawer').close();$('railHost').append($('rail'));$('menuOpen').setAttribute('aria-expanded','false');
}
$('menuOpen').onclick=()=>{
  $('drawer').append($('rail'));$('drawer').showModal();$('menuOpen').setAttribute('aria-expanded','true');
  $('rail').querySelector('[aria-current]')?.focus();
};
$('drawer').oncancel=e=>{e.preventDefault();closeRail();};
$('drawer').onclick=e=>{if(e.target===$('drawer')&&e.clientX>$('drawer').getBoundingClientRect().right)closeRail();};
$('menuClose').onclick=closeRail;narrow.addEventListener('change',closeRail);
function show(id){
  tab=id;
  for(const b of sections){
    const selected=b.dataset.tab===id;
    $(b.dataset.tab).hidden=!selected;
    b.setAttribute('aria-pressed',String(selected));
    if(selected){b.setAttribute('aria-current','page');$('currentPage').textContent=b.textContent;}
    else b.removeAttribute('aria-current');
    b.disabled=b.dataset.tab!=='hub'&&$('work').hidden;
  }
  showPane(id);
  if(id==='gallery'&&!$('tools').disabled)loadShelf();
  if(id==='history'&&!historyReady)drawHistory();
}
async function navigate(id){
  closeRail();
  if(!state||busy||id===tab||!(await discard(true)))return false;
  if(dirty)render(state);
  if(!state.notice&&!state.settings.revoked&&state.paired&&state.settings.role&&!state.book.failed)$('notice').hidden=true;
  show(id);$('content').scrollTop=0;ensureProfile();
  if(id==='history')$('lines').scrollTop=$('lines').scrollHeight;
  return true;
}
function roleName(){const s=state.settings;return state.book.nickname||s.roles?.find(r=>r.id===s.role)?.name||'同行者';}
function options(id,list,value){$(id).replaceChildren(...list.map(x=>new Option(x.name,x.id)));if(list.some(x=>x.id===value))$(id).value=value;}
for(const [key,title] of Object.entries(fields)){
  const label=document.createElement('label'),area=document.createElement('textarea');
  label.textContent=title;area.id=key;area.rows=3;label.append(area);$('table').append(label);
}
function editMemory(m){for(const key of Object.keys(fields))$(key).value=m[key]||'';drawNotes();}
const limitTypes={guest:'访客和群聊',initiative:'主动消息',extra:'约定、整理、写作与轨迹',zone:'自动空间互动'};
const flags={poke:'poke',merge:'merge',proactive:'proactive',unsaid:'unsaid',guests:'guests',split:'split',casualBubbles:'casual_bubbles',avoidRepeat:'avoid_repeat',autoSummary:'auto_summary'};
const make=(tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=text;e.className=cls;return e;};
function showItems(field,rows,empty){
  const section=$(field);section.replaceChildren();
  if(!rows.length)section.append(make('p',empty,'empty'));
  for(const row of rows){
    const item=make('article'),head=make('div','','row');
    const label=field==='stars'?row.label+' · '+row.at:field==='alarms'?(row.daily?'每天 · ':'一次 · ')+row.at.replace('T',' '):row.key;
    const del=make('button',field==='alarms'?'取消约定':'移除','text danger');
    del.onclick=async()=>(await discard())&&await ask('确定'+del.textContent+'？')&&act('remove',{field,id:row.id});
    head.append(make('span',label),del);item.append(head);
    item.append(make('strong',row.text));
    section.append(item);
  }
}
function filterStars(){
  const q=$('search').value.trim().toLowerCase();
  showItems('stars',state.book.stars.filter(x=>x.text.toLowerCase().includes(q)),q?'没有找到匹配的珍藏。':'在近聊旁点「珍藏」，把喜欢的话留在这里。');
}
const limitDefaults={guest:20,initiative:4,extra:4,zone:6};
function limitField(id,title,initial,fallback,min){
  const box=make('div','','limitField'),label=make('label',title),number=make('input');
  const toggle=make('label','','check'),free=make('input');
  number.type='number';number.id=id;number.min=min;number.max=999999;number.required=true;
  free.type='checkbox';free.id=id+'_free';free.checked=initial<min;
  number.value=free.checked?fallback:initial;
  const refresh=()=>{number.disabled=free.checked;number.hidden=free.checked;};
  free.onchange=refresh;refresh();label.append(number);toggle.append(free,'不限');box.append(label,toggle);
  return box;
}
function renderRates(rates){
  const box=$('hostRates');box.replaceChildren();
  if(!rates?.length)box.append(make('p','暂时无法读取速率。请在 AstrBot 的配置文件中查看「速率限制」。'));
  for(const row of rates||[]){
    const item=make('div','','rateItem'),{profile,count,seconds,strategy}=row;
    const scope=row.label+(row.total>1?`等 ${row.total} 个会话`:'');
    const current=count<=0?'不限':`每 ${seconds} 秒 ${count} 条，超出后${strategy==='stall'?'排队等待':'丢弃'}`;
    item.append(make('strong',current),make('p',`${profile} · ${scope}`));
    if(row.editable){
      const edit=make('button','调整接收速度');edit.type='button';
      edit.onclick=async()=>{
        if(dirty)return say('请先保存互动设置，再调整 AstrBot 接收速度。',true);
        const field=limitField('rateCount',`每 ${seconds} 秒最多接收的条数`,count,30,1);
        if(!await ask(`配置：${profile}\n当前：${current}\n\n此配置下所有会话、Bot 和插件都会受影响。不限可能增加排队压力和模型费用。不会修改企鹅每日用量。`,'确认调整','取消',field))return;
        const next=$('rateCount_free').checked?0:Number($('rateCount').value);
        if(next===Math.max(0,count))return say('接收速度没有变化。');
        await act('set_rate',{expected:row,count:next,confirmed:true},result=>{
          state.revision=result.revision;state.access=result.access;renderAccess(result.access);
          say(`已更新「${profile}」的 AstrBot 接收速度。`);
        });
      };
      item.append(edit);
    }else item.append(make('p','请到 AstrBot 对应配置的「速率限制」中调整。'));
    box.append(item);
  }
}
function showMerge(){
  const seconds=Number($('mergeSeconds').value), count=Number($('mergeCount').value);
  $('mergeExample').textContent=!seconds||!count||!$('mergeSeconds').validity.valid||!$('mergeCount').validity.valid?'请填 1–15 秒、2–20 条。':
    `每条新消息重新计时，${$('mergeSmart').checked?'以 '+seconds+' 秒为基准浮动':'停顿 '+seconds+' 秒就回'}。最多等 ${seconds*3} 秒，满 ${count} 条提前结束。生成或打字时收到的新消息排到下一轮。`;
}
for(const id of ['mergeSmart','mergeSeconds','mergeCount'])$(id).oninput=showMerge;
function renderExtra(s,b,hours,meter){
  const d=s.debounce??{};
  $('mergeGuest').checked=!!d.guest;$('mergeGroup').checked=!!d.group;$('mergeSmart').checked=d.smart??true;
  $('mergeSeconds').value=d.seconds??2;$('mergeCount').value=d.count??6;showMerge();
  for(const [id,k] of Object.entries(flags))$(id).checked=!!(id==='merge'?s[k]:b[k]);
  options('postHour',hours,String(b.zone.hour));showPostWindow();$('lastTask').textContent=b.last_task;
  $('bubbleMax').value=b.bubble_max??4;
  $('typingSpeed').value=b.typing_speed??4;showSpeed();
  $('casualBubbles').disabled=$('bubbleMax').disabled=!b.split;
  $('guestCooldown').value=s.guest_cooldown??0;
  $('penguinOnly').checked=!!s.penguin_only;
  const version=s.roles?.find(r=>r.id===s.role)?.groupVersion;
  $('groupCardPanel').hidden=!version;
  $('groupCard').checked=!!version&&s.group_roles?.[s.role]===version;
  $('limits').replaceChildren();
  for(const [key,title] of Object.entries(limitTypes)){
    $('limits').append(limitField('limit_'+key,`${title} · 已用 ${meter?.used[key]??0} 次`,meter?.limits[key]??0,limitDefaults[key],0));
  }
  $('nickname').value=b.nickname;
  $('rules').value=b.rules.map(r=>r.key+'：'+r.note).join('\n');
  $('review').hidden=!b.preview;
  for(const id of ['stickerFile','stickerKey','when','alarmText'])$(id).value='';
  $('daily').checked=false;
  $('alarmTotal').textContent=b.alarms.length+' / 12';$('starTotal').textContent=b.stars.length+' / 60';
  showItems('alarms',b.alarms,'还没有约定。也可以私聊发「约定 明天 19:30 去看海」。');
  fillGallery(b,s);filterStars();
  const plan=b.signature,used=meter?.signatures||0;
  $('signTitle').textContent='自动换签名 · '+(s.roles?.find(r=>r.id===s.role)?.name||'当前角色');
  $('signCount').textContent='今天已用 '+used+' / '+plan.limit+' 次';
  $('signInterval').value=plan.interval;$('signUnit').value=plan.unit;$('signLimit').value=plan.limit;
  $('saveSign').textContent=plan.enabled?'保存新频率':'开启自动换签名';
  $('disableSign').hidden=!plan.enabled&&!plan.due;
  const status=!plan.enabled?'未开启':!s.enabled?'同行已暂停':used>=plan.limit?'今日次数已用完':
    plan.due*1000<=Date.now()?'等待可用时段':'下次预计 '+new Date(plan.due*1000).toLocaleString();
  $('signStatus').textContent=status+(plan.last?' · '+plan.last:'');
  estimateSign();
  const z=b.zone;
  $('zoneTitle').textContent='QQ 空间 · '+(s.roles?.find(r=>r.id===s.role)?.name||'当前角色');
  $('zoneStatus').textContent=z.last||'未开启自动互动。';
  $('visibility').value=String(z.visibility);$('zoneAllow').value=z.allow.join('，');
  for(const [key,id] of Object.entries(zoneFlags))$(id).checked=z[key];
  $('draft').value='';
  const rooms=state.sessions||[];
  $('sessionTitle').textContent='访客会话 · '+rooms.length+' / 64';$('sessions').replaceChildren();
  for(const room of rooms){
    const row=make('div','','row'),button=make('button','单独清空','text danger');
    button.onclick=async()=>(await discard())&&await ask('只清空这份临时上下文？')&&act('clear_session',{id:room.id});
    row.append(make('span',(room.group?'群 '+room.group+' · ':'私聊 · ')+room.sender+' · '+room.count+' 条'),button);$('sessions').append(row);
  }
}
let bots, routes=[];
function showDelivery(routes){
  const box=$('deliveryChecks');box.replaceChildren();
  const hints={
    plugin:'插件 → 可用插件：选中「南方度假企鹅」（astrbot_plugin_aethermate）。',
    disabled:'插件 → 禁用的插件：企鹅被禁用，请先确认本配置是否应启用它。',
    whitelist:'访问控制 → 白名单 → 白名单 ID 列表：缺少这条私聊，请添加下面的完整 ID。',
    blacklist:'访问控制 → 黑名单：这条私聊已被拦截，请管理员核对。',
    unknown:'未能读取此会话的配置。请手动检查可用插件和私聊白名单。'
  };
  for(const {platform,bot,issues,session,profile} of routes){
    if(!issues.length)continue;
    const panel=make('div','','delivery-warning');
    panel.append(make('strong',`入口 ${platform} · ${bot?'Bot '+bot:'未确认号码'} · ${issues.includes('unknown')?'需核对':'AstrBot 拦截了私聊'}`));
    panel.append(make('p',profile?`这条私聊使用的是「${profile}」。`:'打开 AstrBot「配置文件」，检查这条私聊实际使用的配置：'));
    for(const key of issues)panel.append(make('p',hints[key]));
    if(issues.includes('whitelist')||issues.includes('blacklist'))panel.append(make('code',session));
    panel.append(make('p','如果其他机器人也在用这份配置，可给本入口单独新建配置。保存后点「重新读取」。'));
    box.append(panel);
  }
  box.hidden=!box.childElementCount;
}
function showConnection({admin,pairedBot,routes:updated}){
  if(updated)routes=updated;
  showDelivery(routes);
  $('connection').hidden=false;
  $('adminNumber').textContent=admin||'未填写';
  $('botNumbers').textContent=bots?.length?bots.join('、'):bots===null?'尚未创建 QQ 入口':'暂未读到号码';
  let message;
  if(!admin) message='请在企鹅插件配置里填写你自己的 QQ 号，不要填 Bot 的号。';
  else if(bots===null) message='还没有 QQ 入口，请按引导的「入口」章节配置。';
  else if(routes.some(r=>r.issues.length && (!bots?.length||r.bot)))message='先核对下方的配置提示。接入端在线不等于插件能收到消息。';
  else if(!bots?.length) message='已有接收入口，但未确认 Bot。请检查接入端的账号和 WS 客户端，再点「重新读取」。若有多个账号，用「同行自检」核对。';
  else if(bots.includes(admin)) message='管理员和 Bot 不能是同一个 QQ。请核对插件配置和接入端登录账号。';
  else if(pairedBot && !bots.includes(pairedBot)) message=`已授权的 Bot 是 ${pairedBot}，与当前接入的号码不同。请检查接入端，换号需重新配对。`;
  else if(pairedBot) message=`已配对 Bot：${pairedBot}。切换 QQ 登录不会自动转移授权。`;
  else message=`请用 ${admin} 私聊 ${bots.length===1?bots[0]:'上方要扮演角色的 Bot'}。如果号码不对，先在接入端换号，再点「重新读取」。`;
  $('routeHint').textContent=message;
}
function showStatusSwitch(){
  const on=state.privateStatus===true;
  $('privateStatus').checked=on;
  $('privateStatus').disabled=!state.configured;
  $('statusValue').textContent=on?'仅管理员':'已关闭';
}
$('privateStatus').onchange=async()=>{
  const enabled=$('privateStatus').checked;
  await act('private_status',{enabled},result=>{
    state.privateStatus=result.privateStatus;
    state.revision=result.revision;
    say(enabled?'已开启，仅回复管理员私聊。':'企鹅状态回复已关闭。接入端的开关需单独设置。');
  });
  // Revert to the last confirmed value after a failed or stale write.
  showStatusSwitch();
};
function presetOptions(s){
  const presets=s.presets||[],current=presets.find(x=>x.id===s.workshopPreset);
  const selected=s.role_presets?.[$('role').value]??'follow';
  const entries=[{id:'follow',name:'跟随工坊'+(current?' · '+current.name:Array.isArray(s.presets)?' · 未选预设':'')}];
  if(Array.isArray(s.presets))entries.push({id:'',name:'不使用预设'},...presets);
  if(!entries.some(x=>x.id===selected))entries.push({id:selected,name:'原预设不可用，请重新选择'});
  options('preset',entries,selected);activation();
}
function activation(){
  const s=state.settings,id=$('preset').value,role=$('role').value;
  const missing=id!=='follow'&&id!==''&&!s.presets?.some(x=>x.id===id);
  const changed=s.role!==role||s.model!==$('model').value||(s.role_presets?.[role]??'follow')!==id;
  $('select').disabled=!role||!$('model').value||missing;
  $('presetHint').textContent=!Array.isArray(s.presets)?'请点「更新工坊列表」同步预设。':!s.presets.length?'资源库中还没有预设。请先在工坊添加预设，再更新列表。':
    '模型、预设和互动设置按角色保存，切回时恢复。仅同步名称，正文留在工坊。'+(s.presets.some(x=>x.id===id&&!x.isPublic)?' 私有预设不用于访客或公开互动。':'');
  if(!$('model').value&&s.models?.length)$('presetHint').textContent='原模型暂不可用，请重新选择模型。';
  $('activation').hidden=!!s.role&&(!state.paired||!changed);
  $('tools').disabled=!s.role||(state.paired&&changed);
  $('activation').textContent=!s.role?'尚未启用角色。可先预览各项功能。在「连接与角色」选好角色、预设和模型后，点「保存并启用」开始管理。':'选择尚未保存。点「保存并启用」切换，或点「重新读取」返回当前角色。';
  if($('tools').disabled&&tab==='gallery')$('stickers').replaceChildren();
}
$('role').onchange=()=>{
  const s=state.settings,model=s.role_models?.[$('role').value];
  $('model').value=model??(s.model||s.models?.[0]||'');
  presetOptions(s);
};
$('preset').onchange=$('model').onchange=activation;
function renderAccess(access){
  renderRates(access.rates);
  for(const key of ['friends','groups'])$(key).value=access[key].join('\n');
  const box=$('accessWarnings');box.replaceChildren();box.hidden=!access.blocked.length;
  $('accessNote').textContent='';
  if(box.hidden)return;
  const hints={blacklist:'此会话在黑名单中，请核对访问控制。',plugin:'此配置未启用南方度假企鹅，请核对可用插件。',disabled:'此配置禁用了企鹅。',unknown:'无法核对此配置，请检查 AstrBot 访问控制。'};
  for(const {session,issues,profile,profileId,inDefault,manual} of access.blocked){
    const [,kind,id]=session.split(':'),who=(kind==='GroupMessage'?'群聊 ':'好友 ')+id;
    const item=make('div','','accessItem');
    item.append(make('strong',who+(issues.includes('unknown')?' · 需要核对':' · AstrBot 尚未放行')));
    if(profile)item.append(make('p',`实际使用的配置：${profile}`));
    if(inDefault)item.append(make('p','这条 ID 已在默认配置里，但这个会话用的是上面这份配置。'));
    for(const key of issues)if(hints[key])item.append(make('p',hints[key]));
    if(issues.includes('whitelist')){
      item.append(make('p',manual||(profileId?'企鹅名单已保存，还差 AstrBot 白名单。':'请在 AstrBot 的对应配置 → 访问控制 → 白名单 ID 列表，添加这条 ID。')));
    }
    item.append(make('code',session));
    if(profileId){
      const add=make('button','添加到正确的白名单');
      add.type='button';add.setAttribute('aria-label',`${who} · 添加到正确的白名单`);
      add.onclick=async()=>{
        if(dirty)return say('请先保存互动设置，再添加到 AstrBot 白名单。',true);
        if(!await ask(`允许${who}通过 AstrBot 白名单？\n\n配置：${profile}\n仅追加：${session}\n\n保留所有原条目。此配置下的其他插件也可能收到该会话。企鹅回复仍受访客开关和每日额度限制，会使用你的余额。`, '确认添加'))return;
        await act('allow_session',{session,profileId,profile,confirmed:true},result=>{
          state.revision=result.revision;state.access=result.access;renderAccess(result.access);
          const note=!state.book.guests?'访客和群聊回复尚未开启。':!state.meter.limits.guest?'访客每日上限为 0。':'已刷新并复查白名单。';
          say(`${who} 已添加到「${profile}」。${note}`);
        });
      };
      item.append(add);
    }
    box.append(item);
  }
  box.append(make('p','如果你在 AstrBot 里手动修改了配置，点页面顶部「重新读取」复查。'));
}
let historyReady=false;
function render(result){
  cancelProfileRead();
  if('bots' in result)bots=result.bots;
  const changed=state&&state.botKey!==result.botKey;
  if(changed){
    tab='hub';pickedDay=heartID=probe=null;profileKey='';profile=null;resetFilters();
    $('profileScope').replaceChildren();shelfRequest++;shelfRole='';shelfStart=0;shelfRows=[];
    $('search').value='';$('sceneGroup').replaceChildren();
  }
  const links=result.connections||[];
  $('botPanel').hidden=!links.length;
  options('botPicker',links.map(x=>({id:x.id,name:`Bot ${x.bot} · ${x.platform||''} · ${x.paired?x.code||'已授权':'未连接'}`})),result.botKey);
  showConnection(result);
  if(state?.settings.role!==result.settings.role||state?.today!==result.today)pickedDay=null;
  if(!tab)tab=result.settings.enabled&&result.settings.role&&result.paired?'trail':'hub';
  if(state?.settings.role!==result.settings.role){profileKey='';profile=null;$('profileScope').replaceChildren();}
  state=result;dirty=otherDirty=identityDirty=knowledgeDirty=previewLoaded=false;showStatusSwitch();renderAccess(result.access);
  const {settings:s,book:b}=state;
  renderHearts();
  $('start').hidden=state.paired;$('setup').hidden=!state.paired;$('work').hidden=!s.role&&!state.paired;
  if($('work').hidden)tab='hub';
  $('roleLink').hidden=false;
  $('connectionResult').textContent='';
  $('mediaStatus').textContent=s.qqMedia===1?'上次同步：'+mediaSupport(s):'本机尚未同步到附件支持。';
  $('who').textContent=(links.length>1?'Bot '+links.find(x=>x.id===state.botKey)?.bot+' · ':'')+(s.role?roleName()+(s.enabled?'':' · 已暂停'):state.paired?'选择同行者':'未配对');
  const trouble=!$('deliveryChecks').hidden||!result.admin||!bots?.length||result.pairedBot&&!bots.includes(result.pairedBot);
  $('rail').querySelector('[data-tab=hub]').classList.toggle('trouble',!!trouble);
  $('active').textContent=s.role?(s.enabled?'已启用':'已暂停')+' · '+(b.nickname||s.roles?.find(r=>r.id===s.role)?.name||'角色不可用'):'已配对 · 尚未启用角色';
  options('role',(s.roles||[]).map(r=>({id:r.id,name:r.name+(r.timeline?' · '+r.timeline:'')+(r.groupVersion?' · 自用':'')})),s.role);
  options('model',(s.models||[]).map(id=>({id,name:id})),s.model);
  if(s.model&&!s.models?.includes(s.model))$('model').value='';
  presetOptions(s);
  $('historyCount').value=b.history_count;$('summaryEvery').value=b.summary_every;
  $('useMemory').checked=b.use_memory;$('useRules').checked=b.use_rules;$('memoryAuto').checked=b.auto_summary;
  $('useProfile').checked=b.use_profile;$('useWarrior').checked=b.use_warrior;$('privacyRole').textContent=roleName()+' · 随角色保存';
  $('familiarTone').checked=b.familiar_tone;$('privacyVersion').hidden=s.qqPrivacy===1;
  renderPalace(b,result.archive);renderVision(s,b.vision);renderKnowledge();
  $('windowHint').textContent=(b.history_count?`回复时最多参考 ${b.history_count} 条。`:'已关闭近聊参考。')+'可在「记忆宫殿」调整。';
  $('expires').textContent=s.untilRevoked?'长期授权 · 不用每天登录。要取消，请到电子羊工坊 → 南方度假企鹅。':'旧版连接请重新配对一次，确认长期授权。';
  const hours=Array.from({length:24},(_,i)=>({id:String(i),name:String(i).padStart(2,'0')+':00'}));
  options('quietStart',hours,String(b.quiet_start??23));options('quietEnd',hours,String(b.quiet_end??8));
  for(const [key,value] of Object.entries(b.social)){
    if(typeof value==='boolean')$(key).checked=value;else $(key).value=value;
  }
  $('groupAuto').checked=!!b.social.group_target;
  syncGroupPlan();
  options('sceneGroup',result.access.groups.map(id=>({id,name:'群 '+id})),$('sceneGroup').value);
  resetScene();
  renderWriting(hours);renderTrail();
  $('groupDecisions').replaceChildren(...result.decisions.map(r=>make('p',`群 ${r.group} · ${localDate(r.at)} · ${r.reason}`+(r.wait?` · 还需 ${r.wait} 秒`:''))));
  if(!result.decisions.length)$('groupDecisions').textContent='暂无记录。请确认接话概率大于 0，群已获准且消息能到达插件。';
  $('captureCards').checked=b.capture_cards;
  $('portraitMode').value=b.portrait_mode||'local';$('portraitEvery').value=b.portrait_every||6;
  $('portraitMode').querySelector('[value=legacy]').hidden=b.portrait_mode!=='legacy';portraitSetup();
  profile=null;$('cards').replaceChildren();$('cardImport').value='';$('profilePanel').hidden=true;
  $('forgetMembers').hidden=!result.members.length;
  $('findPerson').value='';findPeople();
  renderExtra(s,b,hours,result.meter);$('rhythm').textContent=result.rhythm;showUnsaid();
  $('proactive').checked=b.proactive;$('guests').checked=b.guests;$('minutes').value=b.minutes;$('unansweredLimit').value=b.unanswered_limit??2;
  syncSharedRecall();
  historyReady=false;$('lines').replaceChildren();
  $('reviewDraft').disabled=state.archive.unfinished;
  editMemory(b.memory);show(tab);
}
function drawHistory(){
  const b=state.book,fragment=document.createDocumentFragment();
  if(!b.lines.length)fragment.append('还没有近聊。去 QQ 打个招呼吧。');
  b.lines.forEach((msg,i)=>{
    const box=document.createElement('div'),bar=document.createElement('div'),del=document.createElement('button'),a=document.createElement('textarea');
    bar.className='row'; bar.textContent=(msg.role==='user'?'我':'同行者')+'　'+new Date(msg.at).toLocaleString();
    del.className='text danger';del.textContent='删除';del.onclick=()=>{box.remove();dirty=true;};
    a.value=msg.content;a.dataset.line=i;a.rows=Math.min(6,Math.max(2,Math.ceil(msg.content.length/46)));a.maxLength=8000;
    const save=make('button','珍藏','text');save.onclick=async()=>(await discard())&&act('star',{index:i});
    const buttons=make('div');buttons.append(save,del);bar.append(buttons);box.append(bar,a);fragment.append(box);
  });
  $('lines').replaceChildren(fragment);historyReady=true;
  $('lines').scrollTop=$('lines').scrollHeight;
}
async function act(action,body={},done=null){
  if(busy)return;cancelProfileRead();busy=true;const main=document.querySelector('main');main.inert=true;
  say('处理中…');
  try{
    const readOnly=['member_read','card_search','journal_read','gallery_page','check_access','card_backup'].includes(action);
    const request={action,botKey:state?.botKey??'',revision:state?.revision,scopeStamp:state?.forms?.scope,formStamp:state?.forms?.[readOnly?'scope':action],...body};
    let result=await bridge.apiPost('desk',request);
    if(action==='select'&&result.ok&&result.restorePrompt){
      const name=$('role').selectedOptions[0].textContent;
      if(!await ask(`启用「${name}」？\n${result.restorePrompt}`,'启用并恢复')){
        if(state.settings.role){
          $('role').value=state.settings.role;$('model').value=state.settings.model;presetOptions(state.settings);
        }
        say('已取消，当前设置没有改变。');return;
      }
      result=await bridge.apiPost('desk',{...request,restoreStamp:result.restoreStamp});
      if(result.restorePrompt)throw new Error('待恢复的设置已变化，请重新确认。');
    }
    if(!result.ok)throw new Error(result.error||'操作未完成。');
    if(done){await done(result);return;}
    if(action==='trail_write')pickedDay=result.today;
    render(result);
    say(action==='settings'?(result.access.blocked.length?'企鹅设置已保存，部分会话仍受 AstrBot 限制，请看白名单下方。':!result.book.guests?'已保存，访客和群聊回复未开启。':!result.meter.limits.guest?'已保存，访客每日上限为 0，暂不回复。':'已保存互动设置。'):result.notice||(result.settings.revoked?'授权已取消或被替换，本机记录保留。私聊发「同行配对」可重新连接。':result.book.failed?'主动消息异常暂停，请检查授权或重新保存互动设置。':!result.configured?'请先在插件配置填写管理员 QQ 号。':!result.paired?'等待私聊配对。':!result.settings.role?'配对成功。请选择角色、预设和模型，再点「保存并启用」。':action==='read'?'当前仅编辑本机记录。':action==='select'?'已启用。去「生活轨迹」看看角色的一天吧。':'已更新本机设置。'));
  }catch(e){say(e.message||'本机连接失败，请重新打开面板。',true);}finally{main.inert=false;busy=false;}
  ensureProfile();
}

for(const b of sections)b.onclick=()=>navigate(b.dataset.tab);
$('roleLink').onclick=()=>navigate('hub');
$('botPicker').onchange=async()=>{
  const botKey=$('botPicker').value;
  $('botPicker').value=state.botKey;
  if(!busy&&botKey!==state.botKey&&await discard(true))await act('read',{botKey});
};
$('reload').onclick=async()=>(await discard(true))&&act('read');
function mediaSupport(s){
  return s.qqMedia!==1?'当前接口未开放附件。':s.qqGroupMedia===1?'接口支持管理员私聊和白名单群聊。':'接口仅支持管理员私聊。';
}
$('mediaCheck').onclick=()=>{
  if(busy)return;
  $('mediaStatus').textContent='';
  return act('check_access',{},result=>{
    const sync=result.qqMedia===1&&(state.settings.qqMedia!==1||result.qqGroupMedia===1&&state.settings.qqGroupMedia!==1);
    $('mediaStatus').textContent=mediaSupport(result)+(sync?'请到「连接与角色」更新工坊列表。':'');
    say('仅检查电子羊接口，未测试 QQ 收发或模型听音能力。');
  });
};
$('checkAccess').onclick=()=>act('check_access',{},result=>{
  $('connectionResult').textContent=result.connected?'授权有效，工坊角色、预设和模型列表读取成功。':'授权有效，列表不完整，请检查工坊资源库和模型权限。';
  say('连接检查完成，没有发送聊天或调用模型。');
});
$('refresh').onclick=async()=>(await discard())&&act('refresh');
$('select').onclick=async()=>(await discard())&&act('select',{role:$('role').value,model:$('model').value,preset:$('preset').value==='follow'?null:$('preset').value});
function showUnsaid(){
  const box=$('unsaid'),b=state.book;
  const reason=!$('proactive').checked?'先开启上方的主动私聊。':
    !b.use_memory||!b.history_count?'先在记忆宫殿开启读取灵魂水晶，并保留至少一条近聊。':'';
  box.disabled=!!reason;
  if(reason)box.checked=false;
  $('unsaidHint').textContent=reason||($('unansweredLimit').value==='1'?'设为 1 次时不会发起第二次联系，保留此选项但暂不生效。':'')||'只在本机留一个短期标记，不存草稿。仅下一次普通私聊会带一句提示给模型，正常回复照常计费。';
  $('dismissUnsaid').hidden=!state.pendingUnsaid;
}
$('proactive').onchange=$('unansweredLimit').oninput=showUnsaid;
$('dismissUnsaid').onclick=async()=>{
  if(dirty)return say('请先保存修改。',true);
  if(await ask('让这个念头过去？不会补发消息，也不会改动聊天记录。'))act('dismiss_unsaid');
};
function showSpeed(){
  const v=Number($('typingSpeed').value),on=$('split').checked;
  $('typingSpeed').disabled=!on;
  $('typingExample').textContent=!on?'整段一次发送。':v>=1&&v<=12?`第一条生成后就发。下一条 30 个汉字约等 ${Math.max(1,Math.min(18,Math.floor((.85+30/v)*.84)))}–${Math.min(24,Math.ceil((.85+30/v)*1.18))} 秒，长短句有变化。`:'请填 1–12。';
}
$('typingSpeed').oninput=showSpeed;
$('split').onchange=()=>{showSpeed();$('casualBubbles').disabled=$('bubbleMax').disabled=!$('split').checked;};
function syncGroupPlan(){
  $('groupPlan').hidden=!$('groupAuto').checked;
  if(!$('groupAuto').checked&&!$('group_minutes').checkValidity())$('group_minutes').value=state.book.social.group_minutes;
}
$('groupAuto').onchange=syncGroupPlan;
$('saveAccess').onclick=$('settings').onclick=async()=>{
  if([...$('life').querySelectorAll('input[type=number]')].some(i=>!i.disabled&&(!i.value||!i.reportValidity())))return say('请检查间隔和每日上限。',true);
  const data=Object.fromEntries(Object.entries(flags).map(([id,key])=>[key,$(id).checked]));
  data.debounce={guest:$('mergeGuest').checked,group:$('mergeGroup').checked,smart:$('mergeSmart').checked,seconds:Number($('mergeSeconds').value),count:Number($('mergeCount').value)};
  data.typing_speed=data.split?Number($('typingSpeed').value):state.book.typing_speed;
  data.bubble_max=data.split?Number($('bubbleMax').value):state.book.bubble_max;
  const limits=Object.fromEntries(Object.keys(limitTypes).map(key=>[key,$('limit_'+key+'_free').checked?-1:Number($('limit_'+key).value)]));
  const guest_cooldown=Number($('guestCooldown').value);
  const version=state.settings.roles?.find(r=>r.id===state.settings.role)?.groupVersion;
  if(version)data.groupRoleVersion=$('groupCard').checked?version:null;
  const shareCard=data.groupRoleVersion&&state.settings.group_roles?.[state.settings.role]!==version;
  data.penguin_only=$('penguinOnly').checked;
  const unrestricted=Object.keys(limitTypes).filter(k=>limits[k]===-1&&state.meter.limits[k]!==-1);
  const shorter=guest_cooldown<(state.settings.guest_cooldown??0),limitsConfirmed=shorter||unrestricted.length>0;
  const access={};let expanded=false;
  for(const [key,title] of [['friends','好友 QQ 号'],['groups','QQ 群号']]){
    const ids=[...new Set($(key).value.split(/[\s,，、;；]+/).filter(Boolean))];
    if(ids.length>200||ids.some(id=>!/^[1-9][0-9]{3,19}$/.test(id))){$(key).focus();return say(`${title}请填 4–20 位数字，每类最多 200 个。`,true);}
    if(key==='friends'&&ids.some(id=>[state.admin,state.pairedBot].includes(id))){$(key).focus();return say('私聊白名单只填其他好友，不要填管理员或 Bot。',true);}
    if(ids.some(id=>!state.access[key].includes(id)))expanded=true;
    access[key]=ids.join(',');
  }
  if(data.guests&&!access.friends&&!access.groups)return say('请填写好友 QQ 号或群号，或取消勾选允许访客。',true);
  if(['nearby','stream_minutes'].some(id=>!$(id).validity.valid))return say('群聊现场：请填写 0–200 条、0–10080 分钟的整数。',true);
  const target=$('groupAuto').checked?$('group_target').value.trim():'';
  if($('groupAuto').checked&&(!target||!access.groups.split(',').includes(target)||!data.guests))return say('群聊接话：请先允许访客回复，填写一个白名单群号，或关闭群主动消息。',true);
  const social=Object.fromEntries(Object.keys(state.book.social).map(key=>[key,key==='group_target'?target:$(key).type==='checkbox'?$(key).checked:Number($(key).value)]));
  if(social.shared_recall&&(!social.recall||!social.nearby))return say('请在「互动设置 → 群友记忆」勾选「读取存档」，并在「群聊现场」设为 1–200 条。',true);
  const mediaKeys=['files_enabled','audio_enabled','group_files_enabled','group_audio_enabled'];
  for(const k of mediaKeys)data[k]=$(k).checked;
  const newlyEnabled=mediaKeys.filter(k=>data[k]&&!state.book[k]);
  const mediaConfirmed=newlyEnabled.length>0;
  if(newlyEnabled.some(k=>k.startsWith('group_'))&&!state.settings.qqGroupMedia)return say('请更新工坊列表，确认服务支持群文件与语音。',true);
  if(mediaConfirmed&&!state.settings.qqMedia)return say('请先更新工坊列表，确认服务支持文件与语音。',true);
  const vision={mode:$('visionMode').value,model:$('visionModel').value,recent:Number($('visionRecent').value),edge:Number($('visionEdge').value),prompt:$('visionPrompt').value.trim()};
  if(vision.mode==='separate'&&!vision.model)return say('请选择独立视觉模型。',true);
  const visionOn=social.see_admin||social.see_guest||social.see_group;
  const socialConfirmed=!!(social.nearby&&['stream_mode','stream_minutes'].some(k=>social[k]!==state.book.social[k]))||(visionOn&&Object.keys(vision).some(k=>vision[k]!==state.book.vision[k]))||['remember','recall','shared_recall','nearby','chance','bot_chance','group_target','see_admin','see_guest','see_group','see_reply','scene_photo'].some(key=>social[key]&&social[key]!==state.book.social[key]);
  if(shareCard||mediaConfirmed||limitsConfirmed||socialConfirmed||['auto_summary','guests','proactive','poke','unsaid'].some(k=>data[k]&&!state.book[k])||(data.guests&&expanded)){
    const scope=data.guests?`\n白名单：${access.friends?access.friends.split(',').length:0} 位好友、${access.groups?access.groups.split(',').length:0} 个群，${limits.guest===-1?'每日次数不限':'每日共用 '+limits.guest+' 次额度'}。`:'';
    const warnings=['开启的互动会使用你的电子羊余额。'+scope];
    if(social.bot_chance)warnings.push(`当前 Bot 有 ${social.bot_chance}% 的机会接其他本机 Bot 的话。每个方向分别计数，多只 Bot 可能连续调用模型。`);
    if(target)warnings.push(`当前角色会在群 ${target} 主动发言，约每 ${social.group_minutes} 分钟一次。`);
    if(shareCard)warnings.push('这张自用卡的正文将用于当前 Bot 的白名单群，群友可能从回复中了解卡内设定。确认已检查并同意使用？');
    if((data.group_files_enabled||data.group_audio_enabled)&&data.guests)warnings.push('所有白名单群都能使用已开启的群附件功能。群友可以引用其他人在本群发的文件或语音交给模型，使用访客额度。结果全群可见，请先告知群友。');
    if(newlyEnabled.some(k=>!k.startsWith('group_')))warnings.push('部分桥接的私聊附件走 HTTP 明文下载。');
    if(mediaConfirmed)warnings.push('读文件、听语音会随角色聊天上下文交给电子羊和模型。私聊文件暂存 5 分钟，期间每轮普通文字聊天都附上全文并按用量计费，发「取消文件」结束。改稿和生成文件不带聊天记忆。请勿发送敏感资料。');
    if(unrestricted.length)warnings.push('取消每日上限：'+unrestricted.map(k=>limitTypes[k]).join('、')+'。开启后可能持续扣费，请留意余额。');
    if(shorter)warnings.push(guest_cooldown?`访客和群聊回复间隔缩短至 ${guest_cooldown} 秒。`:'访客和群聊不再设回复间隔，可能增加消费。');
    if(data.unsaid)warnings.push('未说出口的话：放弃第二次主动联系时不生成草稿。你回来时，下一次普通私聊可能给模型附上一句短提示。');
    if(social.remember)warnings.push('与 Bot 对话的群友 QQ 号、近聊和画像会保存在本机。');
    if(social.nearby)warnings.push(`群聊现场：${$('stream_mode').selectedOptions[0].text}，每群最多 ${social.nearby} 条，${social.stream_minutes?social.stream_minutes+' 分钟内':'不按时间过期'}。可能增加输入用量。`);
    if(social.scene_photo)warnings.push('接话时看刚才的群图：随机接话时可能把同群其他人刚发的图片交给电子羊和模型。原生模式增加图片用量，独立或兼容模式会另调一次识图。');
    if(social.shared_recall)warnings.push('多人记忆：其他发言者在本群的已公开的备注、称呼和卡片可能出现在群里。不另调模型，可能增加输入用量。');
    if(social.nearby||social.recall||social.chance)warnings.push('所选群聊内容会交给模型，回复在群内可见。请先告知群友。');
    if(data.auto_summary&&!state.book.auto_summary)warnings.push($('summaryInterval').textContent+'，单独计费。');
    if(visionOn)warnings.push('仅所选范围的压缩图会交给电子羊及模型。'+$('visionInfo').textContent+(social.see_reply?'包括引用消息中的图片，可能来自其他人。':''));
    if(!await ask(warnings.join('\n'),'确认并保存'))return;
  }
  return act('settings',{...data,access,mediaConfirmed,vision,social,socialConfirmed,limits,limitsConfirmed,guest_cooldown,quiet_start:Number($('quietStart').value),quiet_end:Number($('quietEnd').value),minutes:Number($('minutes').value),unanswered_limit:Number($('unansweredLimit').value)});
};
$('savePersonal').onclick=()=>act('personal',{nickname:$('nickname').value,rules:$('rules').value});
$('addAlarm').onclick=async()=>await ask('届时调用一次模型提醒，按次计费。确认约定？')&&act('alarm',{at:$('when').value,text:$('alarmText').value,daily:$('daily').checked});
$('search').oninput=e=>{e.stopPropagation();filterStars();};
$('reviewDraft').onclick=async()=>{if(await discard())openDraft();};
$('discardPreview').onclick=async()=>await ask('丢弃记忆草稿？不会删除已保存的记忆。')&&act('discard_preview');
const galleryFlags={useStickers:'enabled',initiativeStickers:'initiative',sharedStickers:'shared',collectStickers:'collect'};
let shelfStart=0,shelfRows=[],shelfRequest=0,shelfRole='',loadedScope='role';
function fillGallery(b,s){
  if(shelfRole!==s.role){shelfRole=s.role;shelfStart=0;$('shelfScope').value='role';}
  for(const [id,k] of Object.entries(galleryFlags))$(id).checked=b.gallery[k];
  $('stickerPace').value=b.gallery.pace;
  $('shelfTitle').textContent='表情包 · '+(b.nickname||s.roles?.find(x=>x.id===s.role)?.name||'当前角色');
  $('shelfCount').textContent='专属和收藏 '+b.stickers.length+' / 128';
  $('stickers').replaceChildren();$('galleryStatus').textContent='';
}
function hasRowDraft(except){
  return [...$('stickers').querySelectorAll('article')].some((item,i)=>{
    const row=shelfRows[i];
    return row&&row!==except&&(item.querySelector('textarea').value!==row.description||item.querySelector('input').checked!==!!row.favorite);
  });
}
function savedRows(except){
  if(!hasRowDraft(except))return true;
  galleryNote('请先保存正在编辑的表情描述或优先设置。');return false;
}
function hasSettingDraft(){
  const prefs=state.book.gallery;
  return $('stickerPace').value!==prefs.pace||Object.entries(galleryFlags).some(([id,k])=>$(id).checked!==prefs[k]);
}
$('saveGallery').onclick=async()=>{
  if(!savedRows())return;
  if($('collectStickers').checked&&!state.book.gallery.collect&&!await ask('仅收藏管理员私聊发送、被接入端标为贴图的图片。将从 QQ 获取并缩小后保存在本机，不自动识图。确认开启？'))return;
  if($('useStickers').checked&&!state.book.gallery.enabled&&!await ask('允许将候选表情描述随私聊提供给电子羊和模型，并由 Bot 给管理员发送所选图片？'))return;
  return act('gallery_settings',{pace:$('stickerPace').value,...Object.fromEntries(Object.entries(galleryFlags).map(([id,k])=>[k,$(id).checked]))});
};
const galleryNote=text=>{$('galleryStatus').textContent=text;};
async function shelfRequestApi(action,body={}){
  const result=await bridge.apiPost('desk',{action,botKey:state.botKey,scope:$('shelfScope').value,revision:state.revision,...body});
  if(!result.ok)throw new Error(result.error||'请重新读取图库。');
  return result;
}
async function loadShelf(){
  const request=++shelfRequest,scope=$('shelfScope').value;
  loadedScope=scope;
  $('shelfImport').hidden=scope==='collected';$('stickers').replaceChildren();shelfRows=[];
  $('shelfHelp').textContent=({role:'只给这个角色用。',shared:'同一绑定下共用，最多 128 张。移除后其他角色也不能再用。',collected:'仅此角色收藏的管理员私聊贴图。'})[scope]+' 每张不超过 4 MB，动图取首帧。留空描述的图不会发出。';
  $('paging').hidden=true;$('fillCaptions').disabled=true;
  try{
    const r=await shelfRequestApi('gallery_page',{start:shelfStart});
    if(request!==shelfRequest||tab!=='gallery')return;
    shelfStart=r.start;shelfRows=r.rows;
    $('paging').hidden=r.total<=8;$('shelfPrev').disabled=!shelfStart;$('shelfNext').disabled=shelfStart+8>=r.total;
    $('pageNumber').textContent=`第 ${shelfStart/8+1} / ${Math.ceil(r.total/8)} 页`;
    $('fillCaptions').disabled=!shelfRows.some(x=>!x.description);
    if(!r.total)$('stickers').append(make('p','这里还没有表情。','empty'));
    for(const row of r.rows){
      const item=make('article'),img=make('img'),text=make('textarea'),bar=make('div','','row');
      img.src='data:image/png;base64,'+row.png;img.alt=row.description||'未描述的表情';
      text.rows=3;text.maxLength=100;text.value=row.description;text.placeholder='画面和适合的心情';text.setAttribute('aria-label','表情描述');
      const label=make('label','','check'),fav=make('input');fav.type='checkbox';fav.checked=!!row.favorite;label.append(fav,'优先候选');
      const save=make('button','保存','text'),caption=make('button','识图','text'),remove=make('button','移除','text danger');
      save.onclick=()=>galleryTask(async()=>{
        const edits=[...$('stickers').querySelectorAll('article')].map((item,i)=>({row:shelfRows[i],description:item.querySelector('textarea').value.trim(),favorite:item.querySelector('input').checked}));
        for(const x of edits)if(x.row.description!==x.description||!!x.row.favorite!==x.favorite)await updateRow(x.row,x.description,x.favorite);
        return '本页描述和优先设置已保存。';
      },true);
      caption.disabled=!!row.description;caption.onclick=()=>captionRows([row]);
      remove.onclick=async()=>await ask(scope==='shared'?'从通用图库移除？所有角色都将失去这张图。':'从本机移除这张表情？')&&galleryTask(async()=>{await writeShelf('gallery_delete',{id:row.id});return '已移除。';});
      bar.append(save,caption,remove);item.append(img,text,label,bar);$('stickers').append(item);
    }
  }catch(e){galleryNote(e.message);}
}
$('shelfScope').oninput=e=>e.stopPropagation();
$('shelfScope').onchange=()=>{if(!savedRows()){$('shelfScope').value=loadedScope;return;}$('stickerFile').value='';$('stickerKey').value='';shelfStart=0;galleryNote('');loadShelf();};
$('shelfPrev').onclick=()=>{if(!savedRows())return;shelfStart-=8;loadShelf();};$('shelfNext').onclick=()=>{if(!savedRows())return;shelfStart+=8;loadShelf();};
async function writeShelf(action,body){
  const result=await shelfRequestApi(action,body);
  state=result;
}
async function galleryTask(task,editing=false){
  if(busy||(!editing&&!savedRows()))return;
  const keepSettings=hasSettingDraft();
  const draft=Object.fromEntries(Object.keys(galleryFlags).map(id=>[id,$(id).checked]));
  const pace=$('stickerPace').value;
  const main=document.querySelector('main');busy=true;main.inert=true;
  let notice,revision=state.revision;
  try{notice=await task();}catch(e){notice=e.message||'操作未完成，请重新读取。';}
  finally{main.inert=false;busy=false;}
  if(revision!==state.revision){
    render(state);
    if(keepSettings){
      for(const [id,v] of Object.entries(draft))$(id).checked=v;
      $('stickerPace').value=pace;dirty=true;notice+=' 互动开关尚未保存。';
    }
  }
  galleryNote(notice);
}
function updateRow(row,description,favorite){return writeShelf('gallery_edit',{id:row.id,description,favorite});}
async function captionRows(rows){
  if(!rows.length||!savedRows()||!await ask(`发送这 ${rows.length} 张缩略图给电子羊及当前模型 ${state.settings.model} 识图？每张调用一次，可能计费。仅补空白，可手改。如模型不支持视觉，请手填。`))return;
  galleryTask(async()=>{
    let done=0;
    for(const row of rows){
      galleryNote(`正在识图 ${done+1} / ${rows.length}…`);
      try{
        const r=await shelfRequestApi('gallery_caption',{id:row.id,confirmed:true});
        await updateRow(row,r.description,!!row.favorite);done++;
      }catch(e){return `已补 ${done} 张，已停止，未重试。${e.message} 可改用手写描述。`;}
    }
    return `已补 ${done} 张，请核对后再开启发送。`;
  });
}
$('fillCaptions').onclick=()=>captionRows(shelfRows.filter(x=>!x.description));
async function resizeSticker(file){
  if(file.size>4*1024*1024||!['image/png','image/webp','image/jpeg','image/gif'].includes(file.type))throw new Error('请选不超过 4 MB 的常用图片。');
  const bitmap=await createImageBitmap(file),canvas=make('canvas');
  try{
    for(const edge of [192,128,96]){
      const scale=Math.min(1,edge/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
      const png=canvas.toDataURL('image/png').split(',')[1];if(png.length<=96000)return png;
    }
    throw new Error('图太大，请换一张。');
  }finally{bitmap.close();}
}
$('addSticker').onclick=async()=>{
  const files=[...$('stickerFile').files],description=$('stickerKey').value.trim();
  if(!files.length||files.length>128)return galleryNote('请选 1–128 张图。');
  if(files.length>1&&description&&!await ask('所选图片将共用这一句描述，是否继续？'))return;
  galleryTask(async()=>{
    let done=0,skipped=0;
    for(const file of files){
      galleryNote(`正在导入 ${done+skipped+1} / ${files.length}…`);
      try{await writeShelf('gallery_add',{png:await resizeSticker(file),description});done++;}
      catch(e){if(e.message.includes('重复添加')){skipped++;continue;}return `已导入 ${done} 张。${e.message}`;}
    }
    return `已导入 ${done} 张，跳过 ${skipped} 张重复图。`;
  });
};

$('saveHistory').onclick=()=>act('history',{lines:state.book.lines.map((_,i)=>document.querySelector(`[data-line="${i}"]`)?.value??null)});
$('clear').onclick=async()=>await ask('清空本机当前角色的近聊？不会撤回 QQ 消息。')&&act('history',{lines:state.book.lines.map(()=>null)});
$('clearGuests').onclick=async()=>(await discard())&&act('clear_guests');
$('erase').onclick=async()=>await ask('清空当前角色的近聊、记忆、草稿、日记、梦境、群友画像、珍藏、表情、词条与约定，并关闭该角色的自动互动？不会删除 QQ 说说或还原签名。不可撤销。')&&act('erase');
async function saveMemory(settingsOnly){
  if(knowledgeDirty)return say('请先保存群知识。',true);
  if(!$('profilePanel').hidden&&(identityDirty||!canFilter()))return say('请先保存画像修改。',true);
  if(!['historyCount','summaryEvery'].every(id=>$(id).value!==''&&$(id).reportValidity()))return say('近聊条数填 0–64，整理间隔填 2–32。',true);
  const policy={cycle:$('cycle').value,commit:$('commit').value==='apply',capture_cards:$('captureCards').checked,history_count:Number($('historyCount').value),summary_every:Number($('summaryEvery').value),use_memory:$('useMemory').checked,use_rules:$('useRules').checked,auto_summary:$('memoryAuto').checked};
  policy.use_profile=$('useProfile').checked;
  policy.keep_recent=$('keepRecent').checked;
  policy.portrait_mode=$('portraitMode').value;
  policy.portrait_every=Number($('portraitEvery').value);
  if(policy.portrait_mode!=='independent'||!policy.capture_cards)policy.portrait_every=state.book.portrait_every||6;
  if(!policy.history_count&&policy.portrait_mode==='independent')policy.capture_cards=false;
  if(policy.capture_cards&&policy.portrait_mode==='independent'&&(!$('portraitEvery').value||!$('portraitEvery').reportValidity()))return say('独立反思间隔填 2–32 轮。',true);
  const portraitConfirmed=policy.capture_cards&&['summary','independent'].includes(policy.portrait_mode)&&
    (!state.book.capture_cards||policy.portrait_mode!==state.book.portrait_mode||policy.portrait_every!==state.book.portrait_every);
  if(portraitConfirmed&&state.settings.qqPortrait!==1)return say('请先更新工坊列表，确认服务支持智能画像。',true);
  const memory=Object.fromEntries(Object.keys(fields).map(k=>[k,$(k).value]));
  if(settingsOnly&&previewLoaded)return say('请先核对长期记忆草稿。',true);
  if(settingsOnly&&Object.keys(fields).some(k=>memory[k]!== (state.book.memory[k]||'')))return say('下方记忆内容也有更改，请点底部「保存到本机」一起保存。',true);
  if(!policy.history_count)policy.auto_summary=false;
  if(!policy.use_memory)policy.commit=false;
  const confirmed=policy.auto_summary&&(!state.book.auto_summary||policy.commit!==state.book.palace.commit||policy.cycle!==state.book.palace.cycle);
  if(confirmed&&!await ask('每次自动整理将一个窗口内的私聊原文和已启用的长期记忆一次交给电子羊，单独计费。'+(policy.commit?'将自动替换五栏摘要，可撤销最近一次。'+(policy.keep_recent?`仍会参考最近 ${policy.history_count} 条原文。`:'已归档原文退出近聊。'):'只生成待核对草稿。')))return;
  if(portraitConfirmed&&!await ask((policy.portrait_mode==='independent'?
    `每 ${policy.portrait_every} 轮额外付费调用 1 次，从近聊窗口中仅提交新发言。独立于自动整理，共用每日额外额度。`:
    '与摘要共用同一次模型请求，不增加请求次数，输出更多词条会增加用量。')+
    '使用当前角色的模型。启用 QQ 画像时附上已保留的画像作对照。新卡需审核，不自动替换旧卡。','同意并保存'))return;
  return act(settingsOnly?'memory_policy':'memory',{policy,confirmed,portraitConfirmed,...(settingsOnly?{}:{memory,applyPreview:previewLoaded})});
}
$('savePolicy').onclick=()=>saveMemory(true);
$('saveMemory').onclick=()=>saveMemory(false);
$('summary').onclick=async()=>{
  if(busy||dirty)return say('请先保存当前修改，再整理。',true);
  const a=state.archive;
  if(!await ask(`将 ${a.eligible} 条未归档原文按时间一次交给模型，调用 1 次，按实际用量计费。${a.unfinished?'成功后替换旧版未完成的草稿。':''}若超出模型容量，不拆分、不重试。只生成草稿，不删除原文。`))return;
  await act('summary',{},async r=>{
    if(!r.ok)throw Error(r.error||'整理失败，原记忆未改变。');
    state.revision=r.revision;state.forms=r.forms;state.archive=r.archive;state.book.preview=r.preview;
    state.book.feelings=r.feelings;state.book.feeling_status=r.feelingStatus;heartID=null;renderHearts();
    state.book.portrait_status=r.portraitStatus;profile=null;$('profilePanel').hidden=true;summaries.clear();portraitSetup();
    state.book.palace.paused=r.paused;state.book.last_task=r.lastTask;
    renderPalace(state.book,r.archive);
    if(r.noDraft){
      if(state.book.feeling_status&&state.book.feelings.some(r=>r.status==='pending'))choosePane('memory','feelings');
      say(r.lastTask);return;
    }
    $('review').hidden=false;$('reviewDraft').disabled=false;
    openDraft();
  });
};
function showPostWindow(){
  const hour=Number($('postHour').value),{quiet_start:start,quiet_end:end}=state.book;
  const quiet=h=>(h-start+24)%24<(end-start+24)%24;
  const clock=m=>[Math.floor(m/60),m%60].map(n=>String(n).padStart(2,'0')).join(':');
  const first=hour===0||quiet(hour-1)?hour*60:hour*60-5;
  $('postWindow').textContent=quiet(hour)?'这个时间在免打扰时段内，不会自动发说说。请换个时间。':
    `每天在 ${clock(first)}–${clock(hour*60+5)} 之间随机开始写说说。生成需要一点时间，错过不补发。`;
}
$('postHour').onchange=showPostWindow;
function estimateSign(){
  const unit=$('signUnit').value,scale={minute:1,hour:60,day:1440}[unit];
  const input=$('signInterval'),cap=$('signLimit');input.max=365*1440/scale;
  const seconds=60*scale*Number(input.value);
  const earliest=Math.max(60,seconds-Math.min(300,Math.max(60,seconds*.15)));
  const times=Math.ceil(86400/earliest);
  $('signCost').textContent=!input.validity.valid||!cap.validity.valid?'请填 1 分钟到 365 天的间隔，每日上限为 1–1440 次。':
    '约每 '+input.value+' '+$('signUnit').selectedOptions[0].text+' 更换，前后浮动最多 5 分钟，至少间隔 1 分钟。每天最多调用模型 '+Math.min(times,Number(cap.value))+' 次，按电子羊用量计费。'+(times>Number(cap.value)?' 达到上限后当天停更。':'');
}
for(const id of ['signInterval','signUnit','signLimit'])$(id).oninput=estimateSign;
// A manual draft is a one-off request, not permission to run an automatic task.
function publicCard(scope){
  const s=state.settings,card=s.roles?.find(r=>r.id===s.role);
  if(!card?.groupVersion)return {warning:'',version:null};
  const version=card[scope+'Version'];
  if(!version){say('请先更新工坊列表。若仍未生效，请确认企鹅服务已支持自用卡空间和签名。',true);return null;}
  return {version,warning:`将使用自用卡「${card.name}」的正文，生成内容可能透露卡内设定。改卡后需重新确认。\n`};
}
$('saveSign').onclick=async()=>{
  if(!$('signInterval').reportValidity()||!$('signLimit').reportValidity())return;
  const card=publicCard('signature');
  if(!card||!await ask(card.warning+$('signCost').textContent+'\n允许当前角色自动覆盖 Bot 的真实 QQ 签名？之后不再逐条询问，签名可能公开。'))return;
  return act('signature_settings',{role:state.settings.role,publicRoleVersion:card.version,confirmed:true,interval:Number($('signInterval').value),unit:$('signUnit').value,limit:Number($('signLimit').value)});
};
$('disableSign').onclick=()=>act('disable_signature');
const zoneFlags={publish:'zonePublish',reply:'zoneReply',comment:'zoneComment',like:'zoneLike'};
const zoneForm=()=>({...Object.fromEntries(Object.entries(zoneFlags).map(([key,id])=>[key,$(id).checked])),allow:$('zoneAllow').value.trim(),hour:Number($('postHour').value),visibility:Number($('visibility').value)});
function zoneSaved(){
  const d=zoneForm(),z=state.book.zone;
  const ok=Object.keys(zoneFlags).every(k=>d[k]===z[k])&&d.visibility===z.visibility&&d.hour===z.hour&&d.allow===z.allow.join('，');
  if(!ok)say('先保存空间设置，再生成或发布说说。',true);
  return ok;
}
$('checkZone').onclick=()=>act('zone_check',{},r=>{$('zoneStatus').textContent=r.status;say(r.status);});
$('saveZone').onclick=async()=>{
  const data=zoneForm(),on=Object.keys(zoneFlags).some(k=>data[k]);
  if($('draft').value&&!await ask('保存会丢弃未发出的草稿，继续吗？'))return;
  const card=data.publish||data.comment||data.reply?publicCard('zone'):{warning:'',version:null};
  if(!card)return;
  if(on&&!await ask(card.warning+'允许当前角色在真实 QQ 空间执行选中的操作？'+(data.publish?$('postWindow').textContent:'')+'说说将设为「'+$('visibility').selectedOptions[0].text+'」。评论和回复会对其他人可见，相关文字会交给模型并计费。'))return;
  return act('zone_settings',{...data,role:state.settings.role,publicRoleVersion:card.version,confirmed:on});
};
$('disableZone').onclick=()=>act('disable_zone');
$('generate').onclick=async()=>{
  if(!zoneSaved())return;
  const card=publicCard('zone');
  if(!card)return;
  const replace=$('draft').value?'替换当前草稿？':'';
  if((card.warning||replace)&&!await ask(card.warning+(card.warning?'仅生成本次草稿，会计费，不会自动发布。':'')+replace))return;
  return act('draft',{role:state.settings.role,publicRoleVersion:card.version},r=>{$('draft').value=r.draft;dirty=true;say('草稿已生成，尚未发布。');});
};
$('sendZone').onclick=async()=>{
  if(!zoneSaved())return;
  const text=$('draft').value.trim();if(!text)return say('请先填写说说正文。',true);
  if(await ask('将通过 Bot 发到真实 QQ 空间（'+$('visibility').selectedOptions[0].text+'）：\n\n'+text))act('zone_publish',{role:state.settings.role,text,visibility:state.book.zone.visibility,confirmed:true});
};
$('savePrivacy').onclick=()=>act('privacy',{use_warrior:$('useWarrior').checked,familiar_tone:$('familiarTone').checked});
$('groupPermissions').onclick=async()=>{
  if(!await navigate('memory'))return;
  if(selectedPane.memory==='people'&&detailOpen)$('peopleBack').click();
  else choosePane('memory','people');
};
$('ownerZero').onclick=()=>{
  $('historyCount').value=0;
  for(const key of ['useRules','useMemory','useProfile','memoryAuto','captureCards'])$(key).checked=false;
  portraitSetup();dirty=true;say('将暂停近聊、记忆、画像和关键词规则，不改变身份设置。请保存记忆设置。');
};
$('ownerAll').onclick=()=>{$('historyCount').value=64;dirty=true;say('将参考本地保留的近聊，最多 64 条。请保存记忆设置。');};
let sceneRead=0,sceneTimer;
function resetScene(){
  sceneRead++;clearTimeout(sceneTimer);
  $('sceneNumbers').replaceChildren();$('sceneLines').replaceChildren();
  const ready=!!($('sceneGroup').value&&state?.book.guests&&state?.book.social.nearby&&state?.settings.enabled);
  $('sceneStats').disabled=$('scenePreview').disabled=!ready;
  $('sceneHint').textContent=ready?'按已保存设置查询。预览只含上次成功请求里的公共背景，不含当前提问或个人存档。':'先启用角色和访客回复，保存群白名单及现场条数。';
}
async function inspectScene(preview){
  resetScene();
  const seq=sceneRead,group=$('sceneGroup').value;
  const current=()=>seq===sceneRead&&group===$('sceneGroup').value&&tab==='life'&&!$('sceneLines').closest('[data-pane]').hidden;
  try{
    const r=await readLocalProfile(current,{action:'group_scene',group,preview});
    if(!r||!current())return;
    if(!r.ok)throw Error(r.error);
    for(const [title,n] of [['当前缓存',r.cached],['发言群友',r.people],['上次带入',r.included],['其他群友公开画像',r.profiles]]){
      const stat=make('div');stat.append(make('strong',String(n)),make('span',title));$('sceneNumbers').append(stat);
    }
    $('sceneHint').textContent=(r.received?'最近收到 '+localDate(r.received):'暂无群友发言')+(r.sent?' · 上次请求 '+localDate(r.sent):' · 暂无有效请求预览')+(r.trimmed?` · 长度限制省略 ${r.trimmed} 条`:'');
    for(const [at,name,text,number,links] of r.rows){
      const line=make('li');line.append(make('small',[at,number,name,links].filter(Boolean).join(' · ')),make('div',text));$('sceneLines').append(line);
    }
    if(preview&&r.rows.length)sceneTimer=setTimeout(resetScene,60000);
  }catch(error){if(current())$('sceneHint').textContent=error.message||'读取失败，请重试。';}
}
$('sceneGroup').oninput=e=>{e.stopPropagation();resetScene();};
$('sceneStats').onclick=()=>inspectScene(false);
$('scenePreview').onclick=()=>inspectScene(true);
$('goScene').onclick=()=>choosePane('life','scene');
$('sceneChoices').onclick=e=>{
  const count=e.target.closest('[data-count]')?.dataset.count;if(count==null)return;
  $('nearby').value=count;$('stream_mode').value=count==='0'?'0':'2';
  syncSharedRecall();dirty=true;resetScene();say('请保存互动设置后生效。');
};
function sharedNeeds(){
  const needs=[];
  if(!$('recall').checked)needs.push('勾选上方的「读取存档」');
  if(!$('nearby').validity.valid||Number($('nearby').value)<1)needs.push('把「群聊现场」的同群公共发言设为 1 条');
  return needs;
}
function syncScenePhoto(){
  const needs=[];
  if(!$('guests').checked)needs.push('允许访客回复');
  if(!$('groups').value.trim())needs.push('添加白名单群');
  if(!(Number($('chance').value)>0))needs.push('将上方群友接话概率设为大于 0');
  if(!(Number($('nearby').value)>0))needs.push('在「群聊现场」保留至少 1 条');
  if(!$('see_group').checked)needs.push('在「聊天识图」勾选「白名单群聊」');
  $('scenePhotoHint').textContent=needs.length?'生效还需：'+needs.join('；')+'。':
    $('scene_photo').checked?'条件已满足，保存后生效。':'勾选并保存即可生效。';
}
for(const id of ['guests','groups','scene_photo','chance','see_group'])$(id).addEventListener('input',syncScenePhoto);
function syncSharedRecall(event){
  syncScenePhoto();
  const box=$('shared_recall'),needs=sharedNeeds();
  // Clearing a number temporarily while typing a replacement is not a final opt-out.
  if(needs.length&&event?.type!=='input')box.checked=false;
  $('sharedStatus').textContent=needs.length?
    `还需${needs.join('，并')}。点击「同时参考」可确认补齐。`:
    `已勾选「读取存档」，同群公共发言 ${$('nearby').value} 条。${box.checked?'将参考近期发言群友的相关记忆。':'只读当前发言人的存档。'}`;
}
$('shared_recall').addEventListener('click',async event=>{
  const box=event.currentTarget,needs=sharedNeeds();
  if(!box.checked||!needs.length)return;
  event.preventDefault();
  if(!await ask(`要同时参考近期发言群友的记忆，还需：\n${needs.join('\n')}。\n\n其他群友的相关公开备注和允许本群提及的卡片可能出现在群回复里。不会自动开启保存存档。保存互动设置后才生效。`,'补齐并勾选','取消'))return;
  $('recall').checked=true;
  if(!$('nearby').validity.valid||Number($('nearby').value)<1)$('nearby').value=1;
  box.checked=true;dirty=true;syncSharedRecall();say('已补齐多人记忆设置，请点击「保存互动设置」。');
});
for(const id of ['recall','shared_recall','nearby'])$(id).addEventListener('change',syncSharedRecall);
$('nearby').addEventListener('input',syncSharedRecall);
$('visitorZero').onclick=()=>{
  $('stream_mode').value='0';$('scene_photo').checked=false;
  for(const key of ['group_count','guest_count','nearby'])$(key).value=0;
  $('shared_recall').checked=$('recall').checked=$('remember').checked=false;syncSharedRecall();dirty=true;say('访客与群聊将不读历史、不新增群友存档。请保存互动设置。');
};
$('visitorAll').onclick=()=>{$('group_count').value=$('guest_count').value=64;dirty=true;say('每人最多参考 64 条，不会自动开启公共发言或持久存档。请保存互动设置。');};
let heartID=null;
const heartNames={pending:'待确认',kept:'已保留',muted:'已静音'};
function renderHearts(){
  const b=state.book, rows=b.feelings||[], on=b.capture_feelings;
  const pending=rows.filter(r=>r.status==='pending').length;
  $('heartTitle').textContent=roleName()+'的心事';
  $('heartSwitch').setAttribute('aria-pressed',String(on));
  $('heartSwitch').textContent='随整理提炼 · '+(on?'开':'关');
  $('heartSwitch').disabled=!on&&(!state.paired||!state.settings.role);
  $('heartRefresh').hidden=!state.paired||state.settings.qqFeelings===1;
  $('heartHelp').textContent=on?'下次整理私聊时，角色有了感触，就会记在这里。':'开启后，随私聊整理一起提炼。你保留后，角色才会想起。';
  $('heartStatus').textContent=[rows.length?`${rows.length} 条心事　${pending} 条待确认`:'',!on&&rows.length?'已暂停提炼和回忆':'',b.feeling_status?.startsWith('新添')?'':b.feeling_status].filter(Boolean).join('　·　');
  $('heartEmpty').hidden=!!rows.length;$('heartShelf').hidden=!rows.length;
  $('heartList').replaceChildren();$('heartQuotes').replaceChildren();$('heartQuotes').hidden=true;
  if(!rows.length){heartID=null;return;}
  const active=rows.find(r=>r.id===heartID)||rows.find(r=>r.status==='pending')||rows[0];
  for(const r of rows){
    const btn=make('button','','text');btn.dataset.id=r.id;
    btn.append(make('small',`${r.mood}　·　${heartNames[r.status]}`),make('span',r.event));btn.title=r.event;
    btn.onclick=()=>showHeart(r);$('heartList').append(btn);
  }
  showHeart(active);
}
function showHeart(r){
  heartID=r.id;
  const list=$('heartList');
  for(const btn of list.children){
    const active=btn.dataset.id===r.id;btn.setAttribute('aria-pressed',String(active));
    if(active){
      if(btn.offsetTop<list.scrollTop)list.scrollTop=btn.offsetTop;
      if(btn.offsetTop+btn.offsetHeight>list.scrollTop+list.clientHeight)list.scrollTop=btn.offsetTop+btn.offsetHeight-list.clientHeight;
    }
  }
  $('heartDate').textContent=new Date(r.at*1000).toLocaleString('zh-CN',{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
  $('heartMood').textContent=r.mood;
  $('heartLevel').textContent=heartNames[r.status]+' · '+['已淡去','依稀','渐淡','鲜明'][r.level];
  $('heartEvent').textContent=r.event;$('heartVoice').textContent=r.feeling;$('heartImpression').textContent=r.impression;
  $('heartKeep').textContent=({kept:'静音',muted:'恢复',pending:'保留'})[r.status];
  $('heartKeep').onclick=()=>changeHeart(r.status==='kept'?'muted':'kept');
  $('heartQuotes').replaceChildren();$('heartQuotes').hidden=true;$('heartSource').textContent='查看原话';
}
async function changeHeart(change){
  if(change==='drop'&&!await ask('删除这条心事？不会删除聊天原文。','删除'))return;
  // Reviewing a feeling must not save or discard an open five-field draft.
  return act('feeling_change',{id:heartID,change},r=>{
    state.revision=r.revision;state.forms=r.forms;state.book.feelings=r.book.feelings;
    state.book.feeling_status=r.book.feeling_status;renderHearts();say('已更新本机心事。');
  });
}
$('heartSwitch').onclick=async()=>{
  const enabled=!state.book.capture_feelings;
  if(dirty)return say('请先保存当前修改。',true);
  if(enabled&&state.settings.qqFeelings!==1)return say('请先在「连接与角色」更新工坊列表。',true);
  if(enabled&&(!state.book.history_count||!state.book.use_memory))return say('请先在「总览与整理」开启灵魂水晶，并把近聊设为 1 条以上。',true);
  if(enabled&&!await ask('仅整理管理员私聊时提炼心事。共用一次请求，用量可能增加。你保留后，相关私聊、日记、梦境和主动消息可参考它。','开启'))return;
  await act('feeling_switch',{enabled,confirmed:enabled});
};
$('heartRefresh').onclick=async()=>{if(await discard())await act('refresh');};
$('heartDrop').onclick=()=>changeHeart('drop');
$('heartSource').onclick=async()=>{
  const box=$('heartQuotes');
  if(!box.hidden){box.hidden=true;box.replaceChildren();$('heartSource').textContent='查看原话';return;}
  await act('feeling_source',{id:heartID},r=>{
    box.hidden=false;$('heartSource').textContent='收起原话';
    box.replaceChildren(...(r.quotes.length?r.quotes:['本机已找不到对应原话。']).map(t=>make('p',t)));
  });
};
function portraitSetup(){
  const active=$('captureCards').checked, mode=$('portraitMode').value;
  $('portraitSetup').hidden=!active;$('portraitPeriod').hidden=mode!=='independent';
  $('portraitRefresh').hidden=state.settings.qqPortrait===1||!state.paired;
  $('portraitHint').textContent=({local:'只在本机识别「我叫」「我喜欢」等自述。',legacy:'本机识别自述，同时从摘要分栏拆出候选。',
    summary:'手动或自动整理时一起提炼，不另发请求，按实际用量计费。',independent:'单独分析近聊里的新发言，每次另计费。近聊为 0 时关闭。'})[mode]+' 新卡需审核。';
  $('portraitStatus').textContent=state.book.portrait_status||'';$('portraitStatus').hidden=!state.book.portrait_status;
}
$('captureCards').onchange=$('portraitMode').onchange=portraitSetup;
$('portraitRefresh').onclick=async()=>{if(await discard())await act('refresh');};
$('portraitOnce').onclick=async()=>{
  if(dirty||busy)return say('请先保存当前修改。',true);
  const count=Math.min(profile.lines,profileKey?state.book.social.group_count:state.book.history_count);
  const label=$('profileScope').selectedOptions[0].textContent;
  const compare=profileKey?state.book.social.recall:state.book.use_memory;
  if(!await ask(`${label}\n从最近 ${count} 条记录中只取本人的发言${compare?'，附已保留的画像作对照':''}。交给当前模型，额外计费 1 次。只生成待确认卡片，不改摘要。`,'提炼画像'))return;
  await act('portrait_once',{...targetProfile(),role:state.settings.role,confirmed:true},r=>{
    if(!profileKey){state.book.portrait_status=`手动提炼新增 ${r.added} 条待确认画像。`;portraitSetup();}
    applyProfile(r);say(r.added?`新增 ${r.added} 条待确认画像。`:'本次没有新增可用画像。');
  });
};
function cardOrigin(c){
  const box=make('div','','cardOrigin'),top=make('div','','row');box.append(top);
  top.append(make('strong','记忆的来历'),make('span',({local:'本机自述',summary:'宫殿整理',independent:'独立提炼'})[c.origin]||'本机卡片'));
  if(c.recalled_at)top.append(make('span','最近想起 · '+localDate(c.recalled_at)));
  if(c.reason)box.append(make('p',c.reason));
  if(c.changes?.length){
    const diff=make('div','','memoryDiff'),before=make('div'),after=make('div');
    before.append(make('strong','原记忆 · 仍保留'));
    for(const old of c.changes)before.append(make('p',old??'原卡已变化，无法替换。'));
    after.append(make('strong','建议修订'),make('p',c.text,'changePreview'));
    diff.append(before,after);box.append(diff);
  }
  if(c.source_count){
    const toggle=make('button',`查看原话 · ${c.source_count}`,'text'),quotes=make('div','','quotes');
    top.append(toggle);box.append(quotes);quotes.hidden=true;
    toggle.onclick=()=>{
      if(!quotes.hidden){quotes.hidden=true;quotes.replaceChildren();toggle.textContent=`查看原话 · ${c.source_count}`;return;}
      act('card_evidence',{...targetProfile(),id:c.id},r=>{
        quotes.replaceChildren();quotes.hidden=false;toggle.textContent='收起原话';
        for(const row of r.rows){
          if(!row){quotes.append(make('p','原话已编辑、删除或超出本机留存范围。'));continue;}
          quotes.append(make('time',new Date(row.at).toLocaleString('zh-CN')),make('blockquote',row.content));
        }
      });
    };
  }
  return box;
}
let profile,profileKey='',probe=null;
function targetProfile(){
  const [group='',sender='']=profileKey.split(':');return {group,sender};
}
const localDate=at=>new Date(at*1000).toLocaleString('zh-CN',{hour12:false});
function applyProfile(r){
  if(!profile||$('profilePanel').hidden)resetFilters();
  profile=r.profile;if(!profileKey)state.familiarity=profile.identity.score;$('echoScore').textContent='当前熟悉度 '+state.familiarity+' / 100';showIdentity();state.revision=r.revision;probe=null;
  $('profilePanel').hidden=false;$('groupNoteBox').hidden=!profileKey;
  $('groupNote').value=profile.note;showPortrait();
  $('profileStats').textContent=`${profile.cards.length} 条记忆 · 待确认 ${profile.cards.filter(c=>c.pending).length}`;
  $('maintenance').textContent=profile.maintained?'上次整理与备份：'+localDate(profile.maintained):'尚未备份。强度按经过的天数自动计算，不会自动删除。';
  $('backups').replaceChildren();
  for(const b of profile.backups){
    const btn=make('button',`下载 · ${localDate(b.at)} · ${b.count} 条`,'text');
    btn.onclick=()=>act('card_backup',{...targetProfile(),at:b.at},r=>{
      const a=make('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(r.backup,null,2)],{type:'application/json'}));
      a.download=`灵魂水晶-${r.backup.day}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);say('已请求浏览器下载本机备份。');
    });
    $('backups').append(btn);
  }
  $('cards').replaceChildren();syncLibrary();
}
function canFilter(){
  if($('cards').querySelector('[data-edited]')){say('请先保存这张卡片，或点「撤销编辑」。',true);return false;}
  return true;
}
let cardPage=0,cardSize=10,tagPage=0,exactTag=null;
function resetFilters(){
  cardPage=tagPage=0;exactTag=probe=null;
  $('cardQuery').value=$('kindFilter').value=$('tagFind').value='';
  $('cardFilter').value='all';$('cardOrder').value='default';
}
function drawTags(){
  const records=new Map(),kind=$('kindFilter').value,q=$('tagFind').value.trim().toLowerCase();
  for(const card of profile.cards){
    if(kind&&kind!==card.kind)continue;
    for(const t of new Set(card.tags)){
      if(!t.toLowerCase().includes(q))continue;
      if(!records.has(t))records.set(t,{tag:t,kinds:new Set(),total:0,pending:0});
      const entry=records.get(t);entry.total++;entry.kinds.add(card.kind);if(card.pending)entry.pending++;
    }
  }
  const rows=[...records.values()].sort((a,b)=>b.total-a.total||a.tag.localeCompare(b.tag,'zh-CN'));
  $('tagTotal').textContent=`${rows.length} 个`;
  const list=$('tags');list.replaceChildren();
  for(const row of paginate('tagPages',rows,tagPage,15,n=>{tagPage=n;drawTags();$('tagList').scrollIntoView({block:'nearest'});} )){
    const b=make('button','','tagColumns text'),seals=make('span','','seals');
    for(const k of row.kinds)seals.append(badge(k,k));
    b.append(make('span',row.tag,'tagName'),seals,make('span',String(row.total)),make('span',String(row.pending)));
    b.onclick=()=>{
      if(!canFilter())return;
      choosePane('memory','browse');$('kindFilter').value=kind;$('cardQuery').value=exactTag=row.tag;
      $('cardFilter').value='all';cardPage=0;probe=null;drawCards();
    };
    list.append(b);
  }
  if(!rows.length)list.append(make('p',q||kind?'没有匹配的标签。':'还没有标签。','empty'));
}
function syncLibrary(){
  const tags=selectedPane.memory==='tags';
  $('portraits').classList.toggle('tagMode',tags);
  $('cardFilter').hidden=tags;$('probeTags').hidden=!tags&&selectedPane.memory!=='all';
  $('cardQuery').placeholder=tags?'输入一句话，试试会想起什么':'搜索内容或标签';
  $('cardOrder').hidden=tags||!!probe;$('cardResults').hidden=tags&&!probe;
  $('profileStats').hidden=!['all','maintain'].includes(selectedPane.memory);
  $('loadProfile').hidden=selectedPane.memory!=='all'&&!$('profilePanel').hidden;
  if(profile&&!$('profilePanel').hidden){
    if(!document.querySelector('#cards [data-edited]'))drawCards();
    if(tags||selectedPane.memory==='all')drawTags();
  }
}
function drawCards(){
  const q=$('cardQuery').value.trim().toLowerCase(),filter=$('cardFilter').value,kind=$('kindFilter').value;
  const tags=selectedPane.memory==='tags';
  const rows=probe?probe.map(id=>profile.cards.find(c=>c.id===id)).filter(Boolean):profile.cards.filter(c=>
    (!kind||kind===c.kind)&&(filter==='all'||(filter==='pending'?c.pending:filter==='pin'?c.pinned:!c.pending))&&
    (exactTag!==null?c.tags.includes(exactTag):[c.kind,c.text,...c.tags].join(' ').toLowerCase().includes(q)));
  if(!probe&&$('cardOrder').value==='new')rows.sort((a,b)=>b.created-a.created);
  if(!probe&&$('cardOrder').value==='power')rows.sort((a,b)=>b.strength-a.strength);
  $('cardResults').hidden=tags&&!probe;$('cardOrder').hidden=tags||!!probe;
  $('hitReport').textContent=probe?`回忆预览 · ${rows.length} 条（本机试算）`:tags?'仅试算已保留的记忆，不计费。':`${exactTag!==null?'精确标签 · ':''}共 ${rows.length} 条`;
  $('cards').replaceChildren();
  if(!rows.length)$('cards').append(make('p',profile.cards.length?'没有匹配的记忆。':'还没有画像记忆。','empty'));
  cardPage=Math.min(cardPage,Math.max(0,Math.ceil(rows.length/cardSize)-1));
  const batch=paginate('cardPages',rows,cardPage,cardSize,n=>{if(canFilter()){cardPage=n;drawCards();$('content').scrollTop=0;}},!probe);
  for(const c of batch){
    const item=make('article'),head=make('div','','row'),inputs=make('div','','pick'),bar=make('div','','row');
    const category=make('div','','category');category.append(badge(c.kind,c.kind));
    if(c.pending)category.append(make('span',c.changes?.length?'待修订':'待确认','review'));
    if(c.pinned)category.append(make('span','★ 置顶','gold'));
    const date=new Date(c.created*1000),timestamp=make('time',date.toLocaleDateString('zh-CN'),'cardDate');
    timestamp.append(make('span',date.toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit'})));
    const read=make('div','','cardText'),body=make('span',c.text,'summaryText'),edit=make('button','编辑','text editLink');
    read.append(body);
    read.append(make('span',c.pending?'待确认':profileKey?(c.group_visible?'本群可提及':'仅本机'):'仅管理员私聊','hitReason'));
    if(probe){
      const hits=c.tags.filter(t=>q.includes(t.toLowerCase()));
      read.append(make('span',hits.length?'命中：'+hits.join('、'):'按置顶、强度及日期选入','hitReason'));
    }
    const chips=cardTags(c,3);head.append(edit);item.append(category,read,chips,cardStrength(c),timestamp,head);
    const text=make('textarea'),tags=make('input'),power=make('input'),pin=make('input');
    text.rows=2;text.maxLength=360;text.value=c.text;text.setAttribute('aria-label','记忆内容');
    tags.value=c.tags.join('，');tags.maxLength=160;power.type='number';power.min=1;power.max=100;power.value=c.pinned?c.power:c.strength;
    const share=make('input');share.type='checkbox';share.checked=!!profileKey&&c.group_visible===true&&!c.pending;
    pin.type='checkbox';pin.checked=c.pinned;
    for(const [title,field,cls] of [['标签',tags,''],['强度',power,'power'],['置顶',pin,'check']]){
      const label=make('label',title,cls);label.append(field);inputs.append(label);
    }
    const keep=make('button',c.pending?'保留':'保存修改'),drop=make('button',c.pending?'丢弃':'删除','text danger'),undo=make('button','撤销编辑','text');
    undo.hidden=true;
    item.oninput=e=>{e.stopPropagation();if(e.target===text)share.checked=false;item.dataset.edited='1';undo.hidden=false;dirty=true;};
    undo.onclick=()=>{text.value=c.text;tags.value=c.tags.join('，');power.value=c.pinned?c.power:c.strength;pin.checked=c.pinned;share.checked=!!profileKey&&c.group_visible===true&&!c.pending;delete item.dataset.edited;undo.hidden=true;dirty=!!$('cards').querySelector('[data-edited]')||otherDirty||identityDirty||knowledgeDirty;};
    const ready=()=>{if(knowledgeDirty||otherDirty||identityDirty||[...$('cards').querySelectorAll('[data-edited]')].some(x=>x!==item)){say('请先处理其他未保存的修改。',true);return false;}return true;};
    const conflict=!!c.changes?.length;
    const saveCard=async decision=>{
      if(!ready())return;
      if(decision==='replace'&&!await ask(`确认用这条新记忆替换 ${c.changes.length} 条旧记忆？旧卡将从当前画像移除。`,'确认替换'))return;
      await act('card_keep',{...targetProfile(),id:c.id,text:text.value,tags:tags.value,power:Number(power.value),pinned:pin.checked,group_visible:share.checked,decision},r=>{dirty=false;applyProfile(r);say(decision==='replace'?'已替换旧记忆。':'已保留在当前画像。');});
    };
    keep.onclick=()=>saveCard('keep_both');
    drop.onclick=async()=>{if(ready()&&await ask('从此画像移除这条记忆？已有本机备份不变。'))act('card_drop',{...targetProfile(),id:c.id},r=>{dirty=false;applyProfile(r);});};
    const editor=make('div','','cardEditor');editor.append(text,inputs);editor.hidden=true;bar.classList.add('cardActions');head.classList.add('cardHead');
    if(profileKey){const label=make('label','','check');label.append(share,'允许在本群提及这条记忆');editor.append(label);}
    if(c.origin||c.recalled_at||conflict)editor.prepend(cardOrigin(c));
    if(conflict){
      keep.textContent='两条都留';if(c.changes.length>1||c.changes.includes(null))keep.textContent='另存新卡';
      const replace=make('button',c.changes.length>1?'合并旧卡':'替换旧卡');replace.disabled=c.changes.includes(null);
      text.hidden=inputs.hidden=true;
      const revise=make('button','调整内容','text');revise.onclick=()=>{
        text.hidden=inputs.hidden=!text.hidden;revise.textContent=text.hidden?'调整内容':'收起调整';
      };
      const preview=editor.querySelector('.changePreview');text.oninput=()=>{preview.textContent=text.value;};
      const revert=undo.onclick;undo.onclick=()=>{revert();preview.textContent=c.text;};
      replace.onclick=()=>saveCard('replace');bar.append(replace,keep,revise);edit.textContent='对照';
    }
    edit.onclick=()=>{
      if(item.dataset.edited&&!editor.hidden)return say('请先保存修改或撤销编辑。',true);
      const open=editor.hidden;editor.hidden=!open;item.classList.toggle('expanded',open);
      edit.textContent=open?'收起':conflict?'对照':'编辑';edit.setAttribute('aria-expanded',String(open));
      if(!c.pending){keep.hidden=drop.hidden=!open;}
    };
    edit.setAttribute('aria-expanded','false');
    if(conflict)head.append(drop);else if(c.pending)head.append(keep,drop);else{keep.hidden=drop.hidden=true;bar.append(keep,drop);}
    bar.append(undo);editor.append(bar);item.append(editor);$('cards').append(item);
  }
}
let otherDirty=false,identityDirty=false;
$('work').oninput=()=>{dirty=true;otherDirty=true;};
for(const key of ['profileScope','cardFilter','kindFilter','cardOrder'])$(key).oninput=e=>e.stopPropagation();
$('profileScope').onchange=()=>{
  if(dirty){$('profileScope').value=profileKey;return say('请先保存修改。',true);}
  cancelProfileRead();$('profilePanel').hidden=true;$('identityFold').open=false;ensureProfile();
};
$('loadProfile').onclick=()=>{
  if(dirty)return say('请先保存修改，再读取画像。',true);
  cancelProfileRead();profileKey=$('profileScope').value;otherDirty=false;$('profilePanel').hidden=true;
  act('member_read',targetProfile(),applyProfile);
};
function filterCards(){if(!canFilter())return;cardPage=0;probe=null;drawCards();}
$('cardQuery').oninput=e=>{e.stopPropagation();exactTag=null;filterCards();};
$('cardQuery').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing&&selectedPane.memory==='tags')$('probeTags').click();};
$('cardFilter').onchange=$('cardOrder').onchange=filterCards;
$('resetQuery').onclick=()=>{if(canFilter()){resetFilters();syncLibrary();}};
$('probeTags').onclick=()=>{
  if(!canFilter())return;
  const query=$('cardQuery').value.trim();if(!query){$('cardQuery').focus();return;}
  act('card_search',{...targetProfile(),query,kind:$('kindFilter').value},r=>{probe=r.hits;cardPage=0;drawCards();});
};
$('maintain').onclick=()=>{if(!dirty)act('card_maintain',targetProfile(),applyProfile);else say('请先保存修改。',true);};

$('forgetMember').onclick=async()=>{if(await discard()&&await ask('删除该群友在本群的画像、存档和备份？不可恢复。'))act('member_delete',targetProfile());};
$('forgetMembers').onclick=async()=>{if(await discard()&&await ask('删除本角色所有群友的画像、存档和备份？不可恢复。'))act('members_clear');};

// Calendar keys and clock labels come from the AstrBot host, even for a remote browser.
let pickedDay=null;
const weekNames='日一二三四五六';
function dayString(iso){return Number(iso.slice(5,7))+' 月 '+Number(iso.slice(8))+' 日';}
function pastDays(today){
  const midnight=Date.parse(today+'T00:00:00Z');
  return Array.from({length:7},(_,i)=>new Date(midnight-(6-i)*86400000).toISOString().slice(0,10));
}
function partOfDay(hour){return hour<5?'深夜':hour<9?'清晨':hour<12?'上午':hour<14?'午间':hour<18?'下午':hour<20?'傍晚':'夜晚';}
function toggleTrail(open){
  $('trailPrefs').hidden=!open;$('trailEdit').setAttribute('aria-expanded',String(open));
  $('trailEdit').textContent=open?'收起设置':'记录设置';
}
function fillFrequency(){for(const input of $('trailTimes').querySelectorAll('input'))input.disabled=!$('trailOn').checked;}
function renderTrail(){
  const plan=state.book.trail;
  $('trailTopics').value=plan.topics;$('trailOn').checked=plan.enabled;
  for(const input of $('trailTimes').querySelectorAll('input'))input.checked=Number(input.value)===plan.times;
  fillFrequency();toggleTrail(false);
  $('writeTrail').disabled=!state.settings.enabled;
  $('trailCount').textContent='本机留存  '+plan.rows.length+' / 21 段';
  $('trailInfo').textContent=!plan.enabled?'记录已关闭 · 不会自动调用模型':!state.settings.enabled?'同行已暂停':plan.times?`每天最多 ${plan.times} 次 · 时段会浮动，错过不补`:'只手动记录 · 不会自动调用模型';
  $('trailStatus').textContent=plan.last||'';
  drawDay();
}
function chooseDay(day){
  if(day===pickedDay)return;
  pickedDay=day;drawDay();
}
// Same unmodified AXIS_12 digit strip as the local 神典石 clock.
function timeLabel(value){
  const time=make('time');time.dateTime=value;time.setAttribute('aria-label',value);
  for(const c of value){
    const glyph=make('span','','clockGlyph');glyph.setAttribute('aria-hidden','true');
    glyph.style.width=(c===':'?4:9)+'px';glyph.style.backgroundPosition=-(c===':'?90:Number(c)*9)+'px 0';time.append(glyph);
  }
  return time;
}
function drawDay(){
  const {book,today,trailView:view}=state,plan=book.trail,days=pastDays(today);
  if(pickedDay!=='all'&&!days.includes(pickedDay))pickedDay=today;
  const all=pickedDay==='all',current=pickedDay===today;
  const entries=view.entries.map(meta=>({...plan.rows[meta.index],...meta}));
  const rows=entries.filter(row=>all||row.day===pickedDay).sort((a,b)=>all?b.at-a.at:a.at-b.at);
  const books=book.journal.entries.filter(r=>r.day===pickedDay);
  const pending=current?view.windows:[];
  $('writeTrail').hidden=!plan.enabled||!current;
  $('trailStatus').hidden=!current||!plan.enabled||plan.last==='已记下一段生活。';
  $('trailDate').textContent=all?'生活手记  /  全部片段':`${pickedDay.slice(0,4)} 年 ${dayString(pickedDay)}　星期${weekNames[new Date(pickedDay).getUTCDay()]}`;
  $('dayTitle').textContent=roleName()+(all?'的生活手记':current?'的今天':pickedDay===days[5]?'的昨天':'的这一天');
  const latest=all?rows[0]:rows.at(-1);
  $('dayCaption').textContent=latest?`${rows.length} 段日常　·　最近的心情：${latest.mood}`:
    !current?'这页还没有留下片段。':!plan.enabled?'从一件只有自己知道的小事开始。':pending.length?'今天的故事，等这一页慢慢写满。':'今天还没有写下什么。';
  $('dateRange').textContent=dayString(days[0])+'  —  '+dayString(today);
  $('allDays').textContent=all?'回到今天':'全部片段';
  for(const [i,day] of days.entries()){
    const count=entries.filter(r=>r.day===day).length;
    let dayButton=$('week').children[i];
    if(!dayButton){dayButton=make('button','','day text');$('week').append(dayButton);}
    dayButton.setAttribute('aria-pressed',String(day===pickedDay));
    if(dayButton.dataset.day===day&&dayButton.dataset.count===String(count))continue;
    dayButton.dataset.day=day;dayButton.dataset.count=String(count);
    const label=day===today?'今天':'周'+weekNames[new Date(day).getUTCDay()];
    dayButton.setAttribute('aria-label',`${dayString(day)} ${label}，${count} 段生活片段`);
    dayButton.title=dayString(day)+' · '+count+' 段生活片段';
    const dots=make('span',count?count+' 段':'','dayCount');
    dayButton.replaceChildren(make('span',label),make('strong',String(Number(day.slice(8)))),dots);
    dayButton.onclick=()=>chooseDay(day);
  }
  $('dayHeading').textContent=all?'全部片段':current?'今日时间线':dayString(pickedDay)+'的片段';
  const box=$('trailRows');box.replaceChildren();
  for(const row of rows){
    const card=make('article','','moment'),time=timeLabel(row.time),body=make('div'),head=make('div','','row');
    if(all)time.prepend(make('span',row.day.slice(5).replace('-',' / ')));
    const drop=make('button','删除','text danger');
    drop.setAttribute('aria-label',`删除 ${row.day} ${row.time} 的片段`);
    drop.onclick=async()=>{
      if(dirty)return say('请先保存修改。',true);
      if(await ask('从本机删除这一段？已写好的日记、梦境和已发出的消息不会改变。'))act('trail_drop',{index:row.index});
    };
    head.append(make('span',partOfDay(Number(row.time.slice(0,2)))),make('span',row.mood,'mood'),drop);
    body.append(head,make('p',row.text));card.append(time,body);box.append(card);
  }
  for(const hour of pending){
    const card=make('article','','moment pending');
    card.append(make('time',partOfDay(hour)),make('div',`预计 ${String(hour).padStart(2,'0')}:00 – ${String(hour).padStart(2,'0')}:59 之间尝试记录`));box.append(card);
  }
  if(!rows.length&&!pending.length){
    const empty=make('div','','firstPage');
    const off=!plan.enabled,paused=!state.settings.enabled;
    const quota=state.meter&&state.meter.used.extra>=state.meter.limits.extra;
    const hint=all?'还没有留下生活片段。':!current?entries.length?'这一天没有生活片段，试试标有段数的日期。':'这一天还没有留下片段。':
      off?'开启后，可以只在想看时记一段，也可以让角色偶尔自己写。':paused?'恢复同行后，就能继续记录生活了。':
      !plan.times?'想知道今天有什么新鲜事？点「记下此刻」，让角色写一小段。':quota?'今天的自动记录共用额度已用完。':'今天没有待记录的时段了。';
    empty.append(make('p',hint));
    if(off&&current){const start=make('button','设置生活轨迹');start.onclick=()=>openPrefs();empty.append(start);}
    else if(!current){const back=make('button','回到今天','text');back.onclick=()=>chooseDay(today);empty.append(back);}
    box.append(empty);
  }
  $('dayBooks').replaceChildren();
  for(const entry of books){
    const link=make('button','翻阅'+journalNames[entry.kind]+'　›','text');
    link.onclick=async()=>{
      if(!await navigate('journal'))return;
      openJournalEntry(entry);
    };
    $('dayBooks').append(link);
  }
}
function openPrefs(){toggleTrail(true);$('trailPrefs').scrollIntoView({block:'nearest'});$('trailOn').focus({preventScroll:true});}
$('trailEdit').onclick=()=>{if($('trailPrefs').hidden)openPrefs();else if(dirty)say('请保存设置，或点「取消」放弃修改。',true);else toggleTrail(false);};
$('cancelTrail').onclick=async()=>{if(await discard()){dirty=otherDirty=false;renderTrail();$('trailEdit').focus();}};
$('allDays').onclick=()=>chooseDay(pickedDay==='all'?state.today:'all');
$('trailOn').onchange=fillFrequency;
$('saveTrail').onclick=async()=>{
  const enabled=$('trailOn').checked,times=enabled?Number($('trailTimes').querySelector(':checked').value):0;
  if(enabled&&(!state.book.history_count||!state.book.use_memory))return say('请先在记忆宫殿开启近聊和读取灵魂水晶。',true);
  if(enabled&&!await ask(`允许根据角色近况生成生活片段吗？\n仅供管理员私聊和写作参考，不直接发送 QQ。\n\n${times?'每天最多自动调用模型 '+times+' 次，按用量计费。':'仅手动记录，不自动调用模型。'}`))return;
  return act('trail_settings',{enabled,times,topics:$('trailTopics').value.trim(),confirmed:enabled});
};
$('writeTrail').onclick=async()=>{
  if(dirty)return say('请先保存修改。',true);
  if(await ask('现在调用一次当前模型写下角色近况？按电子羊用量单独计费，可能没有合适的片段。'))act('trail_write',{role:state.settings.role,confirmed:true});
};
let entriesShown=10;
const journalNames={diary:'日记',dream:'梦境'};
function paceHint(){
  const pace=$('echoPace'),note=$('paceNote');
  pace.disabled=!$('echoDiary').checked&&!$('echoDream').checked;
  if(pace.disabled)pace.checked=false;
  note.hidden=!pace.checked;
  if(note.hidden)return;
  const prefs=state.book.echo;
  if(!prefs.pace||prefs.diary!==$('echoDiary').checked||prefs.dream!==$('echoDream').checked){
    note.textContent='保存后可在这里查看当前心情对节奏的影响。';return;
  }
  const b=state.book;
  note.textContent='此刻的倾向：'+state.tempo+(!b.proactive&&!b.split?'主动消息和分条回复都未开启。':
    !b.proactive?'只影响分条停顿。':b.unanswered?'等你回应时不会提前追问。':'主动联系仍遵守免打扰和每日上限。');
}
for(const key of ['echoDiary','echoDream','echoPace'])$(key).onchange=paceHint;
function renderEcho(){
  const prefs=state.book.echo;
  $('echoSummary').textContent='以太波动 · '+([prefs.diary?'日记':'',prefs.dream?'梦境':'',prefs.pace?'生活节奏':''].filter(Boolean).join(' / ')||'已关闭');
  $('echoDiary').checked=prefs.diary;$('echoDream').checked=prefs.dream;
  $('echoPace').checked=!!prefs.pace;paceHint();
  $('echoMinimum').value=prefs.minimum;$('echoLevel').textContent=prefs.minimum+' / 100';
  $('echoScore').textContent='当前熟悉度 '+state.familiarity+' / 100';
  $('echoResult').textContent='';$('echoQuery').value='';
  $('echoHint').textContent=state.book.use_memory&&state.book.history_count?'原文只留本机。已聊过的话仍在近聊。':'请先在记忆宫殿开启读取灵魂水晶和近聊。';
  markJournalEdit($('echoPanel'),false);markJournalEdit($('writingPanel'),false);
}
function markJournalEdit(panel,edited){
  panel.classList.toggle('edited',edited);
  const button=$('journalRail').querySelector(`[data-sub=${panel.dataset.pane}]`);
  button.classList.toggle('unsaved',edited);
  if(edited)button.setAttribute('aria-description','有未保存的修改');else button.removeAttribute('aria-description');
}
for(const key of ['echoPanel','writingPanel'])$(key).oninput=()=>markJournalEdit($(key),true);
$('echoMinimum').oninput=()=>$('echoLevel').textContent=$('echoMinimum').value+' / 100';
function saveSection(action,values,other){
  const panel=$(other);
  if(!panel.classList.contains('edited'))return act(action,values);
  const drafts=[...panel.querySelectorAll('input,select')].map(el=>[el,el.value,el.checked]);
  return act(action,values,result=>{
    render(result);
    for(const [el,value,checked] of drafts){el.value=value;if(el.type==='checkbox')el.checked=checked;}
    $('echoMinimum').oninput();paceHint();markJournalEdit(panel,true);dirty=true;
    say('已保存。另一个分区还有未保存的修改。');
  });
}
$('saveEcho').onclick=async()=>{
  const diary=$('echoDiary').checked,dream=$('echoDream').checked,pace=$('echoPace').checked;
  if((diary||dream)&&(!state.book.history_count||!state.book.use_memory))return say('请先在记忆宫殿开启近聊和读取灵魂水晶。',true);
  if((diary||dream)&&!await ask('允许当前角色在管理员私聊中参考心情和符合条件的短摘要？它们会随正常对话交给模型，可能增加输入用量。不会发送篇目原文，不额外调用模型。'+(pace?'心情也会在本机微调主动联系和分条停顿，原有时间范围和次数上限不变。':'')))return;
  return saveSection('echo_settings',{diary,dream,pace,minimum:Number($('echoMinimum').value),confirmed:diary||dream},'writingPanel');
};
$('echoQuery').oninput=e=>{e.stopPropagation();$('echoResult').textContent='';};
$('testEcho').onclick=()=>{
  if(dirty)return say('先保存设置，再试一句。',true);
  act('echo_preview',{text:$('echoQuery').value.trim()||$('echoQuery').placeholder},r=>{
    $('echoResult').textContent=r.reason;say('已在本机试算，不发送消息、不计费。');
  });
};
function renderWriting(hours){
  renderEcho();
  const plan=state.book.journal;
  $('writingDay').textContent=state.today+' · '+plan.entries.length+' / 730 篇';
  $('writingStatus').textContent=plan.last;
  $('writingSummary').textContent='每日自动写作 · '+([plan.diary?'日记约 '+plan.diary_hour+' 时':'',plan.dream?'梦境约 '+plan.dream_hour+' 时':''].filter(Boolean).join(' / ')||'已关闭');
  $('writingHint').textContent=(state.book.history_count?`取材范围受近聊设置限制，最多从最近 ${state.book.history_count} 条里选。`:'已关闭近聊参考，不能生成。')+'不读群聊、访客和其他篇目。开启生活轨迹时也可参考近期片段。篇目只保存在本机，不自动发布。开启「以太波动」后，符合条件的心情和摘要可以影响私聊。';
  for(const [kind,key] of [['diary','Diary'],['dream','Dream']]){
    const old=plan.entries.find(row=>row.day===state.today&&row.kind===kind);
    const read=$('read'+key);read.hidden=!old;read.onclick=old?()=>openJournalEntry(old):null;
    const btn=$('write'+key);btn.classList.toggle('text',!!old);
    btn.textContent=old?'重写今日'+journalNames[kind]:kind==='diary'?'写今日日记':'记录梦境';
    btn.disabled=!state.settings.enabled||!state.book.history_count;
    btn.onclick=async()=>{
      if(dirty)return say('请先保存以太波动设置或写作计划。',true);
      if(!await ask(`使用当前角色和模型写一篇${journalNames[kind]}？会将上述范围内的管理员私聊交给模型，按用量计费。${old?'成功后会替换今天的原文。':''}不会发送 QQ。`))return;
      $('journalFilter').value='all';
      await act('journal_write',{kind,confirmed:true,role:state.settings.role,replace:old?.id??null});
    };
    $('daily'+key).checked=plan[kind];options(kind+'Hour',hours,String(plan[kind+'_hour']));
  }
  entriesShown=10;drawJournal();
}
function openJournalEntry(entry){
  choosePane('journal','library');
  $('journalFilter').value='all';
  entriesShown=Math.max(10,state.book.journal.entries.indexOf(entry)+1);
  drawJournal(entry.id);
}
function drawJournal(openId=null){
  const filter=$('journalFilter').value,holder=$('journalEntries');holder.replaceChildren();
  const entries=state.book.journal.entries.filter(r=>filter==='all'||filter===r.kind||(filter==='star'&&r.starred));
  $('moreEntries').hidden=entries.length<=entriesShown;
  if(!entries.length)holder.append(make('p','这里还没有对应的篇目。','empty'));
  for(const row of entries.slice(0,entriesShown)){
    const {id,day,kind,wish,starred}=row,box=make('article'),bar=make('div','','row'),body=make('div');
    const title=day+' · '+journalNames[kind],read=make('button','翻阅','text'),star=make('button',starred?'取消珍藏':'珍藏','text'),drop=make('button','删除','text danger');
    read.onclick=()=>{
      if(body.childElementCount){body.replaceChildren();read.textContent='翻阅';return;}
      act('journal_read',{id},r=>{
        read.textContent='收起';body.append(make('div',r.page.body,'manuscript'));
        if(r.page.summary)body.append(make('p','以太波动 · '+r.page.summary));
        const save=make('button','导出为文本','text');
        save.onclick=()=>{
          const a=make('a');a.download=day+'-'+journalNames[kind]+'.txt';
          a.href=URL.createObjectURL(new Blob([[title,r.page.body,r.page.summary,wish].filter(Boolean).join('\n\n')],{type:'text/plain;charset=utf-8'}));
          a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
        };
        body.append(save);say('正在阅读本机记录。');
      });
    };
    star.onclick=async()=>await discard()&&act('journal_star',{id});
    drop.onclick=async()=>await discard()&&await ask(`删除${title}？本机原文与摘要将一起删除，无法恢复。`)&&act('journal_drop',{id});
    bar.append(make('strong',(starred?'★ ':'')+title),read,star,drop);box.append(bar);
    const caption=make('div','','row');
    const muted=!!row.muted, toggle=make('button',muted?'允许参与以太波动':'这篇不参与以太波动','text');
    toggle.onclick=async()=>{
      if(dirty)return say('请先保存设置。',true);
      if(muted&&!await ask('允许这篇重新按当前以太波动设置参与管理员私聊？'))return;
      act('journal_mute',{id});
    };
    caption.append(make('span',[row.mood?'心绪 · '+row.mood:'',wish?'梦醒后 · '+wish:'',muted?'已排除':''].filter(Boolean).join('　')),toggle);
    box.append(caption);
    box.append(body);holder.append(box);
    if(id===openId){
      read.onclick();
      if(entries.indexOf(row)>0)box.scrollIntoView({block:'start'});
    }
  }
}
$('moreEntries').onclick=()=>{entriesShown+=10;drawJournal();};
$('journalFilter').oninput=e=>e.stopPropagation();
$('journalFilter').onchange=()=>{entriesShown=10;drawJournal();};
$('saveWriting').onclick=async()=>{
  const diary=$('dailyDiary').checked,dream=$('dailyDream').checked;
  if((diary||dream)&&!await ask('允许企鹅每天在所选时间前后约 5 分钟自动使用管理员私聊写作？晚些上线，所选小时内仍可写。每项每天最多尝试一次，分别按模型用量计费。不发送 QQ。'))return;
  return saveSection('journal_settings',{diary,dream,diary_hour:Number($('diaryHour').value),dream_hour:Number($('dreamHour').value),confirmed:diary||dream},'echoPanel');
};
// Member directory: request only aggregate fields for the visible sheet.
const kinds=['称呼','喜好','关系','近况','约定','事实','技能','项目'];
const summaries=new Map();
let directoryRead=null,peoplePage=0,detailOpen=false,peopleScroll=0;
const viewingIndex=()=>tab==='memory'&&selectedPane.memory==='people'&&!detailOpen;
function badge(text,kind){
  const b=make('span',text,'seal');b.dataset.kind=kind;return b;
}
function paginate(id,rows,page,size,change,sizes=false){
  const bar=$(id),last=Math.max(0,Math.ceil(rows.length/size)-1);
  page=Math.min(page,last);bar.replaceChildren();bar.hidden=!rows.length||(!last&&!sizes);
  if(sizes){
    const limit=make('select');limit.setAttribute('aria-label','每页记忆数');
    for(const n of [10,20,50])limit.add(new Option(`每页 ${n} 条`,n,false,n===size));
    limit.oninput=e=>e.stopPropagation();limit.onchange=()=>{if(canFilter()){cardSize=+limit.value;change(0);}else limit.value=size;};bar.append(limit);
  }
  const offset=page*size;
  bar.append(make('span',`${offset+1}–${Math.min(offset+size,rows.length)} / ${rows.length}`));
  for(const [text,next] of [['上一页',page-1],['下一页',page+1]]){
    const b=make('button',text,'text');b.disabled=next<0||next>last;b.onclick=()=>change(next);bar.append(b);
  }
  return rows.slice(offset,offset+size);
}
function personLabel(key){
  const [group,sender]=key.split(':');return key?`群 ${group} · QQ ${sender}`:`私聊 · QQ ${state.admin||'未设置'}`;
}
function personHeader(key,summary){
  const [group,id]=key.split(':'),sender=id||state.admin||'未设置',label=summary?.qqName||summary?.alias||sender;
  const header=make('span','','personHeader'),copy=make('span');
  const first=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(label)[Symbol.iterator]().next().value.segment:Array.from(label)[0];
  const initial=make('span',first,'monogram');initial.setAttribute('aria-hidden','true');
  copy.append(make('strong',label),make('span',`QQ ${sender} · ${key?'群 '+group:'私聊'}`,'personID'));
  if(summary?.alias&&summary.alias!==label)copy.append(make('span','称呼 · '+summary.alias,'personID'));
  header.append(initial,copy);return header;
}
function personCard(key){
  const info=summaries.get(key),b=make('button','','personCard');b.append(personHeader(key,info));
  if(info){
    const seals=make('span','','seals');let total=0;
    for(const k of kinds)if(info.counts[k]){seals.append(badge(`${k} ${info.counts[k]}`,k));total+=info.counts[k];}
    if(!total)seals.append(make('span','还没有记忆','subtle'));
    const base=make('span','','personFoot');base.append(make('span',`${total} 条记忆`),make('span',`熟悉度 ${info.score}`));
    if(info.pending)base.append(make('span',`待确认 ${info.pending}`,'review'));
    b.append(seals,base);
  }else b.append(make('span','读取中…','subtle'));
  b.onclick=()=>{
    if(dirty)return say('请先保存当前修改。',true);
    peopleScroll=$('content').scrollTop;detailOpen=true;directoryRead=null;
    $('profileScope').value=key;$('identityFold').open=false;
    if(key!==profileKey)$('profilePanel').hidden=true;
    showPane('memory');$('content').scrollTop=0;ensureProfile();
  };return b;
}
function findPeople(){
  directoryRead=null;summaries.clear();peoplePage=peopleScroll=0;detailOpen=false;
  const keys=['',...state.members.map(pair=>pair.join(':'))];
  options('profileScope',keys.map(id=>({id,name:personLabel(id)})),profileKey);
  if(!keys.includes(profileKey))profileKey='';
  $('peopleList').replaceChildren();$('profileGroups').replaceChildren();$('identityFold').open=false;
}
async function drawPeople(){
  if(!viewingIndex())return;
  directoryRead=null;
  const list=$('peopleList'),q=$('findPerson').value.trim();
  const keys=['',...state.members.map(pair=>pair.join(':'))].filter(k=>personLabel(k).includes(q));
  $('peopleTotal').textContent=`${keys.length} 份`;
  const page=paginate('peoplePages',keys,peoplePage,12,n=>{peoplePage=n;drawPeople();$('content').scrollTop=0;});
  const missing=page.filter(k=>!summaries.has(k)||(!k&&!summaries.get(k).qqName&&!summaries.get(k).directoryRead));
  list.replaceChildren(...page.map(personCard));
  if(!page.length)list.append(make('p','没有找到对应的 QQ 号或群号。','empty'));
  if(!missing.length)return;
  const request=directoryRead={};
  const current=()=>directoryRead===request&&viewingIndex();
  try{
    const r=await readLocalProfile(current,{action:'member_directory',keys:missing});
    if(!r||!current())return;
    if(!r.ok)throw Error(r.error||'暂时无法读取用户列表。');
    for(const k of missing)summaries.set(k,{...r.people[k],directoryRead:true});
    list.replaceChildren(...page.map(personCard));
  }catch(e){
    if(!current())return;
    const retry=make('button','重新读取');retry.onclick=drawPeople;
    list.replaceChildren(make('p',e.message,'danger'),retry);
  }
}
$('findPerson').oninput=e=>{e.stopPropagation();peoplePage=0;directoryRead=null;drawPeople();};
$('peopleBack').onclick=()=>{
  if(dirty)return say('请先保存修改。',true);
  cancelProfileRead();detailOpen=false;showPane('memory');drawPeople();$('content').scrollTop=peopleScroll;
};
function cardStrength(c){
  const n=make('span',String(c.strength),'strength '+(c.strength>60?'high':c.strength<25?'low':'mid'));
  n.title=`强度 ${c.strength} / 100`;n.setAttribute('aria-label',n.title);return n;
}
function cardTags(c,max=10){
  const tags=make('span','','seals');
  for(const t of c.tags.slice(0,max))tags.append(make('span',t,'keyword'));
  if(c.tags.length>max){const more=make('span','+'+(c.tags.length-max),'subtle');more.title=c.tags.slice(max).join('、');tags.append(more);}
  return tags;
}
function showPortrait(){
  const counts={},pending=profile.cards.filter(c=>c.pending).length;
  for(const c of profile.cards)counts[c.kind]=(counts[c.kind]||0)+1;
  const qqName=profile.qqName||summaries.get(profileKey)?.qqName||'';
  summaries.set(profileKey,{qqName,alias:profile.identity.alias,score:profile.identity.score,counts,pending});
  const option=$('profileScope').selectedOptions[0];
  if(option)option.textContent=(qqName||profile.identity.alias?(qqName||profile.identity.alias)+' · ':'')+personLabel(profileKey);
  const hero=$('personHero'),groups=$('profileGroups');groups.replaceChildren();
  const stats=make('div','','personMetrics');
  for(const [name,value] of [['记忆',profile.cards.length],['待确认',pending],['熟悉度',profile.identity.score]]){
    const stat=make('span',name);stat.prepend(make('strong',String(value)));stats.append(stat);
  }
  hero.replaceChildren(personHeader(profileKey,summaries.get(profileKey)),stats);
  const cap=profileKey?state.book.social.group_count:state.book.history_count;
  const enabled=state.settings.enabled&&state.settings.qqPortrait===1&&(!profileKey||state.book.social.remember);
  $('portraitScope').textContent=state.settings.qqPortrait!==1?'智能提炼需先更新工坊列表':profileKey?'只读本群里此人的发言':'只读管理员私聊';
  $('portraitOnce').disabled=!enabled||!cap||!profile.lines;
  $('portraitOnce').title=!enabled?'请检查服务、角色与群友记录开关':!cap?'近聊条数为 0':'只生成待确认的画像，不移动归档位置';
  if(!profile.cards.length)groups.append(make('p','还没有画像记忆。','empty'));
  for(const kind of kinds){
    const rows=profile.cards.filter(c=>c.kind===kind);if(!rows.length)continue;
    const section=make('section','','memoryGroup'),title=make('h3');
    title.append(badge(kind,kind),make('span',`${rows.length} 条`,'subtle'));section.append(title);
    const list=make('div');section.append(list);groups.append(section);
    let shown=0;
    const more=make('button','','text');section.append(more);
    more.onclick=()=>{
      for(const c of rows.slice(shown,shown+5)){
        const row=make('article'),head=make('div','','entryHead');
        if(c.pinned)head.append(make('span','★ 置顶','gold'));
        if(c.pending)head.append(make('span','待确认','review'));
        head.append(make('span','强度'),cardStrength(c),make('time',localDate(c.created)));
        const link=make('button',c.pending?'审核':'编辑','text editLink');
        link.onclick=()=>{
          if(!canFilter()||dirty)return say('请先保存当前修改。',true);
          resetFilters();choosePane('memory','browse');cardPage=Math.floor(profile.cards.indexOf(c)/cardSize);drawCards();
          const entry=$('cards').children[profile.cards.indexOf(c)%cardSize];entry.querySelector('.editLink').click();entry.scrollIntoView({block:'nearest'});
        };
        head.append(link);row.append(head,make('p',c.text),cardTags(c));list.append(row);shown++;
      }
      more.hidden=shown>=rows.length;more.textContent=`再看 ${Math.min(5,rows.length-shown)} 条`;
    };more.onclick();
  }
}
function showIdentity(){
  const p=profile.identity;
  $('groupPrivacy').hidden=!profileKey;$('shareAlias').checked=!!profile.share_alias;$('shareNote').checked=!!profile.share_note;
  $('personAlias').value=p.alias;$('personRelation').value=p.relation;$('personAuto').checked=p.auto;
  $('personScore').value=p.score;updateScore();
  $('acquaintance').textContent=`已聊 ${p.turns} 轮`+(profile.last?' · 最近 '+new Date(profile.last).toLocaleString('zh-CN',{hour12:false}):'');
  $('recentExchanges').replaceChildren(...profile.exchanges.map(r=>make('p',(r.role==='user'?'发言人':'Bot')+' · '+r.content)));
}
function updateScore(){
  const auto=$('personAuto').checked;
  $('personScore').disabled=auto;
  if(auto)$('personScore').value=profile.identity.estimate;
  $('personScoreLabel').textContent=$('personScore').value+' / 100 · '+['初识','相识','熟悉','熟稔','相知'][Math.min(4,Math.floor(Number($('personScore').value)/20))];
}
$('identityBox').oninput=e=>{
  e.stopPropagation();dirty=identityDirty=true;
  if(e.target===$('personAlias'))$('shareAlias').checked=false;
  if(e.target===$('groupNote'))$('shareNote').checked=false;
  updateScore();
};
$('saveIdentity').onclick=()=>{
  if(knowledgeDirty||otherDirty||!canFilter())return say('请先处理其他修改。',true);
  return act('identity_save',{...targetProfile(),share_alias:$('shareAlias').checked,share_note:$('shareNote').checked,note:$('groupNote').value,alias:$('personAlias').value,relation:$('personRelation').value,auto:$('personAuto').checked,score:Number($('personScore').value)},r=>{
    dirty=identityDirty=false;applyProfile(r);say('已保存这位发言人的相识记录。');
  });
};

// One shared form per page. Switching a subsection never writes settings.
const subpages={
  journal:{today:'今日手记',echo:'以太波动',schedule:'每日写作',library:'本机藏书'},
  memory:{overview:'总览与整理',notes:'长期记忆',feelings:'角色心事',people:'用户画像',browse:'记忆浏览',tags:'标签检索',knowledge:'群聊知识库',maintain:'备份与维护',all:'全部展开'},
  life:{access:'私聊与群白名单',visitors:'群友记忆',scene:'群聊现场',chatter:'随机接话',vision:'聊天识图',attachments:'文件与语音',pace:'防抖与气泡',initiative:'主动与免打扰',limits:'用量与限速',usage:'访客与清理',all:'全部展开'}
};
const selectedPane={journal:'today',memory:'overview',life:'access'};
let previewLoaded=false,knowledgeDirty=false,noteKey='facts';
for(const [page,items] of Object.entries(subpages)){
  const list=make('div','','subRail');list.id=page+'Rail';
  list.style.setProperty('--count',Object.keys(items).length);
  if(page!=='journal'){
    const mini=make('div','','paneTop');mini.id=page+'Top';$(page).prepend(mini);
    const more=make('button','切换栏目','text');more.onclick=()=>$('menuOpen').click();mini.append(make('span'),more);
  }
  $('chapters').append(list);
  for(const [name,title] of Object.entries(items)){
    const btn=make('button',title);btn.dataset.sub=name;list.append(btn);
    btn.onclick=()=>{closeRail();choosePane(page,name);};
  }
}
// Desktop sub-navigation lives in the sheet, not between primary buttons.
// The mobile drawer reuses the same buttons, including focus and selection.
// Four short journal tabs fit even on a phone; keep them above the scroll area.
const inDrawer=page=>narrow.matches&&page!=='journal';
function placeChapters(){
  for(const page of Object.keys(subpages)){
    const list=$(page+'Rail');
    if(inDrawer(page))$('rail').querySelector(`[data-tab="${page}"]`).after(list);
    else $('chapters').append(list);
  }
  $('chapters').hidden=inDrawer(tab)||!subpages[tab];
}
placeChapters();narrow.addEventListener('change',placeChapters);
function choosePane(page,name){
  if(selectedPane[page]!==name){
    if(page==='memory'){
      if(!canFilter())return;
      if(name==='people')detailOpen=identityDirty;
      if(name==='tags'||selectedPane.memory==='tags')resetFilters();
    }
    selectedPane[page]=name;showPane(page);$('content').scrollTop=0;
  }
  ensureProfile();
}
// A passive local lookup must never make the whole window inert. Reuse the
// pending read when moving between profile tabs; ignore stale completions.
// Local AstrBot rejects overlapping management reads. Drop obsolete requests before dispatch.
let readQueue=Promise.resolve(),profileRead=null;
function readLocalProfile(current,data){
  const request=readQueue.then(()=>current()?bridge.apiPost('desk',{
    ...data,botKey:state.botKey,revision:state.revision,scopeStamp:state.forms.scope,formStamp:state.forms.scope
  }):null);
  readQueue=request.catch(()=>{});
  return request;
}
function cancelProfileRead(){directoryRead=profileRead=null;$('portraits').removeAttribute('aria-busy');}
async function ensureProfile(){
  if(viewingIndex()){if(!busy&&!$('tools').disabled)drawPeople();return;}
  const viewing=()=>tab==='memory'&&!viewingIndex()&&['tags','people','browse','maintain'].includes(selectedPane.memory);
  if(!viewing()||!$('profilePanel').hidden||dirty||busy||!state||$('tools').disabled||$('loadProfile').disabled)return;
  const key=$('profileScope').value,revision=state.revision;
  if(profileRead?.key===key&&profileRead.revision===revision)return;
  $('loadProfile').hidden=true;
  const pending=profileRead={key,revision};
  const [group='',sender='']=key.split(':');
  const current=()=>pending===profileRead&&viewing()&&!dirty&&!busy&&state.revision===revision&&$('profileScope').value===key;
  $('portraits').setAttribute('aria-busy','true');
  try{
    const r=await readLocalProfile(current,{action:'member_read',group,sender});
    if(!r||!current())return;
    if(!r.ok)throw Error(r.error||'画像读取失败。');
    profileKey=key;applyProfile(r);
  }catch(e){if(current()){$('loadProfile').hidden=false;say(e.message||'画像读取失败，请重新读取画像。',true);}}
  finally{if(profileRead===pending)cancelProfileRead();}
}
function showPane(page){
  if(page!=='life'||selectedPane.life!=='scene')resetScene();
  $('chapters').hidden=inDrawer(page)||!subpages[page];
  for(const key of Object.keys(subpages))$(key+'Rail').hidden=page!==key;
  if(!subpages[page])return;
  const name=selectedPane[page];
  for(const b of $(page+'Rail').children)b.setAttribute('aria-pressed',String(name===b.dataset.sub));
  for(const block of $(page).querySelectorAll('[data-pane]'))block.hidden=name!=='all'&&!block.dataset.pane.split(' ').includes(name);
  if(page==='journal')return;
  $(page+'Top').firstChild.textContent=subpages[page][name];
  if(page==='memory'){
    const index=viewingIndex(),detail=name==='people'&&detailOpen;
    $('directory').hidden=!index;$('profileView').hidden=index;
    $('peopleBack').hidden=!detail;$('profileHeading').hidden=$('profileScope').hidden=detail;
    $('profileHeading').textContent=subpages.memory[name]&&name!=='all'?subpages.memory[name]:'用户画像';
    $('forgetMembers').hidden=!state.members.length||!['maintain','all'].includes(name);
    if(!index&&['browse','people','maintain','tags','all'].includes(name))syncLibrary();
  }else{
    $('saveAccess').hidden=name==='access';$('clearGuests').hidden=!['usage','all'].includes(name);
  }
}
function renderPalace(b,a){
  const p=b.palace;
  $('keepRecent').checked=!!p.keep_recent;
  $('cycle').value=p.cycle;$('commit').value=p.commit?'apply':'draft';
  $('memoryNumbers').replaceChildren(...[['本机原文',a.total],['已归档',p.through],['待整理',a.eligible],['群友画像',state.members.length]].map(([label,n])=>{
    const item=make('div');item.append(make('strong',String(n)),make('span',label));return item;
  }));
  $('archiveBar').max=b.history_count||1;$('archiveBar').value=a.recent;
  $('arcCount').textContent=`${a.recent} / ${b.history_count} 条近聊`;
  $('arcDetail').textContent=[b.use_profile?'QQ 画像':'',b.use_warrior?'当前光战模板':'',b.use_rules&&b.rules.length?'本机词条':'',b.use_memory&&Object.values(b.memory).some(Boolean)?'已保存的长期记忆':'',a.recent?`最多 ${a.recent} 条原文`:'','你的新消息'].filter(Boolean).join('　＋　');
  $('arcWarning').textContent=[p.evicted?`有 ${p.evicted} 条未整理原文已超出本机上限。`:'',p.paused?'自动整理已暂停。可手动补整理，或关闭后重新启用。':'',b.last_task&&b.last_task.includes('整理')?b.last_task:''].filter(Boolean).join(' ');
  $('undoArchive').hidden=!a.undo;
  $('summary').textContent=`${a.unfinished?'重新':'补'}整理 ${a.eligible} 条 · ${a.eligible?1:0} 次调用`;
  $('summary').disabled=!a.eligible||!!b.preview&&!a.unfinished;
  $('summaryInterval').textContent=(p.cycle==='window'?`满 ${b.history_count} 条`:`每 ${b.summary_every} 轮`)+(p.commit?' · 自动启用':' · 先审稿');
  $('draftTitle').textContent=a.unfinished?'旧版草稿不完整，请按原文重新整理':'有一份待核对的记忆草稿';
  $('memoryProgress').textContent=a.unfinished?'有未完成的整理':b.preview?'有待核对草稿':!b.auto_summary?'自动整理已关闭':p.paused?'自动整理已暂停':$('summaryInterval').textContent;
  cycleExample();
}
function cycleExample(){
  const n=Number($('historyCount').value),windowed=$('cycle').value==='window';
  $('summaryEvery').parentElement.hidden=windowed;
  $('cycleExample').textContent=!n?'不读取近聊，不自动整理。':(windowed?`攒满 ${n} 条后整理`:`每 ${$('summaryEvery').value} 轮整理一次`)+`，一次提交最多 ${n} 条原文，不分批。`+($('commit').value==='apply'?($('keepRecent').checked?`成功后参考摘要和最近 ${n} 条原文。`:'成功后参考摘要和未归档的近聊。'):'草稿不会改变对话，核对并保存后才启用。')+'免打扰、额度不足时不会强行整理。';
}
for(const k of ['cycle','historyCount','summaryEvery','commit','keepRecent'])$(k).oninput=cycleExample;
function openDraft(){
  previewLoaded=true;editMemory(state.book.preview);dirty=true;
  if(selectedPane.memory!=='all')choosePane('memory','notes');
  $('noteHint').textContent='正在核对草稿。保存后以这五栏作为新摘要，是否附带已整理的原文取决于「整理后仍带上最近对话」设置。';
  $('table').scrollIntoView({block:'center'});say('草稿尚未生效。'+(state.book.capture_feelings?'角色心事：'+state.book.feeling_status:'')+(state.book.capture_cards&&state.book.portrait_mode==='summary'?state.book.portrait_status||'':''));
}
$('undoArchive').onclick=async()=>!dirty&&await ask('恢复上一次归档前的记忆和近聊位置？将暂停自动整理。')&&act('undo_summary');
// Keep the buttons and editors mounted. A click never forces textarea focus
// (which also opened mobile keyboards and scrolled the iframe on every tap).
const noteButtons=new Map();
for(const [key,name] of Object.entries(fields)){
  const btn=make('button'),area=$(key);
  btn.setAttribute('aria-controls',key);btn.append(make('span',name),make('small'));
  noteButtons.set(key,btn);$('noteTabs').append(btn);
  btn.onclick=()=>{if(key!==noteKey){noteKey=key;selectNote();}};
  area.rows=8;area.oninput=updateNoteCounts;
}
function selectNote(){
  for(const [key,btn] of noteButtons){
    btn.setAttribute('aria-pressed',String(noteKey===key));
    $(key).parentElement.hidden=key!==noteKey;
  }
}
function updateNoteCounts(){
  let total=0;
  for(const [key,btn] of noteButtons){
    const n=$(key).value.length;total+=n;
    const caption=n?`${n} 字`:'未记录';
    if(btn.lastChild.textContent!==caption)btn.lastChild.textContent=caption;
  }
  $('noteTotal').textContent=total+' 字 · 仅本机';
}
function drawNotes(){
  for(const key of noteButtons.keys())$(key).placeholder='写下希望 '+roleName()+' 记得的事…';
  selectNote();updateNoteCounts();
  if(!previewLoaded)$('noteHint').textContent='仅管理员私聊可读。选择分类查看或编辑，保存时一并写入五栏。';
}
$('kindFilter').append(...kinds.map(k=>new Option(k,k)));
$('kindFilter').onchange=()=>{if(canFilter()){tagPage=0;drawTags();filterCards();}};
$('tagFind').oninput=e=>{e.stopPropagation();tagPage=0;drawTags();};
$('cardImport').oninput=e=>e.stopPropagation();
$('importCards').onclick=async()=>{
  const file=$('cardImport').files[0];if(!file||dirty||file.size>512000)return say('请先保存修改，并选择不超过 500 KB 的企鹅备份。',true);
  try{
    const {cards}=JSON.parse(await file.text());if(!Array.isArray(cards)||!cards.length||cards.length>128)throw Error();
    if(await ask(`导入 ${cards.length} 张卡片到 ${$('profileScope').selectedOptions[0].textContent}？重复项跳过，均需重新确认。`))await act('card_import',{...targetProfile(),cards},r=>{applyProfile(r);$('cardImport').value='';say(`已导入 ${r.added} 张待确认卡片。`);});
  }catch{say('请选择企鹅导出的记忆备份。',true);}
};
function renderVision(s,v){
  for(const k of ['files_enabled','audio_enabled','group_files_enabled','group_audio_enabled'])$(k).checked=state.book[k]===true;
  $('visionMode').value=v.mode;$('visionEdge').value=v.edge;$('visionRecent').value=v.recent;$('visionPrompt').value=v.prompt;
  options('visionModel',[{id:'',name:'跟随聊天模型（兼容模式）'},...(s.models||[]).map(id=>({id,name:id}))],v.model);
  for(const o of $('visionMode').options)o.disabled=!s.qqVision&&o.value!=='legacy';
  showVision();
}
function showVision(){
  const mode=$('visionMode').value;
  $('visionSeparate').hidden=mode==='native';$('visionPrompt').parentElement.hidden=mode==='legacy';$('recentLabel').hidden=mode!=='native';$('edgeLabel').hidden=mode==='legacy';
  $('visionInfo').textContent=mode==='native'?`直接随对话发送，一次生成。最多重发同一会话最近 ${$('visionRecent').value} 张图，可能增加费用。图片仅暂存在内存，重启或切换角色即清空。`:mode==='separate'?'先识图，再回复，共两次调用。仅图和识图提示交给独立模型，近聊保留文字描述。':'使用 192 像素缩略图，可单独指定识图模型，两次调用。'+(!state.settings.qqVision?'请在「连接与角色」更新工坊列表；若仍为兼容模式，说明服务尚未升级。':'');
}
$('visionMode').onchange=showVision;$('visionRecent').oninput=showVision;
function knowledgeRow(row={}){
  const item=make('article','','inset'),group=make('select'),mode=make('select'),tags=make('input'),text=make('textarea'),bar=make('div','','pick');
  for(const g of state.access.groups)group.add(new Option('群 '+g,g));
  if(row.group&&!state.access.groups.includes(row.group))group.add(new Option('已移出白名单 · '+row.group,row.group));
  if(row.group)group.value=row.group;
  for(const [k,v] of Object.entries({off:'隐藏',match:'按标签',auto:'自动'}))mode.add(new Option(v,k));mode.value=row.mode||'off';
  tags.value=row.tags||'';tags.maxLength=120;text.value=row.text||'';text.rows=3;text.maxLength=500;
  for(const [label,field] of [['所属群',group],['读取方式',mode],['关键词 · 逗号分隔',tags]]){const l=make('label',label);l.append(field);bar.append(l);}
  text.placeholder='例如：周日晚上八点开团，提前十分钟集合';
  const remove=make('button','移除条目','text danger');remove.onclick=()=>{item.remove();dirty=knowledgeDirty=true;};
  item.append(bar,text,remove);item.read=()=>({group:group.value,mode:mode.value,tags:tags.value,text:text.value});$('knowledgeRows').append(item);
}
function renderKnowledge(){
  $('knowledgeRows').replaceChildren();for(const row of state.book.knowledge)knowledgeRow(row);
  $('addKnowledge').disabled=!state.access.groups.length;
  $('knowledgeRows').dataset.empty=state.access.groups.length?'还没有群知识。先添加一条公开资料。':'先到「互动设置」保存群白名单。';
}
$('knowledgeRows').oninput=e=>{e.stopPropagation();dirty=knowledgeDirty=true;};
$('addKnowledge').onclick=()=>{knowledgeRow();dirty=knowledgeDirty=true;};
$('saveKnowledge').onclick=async()=>{
  if(otherDirty||identityDirty||!canFilter())return say('请先处理其他修改。',true);
  const rows=[...$('knowledgeRows').children].map(el=>el.read());
  if(await ask('保存群知识？非隐藏条目可能交给模型并在对应群的回复中提及。'))return act('knowledge',{rows});
};

// This wizard only remembers its place locally. It never asks for a password or writes a bridge setting.
const tourSteps=[
  ['企鹅已经装好了', '不用再下载企鹅 EXE，也不用填模型 API。准备一个电子羊账号、你自己的 QQ 和另一个由你控制的 Bot QQ。',
   '企鹅不能直接登录 QQ。除了 AstrBot，还需要一个能收发 QQ 消息的接入端。这里以 Windows 同一台电脑为例，不适用于 Docker 或跨电脑。',
   '已经接好 QQ？点上方「自检」，可以跳过中间的配置。'],
  ['管理员填你自己的 QQ', '打开 AstrBot 的「插件」，找到南方度假企鹅 → 配置。把你平时用来发消息的 QQ 填入「管理员 QQ 号」，保存并启用企鹅。',
   '另外两个白名单可以先留空。Bot 的号码不是填在这里的，也不需要授予 AstrBot 系统管理员权限。',
   '回到企鹅后可点下方按钮检查。保存配置若触发重载，重新打开企鹅即可。'],
  ['在 AstrBot 创建消息入口', '进入 Bot 模式，在管理面板左侧点「机器人 → 创建机器人」。已有同一入口就编辑它，不重复创建。',
   '消息平台选 OneBot v11。它是两个程序之间的通信约定，不用另外安装。',
   '名称可以填 penguin，已有的不要改名。打开「启用」，先别保存，下一步还有三个框。'],
  ['主机、端口和连接口令', '反向 WebSocket 主机只填 127.0.0.1。端口通常填 6199。被占用可以改成 6200，不要用面板端口 6185 或 5099。',
   'Token 用密码管理器生成独立随机串，建议 32 位字母数字，妥善保存。配置文件保持默认，点「保存」。',
   '下方只记端口，后面会生成对应的目标地址。不要在这里填 Token。'],
  ['选择 QQ 接入端', '企鹅只是 AstrBot 插件。我自己用 SnowLuma，下面用它举例。只提供项目方地址，不代装、不替你配置或登录。',
   '第三方工具不是腾讯官方产品，可能带来账号受限、隐私泄露和服务中断风险。请遵守 QQ 用户协议，核对许可并自行评估。不接受风险请停止。',
   '若决定使用，到项目 Releases → Assets 核对来源和说明。Windows x64 选择适合的完整包，不要下载 Source code。'],
  ['先确认 Bot 已在线', '按接入端项目说明完成安装和启动。登录扮演角色的 QQ，而不是管理员号。',
   '在接入端控制台核对目标号的在线状态。示例版本在「进程注入」页查看。控制台密码和连接 Token 是两样东西。',
   '仅打开面板、QQ 已登录或显示「可加载」都不代表桥接成功。未确认 Bot 在线，先不要继续。'],
  ['找到对应账号的节点配置', '点左上角菜单 → 节点配置 → 在线连接，选择刚才的 Bot。菜单已展开时直接点节点配置。',
   '在该账号「通用设置」关闭「内置状态命令 #sl」并保存，避免接入端自行回复。不是「吞掉」开关。'],
  ['核对号码，选 WS 客户端', 'OneBot 协议端点下方的 UIN 就是 QQ 号，要和 Bot 一致。每个账号的节点相互独立。',
   '选「WS 客户端」，不是 WS 服务端或 HTTP。没有节点时点「新建 WS 客户端」，已有的点铅笔编辑。'],
  ['核对地址和 Token', '名称填 AstrBot，打开「启用」。把下方整行地址填进「目标 URL」，别漏最后的 /ws。',
   '授权 Token 填第 4 步保存的同一串，前后别有空格，不要重新生成。图里只用 6199 举例，实际端口以下方为准。'],
  ['建好节点，再保存一次', '角色选 Universal，消息格式选数组（array），其余保持默认。点「创建节点」或「保存修改」。',
   '回到列表核对节点已启用，再点右上角「保存」。在 AstrBot 的「数据与日志 → 日志」中查看适配器是否已连接。',
   '401 或 403？核对两边 Token，不要关闭鉴权。节点数不等于已连接。'],
  ['企鹅认到的是哪个 Bot？', '点下面的「重新读取接入状态」。管理员应是你自己，Bot 应是扮演角色的号。',
   '如果还是旧号，回到第 8 步核对账号与 UIN。若没有号码，请检查两个程序、端口、地址末尾的 /ws 和启用开关。'],
  ['先私聊自检，免费', '用管理员 QQ 私聊 Bot，发送下面这四个字。收到「QQ 私聊已接通」，并且两个号码都正确，才算接通。',
   '没回？检查 AstrBot 当前配置的「插件 → 可用插件」是否包含企鹅。如果「访问控制 → 白名单」已启用且非空，还要放行这个入口的完整私聊 ID。'],
  ['在同一私聊完成授权', '先发「同行配对」。打开 Bot 刚回复的链接，登录电子羊，核对设备码后授权。不要转发链接、配对码或授权截图。',
   '在 5 分钟内回到同一私聊，发送「同行连接」。授权成功后长期有效，可在电子羊工坊取消。',
   '自检成功但配对页报 404？联系维护者检查电子羊服务，无需重装。'],
  ['选择角色，聊第一句', '先在电子羊工坊把角色加入资源库。点下方「去选角色」重新读取，选择角色、预设和模型，再点「保存并启用」。',
   '列表为空？点「更新工坊列表」。保持电脑、QQ、接入端和 AstrBot 在线，用管理员 QQ 私聊 Bot。',
   '聊天、识图和自动生成按用量计费。角色设置和聊天记录保存在本机，调用模型时会发送必要上下文。']
];
const tourChapters=[['准备',0],['入口',2],['接入端',4],['自检',10],['授权',12]];
let tourIndex=0,tourFirst=false,tourSaving=false;
function tourStatus(){
  $('tourStatus').textContent=tourIndex===1?(state.admin?'已填写管理员 QQ，请确认是你自己。':'还没读到管理员 QQ。'):
    tourIndex===10?`管理员：${state.admin||'未设置'}　Bot：${bots?.join('、')||'未读到'}。${$('routeHint').textContent}`:'';
}
function drawActions(){
  const box=$('tourActions'),port=$('tourPort');box.replaceChildren();
  if(!port.checkValidity())return;
  const values=({2:['penguin'],3:['127.0.0.1',port.value],4:['https://github.com/baixiangyuan/SnowLuma'],5:['http://localhost:5099'],8:[`ws://127.0.0.1:${port.value}/ws`],11:['同行自检'],12:['同行配对','同行连接']})[tourIndex]||[];
  for(const value of values){
    const row=make('div','','row'),code=make('code',value),copy=make('button','复制','text');
    copy.onclick=async()=>{
      try{await navigator.clipboard.writeText(value);copy.textContent='已复制';}
      catch{const range=document.createRange();range.selectNodeContents(code);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);$('tourStatus').textContent='浏览器限制了复制，请按 Ctrl+C 或长按选中文字复制。';}
    };
    row.append(code,copy);box.append(row);
  }
}
function drawTour(i){
  tourIndex=i;
  const [title,...lines]=tourSteps[i],demo=$('tourDemo');
  $('tourTitle').textContent=title;$('tourStep').textContent=`第 ${i+1} / ${tourSteps.length} 步`;
  $('tourText').replaceChildren(...lines.map((t,k)=>make('p',t,i===4&&k===1?'tourWarning':'')));
  $('tourPortBox').hidden=i!==3&&i!==8;$('tourRead').hidden=i!==1&&i!==10;
  $('tourBack').disabled=!i;$('tourNext').textContent=i===13?'去选角色':'下一步';
  $('tourZoom').hidden=i<2;demo.hidden=i>=2;
  if(i>=2){$('tourImage').alt=title;$('tourImage').src=`./guide/${i}.png`;}
  else{
    const logo=make('img');logo.src='./penguin.png';logo.alt='';
    const labels=i?['AstrBot　›　插件　›　南方度假企鹅','配置　›　管理员 QQ 号','填自己的号　›　保存并启用']:['你的 QQ　⇄　Bot QQ','QQ 接入端　⇄　AstrBot','南方度假企鹅　⇄　电子羊模型'];
    demo.replaceChildren(logo,...labels.map(t=>make('p',t)));
  }
  for(const [k,b] of [...$('tourChapters').children].entries()){
    if(i>=tourChapters[k][1]&&i<(tourChapters[k+1]?.[1]??14))b.setAttribute('aria-current','step');else b.removeAttribute('aria-current');
  }
  drawActions();tourStatus();$('tourBody').scrollTop=0;
}
function openTour(progress){
  tourFirst=!!progress;$('tourPort').value=progress?.port||6199;
  $('tourSkip').textContent=tourFirst?'跳过引导':'关闭引导';drawTour(progress?.step||0);$('tour').showModal();
}
async function tourGo(i){
  if(tourSaving||busy)return;
  const end=i<0||i>=tourSteps.length,port=$('tourPort');
  if(!port.checkValidity()){
    if(i===tourIndex+1&&!end){port.reportValidity();return;}
    port.value=6199;
  }
  tourSaving=true;
  try{
    if(tourFirst){
      const r=await bridge.apiPost('desk',{action:'guide_progress',botKey:state?.botKey??'',step:end?-1:i,port:Number(port.value)});
      if(!r.ok)throw Error(r.error||'暂时无法保存进度。');
    }
    if(end){
      $('tour').close();
      if(i===tourSteps.length&&await discard(true)){
        await act('read');
        if(!$('setup').hidden)$('role').focus();
      }
    }
    else drawTour(i);
  }catch(e){if(end){$('tour').close();say('本次已关闭，未记住引导进度。',true);}else $('tourStatus').textContent=e.message;}
  finally{tourSaving=false;}
}
for(const [label,index] of tourChapters){const b=make('button',label);b.onclick=()=>tourGo(index);$('tourChapters').append(b);}
$('tourPort').oninput=drawActions;
$('tourOpen').onclick=()=>openTour(null);$('tourSkip').onclick=()=>tourGo(-1);
$('tourBack').onclick=()=>tourGo(tourIndex-1);$('tourNext').onclick=()=>tourGo(tourIndex+1);
$('tour').oncancel=e=>{e.preventDefault();tourGo(-1);};
$('tourRead').onclick=async()=>{
  if(tourSaving||busy)return;
  if(dirty){$('tourStatus').textContent='请先关闭引导并保存页面上的修改，再重新读取。';return;}
  $('tourStatus').textContent='正在读取本机接入状态…';
  const previous=state;
  await act('read');
  if(previous===state)$('tourStatus').textContent=$('notice').textContent;
  else tourStatus();
};
$('tourZoom').onclick=()=>{const big=$('tourPhoto').querySelector('img');big.src=$('tourImage').src;big.alt=$('tourImage').alt;big.onclick=()=>$('tourPhoto').close();$('tourPhoto').showModal();};
$('tourClosePhoto').onclick=()=>$('tourPhoto').close();
try{await bridge.ready();await act('read');if(state?.guide?.step>=0)openTour(state.guide);}catch{say('请从本机 AstrBot 的插件页打开。',true);}
