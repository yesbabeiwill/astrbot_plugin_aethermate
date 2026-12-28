"""QQ Zone and profile updates over the paired OneBot connection. No HTTP listener or separate login."""
import asyncio
import hashlib
import re
from datetime import datetime
from .local_tools import check, clean, Unavailable, natural_delay


class CardApprovalRequired(Unavailable):
    pass


def card_version(state, scope, approved):
    """Validate the exact local opt-in, including old books and refreshed role lists."""
    role = next((r for r in state.get('roles', []) if r['id'] == state['role']), None)
    if role is None and 'roles' in state:
        raise CardApprovalRequired('当前角色不在工坊列表中，请更新列表并重新选择角色。')
    version = (role or {}).get(scope + 'Version')
    if role and role.get('groupVersion') and not version:
        raise CardApprovalRequired('请先更新工坊列表。若仍未生效，请确认企鹅服务已支持自用卡空间和签名。')
    if version != approved:
        raise CardApprovalRequired('自用卡未确认或已变化，请更新工坊列表并重新确认。')
    return version


def writes_text(zone):
    return zone['publish'] or zone['reply'] or zone['comment']


def defaults():
    return dict(publish=False, hour=12, visibility=64, reply=False, comment=False, like=False,
                allow=[], since=0, recent=[], day='', cursor=0, last='', fault=False)


def settings(data, bot, previous):
    zone = {**defaults(), **previous}
    for key in ('publish', 'reply', 'comment', 'like'):
        zone[key] = data.get(key) is True
    ids = list(dict.fromkeys(s for s in re.split(r'[\s,，、;；]+',clean(data.get('allow',''),500,True)) if s))
    check(len(ids)<=20 and all(re.fullmatch(r'[1-9][0-9]{3,9}',s) and s!=str(bot) for s in ids),
          '请填写最多 20 个有效的好友 QQ 号，不要填 Bot。')
    check(ids or not (zone['comment'] or zone['like']), '点赞和评论好友说说需要单独填写空间白名单。')
    hour, visibility = data.get('hour'), data.get('visibility')
    check(type(hour) is int and 0<=hour<24 and type(visibility) is int and visibility in (4,64))
    zone.update(hour=hour,visibility=visibility,allow=ids, cursor=0,fault=False,
                since=int(datetime.now().timestamp()),last='设置已保存，不处理开启前的旧互动。')
    return zone


def enabled(z):
    return not z['fault'] and (writes_text(z) or z['like'])


def marker(*parts):
    return hashlib.sha256(str(parts).encode('utf8')).hexdigest()[:32]


def epoch(value):
    try:
        number=int(value)
        return number//1000 if number>10**12 else number
    except (ValueError,TypeError,OverflowError):
        return 0


class Space:
    def __init__(self, context, platform, bot, allow, authorize):
        self.bot=int(bot)
        self.allow=set(allow)
        self.authorize=authorize
        adapter=context.get_platform_inst(platform)
        check(adapter and adapter.meta().name=='aiocqhttp','请确认原 OneBot 连接在线。')
        self.client=adapter.get_client()

    async def _call(self, name, **args):
        try:
            return await asyncio.wait_for(self.client.call_action(name,self_id=self.bot,**args),18)
        except Exception:
            raise Unavailable('QQ 接口不可用或未确认结果。请核对接入端和 QQ 空间，未自动重试。') from None

    async def verify(self):
        data=await self._call('get_login_info')
        check(isinstance(data,dict) and str(data.get('user_id'))==str(self.bot),'Bot QQ 号不符，已停止操作。')

    async def _write(self, name, **args):
        await self.authorize()
        await self.verify()
        result = await self._call(name, **args)
        # Some bridges report an explicit rejection instead of throwing an exception.
        check(result is not False and not (isinstance(result,dict) and result.get('success') is False),
              'QQ 接口返回操作失败，请先核对 QQ，未自动重试。')
        return result

    async def signature(self, text):
        check(valid_signature(text),'签名格式不合适，未修改。')
        await self._write('set_self_longnick', longNick=text)

    def target(self, owner):
        check(str(owner)==str(self.bot) or str(owner) in self.allow,'不在空间白名单。')
        return int(owner)

    async def posts(self, owner):
        data=await self._call('get_qzone_msg_list',target_uin=self.target(owner),pos=0,num=5)
        check(isinstance(data,dict) and isinstance(data.get('msglist'),list),'当前接入端不支持空间列表。')
        return [x for x in data['msglist'][:5] if isinstance(x,dict) and x.get('tid') and
                str(x.get('uin',owner))==str(owner)]

    async def detail(self, owner, tid):
        info=await self._call('get_qzone_msg_detail',target_uin=self.target(owner),tid=str(tid),pos=0,num=20)
        check(isinstance(info,dict) and str(info.get('tid'))==str(tid) and isinstance(info.get('comments'),list),
              '无法核对说说详情，未操作。')
        return info

    async def publish(self, text, visibility):
        check(type(visibility) is int and visibility in (4,64),'只允许好友或本人可见。')
        out=await self._write('send_qzone_msg',content=clean(text,1000),ugc_right=visibility)
        check(isinstance(out,dict) and out.get('tid'),'未收到说说编号，请先去 QQ 确认，不要重复发送。')
        return str(out['tid'])

    async def comment(self, owner, tid, text, parent=None):
        target=self.target(owner)
        args=dict(target_uin=target,tid=str(tid),content=clean(text,500))
        if parent is not None:
            check(target==self.bot and parent.get('comment_id') is not None and str(parent['comment_id']) and
                  str(parent.get('uin','')).isdigit(),'无法确认评论归属。')
            args.update(comment_id=str(parent['comment_id']),comment_uin=int(parent['uin']))
        result=await self._write('comment_qzone',**args)
        if parent is not None:
            check(isinstance(result,dict) and str(result.get('parent_comment_id'))==args['comment_id'] and
                  str(result.get('parent_comment_uin'))==str(args['comment_uin']), '未确认楼中楼回复，已暂停自动互动。')
        return result

    async def like(self, owner, item):
        target=self.target(owner)
        return await self._write('like_qzone',target_uin=target,tid=str(item['tid']),abstime=epoch(item.get('time')))


