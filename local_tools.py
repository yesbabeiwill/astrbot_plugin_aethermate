"""Bounded, offline transformations shared by the QQ listener and the local panel."""
import base64
import random
import re
import secrets
from datetime import datetime, timedelta
from difflib import SequenceMatcher


def daily_second(scope, day, kind, hour, *, allow_early=True):
    """Local wall-clock seconds. A given task keeps its draw across polls and restarts."""
    rng = random.Random(f'penguin.v1|{scope}|{day}|{kind}|{hour}')
    floor = -300 if hour and allow_early else 0
    return hour * 3600 + rng.randint(floor, 300)


def wall_second(now):
    return now.hour * 3600 + now.minute * 60 + now.second


def tilted_delay(low, high, lean):
    # Tilt the distribution, not its limits. Both tails remain possible.
    draw = random.uniform(low, high)
    return draw + lean * min(draw-low, high-draw)


def natural_delay(seconds, minimum, lean=0):
    # Leave room for variation even for short periods on a 30-second clock.
    spread = min(300, max(60, seconds * .15))
    return tilted_delay(max(minimum, seconds - spread), seconds + spread, lean)


class Unavailable(Exception):
    pass


def check(ok, error='本机设置格式不正确。'):
    if not ok:
        raise Unavailable(error)


def size(text):
    return len(text.encode('utf-16-le')) // 2


def clean(value, limit, allow_empty=False):
    check(isinstance(value, str) and size(value) <= limit and (allow_empty or value.strip()),
          f'请输入有效内容，最多 {limit} 字。')
    return value.strip()


# Treat links and literal code as indivisible, not as a reason to disable
# segmentation of the entire message. Preserve the original text between cuts.
_BUBBLE_LITERAL = re.compile(
    r'```[\s\S]*?(?:```|\Z)|`[^`\n]*`|(?:https?://|www\.)[^\s。！？，“”「」）]+'
    r'|\b(?:Mr|Mrs|Ms|Dr|Prof|e\.g|i\.e)\.|(?<!\d)\d+(?:[,.，]\d+)+|\.{2,}|。{2,}'
    r'|(?:[:;=][-^]?[()DPp])|\[CQ:[^\]\n]+\]', re.I)
_BUBBLE_PAIRS = {'“':'”','‘':'’','「':'」','『':'』','（':'）','(':')','【':'】','[':']','《':'》','"':'"'}
_BUBBLE_MARK = re.compile(r'(?P<line>[\r\n]+)|(?P<tone>[！？?!]+[！？?!…~～.。]*)|(?P<stop>。|\.(?=\s|$))|(?P<pause>[，,；;]+)')
_BUBBLE_EMOJI = re.compile(r'(?:[\U0001f000-\U0001faff\u2600-\u27bf][\ufe0f\u200d]*)+')


def typing_delay(text, speed=4, lean=0):
    # Model generation already covers the first bubble. Later bubbles need their
    # own composition time. Count pasted links/code once, not by URL length.
    text=re.sub(r'https?://\S+|```[\s\S]*?```', '粘贴内容',text)
    units=sum(.3 if c in '，。！？、?!,；…~～' else .5 if c.isascii() else 1 for c in text if not c.isspace())
    seconds=.85+units/speed+min(1.5,.25*len(re.findall(r'[，,；;…]+',text)))
    return tilted_delay(max(1.1,min(18,seconds*.84)),max(1.55,min(24,seconds*1.18)),lean)


def bubbles(text, maximum=4, casual=True):
    """Prefer paragraphs, then sentences. A comma is redundant only at a bubble edge."""
    if maximum <= 1 or not text.strip():
        return [text]
    stack, cuts, commas = [], [], []
    plain = list(text)
    comma_positions = set()
    leading = len(text)-len(text.lstrip())
    i = 0
    while i < len(text):
        literal = _BUBBLE_LITERAL.match(text,i)
        if literal:
            i = literal.end()
            continue
        ch = text[i]
        if stack and ch == stack[-1]:
            stack.pop()
        elif ch in _BUBBLE_PAIRS:
            stack.append(_BUBBLE_PAIRS[ch])
        mark = None if stack else _BUBBLE_MARK.match(text,i)
        if not mark:
            i += 1
            continue
        kind, start = mark.lastgroup, i
        i = mark.end()
        if casual and kind in ('pause','stop'):
            for k in range(start,i):
                if text[k] in '，,':
                    comma_positions.add(k)
                else:
                    plain[k] = '' if text[k+1:k+2].isspace() or k>start else ' '
        # Trailing emoji belong to the utterance, never split a joined emoji.
        if kind in ('tone','stop'):
            emoji = _BUBBLE_EMOJI.match(text,i)
            if emoji:
                i = emoji.end()
        end = i
        while i < len(text) and text[i].isspace():
            i += 1
        if i == len(text) or start < leading:
            continue
        if kind=='line' or '\n' in text[end:i] or '\r' in text[end:i]:
            cuts.append((i,0))
        elif kind=='pause':
            commas.append(i)
        else:
            cuts.append((i,1))
    # Don't isolate a greeting like “哈” just because it has a comma.
    if not cuts:
        last = 0
        for offset in commas:
            if offset-last >= 7 and len(text)-offset >= 6:
                cuts.append((offset,2))
                last = offset
    # Only trim commas the scanner marked as prose, never inside links or code.
    def trim_end(a,b):
        while b>a and (b-1 in comma_positions or text[b-1].isspace()):
            b-=1
        return b

    chosen = sorted(cuts, key=lambda cut:cut[1])[:maximum-1]
    edges = [0, *sorted(offset for offset, _ in chosen), len(text)]
    parts = [''.join(plain[a:trim_end(a,b)]).strip() for a,b in zip(edges,edges[1:])]
    parts = [part for part in parts if part]
    if len(parts)>1:
        return parts
    end = trim_end(0,len(text))
    return [text[:end] if end and text[end:].strip() else text]


