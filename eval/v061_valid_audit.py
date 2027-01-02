"""Validation-only Polyvore audit. Run from repo root with .venv-train."""
import argparse
import json
import random
from pathlib import Path

import lmdb
import numpy as np
import torch
import torch.nn.functional as F
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer

from v061_train_int8_distill import (
    BASE, SEED, SEM_TO_IDX, ResearchTypeAwareModel, load_json,
    parse_polyvore_item_to_garment, set_seed, compute_clusters,
)
from v06_train_and_eval import cluster_paired_bootstrap

cache = Path(BASE)
device = 'cuda'


def read_split(name):
    assert name in ('train', 'valid')
    index = {}
    outfits = []
    for row in load_json(f'disjoint_{name}.json'):
        ids = []
        for item in row['items']:
            iid = str(item['item_id'])
            ids.append(iid)
            index[f"{row['set_id']}_{item['index']}"] = iid
        outfits.append(ids)
    rng = random.Random(SEED + (101 if name == 'train' else 202))
    qs = []
    for row in load_json(f'disjoint_fill_in_blank_{name}.json'):
        sid = row['question'][0].split('_')[0]
        answers = row['answers'][:]
        rng.shuffle(answers)
        gold, = [i for i, k in enumerate(answers) if k.split('_')[0] == sid]
        qs.append(dict(set_id=sid, ctx_ids=[index[k] for k in row['question']],
                       cand_ids=[index[k] for k in answers], gold=gold))
    return outfits, qs, set(index.values())


def apparel(qs, garments, exclude):
    out = []
    for q in qs:
        ctx = [k for k in q['ctx_ids'] if k in garments]
        if ctx and all(k in garments for k in q['cand_ids']) and exclude.isdisjoint(ctx + q['cand_ids']):
            out.append(dict(q, ctx_ids=ctx))
    return out


def tensor(a):
    return torch.as_tensor(a, device=device)


def pack(qs, ix):
    ctx = torch.nn.utils.rnn.pad_sequence(
        [torch.tensor([ix[k] for k in q['ctx_ids']]) for q in qs],
        batch_first=True, padding_value=-1)
    return (ctx.clamp_min(0).to(device), (ctx >= 0).float().to(device),
            tensor([[ix[k] for k in q['cand_ids']] for q in qs]), tensor([q['gold'] for q in qs]))


def tasks(outfits, ix, sem, pool):
    rows = []
    for outfit in outfits:
        if len(outfit) < 2:
            continue
        ids = [ix[k] for k in outfit]
        rows.extend(dict(ctx_ids=ids[:i] + ids[i+1:], cand_ids=[k], gold=0)
                    for i, k in enumerate(ids))
    ci, cm, gold, y = pack(rows, range(len(ix)))
    pools = [tensor([ix[k] for k in pool if sem[ix[k]] == s]) for s in sorted(set(sem[gold.cpu().numpy().ravel()]))]
    lookup = torch.zeros(len(ix), dtype=torch.long, device=device)
    for i, p in enumerate(pools):
        lookup[p] = i
    assert all(len(p) > 1 for p in pools)
    group = lookup[gold]
    sizes = tensor([len(p) for p in pools])[group]
    bins = torch.nn.utils.rnn.pad_sequence(pools, batch_first=True)

    def draw():
        neg = bins[group, (torch.rand((len(y), 7), device=device) * sizes).long()]
        while (neg == gold).any():
            neg = torch.where(neg == gold, bins[group, (torch.rand_like(neg, dtype=torch.float32) * sizes).long()], neg)
        return ci, cm, torch.cat([gold, neg], 1), y
    print('train dynamic blanks', len(rows), 'pools', [len(p) for p in pools])
    return draw


def hit(logits, gold):
    top = logits == logits.amax(1, keepdim=True)
    return (top.gather(1, gold[:, None]).flatten().float() / top.sum(1)).cpu().numpy()


def batches(data, size=384):
    for i in torch.randperm(len(data[-1]), device=device).split(size):
        yield tuple(t[i] for t in data)


def teacher_features(ids, meta, n):
    vis = np.empty((len(ids), 512), dtype=np.float32)
    with lmdb.open(str(cache / 'resnet34'), readonly=True, lock=False, readahead=False) as env:
        with env.begin() as txn:
            for i, k in enumerate(ids):
                vis[i] = np.frombuffer(txn.get(k.encode()), dtype=np.float32)
    docs = []
    for k in ids:
        m = meta[k]
        c = m.get('catgeories') or ''
        cats = ' '.join(c) if isinstance(c, list) else str(c)
        docs.append(f"{m.get('title','')} {m.get('url_name','')} {cats} {m.get('description','')}".strip())
    tf = TfidfVectorizer(max_features=12000, ngram_range=(1, 2), min_df=3, sublinear_tf=True)
    svd = TruncatedSVD(n_components=128, random_state=SEED)
    svd.fit(tf.fit_transform(docs[:n]))
    txt = svd.transform(tf.transform(docs)).astype(np.float32)
    cats = [str(meta[k].get('category_id') or '') for k in ids]
    vocab = {c: i+1 for i, c in enumerate(sorted(set(cats[:n])))}
    return F.normalize(tensor(vis)), F.normalize(tensor(txt)), tensor([vocab.get(c, 0) for c in cats]), len(vocab)+1


