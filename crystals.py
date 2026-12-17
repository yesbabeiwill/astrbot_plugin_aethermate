"""Local, human-reviewed profile cards. No calls to the model or network."""
from collections import Counter
from datetime import datetime
import hashlib
import re
import secrets
import unicodedata
import time
from .local_tools import check, clean, size

CATEGORIES=('称呼','喜好','关系','近况','约定','事实','技能','项目')
RULES=[('称呼',r'^(?:我叫|叫我|以后叫我|我的名字是)'),
       ('喜好',r'^我(?:最|很|特别|一直|不|超)?(?:喜欢|爱吃|讨厌|偏爱|不吃)'),
       ('关系',r'^(?:我和你|我们是|你是我的)'),('近况',r'^我(?:最近|正在|在学|打算)'),
       ('约定',r'^(?:说好了|我们约好|我们下次)')]


def strength(card, now):
    days=max(0,int((now-card['touched'])/86400))
    return 100 if card['pinned'] else max(1,card['power']-days)


def suggest(room, text, kind=None, *, source=None):
    # Only use this speaker's own words; never attribute a quoted image or ambient conversation.
    text=text.split('〔图片描述')[0].strip()
    cards=room.setdefault('cards',[])
    if not text or size(text)>360 or len(cards)>=128:return False
    if not kind:
        kind=next((k for k,rx in RULES if re.search(rx,text)),None)
        if not kind or PRIVATE.search(text) or re.search(r'[?？]',text):return False
    if any(c['text']==text for c in cards):return False
    now=int(time.time())
    tags=[kind]
    for word in re.findall(r'(?:喜欢|叫我|我叫|讨厌|在学|偏爱|爱吃)([\w]{2,10})',text):
        if word not in tags:tags.append(word)
    cards.append(dict(id=secrets.token_hex(8),text=text,kind=kind,tags=tags,created=now,touched=now,
                      pending=True,power=60,pinned=False))
    if source:
        cards[-1].update(origin='local',evidence=[fingerprint(source)])
    return True


# References are local, content-bound and room-scoped. No quotes, QQ IDs, or keys go to the model.
def fingerprint(row):
    return hashlib.sha256((row['at']+'\0'+row['role']+'\0'+row['content']).encode()).hexdigest()


def card_stamp(c):
    return hashlib.sha256(repr((c['id'],c['kind'],c['text'],c['tags'],c['pinned'])).encode()).hexdigest()


def previous(room, enabled):
    selected=[]; budget=16000
    if enabled:
        for card in reversed(room.get('cards',[])):
            if card['pending'] or PRIVATE.search(card['text']) or size(card['text'])>budget:continue
            selected.append(card);budget-=size(card['text'])
    return selected


PRIVATE=re.compile(r'密码|验证码|身份证|密钥|详细住址|住址是|家庭住址|口令|[0-9]{5,}|https?://|@|\b(?:token|password|sk-|api[_ -]?key|bearer)\b',re.I)


def own_text(row):
    if row.get('reflection') or row['role']!='user':return ''
    text=row['content'].split('〔图片描述')[0].split('〔引用内容')[0].strip()
    return '' if PRIVATE.search(text) or text=='（轻轻戳了戳你）' else text


def candidates(room, rows, prior, result, origin):
    proposals=result.get('cards')
    if not isinstance(proposals,list):return None
    count=0
    def valid(value,n):
        return isinstance(value,str) and value.strip() and len(value)<=n and not PRIVATE.search(value) and not re.search(r'[\x00-\x1f\ud800-\udfff]',value) and size(value)<=n
    def indices(values,limit,length):
        return isinstance(values,list) and len(values)<=limit and all(type(i) is int and 1<=i<=length for i in values) and len(set(values))==len(values)
    for item in proposals[:12]:
        if not isinstance(item,dict):continue
        kind=item.get('kind');text=item.get('text');why=item.get('reason');power=item.get('power',60)
        tags=item.get('tags',[]);refs=item.get('sources');targets=item.get('replace',[])
        if (kind not in CATEGORIES or not valid(text,160) or not valid(why,160)
            or type(power) is not int or not 1<=power<=100 or not isinstance(tags,list) or len(tags)>5
            or not all(valid(tag,20) for tag in tags) or not refs or not indices(refs,4,len(rows))
            or not indices(targets,3,len(prior)) or not all(own_text(rows[i-1]) for i in refs)):continue
        old=[prior[i-1] for i in targets]
        if any(c['pinned'] for c in old):continue
        if not suggest(room,text.strip(),kind):continue
        card=room['cards'][-1]
        card.update(reason=why.strip(),origin=origin,power=power,tags=list(dict.fromkeys([kind]+[t.strip() for t in tags])),
                    evidence=[fingerprint(rows[i-1]) for i in refs],targets=[card_stamp(c) for c in old])
        count+=1
    return count


