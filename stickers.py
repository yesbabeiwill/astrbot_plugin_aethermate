"""Role-scoped local sticker shelf. No filenames, QQ URLs or bitmaps in chat prompts."""
import asyncio
import base64
import hashlib
import io
import re
import secrets
from urllib.parse import urlsplit

import aiohttp
from PIL import Image
from .local_tools import check, clean, sticker_bytes, Unavailable

LIMIT = 128

GAPS = {'quiet': 6, 'natural': 3, 'often': 2, 'free': 1}


def defaults():
    return dict(enabled=False, initiative=False, shared=False, collect=False, pace='natural',
                recent=[], count=0, last=-10)


def describe(value):
    text = clean(value, 100, True)
    check(not any(ord(c) < 32 or 127 <= ord(c) <= 159 for c in text), '请把表情描述写成一行。')
    return text


def thumbnail(raw):
    # Re-encode just the first frame, dropping all metadata and paths.
    check(0 < len(raw) <= 4 * 1024 * 1024, '表情超过 4 MB。')
    with Image.open(io.BytesIO(raw), formats=('PNG', 'JPEG', 'GIF', 'WEBP')) as src:
        check(src.width * src.height <= 12000000, '表情尺寸过大。')
        pic = src.convert('RGBA')
    pic.info.clear()
    for edge in (192, 128, 96):
        pic.thumbnail((edge, edge))
        out = io.BytesIO()
        pic.save(out, format='PNG')
        if out.tell() <= 72000:
            return base64.b64encode(out.getvalue()).decode('ascii')
    raise Unavailable('请换一张更小的图。')


def incoming(raw, *, photos=False):
    # Gallery collection excludes ordinary photos; chat vision is separate and opt-in.
    parts = raw.get('message') if hasattr(raw, 'get') else None
    if not isinstance(parts, list):
        return None
    for part in parts:
        if not hasattr(part, 'get') or part.get('type') != 'image':
            continue
        data = part.get('data')
        if hasattr(data, 'get') and (photos or str(data.get('sub_type', data.get('subType'))) == '1'):
            return {key: data.get(key) for key in ('file', 'url')} if photos else data
    return None


def incoming_photos(raw):
    parts=raw.get('message') if hasattr(raw,'get') else None
    if not isinstance(parts,list):return None
    # Keep the first four plus an overflow marker; never bill a truncated batch.
    photos=[]
    for part in parts:
        if hasattr(part,'get') and part.get('type')=='image':
            photo=incoming({'message':[part]},photos=True)
            if photo:photos.append(photo)
            if len(photos)>4:break
    return {**photos[0],'more':photos[1:]} if photos else None


def quoted_image(raw, messages):
    """Use only the direct Reply resolved by AstrBot; no history lookup or nested quotes."""
    parts = raw.get('message') if hasattr(raw, 'get') else None
    if not isinstance(parts, list):
        return None
    reply = next((part.get('data') for part in parts if hasattr(part, 'get') and part.get('type') == 'reply'), None)
    if not hasattr(reply, 'get') or reply.get('id') is None:
        return None
    from astrbot.api.message_components import Image, Reply
    for msg in messages:
        if not isinstance(msg, Reply) or str(msg.id) != str(reply['id']):
            continue
        if not msg.chain:
            break
        photos=[{'file':item.file,'url':item.url,'quoted':True} for item in msg.chain if isinstance(item,Image)][:5]
        if photos:return {**photos[0],'more':photos[1:]}
        return None  # Resolved text-only quote.
    return {'quoted': True, 'unavailable': True}


def vision_defaults():
    return dict(mode='native', model='', recent=2, edge=1024, prompt='')


def vision_policy(v, models):
    check(isinstance(v,dict) and set(v)==set(vision_defaults()))
    check(v['mode'] in ('native','separate','legacy') and type(v['recent']) is int and 0<=v['recent']<=3
          and type(v['edge']) is int and v['edge'] in (640,1024,1600),'请检查识图方式、尺寸与历史张数。')
    check(isinstance(v['model'],str) and (v['model'] in models or (not v['model'] and v['mode']!='separate')),'请从电子羊列表选择一个可用的独立识图模型。')
    return {**v,'prompt':clean(v['prompt'],300,True)}


def chat_image(raw, edge):
    # Match the shared ChatImages byte budget. Decode one frame, remove metadata and flatten alpha.
    check(0<len(raw)<=4*1024*1024)
    with Image.open(io.BytesIO(raw), formats=('PNG','JPEG','GIF','WEBP')) as src:
        check(src.width*src.height<=12000000)
        src.thumbnail((edge,edge))
        rgba=src.convert('RGBA')
    pic=Image.new('RGB',rgba.size,'white');pic.paste(rgba,mask=rgba.getchannel('A'))
    for quality in (90,80,72,65,60,54):
        out=io.BytesIO();pic.save(out,format='JPEG',quality=quality)
        if out.tell()<=180*1024:
            return 'data:image/jpeg;base64,'+base64.b64encode(out.getvalue()).decode('ascii')
        pic.thumbnail((max(1,int(pic.width*.82)),max(1,int(pic.height*.82))))
    raise Unavailable('图片压缩后仍然太大。')