def train_teacher(mode, features, sem, draw, fitb, valid):
    set_seed(SEED)
    vis, txt, cat, ncat = features
    if mode == 'textCat':
        vis = torch.zeros_like(vis)
    if mode == 'visual':
        txt, sem, cat = (torch.zeros_like(t) for t in (txt, sem, cat))
    model = ResearchTypeAwareModel(512, 128, ncat).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=1.5e-3, weight_decay=0.02)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=14, eta_min=1e-4)

    def score(ci, cm, ki):
        x = model.encode_items(vis[ci], txt[ci], sem[ci], cat[ci])
        k = model.encode_items(vis[ki], txt[ki], sem[ki], cat[ki])
        return model.score_candidates(x, sem[ci], cm, k, sem[ki])

    curve = []
    for epoch in range(1, 15):
        model.train()
        for data in (draw(), fitb):
            for ci, cm, ki, gold in batches(data):
                opt.zero_grad()
                loss = F.cross_entropy(score(ci, cm, ki), gold)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 2.)
                opt.step()
        sched.step()
        model.eval()
        with torch.no_grad():
            hits = hit(score(*valid[:3]), valid[3])
        acc = float(hits.mean())
        if not curve or acc > max(curve):
            torch.save(model.state_dict(), cache / f'audit_{mode}.pt')
            np.save(cache / f'audit_{mode}.npy', hits)
        curve.append(acc)
        print(mode, epoch, acc)
    return curve


@torch.no_grad()
def summarize(features, sem, ix, vq, expanded):
    clusters = compute_clusters(vq)
    scores = {}
    for mode in ('textCat', 'visual', 'multimodal'):
        vis, txt, cat, ncat = features
        s = sem
        if mode == 'textCat':
            vis = torch.zeros_like(vis)
        if mode == 'visual':
            txt, s, cat = (torch.zeros_like(t) for t in (txt, sem, cat))
        model = ResearchTypeAwareModel(512, 128, ncat).to(device)
        model.load_state_dict(torch.load(cache / f'audit_{mode}.pt', map_location=device, weights_only=True))
        model.eval()
        for name, qs in [(mode, vq), (mode + '_expanded', expanded)]:
            ci, cm, ki, gold = pack(qs, ix)
            x = model.encode_items(vis[ci], txt[ci], s[ci], cat[ci])
            k = model.encode_items(vis[ki], txt[ki], s[ki], cat[ki])
            scores[name] = hit(model.score_candidates(x, s[ci], cm, k, s[ki]), gold)
            print(name, scores[name].sum(), scores[name].mean())
        np.testing.assert_array_equal(scores[mode], np.load(cache / f'audit_{mode}.npy'))
    scores['released'] = np.load(cache / 'audit_released.npy')
    for a,b in [('multimodal','textCat'), ('released','textCat'), ('multimodal','released'),
                ('multimodal_expanded','multimodal'), ('multimodal_expanded','textCat_expanded')]:
        print(a, b, cluster_paired_bootstrap(scores[a], scores[b], clusters))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--summarize', action='store_true', help='use frozen validation checkpoints after both trials')
    args = parser.parse_args()
    set_seed(SEED)
    print(torch.cuda.get_device_name())
    outfits, train_q, train = read_split('train')
    _, valid_q, valid = read_split('valid')
    ids = sorted(train) + sorted(valid - train)
    ix = {k:i for i,k in enumerate(ids)}
    raw = load_json('polyvore_item_metadata.json')
    meta = {k:raw[k] for k in ids}
    del raw
    garments = {k:g for k in ids if (g := parse_polyvore_item_to_garment(k, meta[k])) is not None}
    aq = apparel(train_q, garments, set())
    vq = apparel(valid_q, garments, train)
    assert len(vq) == 178 and all(train.isdisjoint(q['ctx_ids'] + q['cand_ids']) for q in vq)
    print('train IDs, valid IDs, intersection, app train/valid, clusters', len(train), len(valid),
          len(train & valid), len(aq), len(vq), len(compute_clusters(vq)))
    sem = np.array([SEM_TO_IDX.get(meta[k]['semantic_category'], 0) for k in ids])
    features = teacher_features(ids, meta, len(train))
    if args.summarize:
        by_key = {(q['set_id'], tuple(q['cand_ids'])): q['ctx_ids'] for q in valid_q}
        expanded = []
        for q in vq:
            ctx = by_key[q['set_id'], tuple(q['cand_ids'])]
            expanded.append(dict(q, ctx_ids=[k for k in ctx if k not in train]))
        assert all(train.isdisjoint(q['ctx_ids'] + q['cand_ids']) for q in expanded)
        print('constant category candidate sets', sum(
            len({meta[i]['category_id'] for i in q['cand_ids']}) == 1 for q in vq))
        return summarize(features, tensor(sem), ix, vq, expanded)
    draw = tasks(outfits, ix, sem, sorted(train))
    fitb = pack(train_q, ix)
    val = pack(vq, ix)
    assert max(fitb[0].max(), fitb[2].max()) < len(train)
    curves = {}
    for mode in ('textCat', 'visual', 'multimodal'):
        curves[mode] = train_teacher(mode, features, tensor(sem), draw, fitb, val)
        (cache / 'audit_teachers.json').write_text(json.dumps(curves, indent=2))


if __name__ == '__main__':
    main()
