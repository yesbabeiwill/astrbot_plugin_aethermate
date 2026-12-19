"""Bounded, opt-in QQ attachments. No user-selected paths, arbitrary downloads or executable tools."""
import asyncio
import base64
import io
import ipaddress
import re
import tempfile
import wave
import zipfile
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree
from xml.sax.saxutils import escape

import aiohttp

from .local_tools import Unavailable, check, size

AUDIO = {'wav','mp3','silk','ogg','flac'}
DOCUMENT = {'txt','md','docx','csv','json'}
COMMAND = re.compile(r'^(生成文件|修改文件|阅读文件|取消文件)(?:[：:\s]+|$)(.*)', re.S)
RECEIVE = {'接收文件':'document','接收语音':'audio'}


class DeliveryError(Unavailable):
    pass


class TemporarySlots:
    """Bounded, per-dialog volatile data. A replaced timer cannot expire a newer item."""
    def __init__(self, seconds):
        self.seconds=seconds
        self.entries={}

    def drop(self,scope=None):
        for key in list(self.entries) if scope is None else (scope,):
            row=self.entries.pop(key,None)
            if row:row[1].cancel()

    def put(self,scope,value):
        self.drop(scope)
        check(len(self.entries)<128,'暂存已满，请稍后再试。')
        timer=asyncio.get_running_loop().call_later(self.seconds,self.drop,scope)
        self.entries[scope]=(value,timer)

    def get(self,scope):
        row=self.entries.get(scope)
        if row and row[1].when()>asyncio.get_running_loop().time():return row[0]
        self.drop(scope)

    def __bool__(self):return bool(self.entries)


HOSTS = {'multimedia.nt.qq.com.cn','multimedia.nt.qq.com','gchat.qpic.cn','c2cpicdw.qpic.cn',
         'offlineptt.qq.com','grouptalk.c2c.qq.com','c2cfile.qq.com','file.qq.com'}


def attachment(raw, components):
    parts = raw.get('message') if hasattr(raw,'get') else None
    if not isinstance(parts,list):return None
    items = [p for p in parts if hasattr(p,'get') and p.get('type') in ('record','file')]
    if not items:return None
    if len(items)!=1:return {'kind':'many'}
    data = items[0].get('data')
    if not hasattr(data,'get'):return {'kind':'unknown'}
    record = items[0].get('type')=='record'
    component = next((c for c in components if type(c).__name__=='File'),None) if not record else None
    name = data.get('file_name') or data.get('name') or getattr(component,'name','') or data.get('file')
    ext = str(name).rsplit('.',1)[-1].lower() if '.' in str(name) else ''
    kind = 'audio' if record or ext in AUDIO else 'document' if ext in DOCUMENT else 'unknown'
    return dict(kind=kind,ext=ext,record=record,file=data.get('file'),url=data.get('url') or getattr(component,'url',None),file_id=data.get('file_id'),
                file_hash=data.get('file_hash'),file_size=data.get('file_size') or data.get('size'))


def trusted(url):
    try:
        parsed=urlsplit(url)
        return parsed.scheme=='https' and parsed.netloc in HOSTS and not parsed.fragment
    except ValueError:return False


def bridge_url(url):
    """Only a newly resolved OneBot private-file response, never a message URL."""
    try:
        if not isinstance(url,str) or len(url)>8192 or not re.fullmatch(r'[!-~]+',url) or '\\' in url:return False
        p=urlsplit(url)
        addr=ipaddress.IPv4Address(p.hostname or '')
        if (not addr.is_global or addr.is_multicast or addr.is_reserved or
                p.scheme!='http' or p.netloc!=f'{addr}:80' or p.fragment):return False
        if not re.fullmatch(r'/[A-Za-z0-9_][A-Za-z0-9_.-]{5}[A-Za-z0-9_]/[A-Za-z0-9_.-]{1,96}',p.path) or '..' in p.path:return False
        params=p.query.split('&')
        return (len(params)==6 and {s.partition('=')[0] for s in params}==
                {'ver','openid','rkeycodec','rkey','fileType','isthumb'} and
                all(s.partition('=')[2] for s in params) and 'isthumb=0' in params)
    except ValueError:return False


def destination(event,group):
    if group:
        check(not event.is_private_chat() and str(event.get_group_id())==group and re.fullmatch(r'[1-9][0-9]{3,19}',group),'群聊已变化。')
        return dict(group_id=int(group))
    check(event.is_private_chat(),'会话已变化。')
    return dict(user_id=int(event.get_sender_id()))


