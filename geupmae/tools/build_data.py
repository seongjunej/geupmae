#!/usr/bin/env python3
"""국토부 아파트 매매 실거래가(RTMSDataSvcAptTradeDev)를 모아 급매 레이더용 JSON을 만든다.

  RTMS_KEY=<공공데이터포털 인증키> python3 geupmae/tools/build_data.py [--months 6] [--refresh 3] [--only 11680,11650]

결과
  geupmae/data/index.json       시군구 목록 + 단지 목록(자동완성용)
  geupmae/data/sgg/<코드>.json   시군구별 단지·거래 내역

이미 받은 달은 sgg 파일에서 재사용하고, 최근 --refresh 개월(신고 기한 30일 때문에 계속 바뀜)만 다시 받는다.
"""
import argparse, json, os, re, sys, time, urllib.parse, urllib.request, zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from xml.etree import ElementTree as ET

sys.path.insert(0, os.path.dirname(__file__))
from sgg import SGG  # noqa: E402

URL = 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev'
# 분양권·입주권 전매 (새 아파트는 입주 전 거래가 여기에만 있다). 같은 인증키로 공공데이터포털에서 따로 활용신청해야 한다.
SILV_URL = 'https://apis.data.go.kr/1613000/RTMSDataSvcSilvTrade/getRTMSDataSvcSilvTrade'
OUT = os.path.join(os.path.dirname(__file__), '..', 'data')


def months_back(n, today=None):
    t = today or date.today()
    y, m = t.year, t.month
    out = []
    for _ in range(n + 1):  # 이번 달(진행 중) 포함
        out.append(f'{y}{m:02d}')
        m -= 1
        if not m: y, m = y - 1, 12
    return out[::-1]


def fetch_items(url, key, code, ym):
    """한 지역·한 달의 응답 item들을 {태그: 값} 으로"""
    out, page = [], 1
    while True:
        q = urllib.parse.urlencode({'serviceKey': key, 'LAWD_CD': code, 'DEAL_YMD': ym, 'pageNo': page, 'numOfRows': 1000})
        for attempt in range(6):
            try:
                x = urllib.request.urlopen(f'{url}?{q}', timeout=60).read()
                root = ET.fromstring(x)
                rc = root.findtext('header/resultCode') or root.findtext('cmmMsgHeader/returnReasonCode')
                if rc not in ('000', '00'):
                    msg = root.findtext('header/resultMsg') or root.findtext('cmmMsgHeader/returnAuthMsg') or root.findtext('cmmMsgHeader/errMsg')
                    raise RuntimeError(f'{code} {ym}: {rc} {msg}')
                break
            except RuntimeError:
                raise
            except Exception as e:  # 연결 끊김, 깨진 응답 → 잠시 후 다시
                if attempt == 5: raise RuntimeError(f'{code} {ym}: {e}')
                time.sleep(1.5 * (attempt + 1))
        for it in root.findall('body/items/item'):
            out.append({c.tag: (c.text or '').strip() for c in it})
        total = int(root.findtext('body/totalCount') or 0)
        if page * 1000 >= total: return out
        page += 1


def fetch(key, code, ym):
    rows = []
    for it in fetch_items(URL, key, code, ym):
        g = lambda k, it=it: it.get(k, '')
        if g('cdealType'):  # 해제된 거래
            continue
        try:
            rows.append({
                'seq': g('aptSeq'), 'name': g('aptNm'), 'dong': g('umdNm'), 'built': int(g('buildYear') or 0),
                'd': f"{int(g('dealYear'))%100:02d}{int(g('dealMonth')):02d}{int(g('dealDay')):02d}",
                'a': round(float(g('excluUseAr')), 2), 'f': int(g('floor') or 0),
                'p': int(g('dealAmount').replace(',', '')), 'direct': g('dealingGbn') == '직거래',
            })
        except ValueError:
            continue
    return rows


def pick(it, *names):
    for n in names:
        v = it.get(n)
        if v: return v.strip()
    return ''