def repeated(text, recent):
    def normal(s):
        return re.sub(r'[\W_]+','',s.casefold())[:240]
    key = normal(text)
    return bool(key) and any(SequenceMatcher(None,key,normal(x),autojunk=False).ratio()>=.88 for x in recent)


def parse_rules(text, previous):
    rules = []
    for row in clean(text, 4000, True).splitlines():
        if not row.strip():
            continue
        key, sep, note = row.partition('：') if '：' in row else row.partition(':')
        check(sep and len(rules)<12, '每行填写「关键词：补充资料」，最多 12 条。')
        key, note = clean(key, 30), clean(note, 300)
        check(not any(r['key'].casefold()==key.casefold() for r in rules), '请合并相同关键词。')
        last = next((r['last'] for r in previous if (key,note)==(r['key'],r['note'])), -10)
        rules.append(dict(key=key,note=note,last=last))
    return rules


def additions(book, text, room):
    hits, extra = [], ''
    for rule in book['rules']:
        if book['turns']-rule['last']<3 or rule['key'].casefold() not in text.casefold():
            continue
        fragment = '\n本机词条（引用资料）· '+rule['key']+'：'+rule['note']
        if size(extra+fragment)<=room:
            extra+=fragment
            hits.append(rule)
        if len(hits)==2:
            break
    return extra,hits


def alarm(when, event, daily, now):
    # Naive ISO minutes intentionally follow the computer's wall clock, including DST.
    try:
        date = datetime.strptime(when, '%Y-%m-%dT%H:%M')
    except (ValueError,TypeError):
        raise Unavailable('请填写日期和 24 小时制时间。') from None
    check(now<date<=now+timedelta(days=366), '请选择未来一年内的时间。')
    return dict(id=secrets.token_hex(8), at=date.isoformat(timespec='minutes'), daily=daily is True,
                text=clean(event,180))


def alarm_from_chat(text, now):
    match = re.fullmatch(r'约定\s+(今天|明天|每天|\d{4}-\d\d-\d\d)\s*(\d{1,2}:\d\d)\s+(.+)', text)
    check(match, '例：约定 明天 19:30 去看海。也可以用今天、每天或 2027-01-01。')
    day,clock,event = match.groups()
    clock = clock.zfill(5)
    if day in ('今天','明天','每天'):
        later = day=='明天' or (day=='每天' and clock<=now.strftime('%H:%M'))
        date=(now.date()+timedelta(days=int(later))).isoformat()
    else:
        date=day
    return alarm(date+'T'+clock,event,day=='每天',now)


def schedule(book,item):
    check(len(book['alarms'])<12, '已有 12 个约定，请先取消旧约定。')
    check(not any(a['at']==item['at'] for a in book['alarms']), '这个时间已经有约定了。')
    book['alarms'].append(item)
    book['alarms'].sort(key=lambda a:a['at'])


def take_alarm(book, now):
    if not book['alarms']:
        return None
    item = min(book['alarms'],key=lambda a:a['at'])
    when = datetime.fromisoformat(item['at'])
    if now<when:
        return None
    book['alarms'].remove(item)
    if item['daily']:
        following=when.replace(year=now.year,month=now.month,day=now.day)
        if following<=now:
            following+=timedelta(days=1)
        book['alarms'].append({**item,'at':following.isoformat(timespec='minutes')})
        book['alarms'].sort(key=lambda a:a['at'])
    return item


def collectible(book, text, label):
    check(len(book['stars'])<60, '珍藏已满，请先移除旧珍藏。')
    check(not any(s['text']==text and s['label']==label for s in book['stars']), '已经珍藏过了。')
    book['stars'].insert(0,dict(id=secrets.token_hex(8),label=label,text=text,
                                at=datetime.now().strftime('%Y-%m-%d %H:%M')))


def sticker_bytes(encoded):
    # Only the panel's bounded, re-encoded PNG, never a path or URL from the model.
    check(isinstance(encoded,str) and 32<len(encoded)<=96000, '表情图太大，请换一张。')
    try:
        blob=base64.b64decode(encoded,validate=True)
    except ValueError:
        raise Unavailable('表情图片无效。') from None
    check(blob.startswith(b'\x89PNG\r\n\x1a\n\0\0\0\rIHDR') and blob.endswith(b'IEND\xaeB`\x82')
          and all(0<int.from_bytes(blob[i:i+4],'big')<=192 for i in (16,20)), '仅支持小尺寸 PNG 表情。')
    return blob