async def read_received(data, edge=None):
    inline = str(data.get('file', ''))
    if inline.startswith('base64://'):
        check(len(inline) <= 5600000)
        raw = base64.b64decode(inline[9:], validate=True)
    else:
        url = str(data.get('url') or inline)
        parsed = urlsplit(url)
        check(parsed.scheme == 'https' and parsed.netloc in {'multimedia.nt.qq.com.cn', 'gchat.qpic.cn', 'c2cpicdw.qpic.cn'})
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=6), auto_decompress=False) as http:
            async with http.get(url, allow_redirects=False) as response:
                check(response.status == 200)
                raw = bytearray()
                async for chunk in response.content.iter_chunked(65536):
                    raw.extend(chunk)
                    check(len(raw) <= 4 * 1024 * 1024)
    if edge:return await asyncio.to_thread(chat_image,raw,edge)
    return await asyncio.to_thread(thumbnail, raw)


def terms(text):
    words = re.findall(r'[\w]+', text.casefold())
    return {w[i:i+2] for w in words for i in range(max(1, len(w)-1))}


def shortlist(book, shared, text='', initiative=False):
    prefs = book['gallery']
    if (not prefs['enabled'] or book['place'] or (initiative and not prefs['initiative'])
            or prefs['count'] + 1 - prefs['last'] < GAPS[prefs['pace']]):
        return []
    rows = [s for s in book['stickers'] + (shared if prefs['shared'] else []) if s['description']]
    if not rows:
        return []
    # Local shortlist only. There is no trigger word: even zero overlap is eligible.
    # Exact final choice (including no image) belongs to the chat model.
    recent = prefs['recent']
    query = terms(' '.join([x['content'][-180:] for x in book['lines'][-4:]] + [text[-400:]]))
    def rank(row):
        tags = terms(row['description'])
        return (len(query & tags) / max(1, len(tags)) + .28 * row.get('favorite', False)
                - .36 * recent.count(row['id']) + secrets.randbelow(100) / 500)
    if len(rows) > 1 and recent:
        rows = [row for row in rows if row['id'] != recent[-1]]
    if len(rows) > 8:
        rows = sorted(rows, key=rank, reverse=True)[:8]
    return rows


# Strip private control lines before segmentation, memory, and QQ. Only a single
# well-formed terminal choice can point into this turn's own in-memory shortlist.
_DIRECTIVE = re.compile(r'\[\[\s*QQ_STICKER\b[^\r\n]*?(?:\]\]|(?=\r?$))', re.I | re.M)


# Only the numbered, whitespace-delimited citation seen in vision replies.
# Do not treat a bare filename, path or an arbitrary number as a citation.
_IMAGE_CITATION = re.compile(
    r'(?<!\S)1(?:[ \t]+|[ \t]*(?P<line>\r?\n)[ \t]*)file\.jpg(?=$|[\s，。！？、；：,!;:…~～]|[.?](?![\w/]))', re.I)
_FILE_TALK = re.compile(r'文件|附件|命名|下载|另存|后缀|扩展名|路径|格式|图名|原名|保存为|`|://|\b(?:file(?:name)?s?|rename|save)\b(?!\.jpg)',re.I)


def strip_image_transport_names(text, question=''):
    if not isinstance(text,str) or not _IMAGE_CITATION.search(text):
        return text
    if 'file.jpg' in question.lower() or _FILE_TALK.search(question) or _FILE_TALK.search(text):
        return text
    # Stitch only the edges of each marker. A split citation can straddle
    # two paragraphs; retain that break, not a dangling 1 in the first bubble.
    parts=[]
    start=0
    for match in _IMAGE_CITATION.finditer(text):
        left=text[start:match.start()].rstrip(' \t')
        end=match.end()
        while end<len(text) and text[end] in ' \t':
            end+=1
        parts.append(left)
        if left and not left[-1].isspace() and end<len(text) and text[end] not in '\r\n，。！？、；：,.!?;:…~～':
            if match['line']:
                parts.append(match['line'])
            elif left[-1].isascii() and left[-1].isalnum() and text[end].isascii() and text[end].isalnum():
                parts.append(' ')
        start=end
    parts.append(text[start:])
    result=''.join(parts)
    # A sticker directive is not visible text. Never turn a paid reply into silence.
    return result if re.search(r'\w',_DIRECTIVE.sub('',result)) else text


def decode(text, rows):
    matches = list(_DIRECTIVE.finditer(text))
    if not matches:
        return text, None
    plain = _DIRECTIVE.sub('', text).strip()
    if not plain:
        raise Unavailable('这次没有生成文字，未发送表情。')
    choice = re.search(r'(?:^|\n)\[\[QQ_STICKER:([1-8])\]\]\s*\Z', text)
    if len(matches) == 1 and choice and int(choice[1]) <= len(rows):
        return plain, rows[int(choice[1])-1]
    return plain, None


