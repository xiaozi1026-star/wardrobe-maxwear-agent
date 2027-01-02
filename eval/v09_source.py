"""Fetch only POG outfit and item archives. No images or user histories."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile
from itertools import islice
from collections import Counter

BASE = Path(__file__).resolve().parent / '.cache'
CACHE = BASE / 'v09_chinese_outfits'
FILES = {'outfits': '1HFKUqBe5oMizU0lxy6sQE5Er1w9x-cC4', 'items': '17MAGl20_mf9V8j0-J6c7T3ayfZd-dIx8'}
ROOT = 'https://drive.usercontent.google.com/download?export=download&confirm=t&id='
CAP = 200000
ROLES = ['裤|半身裙|短裙|长裙|中裙', '风衣|夹克|西装|西服|外套|大衣|羽绒服|棉服|皮衣|冲锋衣',
         '针织|卫衣|开衫|毛衣|毛衫|马甲|羊绒衫', '衬衫|衬衣|t恤|打底|吊带|上衣|背心|雪纺衫']
PATTERNS = [re.compile(p, re.I) for p in ROLES]
EXCLUDE = re.compile('鞋|包包|项链|袜|连衣裙|套装|连体|童装|耳环|围巾|内裤|泳裤|帽子|腰带')
HAN = re.compile('[\u3400-\u9fff]')


def dump(path, obj):
    Path(path).write_text(json.dumps(obj, ensure_ascii=False, indent=2) + '\n', encoding='utf8')


def sha(path):
    with open(path, 'rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def rows(key):
    path = CACHE / (FILES[key] + '.zip')
    if not path.exists():
        tmp = path.with_suffix('.part')
        subprocess.run(['curl.exe', '-fsSL', '--retry', '3', '-o', str(tmp), ROOT + FILES[key]], check=True)
        tmp.replace(path)
    with ZipFile(path) as z, z.open(z.namelist()[0]) as f:
        for row in f:
            yield row.decode('utf8', errors='replace').rstrip('\r\n')


def main():
    for var, directory in [('HF_HOME', 'hf_home'), ('TORCH_HOME', 'torch_home'), ('MODELSCOPE_CACHE', 'modelscope')]:
        assert Path(os.environ[var]) == BASE / directory
    CACHE.mkdir(exist_ok=True, parents=True)
    audit = {'paper': 'Chen et al., KDD 2019. https://github.com/wenyuer/POG',
             'source': 'https://drive.google.com/drive/folders/1xFdx5xuNXHGsUVG2VIohFTXf9S7G5veq',
             'rights': 'Public paper release. No explicit data license verified. Internal research only.',
             'files': {}, 'frozen': {}, 'creator': None, 'sceneLabels': None}
    for name in ['pog-warm-hub', 'pog-item-cold']:
        data = json.loads(Path(f'eval/datasets/{name}.json').read_text())
        catalog = data['catalog']
        audit['frozen'][name] = dict(mode=data['mode'], fields=list(catalog[0]), n=len(catalog),
                                    chinese=sum(bool(HAN.search(x.get('title', ''))) for x in catalog))
    outfits = {}
    for line in islice(rows('outfits'), CAP):
        key, ids = line.split(',', 1)
        assert key not in outfits
        outfits[key] = ids.split(';')
    wanted = {i for row in outfits.values() for i in row}
    seen, apparel = set(), {}
    titles, roles, scenes = Counter(), Counter(), Counter()
    for n, line in enumerate(rows('items'), 1):
        key, cat, _, title = line.split(',', 3)
        if key not in wanted or key in seen:
            continue
        seen.add(key)
        titles['nonempty'] += bool(title)
        if not HAN.search(title):
            continue
        titles['han'] += 1
        if '\ufffd' in title or EXCLUDE.search(title):
            continue
        role = next((r for r, p in zip(['bottom', 'outer', 'mid', 'inner'], PATTERNS) if p.search(title)), None)
        if role:
            apparel[key] = [cat, role, title]
            roles[role] += 1
            for word in ('通勤', '休闲', '运动', '约会', '上班', '户外', '学院'):
                scenes[word] += word in title
    for k, v in FILES.items():
        audit['files'][k] = {'url': ROOT + v, 'sha256': sha(CACHE / (v + '.zip'))}
    audit.update(outfits=len(outfits), scannedItemRows=n, requested=len(wanted), matched=len(seen),
                 titles=titles, hanRate=titles['han']/len(seen), apparel=len(apparel), roles=roles, sceneWords=scenes)
    dump('eval/v09_source_audit.json', audit)
    dump(CACHE / 'outfits.json', outfits)
    dump(CACHE / 'apparel.json', apparel)
    print(json.dumps(audit, ensure_ascii=False))


if __name__ == '__main__':
    main()