def find_card(room, data):
    card=next((c for c in room.get('cards',[]) if c['id']==data.get('id')),None)
    check(card is not None,'记忆已变化，请重新读取。')
    return card


def evidence(room, data):
    card=find_card(room,data)
    index={fingerprint(row):row for row in room.get('lines',[]) if row['role']=='user'}
    return [dict(content=index[key]['content'],at=index[key]['at']) if key in index else None for key in card.get('evidence',[])]


def sensitive(text):
    value=unicodedata.normalize('NFKC',text)
    compact=re.sub(r'[\s().+\-\u200b-\u200f\ufeff]','',value)
    return bool(PRIVATE.search(value) or PRIVATE.search(compact) or re.search(
        r'联系方式|手机号|联系电话|银行卡|住址|门牌|收货地址|家庭地址|微信号|私聊记录|私设|真实姓名|学校地址|工号|学号|QQ号|[^\s]{2,}(?:路|街|巷)\d+号',compact,re.I))


def public_profile(room):
    # Only data explicitly approved for this particular member in this group.
    identity=room.get('identity',{})
    alias=identity.get('alias','') if room.get('share_alias') is True else ''
    note=room.get('note','') if room.get('share_note') is True else ''
    return dict(identity=dict(alias='' if sensitive(alias) else alias),note='' if sensitive(note) else note,
                cards=[c for c in room.get('cards',[]) if c.get('group_visible') is True
                       and c.get('pending') is False and c.get('kind') in CATEGORIES and not sensitive(c['text'])])


def permissions(room):
    public=public_profile(room)
    allowed={(c['id'],c['text']) for c in public['cards']}
    if public['identity']['alias']:allowed.add(('alias',public['identity']['alias']))
    if public['note']:allowed.add(('note',public['note']))
    return allowed


def rank(room, query, now=None):
    now=now or time.time()
    def score(c):
        hits=sum(t.casefold() in query.casefold() for t in c['tags'])
        return (hits, c['pinned'], strength(c,now), c['created'])
    eligible=[c for c in room.get('cards',[]) if not c['pending'] and (strength(c,now)>10 or score(c)[0])]
    return sorted(eligible,key=score,reverse=True)[:3]


def recalled(room, text, budget=1200):
    parts=[];used=[]
    identity_hint=identity_text(room)
    if size(identity_hint)<=budget:
        parts.append(identity_hint);budget-=size(identity_hint)
    for c in rank(room,text):
        part='\n'+c['kind']+'：'+c['text']
        if size(part)<=budget:
            parts.append(part);budget-=size(part);used.append(c)
    return ''.join(parts),used


def reinforce(cards, query):
    now=int(time.time())
    for card in cards:
        if any(t.casefold() in query.casefold() for t in card['tags']):
            card['recalled_at']=now
            if not card['pinned']:card.update(power=min(100,strength(card,now)+3),touched=now)


def modify(room,data,group=False):
    cards=room.setdefault('cards',[])
    card=find_card(room,data)
    if data['action']=='card_drop':
        cards.remove(card);return
    tags=clean(data.get('tags'),160,True)
    tags=list(dict.fromkeys(t for t in re.split(r'[\s,，、;；]+',tags) if t))
    check(len(tags)<=10 and all(size(t)<=20 for t in tags),'最多 10 个标签，每个不超过 20 字。')
    check(type(data.get('power')) is int and 1<=data['power']<=100,'强度请填 1–100。')
    text=clean(data.get('text'),360)
    share=bool(group and data.get('group_visible') is True)
    check(not share or not sensitive(text),'这条卡片疑似含隐私，请删去敏感内容或取消群内公开。')
    targets=card.get('targets',[])
    if targets:
        check(data.get('decision') in ('keep_both','replace'),'请选择另存或替换旧记忆。')
        if data['decision']=='replace':
            old=[c for c in cards if not c['pending'] and not c['pinned'] and card_stamp(c) in targets]
            check(len(old)==len(targets),'原记忆已更改、置顶或删除，不能替换。可另存为新卡。')
            for c in old:cards.remove(c)
        card.pop('targets')
    card.update(text=text,group_visible=share,tags=tags or [card['kind']],pending=False,
                touched=int(time.time()),power=data['power'],pinned=data.get('pinned') is True)


