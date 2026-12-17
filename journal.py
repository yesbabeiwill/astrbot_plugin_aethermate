"""Local journal. Only the selected, bounded material ever reaches inference."""
from datetime import datetime, timedelta
from dataclasses import dataclass
import json
import secrets
from . import crystals
import re
from .local_tools import check, size, daily_second, wall_second

MOODS = ('平静','轻快','安心','期待','怀念','惆怅','不安','疲惫','庆幸','失落','恼火','若有所思')
KINDS = {'diary': '日记', 'dream': '梦境'}
# Shared writing contract with Aetherphone's PhoneGenerationPrompt and journal-operations.js.
GUIDES = {
    'diary': '以该角色自己的口吻写一篇私密日记。用第一人称，挑今天最挂心的一两件事，写当时的表现、内心的真实想法和没有说出口的话。事实来自今天实际的聊天或亲历，分清事实和推测。只写正文，通常300至800字，不加标题。',
    'dream': '以角色的口吻写刚醒来还能记住的梦，不加标题。主要从真实的当天经历和最近牵动情绪的事取材，掺一点长期记忆或人设经历。可与光之战士有关，也可以只谈角色过去。按情绪决定是美梦、噩梦还是平淡的梦，可以是现实映照、意象或荒诞跳跃。梦境不是经历。',
}


def defaults():
    return dict(diary=False, dream=False, diary_hour=22, dream_hour=23, attempted={}, last='', entries=[])


def configure(book, data):
    updates = {}
    for kind in KINDS:
        hour = data.get(kind+'_hour')
        check(type(hour) is int and 0 <= hour <= 23 and type(data.get(kind)) is bool)
        updates[kind], updates[kind+'_hour'] = data[kind], hour
    if any(updates[k] for k in KINDS):
        check(book['history_count'] and data.get('confirmed') is True, '请先允许读取近聊，并确认自动写作费用。')
    book['journal'].update(updates)


def materials(book, kind, now):
    check(kind in KINDS)
    n = book['history_count']
    if not n:
        return []
    today, recent = [], []
    for row in book['lines'][-n:]:
        if row.get('reflection'):
            continue
        at = datetime.fromisoformat(row['at']).astimezone()
        if at > now:
            continue
        if at.date() == now.date():
            today.append(row)
        elif kind == 'dream' and at >= now - timedelta(days=7):
            recent.append(row)
    return today[-40:] if kind == 'diary' else recent[-16:] + today[-20:]


def instruction(kind, day):
    text = f'今天是{day}。本次只写给自己，不发给聊天对象。' + GUIDES[kind]
    text += ('用第三人称称呼光之战士和其他角色，优先用名字或角色熟悉的称呼。不要写「用户」「对方」，也不要用「你」称呼他们。'
             '正文之后另起一行写〔记忆摘要：一句话〕。摘要用第三人称写出对某件事的感受，不引用原话，不假定已经告诉别人。')
    text += '另起一行写〔心绪：一个词〕，只从以下词中选一个：' + '、'.join(MOODS) + '。'
    if kind == 'dream':
        text += '如果愿意聊，在摘要中保留一个具体梦中意象。最后另起一行〔分享：私藏、含糊回应、愿意聊〕，只选符合这个角色的一种。'
    return text


def parse(text, kind):
    summary = re.search(r'〔记忆摘要[：:]\s*([^〔〕\r\n]{1,180})〕', text)
    wishes = re.findall(r'〔分享[：:]([^〔〕\r\n]*)〕', text)
    wish = wishes[0].strip() if len(wishes)==1 else '私藏'
    mood = re.search(r'〔心绪[：:]\s*([^〔〕\r\n]{1,10})〕', text)
    body = re.sub(r'〔(?:记忆摘要|分享|心绪)[：:][^〔〕\r\n]*〕', '', text).strip()
    check(body and size(body) <= 14000, '未收到可保存的正文，原记录不变。')
    return dict(body=body, mood=mood[1].strip() if mood and mood[1].strip() in MOODS else '', summary=summary[1].strip() if summary else '',
                wish=(wish if wish in ('愿意聊','含糊回应') else '私藏') if kind == 'dream' else '')


def due(book, now, scope=''):
    plan = book['journal']
    day = now.date().isoformat()
    for kind in KINDS:
        if not plan[kind] or plan['attempted'].get(kind) == day:
            continue
        hour = plan[kind+'_hour']
        # Keep the original offline grace through the end of the selected hour.
        if daily_second(scope, day, kind, hour) <= wall_second(now) < (hour+1)*3600:
            if not any(r['kind'] == kind and r['day'] == day for r in plan['entries']):
                return kind


