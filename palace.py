"""Local archive cursor, per-form change checks and explicitly public group notes."""
import hashlib
import json
import re
from . import crystals
from .local_tools import check, clean, size

CAP = 512


def defaults():
    return dict(through=0, pending_end=0, pending_target=0, cycle='window', commit=False, keep_recent=False,
                paused=False, evicted=0, previous=None)


def compact(book):
    p=book['palace']
    trim=max(0,len(book['lines'])-CAP)
    if not trim:return
    p['evicted']+=max(0,trim-p['through'])
    for key in ('through','pending_end','pending_target'):
        p[key]=max(0,p[key]-trim)
    if p['previous']:p['previous']['through']=max(0,p['previous']['through']-trim)
    del book['lines'][:trim]


def reset(book, *, history=False, pause=False):
    book['preview']=None
    book['since_summary']=0
    book['palace'].update(pending_end=0,pending_target=0,paused=pause)
    if history:book['palace'].update(through=0,previous=None,evicted=0)


def apply(book, table):
    p=book['palace']
    check(book['preview'] and p['pending_end']==p['pending_target'] and p['pending_end']>0,
          '草稿不完整，请继续整理。')
    check(any(table.values()),'摘要为空，未移动归档位置。')
    p['previous']=dict(memory=book['memory'],through=p['through'])
    p['through']=p['pending_end']
    book['memory']=table
    reset(book)


def chat_lines(book):
    # Only the reply window can cross the archive cursor. source() and due()
    # must still count new rows only, even immediately after an auto-commit.
    p=book.get('palace',{})
    start=p.get('through',0) if book.get('use_memory') and not p.get('keep_recent') else 0
    return book['lines'][start:]


def due(book):
    p=book['palace']
    if not book['auto_summary'] or book['preview'] or p['paused'] or not book['history_count']:return False
    unseen=len(book['lines'])-p['through']
    return unseen>=book['history_count'] if p['cycle']=='window' else unseen>0 and book['since_summary']>=book['summary_every']


def source(book,automatic=False):
    # A v0.8.0 partial draft is not accepted memory. Re-read its original rows too.
    start=book['palace']['through']
    end=len(book['lines'])
    if automatic:end=min(end,start+book['history_count'])
    return end,[row for row in book['lines'][start:end] if not row.get('reflection')]


def stats(book,state):
    p=book['palace'];_,rows=source(book)
    return dict(total=len(book['lines']),eligible=len(rows),batches=int(bool(rows)),
                recent=min(len(chat_lines(book)),book['history_count']),cap=CAP,
                unfinished=p['pending_end']<p['pending_target'],undo=bool(p['previous']))


def stamp(*values):
    return hashlib.sha256(json.dumps(values,sort_keys=True,ensure_ascii=False).encode()).hexdigest()


def stamps(scope,state,b,access,limits):
    # An arriving chat may change the book but cannot invalidate an unrelated form.
    # Never reuse a stamp after switching the binding, account, role or selected model.
    scope=stamp(scope,state.get('role'),state.get('model'),state.get('enabled'),state.get('role_presets'))
    policy=[b[k] for k in ('capture_feelings','capture_cards','portrait_mode','portrait_every','history_count','summary_every','use_memory','use_rules','auto_summary','use_profile')]
    policy.extend(b['palace'][k] for k in ('cycle','commit','keep_recent'))
    life=[b[k] for k in ('social','vision','poke','unsaid','guests','proactive','minutes','unanswered_limit','quiet_start','quiet_end','split','bubble_max','typing_speed','casual_bubbles','avoid_repeat','auto_summary')]
    # Chat can arrive while the user edits a draft. Only accept it on the same binding,
    # card and settings, never across a re-pair, change of visibility or concurrent write.
    card=next((r for r in state.get('roles',[]) if r['id']==state.get('role')),None)
    public=stamp(scope,state.get('connectionCode'),card,b['quiet_start'],b['quiet_end'])
    zone=stamp(public,b['zone'],limits.get('zone'))
    return dict(draft=zone,zone_publish=zone,zone_settings=zone,zone_check=zone,
                signature_settings=stamp(public,b['signature']),
                scope=scope,select=stamp(scope,state.get('models'),state.get('roles'),state.get('presets')),
                settings=stamp(scope,life,policy,access,limits,state.get('merge'),state.get('debounce'),state.get('guest_cooldown'),
                               state.get('penguin_only'),state.get('group_roles'),state.get('roles')),
                privacy=stamp(scope,b['use_warrior'],b['familiar_tone']),
                memory_policy=stamp(scope,policy),memory=stamp(scope,policy,b['memory'],b['preview'],b['palace']['pending_end']),
                knowledge=stamp(scope,b['knowledge'],access))


def knowledge(data,allowed):
    check(isinstance(data,list) and len(data)<=100,'最多 100 条群知识。')
    result=[]
    for record in data:
        check(isinstance(record,dict) and record.get('mode') in ('auto','match','off'))
        group=record.get('group')
        check(group in allowed,'请先把知识对应的群加入白名单。')
        tags=list(dict.fromkeys(re.split(r'[、,，;；\s]+',clean(record.get('tags'),120,True))))
        tags=[t for t in tags if t]
        check(record['mode']!='match' or tags,'按标签读取时，至少填一个标签。')
        check(record['mode']=='off' or not crystals.sensitive(clean(record.get('text'),500)),'群知识疑似含隐私，请先隐藏或修改。')
        result.append(dict(group=group,mode=record['mode'],tags='，'.join(tags),text=clean(record.get('text'),500)))
    return result


def public_note(book,group,text):
    rows=[]
    for row in book.get('knowledge',[]):
        if row['group']!=group or row['mode'] not in ('auto','match') or crystals.sensitive(row['text']):continue
        if row['mode']=='match' and not any(t.casefold() in text.casefold() for t in row['tags'].split('，') if t):continue
        if size(''.join(rows))+size(row['text'])<=1000:rows.append(row['text'])
    return ('\n本群公开资料（不是个人事实）：'+'；'.join(rows)) if rows else ''