def identity(room):
    saved=room.get('identity',{})
    turns=room.get('turns',len(room.get('lines',[]))//2)
    kept=sum(not c['pending'] for c in room.get('cards',[]))
    # Interaction contributes gradually; familiarity does not imply affection or consent.
    estimate=min(100,round(80*turns/(turns+24))+min(20,kept*2))
    return dict(alias=saved.get('alias',''),relation=saved.get('relation',''),turns=turns,
                auto=saved.get('auto',True),estimate=estimate,score=estimate if saved.get('auto',True) else saved['score'])


def set_identity(room,data):
    check(type(data.get('auto')) is bool and type(data.get('score')) is int and 0<=data['score']<=100,'请检查熟悉度。')
    room['identity']=dict(alias=clean(data.get('alias'),30,True),relation=clean(data.get('relation'),120,True),
                          auto=data['auto'],score=data['score'])


def identity_text(room):
    obj=identity(room)
    if not room.get('note') and 'identity' not in room and not any(not c['pending'] for c in room.get('cards',[])):return ''
    band=('初识','相识','熟悉','熟稔','相知')[min(4,obj['score']//20)]
    fields=['熟悉程度：'+band+'（仅作语气参考，不代表亲密关系）']
    if obj['alias']:fields.append('称呼：'+obj['alias'])
    if obj['relation']:fields.append('关系：'+obj['relation'])
    if room.get('note'):fields.append('备注：'+room['note'])
    return '\n'+'；'.join(fields)


def overview(room):
    cards=room.get('cards',[])
    person=identity(room)
    return dict(alias=person['alias'],score=person['score'],pending=sum(bool(c['pending']) for c in cards),
                counts=dict(Counter(c['kind'] for c in cards)))


def view(room):
    now=time.time()
    cards=[]
    old={card_stamp(c):c['text'] for c in room.get('cards',[]) if not c['pending'] and not c['pinned']}
    for card in room.get('cards',[]):
        c=dict(card,strength=strength(card,now))
        c['source_count']=len(c.pop('evidence',[]))
        c['changes']=[old.get(k) for k in c.pop('targets',[])]
        cards.append(c)
    cards.sort(key=lambda c:(c['pending'],c['pinned'],c['strength'],c['created']),reverse=True)
    return dict(share_alias=room.get('share_alias') is True,share_note=room.get('share_note') is True,
                qqName=room.get('qq_name',''),exchanges=room.get('lines',[])[-12:],identity=identity(room),last=room['lines'][-1]['at'] if room.get('lines') else None,cards=cards,counts=dict(Counter(c['kind'] for c in cards if not c['pending'])),
                note=room.get('note',''),lines=len(room.get('lines',[])),maintained=room.get('maintained',0),
                backups=[dict(at=b['at'],count=len(b['cards'])) for b in room.get('backups',[])])


def maintain(room):
    # No automatic deletion or model call. Backup includes reviewed cards only, never chat history.
    now=int(time.time());day=datetime.fromtimestamp(now).date().isoformat()
    saved=[c.copy() for c in room.get('cards',[]) if not c['pending']]
    for c in saved:
        c['tags']=c['tags'].copy()
        c.pop('evidence',None)
    prior=[b for b in room.get('backups',[]) if b['day']!=day]
    room['backups']=([dict(at=now,day=day,cards=saved)]+prior)[:3]
    room['maintained']=now


def import_cards(room, rows):
    check(isinstance(rows,list) and 0<len(rows)<=128,'请选择有效的卡片备份。')
    pending={'cards':list(room.get('cards',[]))};initial=len(pending['cards'])
    for row in rows:
        check(isinstance(row,dict) and row.get('kind') in CATEGORIES,'卡片类型无效。')
        text=clean(row.get('text'),360)
        if any(c['text']==text for c in pending['cards']):continue
        tags=row.get('tags',[])
        check(isinstance(tags,list) and len(tags)<=10 and all(isinstance(t,str) and 0<size(t)<=20 for t in tags),'标签格式无效。')
        check(suggest(pending,text,row['kind']),'容量不足，未导入。')
        pending['cards'][-1]['tags']=tags or [row['kind']]
    room['cards']=pending['cards']
    return len(room['cards'])-initial