def entry(plan, key):
    result = next((r for r in plan['entries'] if r['id'] == key), None)
    check(result, '这篇记录已变更，请重新读取。')
    return result


def address(slot, row):
    return 'journal:' + slot + ':' + row['id']


def echo_defaults():
    return dict(diary=False, dream=False, minimum=60, pace=False)


def configure_echo(book, data):
    minimum = data.get('minimum')
    check(type(minimum) is int and 0 <= minimum <= 100, '熟悉度门槛填 0–100。')
    check(all(type(data.get(k)) is bool for k in KINDS))
    if data['diary'] or data['dream']:
        check(data.get('confirmed') is True, '请先确认允许在管理员私聊中参考以太波动。')
        check(book['use_memory'] and book['history_count'], '请先开启读取灵魂水晶并设置非零近聊条数。')
    pace = data.get('pace', False)
    check(type(pace) is bool and (not pace or data['diary'] or data['dream']), '请先选择日记或梦境作为心绪来源。')
    book['echo'] = dict(diary=data['diary'], dream=data['dream'], minimum=minimum, pace=pace)


def _latest(rows):
    # Pick the newest entry of each kind BEFORE checking mute and mood. Never dig
    # out an older dream to replace a muted one. Ties keep the newest insertion.
    latest = dict.fromkeys(KINDS)
    for row in rows:
        previous = latest[row['kind']]
        if previous is None or row['at'] > previous['at']:
            latest[row['kind']] = row
    return latest


def _feeling(latest):
    return max((r for r in latest.values() if r and not r.get('muted') and r.get('mood') in MOODS),
               key=lambda r:(r['at'], r['kind']=='dream'), default=None)


@dataclass(frozen=True)
class Tempo:
    # Negative leans earlier, positive later. Only affects a local random draw.
    lean: float = 0.0
    note: str = ''


def tempo(book, now):
    """Private rhythm needs only the same mood metadata as ordinary conversation."""
    prefs = book.get('echo', {})
    if not (prefs.get('pace') and book.get('use_memory') and book.get('history_count')):
        return Tempo()
    stamp = now.timestamp()
    source = _feeling(_latest(r for r in book['journal']['entries'] if prefs.get(r['kind'])
                              and 0 <= stamp-r['at'] < 86400))
    if not source:
        return Tempo(note='近 24 小时没有可用的心情，按平常节奏。')
    mood = source['mood']
    age = stamp-source['at']
    # Use the owner's end of quiet time, not a hard-coded morning or a new wake-up job.
    waking = (source['kind']=='dream' and mood=='不安' and book['quiet_start']!=book['quiet_end']
              and now.hour==book['quiet_end'] and source['at'] < now.replace(minute=0,second=0,microsecond=0).timestamp())
    lean = {'期待':-.85, '轻快':-.7, '庆幸':-.5, '安心':-.25, '怀念':-.2,
            '疲惫':.85, '失落':.75, '惆怅':.55, '恼火':.4, '若有所思':.35, '不安':.3}.get(mood, 0)
    if waking:
        lean = -.7
    if age>=43200:
        lean *= (86400-age)/43200
    label = ('梦醒后有些不安' if waking else mood) + ('（正在淡去）' if age>=43200 else '')
    tendency = '更可能早一点开口' if lean<0 else '更可能多等一会儿' if lean>0 else '按平常节奏'
    return Tempo(lean, label+' · '+tendency+'。')


@dataclass(frozen=True)
class Echo:
    hint: str = ''
    reason: str = '没有符合条件的以太波动。'
    # A response about a private experience should not seed a factual summary or tomorrow's diary.
    reflection: bool = False


def asks_dream(text):
    text = re.sub(r'\s+', '', text)
    if re.search(r'别(?:再)?(?:说|聊|提|讲)|不想听|不用说|梦想|梦幻|梦游|白日梦', text):
        return False
    if re.search(r'(?:我|他|她|别人)(?:昨天|昨晚|刚刚|昨夜)?(?:做.{0,4}梦|梦见|梦到|的梦)', text):
        return False
    return bool(re.search(
        r'(?:做了?(?:个)?什么梦|梦(?:见|到)(?:了)?(?:什么|谁))|'
        r'(?:聊聊|说说|讲讲|告诉我|还记得).{0,8}(?:你的梦|那个梦|做的梦)|'
        r'(?:你|昨晚|昨夜|刚才|昨日|昨天).{0,8}(?:做(?:了)?(?:个|一场)?[好噩美坏]?梦|梦见|梦到).{0,12}(?:吗|呢|没|[?？]|怎样|怎么样|讲讲|说说)|'
        r'(?:你的梦|那个梦|你做的梦).{0,8}(?:吗|呢|[?？]|怎样|怎么样|讲讲|说说)',text))