_silv_tags_shown = []
def fetch_silv(key, code, ym):
    """분양권·입주권 거래. 응답 태그 이름이 문서에 안 나와 있어서 영문(새 API식)·한글 이름을 다 받아 준다."""
    rows = []
    for it in fetch_items(SILV_URL, key, code, ym):
        if not _silv_tags_shown:
            _silv_tags_shown.append(1)
            print('분양권 응답 항목:', ', '.join(f'{k}={v}' for k, v in it.items()), flush=True)
        if pick(it, 'cdealType', '해제여부'):  # 해제된 거래
            continue
        try:
            kind = pick(it, 'ownershipGbn', '구분', 'ownGbn')
            rows.append({
                'name': pick(it, 'aptNm', '단지', '단지명', '아파트'), 'dong': pick(it, 'umdNm', '법정동'),
                'd': f"{int(pick(it, 'dealYear', '년'))%100:02d}{int(pick(it, 'dealMonth', '월')):02d}{int(pick(it, 'dealDay', '일')):02d}",
                'a': round(float(pick(it, 'excluUseAr', '전용면적')), 2), 'f': int(pick(it, 'floor', '층') or 0),
                'p': int(pick(it, 'dealAmount', '거래금액').replace(',', '')),
                'k': 2 if kind.startswith('입') else 1, 'direct': pick(it, 'dealingGbn', '거래유형') == '직거래',
            })
        except ValueError:
            continue
    return rows


def load_existing(code):
    try:
        with open(os.path.join(OUT, 'sgg', f'{code}.json'), encoding='utf-8') as fp:
            return json.load(fp)
    except FileNotFoundError:
        return None


def build_sgg(key, code, months, refresh):
    old = load_existing(code)
    keep = set(months[:-refresh]) if refresh < len(months) else set()
    deals_by_month = {}
    if old:
        for seq, cx in old['cx'].items():
            for d in cx['deals']:
                ym = '20' + str(d[0])[:4]
                if ym in keep:
                    deals_by_month.setdefault(ym, []).append({'seq': seq, 'name': cx['name'], 'dong': cx['dong'], 'built': cx['built'], 'd': str(d[0]), 'a': d[1] / 100, 'f': d[2], 'p': d[3], 'direct': bool(d[4]) if len(d) > 4 else False})
    for ym in months:
        if ym in keep and ym in deals_by_month: continue
        deals_by_month[ym] = fetch(key, code, ym)
    cx = {}
    for ym in months:
        for r in deals_by_month.get(ym, []):
            c = cx.setdefault(r['seq'], {'name': r['name'], 'dong': r['dong'], 'built': r['built'], 'deals': []})
            c['name'], c['dong'] = r['name'], r['dong']  # 최신 이름으로
            c['deals'].append([int(r['d']), round(r['a'] * 100), r['f'], r['p']] + ([1] if r['direct'] else []))
    for c in cx.values(): c['deals'].sort()
    silv_months = build_silv(key, code, months, refresh, old, cx) if not NO_SILV else (old or {}).get('silvMonths', [])
    return cx, silv_months


NO_SILV = False
SILV_FAILS = []
_nk = lambda s: re.sub(r'\(.*?\)|[\s·,.\-]|아파트|단지', '', s or '').lower()