async def fetch(item,event,group=''):
    target=destination(event,group)
    limit=4*1024*1024 if item['kind']=='audio' else 1024*1024
    file=str(item.get('file') or '')
    url=str(item.get('url') or file)
    resolved_private=False
    try:
        if not file.startswith('base64://') and not trusted(url):
            args={'self_id':int(event.get_self_id())}
            if item['record'] and re.fullmatch(r'[\w.-]{1,240}',file):
                info=await asyncio.wait_for(event.bot.call_action('get_record',file=file,out_format='wav',**args),10)
            elif not item['record'] and re.fullmatch(r'/?[\w.-]{1,240}' if group else r'[\w.-]{1,240}',str(item.get('file_id') or '')):
                if group:args.update(target)
                elif item.get('file_hash'):
                    if not re.fullmatch(r'[A-Za-z0-9_+=/-]{1,512}',str(item['file_hash'])):raise ValueError
                    args.update(target,file_hash=str(item['file_hash']))
                action='get_group_file_url' if group else 'get_private_file_url'
                info=await asyncio.wait_for(event.bot.call_action(action,file_id=item['file_id'],**args),10)
                resolved_private=not group and bridge_url(info.get('url'))
            else:raise ValueError
            file='base64://'+info['base64'] if info.get('base64') else str(info.get('file') or '')
            url=str(info.get('url') or file)
        if file.startswith('base64://'):
            check(len(file)<=9+4*((limit+2)//3),'附件太大。')
            raw=base64.b64decode(file[9:],validate=True)
            check(0<len(raw)<=limit,'附件为空或过大。')
            return raw
        if not trusted(url) and not resolved_private:raise ValueError
        expected=item.get('file_size')
        if resolved_private and (not str(expected).isdecimal() or not 0<int(expected)<=limit):
            raise Unavailable('私聊附件大小缺失或超过上限，未下载。')
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15),auto_decompress=False) as http:
            async with http.get(url,allow_redirects=False) as response:
                if response.status!=200:raise ValueError
                buf=bytearray()
                async for chunk in response.content.iter_chunked(65536):
                    buf.extend(chunk)
                    check(len(buf)<=limit,'附件太大。')
                if not buf or resolved_private and len(buf)!=int(expected):raise ValueError
                return bytes(buf)
    except Unavailable:raise
    except Exception:raise Unavailable('QQ 桥接未提供可读取的附件。请检查桥接的文件或语音支持，不会读取电脑路径。') from None


class _Pcm(io.BytesIO):
    def write(self,data):
        check(self.tell()+len(data)<=960000,'音频请截取到 30 秒以内。')
        return super().write(data)


def wav_data(raw):
    try:
        if raw.startswith((b'\x02#!SILK_V3',b'\x03#!SILK_V3')):raw=raw[1:]
        if raw.startswith(b'#!SILK_V3'):
            import pysilk
            out=_Pcm()
            pysilk.decode(io.BytesIO(raw),out,16000)
            pcm=out.getvalue()
        else:
            check(raw.startswith((b'RIFF',b'ID3',b'OggS',b'fLaC')) or raw[:1]==b'\xff','仅支持 QQ SILK、WAV、MP3、OGG 和 FLAC。')
            if raw.startswith(b'RIFF'):
                with wave.open(io.BytesIO(raw),'rb') as f:
                    rate,channels=f.getframerate(),f.getnchannels()
                    check(8000<=rate<=96000 and channels in (1,2) and f.getsampwidth()==2,'请使用 16 位 PCM WAV。')
                    check(f.getnframes()<=30*rate,'音频请截取到 30 秒以内。')
                    pcm=f.readframes(f.getnframes())
                    check(len(pcm)==f.getnframes()*channels*2,'音频不完整。')
            else:
                import soundfile
                with soundfile.SoundFile(io.BytesIO(raw)) as f:
                    rate,channels=f.samplerate,f.channels
                    check(8000<=rate<=96000 and channels in (1,2),'请发送单声道或立体声音频。')
                    # VBR/streamed MP3 frame counts can be estimates. Bound the actual PCM,
                    # not the header; buffer_read expects an exact count even at EOF.
                    chunk=bytearray(rate*channels*2)
                    decoded=bytearray()
                    while frames:=f.buffer_read_into(chunk,dtype='int16'):
                        count=frames*channels*2
                        check(len(decoded)+count<=30*rate*channels*2,'音频请截取到 30 秒以内。')
                        decoded.extend(memoryview(chunk)[:count])
                    pcm=bytes(decoded)
            if channels!=1 or rate!=16000:
                import audioop
                if channels==2:pcm=audioop.tomono(pcm,2,.5,.5)
                pcm=audioop.ratecv(pcm,2,1,rate,16000,None)[0]
        check(0<len(pcm)<=960000 and len(pcm)%2==0,'音频为空或超过 30 秒。')
        buf=io.BytesIO()
        with wave.open(buf,'wb') as wav:
            wav.setparams((1,2,16000,0,'NONE','not compressed'));wav.writeframes(pcm)
        return base64.b64encode(buf.getvalue()).decode('ascii')
    except Unavailable:raise
    except Exception:raise Unavailable('本机无法解码这段音频，请换成 16 位 PCM WAV 或检查音频解码组件。') from None