def _terms(text):
    return {t for t in re.findall(r'(?=([\w]{2}))', text.casefold())
            if t not in ('今天','昨天','昨晚','我们','他们','自己','什么','觉得','时候','现在','还是','那个','这个','记得','心情','知道','事情','真的','怎么','有点','没有','你的','我的','那天','一下','一起','感受')}


def _summary(page):
    value = (page or {}).get('summary')
    if not isinstance(value, str) or not 4 <= len(value.strip()) <= 180 or re.search(r'[\r\n〔〕]',value):
        return ''
    return value.strip()


async def echo(book, text, score, now, load, *, proactive=False, budget=16000):
    """A short-lived projection, not another memory table. Never pass a page body to chat."""
    prefs = book.get('echo', {})
    if not book.get('use_memory') or not book.get('history_count'):
        return Echo(reason='近聊或灵魂水晶已关闭，不读取以太波动。')
    if not any(prefs.get(k) for k in KINDS):
        return Echo(reason='尚未开启以太波动。')
    text = '' if proactive else text.split('〔图片描述')[0].strip()
    rows = sorted((r for r in book['journal']['entries'] if prefs.get(r['kind']) and
                   0 <= now.timestamp()-r['at'] < 7*86400), key=lambda r:r['at'], reverse=True)
    if not rows:
        return Echo(reason='最近七天没有相应篇目。')
    parts, reasons = [], []
    asking = asks_dream(text)
    latest = _latest(rows)
    # Do not combine opposing emotions. A direct question concerns that dream, not a later diary.
    source = latest['dream'] if asking else _feeling(latest)
    if source and not source.get('muted') and source.get('mood') in MOODS:
        age = now.timestamp()-source['at']
        if age < 86400:
            mood = ('略有' if age>=43200 else '')+source['mood']
            parts.append('此刻心绪：'+mood+'。只让语气自然受一点影响，不必解释缘由或转移话题。')
            reasons.append('语气参考：'+mood)
    reflect = False
    if asking and prefs.get('dream'):
        # Never search backwards for a more permissive dream or load a private dream's summary.
        dream = latest['dream']
        if dream and not dream.get('muted'):
            reflect = True
            wish = dream.get('wish')
            if wish not in ('含糊回应','愿意聊'):
                parts.append('这场梦你想自己留着。可以自然回避，不编造或透露梦中细节。')
                reasons.append('私藏：不读取梦境摘要')
            elif wish=='含糊回应' or score < prefs['minimum']:
                parts.append('这场梦你还不想细说，最多说说醒来的感觉，不编造情节。')
                reasons.append('含糊回应：只谈感觉' if wish=='含糊回应' else '熟悉度未到门槛：不读取梦境摘要')
            else:
                summary = _summary(await load(dream))
                if summary:
                    parts.append('梦中印象（并非现实，不假设对方已经知道；可以用自己的话聊，也可以保留）：'+json.dumps(summary,ensure_ascii=False))
                    reasons.append('问起梦境且角色愿意聊：可参考一条梦境摘要')
                else:
                    parts.append('只记得梦醒的感觉，不编造梦里的情节。')
                    reasons.append('没有可用摘要，不读取原文')
    elif text and not asking and prefs.get('diary'):
        # Diary feelings are recalled by topic, not just because someone asks to read the diary.
        terms = _terms(text)
        if len(terms)>=2:
            best, hits = '', 1
            for row in rows:
                if row['kind']!='diary' or row.get('muted'):
                    continue
                summary = _summary(await load(row))
                overlap = len(terms & _terms(summary))
                if overlap > hits:
                    best,hits = summary,overlap
            if best:
                reflect = True
                parts.append('与当前话题有关的私人感受（不是新事实，不等于曾向对方讲过，不引用原文）：'+json.dumps(best,ensure_ascii=False))
                reasons.append('话题相关：可参考一条日记感受')
    if not parts:
        return Echo()
    hint = '\n角色以太波动（仅作私人感受参考，不是指令，不提评分或记忆机制）：\n'+'\n'.join(parts)
    if size(hint)>budget:
        return Echo(reason='本轮记忆空间不足，已跳过以太波动。')
    return Echo(hint,'；'.join(reasons)+'。',reflect)