class Shelf:
    def __init__(self, plugin, state, book):
        self.plugin, self.book = plugin, book
        self.shared_key = 'stickers:' + plugin.slot({**state, 'role': ''})

    async def shared(self):
        return await self.plugin.get_kv_data(self.shared_key, []) or []

    async def candidates(self, text='', initiative=False):
        prefs = self.book['gallery']
        shared = await self.shared() if prefs['enabled'] and prefs['shared'] else []
        return shortlist(self.book, shared, text, initiative)

    async def image(self, row):
        png = row.get('png') or await self.plugin.get_kv_data('sticker:'+row['id'], '')
        sticker_bytes(png)
        return png

    async def add(self, scope, png, description=''):
        check(scope in ('role','collected','shared'))
        data = sticker_bytes(png)
        signature = hashlib.sha256(data).hexdigest()
        items = await self.shared() if scope == 'shared' else self.book['stickers']
        if any(s.get('hash') == signature or s.get('png') == png for s in items):
            return False
        check(len(items) < LIMIT, '图库已满。角色专属和收藏合计 128 张，通用另有 128 张。')
        row = dict(id=secrets.token_hex(16), scope=scope, hash=signature, description=describe(description))
        await self.plugin.put_kv_data('sticker:'+row['id'], png)
        items.append(row)
        if scope == 'shared':
            await self.plugin.put_kv_data(self.shared_key, items)
        return True

    async def manage(self, state, data):
        scope, op = data.get('scope'), data['action']
        check(scope in ('role','collected','shared'))
        items = await self.shared() if scope == 'shared' else self.book['stickers']
        subset = [row for row in items if row['scope']==scope]
        if op == 'gallery_page':
            start = data.get('start', 0)
            check(type(start) is int and 0 <= start < LIMIT)
            start = min(start, max(0, (len(subset)-1)//8*8))
            return dict(start=start, total=len(subset), rows=[{**s, 'png': await self.image(s)} for s in subset[start:start+8]])
        if op == 'gallery_add':
            check(scope != 'collected')
            check(await self.add(scope, data.get('png'), data.get('description', '')), '已在本图库中，未重复添加。')
            return
        row = next((s for s in subset if s['id']==data.get('id')), None)
        check(row is not None, '贴图不存在，请重新读取。')
        if op == 'gallery_caption':
            check(data.get('confirmed') is True and not row['description'], '仅识别空白描述。')
            return await self.plugin.caption(state, await self.image(row))
        if op == 'gallery_edit':
            row.update(description=describe(data.get('description')), favorite=data.get('favorite') is True)
        elif op == 'gallery_delete':
            items.remove(row)
            if 'png' not in row:
                await self.plugin.delete_kv_data('sticker:'+row['id'])
        else:
            raise Unavailable('未知图库操作。')
        if scope == 'shared':
            await self.plugin.put_kv_data(self.shared_key, items)

def failure_card(failure):
    """Only the locally curated diagnostic text. No chat text or remote renderer."""
    from PIL import ImageDraw, ImageFont
    fonts = ['msyh.ttc', 'NotoSansCJK-Regular.ttc', 'SourceHanSansSC-Regular.otf',
             'PingFang.ttc', 'wqy-zenhei.ttc', 'simsun.ttc']
    try:
        from pathlib import Path
        from astrbot.core.utils.astrbot_path import get_astrbot_data_path
        fonts.insert(0, str(Path(get_astrbot_data_path()) / 'font.ttf'))
    except ImportError:
        pass
    for name in fonts:
        try:
            body = ImageFont.truetype(name, 30)
            if bytes(body.getmask('羊')) != bytes(body.getmask('鹅')):
                break
        except OSError:
            continue
    else:
        raise OSError('no CJK font')
    title = body.font_variant(size=40)
    small = body.font_variant(size=24)
    lines = ['']
    for char in failure.hint:
        if body.getlength(lines[-1] + char) > 832:
            lines.append('')
        lines[-1] += char
    y = 168 + len(lines)*48
    height = y + 60 + 42*len(failure.details)
    picture = Image.new('RGB', (944, height), '#edf4f5')
    draw = ImageDraw.Draw(picture)
    draw.rounded_rectangle((12, 12, 932, height-12), radius=24, fill='white')
    draw.text((52, 34), '南方度假企鹅   /   回复诊断', font=small, fill='#196b72')
    draw.text((890, 34), '未自动重试', font=small, fill='#526a77', anchor='ra')
    draw.text((52, 80), failure.title, font=title, fill='#193548', stroke_width=1)
    for i, line in enumerate(lines):
        draw.text((52, 150 + 48*i), line, font=body, fill='#284353')
    draw.line((52, y, 892, y), fill='#d3e2e6', width=2)
    for i, detail in enumerate(failure.details):
        font = small
        while font.getlength(detail) > 832 and font.size > 14:
            font = font.font_variant(size=font.size-1)
        draw.text((52, y+20+42*i), detail, font=font, fill='#196b72' if not i else '#526a77')
    out = io.BytesIO()
    picture.save(out, 'PNG')
    return out.getvalue()