W='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'


def read_document(raw,ext):
    try:
        if ext=='docx':
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                info=z.getinfo('word/document.xml')
                check(len(z.infolist())<=256 and info.file_size<=2*1024*1024,'Word 文档太大或过于复杂。')
                xml=z.read(info).decode('utf-8-sig')
                check('<!DOCTYPE' not in xml and '<!ENTITY' not in xml,'不支持该 XML 格式。')
                root=ElementTree.fromstring(xml)
                parts=[]
                for n in root.iter():
                    if n.tag==W+'p':parts.append('\n')
                    elif n.tag==W+'t':parts.append(n.text or '')
                    elif n.tag==W+'tab':parts.append('\t')
                    elif n.tag in (W+'br',W+'cr'):parts.append('\n')
                text=''.join(parts).strip()
        else:
            check(ext in DOCUMENT,'不支持这种文件。')
            text=raw.decode('utf-8-sig')
        check(text.strip() and '\x00' not in text and size(text)<=24000,'请发送有文字且正文不超过 24000 字的文件。')
        return text
    except Unavailable:raise
    except Exception:raise Unavailable('文档读取失败。请使用 UTF-8 文本或未加密的 DOCX。') from None


def export(text,ext):
    check(ext in ('txt','md','docx') and isinstance(text,str) and text.strip() and size(text)<=48000,'未取得完整正文。')
    if ext!='docx':return text.encode('utf-8')
    check(not re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]',text),'正文有 Word 不支持的字符。')
    parts=''.join('<w:p><w:r><w:t xml:space="preserve">'+escape(line)+'</w:t></w:r></w:p>' for line in text.splitlines())
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr('word/document.xml','<w:document xmlns:w="'+W[1:-1]+'"><w:body>'+parts+'</w:body></w:document>')
    return out.getvalue()


def output_spec(task,default):
    name,*tail=task.strip().split(maxsplit=1) or ['']
    rest=tail[0] if tail else ''
    if '.' not in name or not re.search(r'\.[a-zA-Z0-9]{1,10}$',name):return '企鹅文档.'+default,default,task
    check(re.fullmatch(r'[\w\-（）()]{1,48}\.(?:txt|md|docx)',name,re.I) and not re.match(r'^(?:con|prn|aux|nul|com\d|lpt\d)\.',name,re.I),
          '请用简单文件名，输出仅支持 .txt、.md 或 .docx。')
    return name,name.rsplit('.',1)[1].lower(),rest.strip()


async def deliver(event,name,data,group=''):
    try:
        with tempfile.TemporaryDirectory(prefix='penguin-') as folder:
            # No incoming filename, model text or arbitrary path ever becomes a local path.
            path=Path(folder)/('result.'+name.rsplit('.',1)[1].lower())
            path.write_bytes(data)
            action='upload_group_file' if group else 'upload_private_file'
            result=await asyncio.wait_for(event.bot.call_action(action,self_id=int(event.get_self_id()),
                **destination(event,group),file=str(path),name=name),30)
            if result is False or isinstance(result,dict) and (result.get('retcode',0)!=0 or result.get('status')=='failed'):raise ValueError
    except Exception:raise DeliveryError('正文已生成，但 QQ 文件回传未确认。请检查桥接是否支持当前会话传文件及共享临时目录。未自动重试。') from None