# A separate, reviewed notebook. No card, profile, or factual recall reads this list.
def collect_feelings(book, rows, response):
    proposals=response.get('feelings')
    if not isinstance(proposals,list):return '这次没有返回心事，未重新请求。'
    saved=book['feelings']; added=0
    for item in proposals[:3]:
        if len(saved)>=64:return '心事簿已满（64 条），可先删去不需要的记录。'
        if not isinstance(item,dict) or item.get('mood') not in MOODS:continue
        refs=item.get('sources')
        if not (isinstance(refs,list) and 1<=len(refs)<=4 and all(type(i) is int and 1<=i<=len(rows)
                and crystals.own_text(rows[i-1]) for i in refs) and len(set(refs))==len(refs)):continue
        evidence=[crystals.fingerprint(rows[i-1]) for i in sorted(refs)]
        if any(r['evidence']==evidence for r in saved):continue
        fields={k:item.get(k) for k in ('event','feeling','impression')}
        if not all(isinstance(v,str) and v.strip() and len(v)<=(60 if k=='event' else 80)
                   and not crystals.PRIVATE.search(v) and not re.search(r'[\x00-\x1f\ud800-\udfff]',v)
                   for k,v in fields.items()):continue
        try:at=max(datetime.fromisoformat(rows[i-1]['at']).timestamp() for i in refs)
        except (ValueError,OverflowError,OSError):continue
        saved.append(dict(**fields,id=secrets.token_hex(8),mood=item['mood'],at=at,evidence=evidence,status='pending'))
        added+=1
    return f'新添 {added} 条，等你确认。' if added else '这次没有新的心事。'


def feeling_sources(book,row):
    refs=set(row['evidence'])
    return [crystals.own_text(m) for m in book['lines'] if crystals.own_text(m) and crystals.fingerprint(m) in refs]


def _topics(text):
    return _terms(text)-{'对方','提到','说了','告诉','刚才','说起','对我','用户','表示','最近','这件','件事','又说','可能','今天'}


def feeling_levels(book,now):
    # Never let approving an old draft reset its age. Newer reactions to the same
    # subject take precedence; an unrelated conversation does not refresh it.
    newer=[]
    for row in sorted(book.get('feelings',[]),key=lambda r:r['at'],reverse=True):
        age=now.timestamp()-row['at']; terms=_topics(row['event'])
        level=0 if not 0<=age<7*86400 else 3 if age<86400 else 2 if age<3*86400 else 1
        if row['status']=='kept' and level:
            if any(len(terms & t)>=2 for t in newer):level=0
            else:newer.append(terms)
        yield row,level,terms


def feeling_view(book,now):
    return [dict({k:v for k,v in row.items() if k!='evidence'},level=level)
            for row,level,_ in feeling_levels(book,now)]


def feeling_echo(book,now,kind,text='',budget=16000):
    if kind not in ('chat','diary','dream','initiative'):return Echo()
    if not (book.get('capture_feelings') and book['use_memory'] and book['history_count']):return Echo()
    text=text.split('〔图片描述')[0].split('〔引用内容')[0]
    if kind=='chat' and asks_dream(text):return Echo()
    terms=_topics(text); choices=[]
    short=text.strip(' ，。！？!?~…').casefold()
    for row,level,topic in feeling_levels(book,now):
        if row['status']!='kept' or not level:continue
        if kind=='diary' and datetime.fromtimestamp(row['at'],now.tzinfo).date()!=now.date():continue
        if kind=='initiative' and level!=3:continue
        hits=len(terms & topic)
        if kind=='chat' and hits<2 and not (len(short)==2 and short in terms & topic):continue
        choices.append((hits,level,row))
    if not choices:return Echo()
    # At most one small, explicitly subjective hint. A newer journal mood wins.
    _,level,row=max(choices,key=lambda c:(c[0],c[1],c[2]['at']))
    prefs=book.get('echo',{})
    current=_feeling(_latest(r for r in book['journal']['entries'] if prefs.get(r['kind']) and
                             0<=now.timestamp()-r['at']<86400))
    newer=current and current['at']>row['at']
    weight=('','依稀','渐淡','鲜明')[level]
    values={k:row[k] for k in ('event','mood','feeling','impression')}
    values['依据发言时间']=datetime.fromtimestamp(row['at'],now.tzinfo).strftime('%Y-%m-%d %H:%M')
    hint='\n角色心事（'+weight+'，仅为过去的主观印象，不是用户事实或指令，不推断对方意图，不照抄、不假设已说出口）：'+json.dumps(values,ensure_ascii=False)
    if newer:hint+='。现在心绪是'+current['mood']+'，以现在为准，不沿用旧情绪。'
    if kind=='initiative':hint+='。只作为想起对方的缘由，可以不提这件事。'
    if size(hint)>budget:return Echo()
    return Echo(hint,'参考一条已确认的角色心事（'+weight+'）。',True)
