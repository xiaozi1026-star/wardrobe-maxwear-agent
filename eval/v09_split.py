"""Group before assigning splits. Preserve the giant component in train."""
from collections import Counter, defaultdict
from itertools import combinations
import json
import random
import re
import unicodedata
from v09_source import CACHE, dump, sha


def norm(title):
    return re.sub(r'[^a-z0-9\u3400-\u9fff]', '', unicodedata.normalize('NFKC', title).lower())


def family(title):
    text = norm(title)
    return re.sub('[0-9黑白灰红蓝绿粉紫黄橙色]|新款|春季|夏季|秋季|冬季', '', text) or text


def split():
    assert not (CACHE / 'blind.lock').exists()
    catalog, outfits = [json.loads((CACHE / x).read_text('utf8')) for x in ('apparel.json', 'outfits.json')]
    fam = {i: family(x[2]) for i, x in catalog.items()}
    parent, owner, cohort = {}, {}, {}

    def root(i):
        while i != parent[i]:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for k, raw in outfits.items():
        row = [i for i in raw if i in catalog]
        if not (2 <= len(row) <= 4 and sum(catalog[i][1] == 'bottom' for i in row) == 1):
            continue
        parent[k] = k
        # Include discarded accessories and duplicate rows as graph bridges.
        for token in raw + ['f:' + fam[i] for i in row]:
            parent[root(owner.setdefault(token, k))] = root(k)
        cohort[k] = row

    sizes = Counter(map(root, cohort))
    giant = sizes.most_common(1)[0][0]
    names = ['train', 'valid', 'test']
    sets = {name: defaultdict(set) for name in names}
    splits = {name: {} for name in names}
    for k, row in cohort.items():
        cluster = root(k)
        name = 'train' if cluster == giant else names[1 + int(cluster, 16) % 2]
        audit = sets[name]
        audit['rawItems'].update(outfits[k])
        audit['clusters'].add(cluster)
        audit['outfits'].add(k)
        key = tuple(sorted(fam[i] for i in row))
        if key in audit['projectedSets'] or len(set(key)) < len(row):
            continue
        audit['projectedSets'].add(key)
        audit['items'].update(row)
        audit['titles'].update(norm(catalog[i][2]) for i in row)
        audit['families'].update(key)
        splits[name][k] = (row, cluster)

    report = dict(cohort=len(cohort), giant=sizes[giant], creatorOverlap=None, splits={}, intersections={})
    for index, (name, data) in enumerate(splits.items()):
        audit = sets[name]
        items = {i: catalog[i] for i in sorted(audit['items'])}
        pool = defaultdict(list)
        for i, (cat, role, title) in items.items():
            gender = ('男' in title, '女' in title)
            pool[cat, role, gender].append(i)
        # Reject other positives for the same context. No statistics cross split boundaries.
        known = defaultdict(set)
        for row, _ in data.values():
            for i in row:
                known[tuple(sorted(set(row) - {i}))].add(fam[i])
        rng = random.Random(9050 + index)
        questions = []
        for k, (row, cluster) in data.items():
            order = rng.sample(row, len(row))
            for i in (order if name == 'train' else order[:1]):
                ctx = [j for j in row if j != i]
                exclude = known[tuple(sorted(ctx))] | {fam[j] for j in row}
                cat, role, title = items[i]
                candidates = pool[cat, role, ('男' in title, '女' in title)]
                options = [i]
                for j in rng.sample(candidates, min(20, len(candidates))):
                    if fam[j] not in exclude:
                        options.append(j)
                        exclude.add(fam[j])
                    if len(options) == 4:
                        break
                if len(options) == 4:
                    rng.shuffle(options)
                    questions.append([ctx, options, options.index(i), cluster])
                    audit['candidateTitles'].update(norm(items[j][2]) for j in options)
        path = CACHE / (name + '.json')
        path.write_text(json.dumps([items, questions], ensure_ascii=False), encoding='utf8')
        report['splits'][name] = dict(counts={k: len(v) for k, v in audit.items()}, questions=len(questions),
                                      labels=Counter(q[2] for q in questions), sha256=sha(path))
    for x, y in combinations(names, 2):
        counts = {k: len(v & sets[y][k]) for k, v in sets[x].items()}
        counts['candidateVsPositive'] = len(sets[y]['candidateTitles'] & sets[x]['titles'])
        assert not any(counts.values())
        report['intersections'][x + '-' + y] = counts
    dump('eval/v09_split_audit.json', report)
    print(report)


if __name__ == '__main__':
    split()