def build_silv(key, code, months, refresh, old, cx):
    """분양권·입주권 거래를 받아 같은 동·같은 이름의 단지에 붙인다 (분양권 자료에는 단지 일련번호가 없다).
    실거래 매매가 아직 없는 새 단지는 '<코드>-S<해시>' 로 새로 만든다. 받기에 실패하면 지난 자료를 그대로 둔다."""
    done = set((old or {}).get('silvMonths', []))
    keep = (set(months[:-refresh]) if refresh < len(months) else set()) & done
    by_month = {}
    if old:
        for seq, c in old['cx'].items():
            for r in c.get('silv', []):
                ym = '20' + str(r[0])[:4]
                if ym in keep:
                    by_month.setdefault(ym, []).append({'name': c.get('silvName') or c['name'], 'dong': c['dong'], 'd': str(r[0]), 'a': r[1] / 100,
                                                        'f': r[2], 'p': r[3], 'k': r[4], 'direct': len(r) > 5 and bool(r[5])})
    got = set(keep)
    try:
        if len(SILV_FAILS) >= 3:  # 인증키에 분양권 서비스 신청이 안 된 경우 등: 나머지 지역은 시도하지 않는다
            raise RuntimeError('앞 지역들에서 계속 실패해서 건너뜀')
        for ym in months:
            if ym in keep: continue
            by_month[ym] = fetch_silv(key, code, ym)
            got.add(ym)
    except RuntimeError as e:
        SILV_FAILS.append(code)
        print('분양권 받기 실패 (지난 자료 유지)', code, e, file=sys.stderr, flush=True)
        if old:  # 지난 파일의 분양권을 그대로 옮긴다
            for seq, c in old['cx'].items():
                if c.get('silv'):
                    t = cx.setdefault(seq, {'name': c['name'], 'dong': c['dong'], 'built': c.get('built', 0), 'deals': []})
                    t['silv'] = c['silv']
                    if c.get('silvName'): t['silvName'] = c['silvName']
            return sorted(done)
        return []

    exact = {(c['dong'], _nk(c['name'])): seq for seq, c in cx.items()}
    def seq_for(dong, name):
        k = _nk(name)
        if (dong, k) in exact: return exact[(dong, k)]
        near = [seq for (d, n), seq in exact.items() if d == dong and len(k) >= 3 and len(n) >= 3 and (k in n or n in k)]
        if len(set(near)) == 1: return near[0]
        seq = f'{code}-S{zlib.crc32((dong + "|" + k).encode()) % 16**6:06x}'
        exact[(dong, k)] = seq
        return seq
    for ym in months:
        for r in by_month.get(ym, []):
            seq = seq_for(r['dong'], r['name'])
            c = cx.setdefault(seq, {'name': r['name'], 'dong': r['dong'], 'built': 0, 'deals': []})
            if _nk(r['name']) != _nk(c['name']): c['silvName'] = r['name']
            c.setdefault('silv', []).append([int(r['d']), round(r['a'] * 100), r['f'], r['p'], r['k']] + ([1] if r['direct'] else []))
    for c in cx.values():
        if c.get('silv'): c['silv'].sort()
    return sorted(got)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--months', type=int, default=6)
    ap.add_argument('--refresh', type=int, default=3)
    ap.add_argument('--only', default='')
    ap.add_argument('--workers', type=int, default=3)
    ap.add_argument('--index-only', action='store_true', help='받지 않고 있는 sgg 파일로 index.json만 다시 만든다')
    ap.add_argument('--no-silv', action='store_true', help='분양권·입주권은 받지 않는다')
    args = ap.parse_args()
    global NO_SILV
    NO_SILV = args.no_silv
    months = months_back(args.months)
    if args.index_only:
        write_index(months); return
    key = os.environ.get('RTMS_KEY')
    if not key: sys.exit('RTMS_KEY 환경변수가 필요합니다')
    codes = [c for c in SGG if not args.only or c in args.only.split(',')]
    os.makedirs(os.path.join(OUT, 'sgg'), exist_ok=True)

    failed = []
    def job(code):
        try:
            cx, silv_months = build_sgg(key, code, months, args.refresh)
        except Exception as e:
            failed.append(code); print('실패', code, e, file=sys.stderr); return
        with open(os.path.join(OUT, 'sgg', f'{code}.json'), 'w', encoding='utf-8') as fp:
            json.dump({'code': code, 'months': months, 'silvMonths': silv_months, 'cx': cx}, fp, ensure_ascii=False, separators=(',', ':'))
        print(code, SGG[code], len(cx), '단지', sum(len(c['deals']) for c in cx.values()), '건', '분양권', sum(len(c.get('silv', [])) for c in cx.values()), '건', flush=True)
    with ThreadPoolExecutor(args.workers) as ex:
        list(ex.map(job, codes))

    n = write_index(months)
    print('단지', n, '실패', failed)
    if failed: sys.exit(1)


def write_index(months):
    # 색인: 단지마다 [seq, 이름, 시군구코드, 동, 준공년도, 거래수]
    index_cx = []
    for code in SGG:
        d = load_existing(code)
        if not d: continue
        for seq, c in d['cx'].items():
            index_cx.append([seq, c['name'], code, c['dong'], c['built'], len(c['deals']) + len(c.get('silv', []))])
    index = {'built': date.today().isoformat(), 'months': months, 'sgg': {k: [v[0], v[1], v[2]] for k, v in SGG.items()}, 'cx': index_cx}
    with open(os.path.join(OUT, 'index.json'), 'w', encoding='utf-8') as fp:
        json.dump(index, fp, ensure_ascii=False, separators=(',', ':'))
    return len(index_cx)


if __name__ == '__main__':
    main()