def recent(timestamp, z, now):
    # Never work through old posts after installation or an extended outage.
    return max(z['since'], now-86400) < epoch(timestamp) <= now+60


def usable(text):
    return (isinstance(text,str) and bool(text.strip()) and not re.search(
        r'https?://|\d{7,}|\[CQ:|验证码|去世|葬礼|病危|抢救|自杀|讣告|转账|收款',text,re.I))


async def candidate(space, z, now):
    """Check own recent threads and one explicitly allowed account, not a general feed."""
    await space.verify()
    if z['reply']:
        for row in await space.posts(space.bot):
            if row.get('is_private') not in (False,0,'0') or not row.get('comment_num'):
                continue
            if not usable(row.get('content')):
                continue
            tid=row['tid']
            detail=await space.detail(space.bot,tid)
            for c in detail['comments'][:20]:
                if not isinstance(c,dict) or not recent(c.get('time'),z,now) or not usable(c.get('content')):
                    continue
                uid=str(c.get('uin',''))
                if not uid.isdigit() or uid==str(space.bot) or c.get('comment_id') is None:
                    continue
                tag=marker('reply',tid,uid,c['comment_id'])
                if tag in z['recent'] or any(str(r.get('uin'))==str(space.bot) for r in c.get('replies') or []):
                    continue
                return tag,space.bot,row,c
    if z['allow'] and (z['like'] or z['comment']):
        friend=z['allow'][z['cursor']%len(z['allow'])]
        z['cursor']=(z['cursor']+1)%len(z['allow'])
        for row in await space.posts(friend):
            tag=marker('friend',friend,row['tid'])
            if tag in z['recent'] or not recent(row.get('time'),z,now) or not usable(row.get('content')):
                continue
            if row.get('is_private') not in (False,0,'0'):
                continue
            return tag,friend,row,None
    return None


def valid_signature(text):
    # A profile is public. Reject multi-line responses, links and contact details.
    return (usable(text) and len(text.encode('utf-16-le')) <= 100
            and text.isprintable() and not re.search(r'[@<>]|www\.|个性签名[：:]|^签名[：:]', text, re.I))


def signature_defaults():
    return dict(enabled=False, interval=6, unit='hour', limit=4, due=0, last='', recent=[])


def period(plan):
    return plan['interval'] * {'minute':60,'hour':3600,'day':86400}[plan['unit']]


def signature_plan(data, previous, now):
    plan = {**previous, 'enabled':True, 'interval':data.get('interval'), 'unit':data.get('unit'),
            'limit':data.get('limit')}
    check(plan['unit'] in ('minute','hour','day') and type(plan['interval']) is int
          and 60 <= period(plan) <= 365*86400, '签名间隔须为 1 分钟到 365 天的整数单位。')
    check(type(plan['limit']) is int and 1 <= plan['limit'] <= 1440, '每日签名上限请填 1–1440。')
    # Keep long intervals across a renewal of the same account, without restarting the timer.
    if not previous['due'] or period(previous) != period(plan):
        plan['due'] = now + natural_delay(period(plan), 60)
    plan['last'] = '已开启，将按大致间隔自动更换。'
    return plan
