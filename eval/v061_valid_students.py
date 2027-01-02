"""Train-only token, PMI and ranking trials. No test data, exports stay in eval/.cache."""
import argparse
import base64
import collections
import itertools
import json
import math
import re
import subprocess
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

from v061_train_int8_distill import (
    BrowserFineGrainedModel, MAX_TOKENS_PER_ITEM, apply_int8_quantization_and_export,
    compute_pair_feats_tensor, encode_browser_garment, extract_raw_fashion_tokens,
)
from v061_valid_audit import (
    SEM_TO_IDX, SEED, ResearchTypeAwareModel, apparel, batches, cache, device, hit, load_json, pack,
    parse_polyvore_item_to_garment, read_split, set_seed, tasks, tensor,
    teacher_features,
)


def browser_trials(outfits, garments, valid):
    rows = [dict(ctx=[garments[i] for i in q['ctx_ids']],
                 cand=[garments[i] for i in q['cand_ids']]) for q in valid]
    (cache / 'audit_valid.json').write_text(json.dumps(rows))
    subprocess.run(['node', '--import', 'tsx', 'eval/v061_valid_browser.ts'], check=True)
    raw = json.loads((cache / 'audit_valid_scores.json').read_text())
    base = np.array([[d['mean'] for d in r] for r in raw])
    gold = tensor([q['gold'] for q in valid])
    cat = {k:v['polyvoreCatId'] for k,v in garments.items()}
    pairs = collections.Counter((cat[a], cat[b]) for o in outfits for a,b in itertools.permutations(o, 2))
    counts = collections.Counter()
    for (a, b), n in pairs.items():
        counts[a] += n
    total = sum(counts.values())

    def pmi(i, j):
        a, b = cat[i], cat[j]
        return math.log((pairs[a,b]+5)/(counts[a]*counts[b]/total+5))

    prior = np.array([[np.mean([pmi(i,j) for i in q['ctx_ids']]) for j in q['cand_ids']] for q in valid])
    variants = {'released': base, 'PMI': prior}
    for w in (0.15, 0.5, 1.):
        variants[f'PMI_{w}'] = base + w*prior
    for beta in (-1., 0.5, 1.):
        variants[f'pool_{beta}'] = np.array([
            [np.average(d['pairs'], weights=np.exp(beta*np.array(d['pairs']))) for d in r] for r in raw])
    for name, scores in variants.items():
        hits = hit(tensor(scores), gold)
        print(name, hits.sum(), hits.mean())
        np.save(cache / f'audit_{name}.npy', hits)


@torch.no_grad()
def teacher_targets(train_ids, meta, pool):
    keys = sorted(train_ids)
    ix = {k:i for i,k in enumerate(keys)}
    vis, txt, cat, ncat = teacher_features(keys, meta, len(keys))
    model = ResearchTypeAwareModel(512, 128, ncat).to(device)
    model.load_state_dict(torch.load(cache / 'audit_multimodal.pt', map_location=device, weights_only=True))
    model.eval().requires_grad_(False)
    i = tensor([ix[k] for k in pool])
    sem = tensor([SEM_TO_IDX[meta[k]['semantic_category']] for k in pool])
    emb = model.encode_items(vis[i], txt[i], sem, cat[i])
    return model, emb, sem


def train(ids, garments, n, draw, train_fitb, valid, teacher):
    tokens = [extract_raw_fashion_tokens(garments[k]['fullText'], garments[k]['polyvoreCatId']) for k in ids]
    df = collections.Counter(t for row in tokens[:n] for t in set(row))
    vocab = sorted([t for t in df if 12 <= df[t] <= int(.65*n)], key=lambda t:(-df[t], t))[:2240]
    released = Path('src/engine/learnedWeights.ts').read_text(encoding='utf8')
    assert vocab[:1280] == re.search(r'FASHION_VOCAB_PACKED = "([^"]+)"', released)[1].split('|')
    idf = np.array([math.log((n+1)/(df[t]+1))+1 for t in vocab], dtype=np.float32)
    packed = re.search(r"WEIGHTS_F32_BASE64 = '([^']+)'", released)[1]
    start, count = json.loads(re.search(r'F32_SLICES = (\{.*?\}) as const', released, re.S)[1])['tokIdf']
    np.testing.assert_array_equal(idf[:1280], np.frombuffer(base64.b64decode(packed), '<f4')[start:start+count])
    lookup = {k:i+1 for i,k in enumerate(vocab)}
    x = tensor(np.array([encode_browser_garment(garments[k]) for k in ids], dtype=np.float32))
    role = x[:, :4].argmax(1)
    arch = x[:, 8:32].argmax(1)
    toks = np.zeros((len(ids), MAX_TOKENS_PER_ITEM), dtype=np.int64)
    for i,row in enumerate(tokens):
        sel = sorted({lookup[t] for t in row if t in lookup}, key=lambda j:(-idf[j-1],j))[:MAX_TOKENS_PER_ITEM]
        toks[i,:len(sel)] = sel
    tok = tensor(toks)
    weights = F.normalize(tensor(np.insert(idf, 0, 0))[tok], p=1, dim=1)

    def score(net, ci, cm, ki, gold):
        return net.score_pairs_batch(
            x[ci], tok[ci], weights[ci], role[ci], arch[ci], cm,
            x[ki], tok[ki], weights[ki], role[ki], arch[ki], compute_pair_feats_tensor(x[ki], x[ci]))[0]

    prefix = 'kd_' if teacher else ''
    for seed in (SEED+53, SEED+54, SEED+55):
        set_seed(seed)
        model = BrowserFineGrainedModel(len(vocab)).to(device)
        opt = torch.optim.AdamW(model.parameters(), lr=.0025, weight_decay=.025)
        sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=24, eta_min=1e-4)
        curve = []
        for ep in range(1, 25):
            model.train()
            if teacher:
                net, target, sem = teacher
                for i in torch.randperm(n, device=device).split(512):
                    opt.zero_grad()
                    embed = model.encode(x[i], tok[i], weights[i])
                    loss = 0.30 * (1 - F.cosine_similarity(model.teacher_align(embed), target[i]).mean())
                    loss.backward()
                    opt.step()
            for data in (draw(), train_fitb):
                for batch in batches(data, 256):
                    opt.zero_grad()
                    logits = score(model, *batch)
                    loss = F.cross_entropy(logits, batch[-1])
                    if teacher:
                        ci, cm, ki, _ = batch
                        soft = net.score_candidates(target[ci], sem[ci], cm, target[ki], sem[ki])
                        temp = 1.5
                        kl = F.kl_div(F.log_softmax(logits/temp, dim=-1),
                                      F.softmax(soft/temp, dim=-1), reduction='batchmean')
                        loss = .5*loss + .5*kl*temp**2
                    loss.backward()
                    torch.nn.utils.clip_grad_norm_(model.parameters(), 2.)
                    opt.step()
            sched.step()
            model.eval()
            with torch.no_grad():
                hits = hit(score(model, *valid), valid[-1])
                if not curve or hits.mean() > max(curve):
                    best_state = {k:v.detach().cpu().clone() for k,v in model.state_dict().items()}
                curve.append(float(hits.mean()))
        model.load_state_dict(best_state)
        out = cache / f'audit_{prefix}{seed}.ts'
        deq, _ = apply_int8_quantization_and_export(model, vocab, idf, out, dict(seed=seed))
        with torch.no_grad():
            hits = hit(score(deq.to(device), *valid), valid[-1])
        np.save(cache / f'audit_{prefix}{seed}.npy', hits)
        print(seed, len(vocab), out.stat().st_size, 'fp32', curve, 'Int8', hits.sum(), hits.mean())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--distill', action='store_true', help='requires v061_valid_audit.py first')
    args = parser.parse_args()
    outfits, train_q, train_ids = read_split('train')
    _, valid_q, valid_ids = read_split('valid')
    meta = load_json('polyvore_item_metadata.json')
    garments = {k:g for k in train_ids | valid_ids if (g := parse_polyvore_item_to_garment(k,meta[k])) is not None}
    train_q = apparel(train_q, garments, set())
    valid_q = apparel(valid_q, garments, train_ids)
    assert len(valid_q) == 178
    outfits = [[k for k in row if k in garments] for row in outfits]
    browser_trials(outfits, garments, valid_q)
    pool = sorted(train_ids.intersection(garments))
    ids = pool + sorted(set(garments)-train_ids)
    ix = {k:i for i,k in enumerate(ids)}
    sem = np.array([SEM_TO_IDX[meta[k]['semantic_category']] for k in ids])
    teacher = teacher_targets(train_ids, meta, pool) if args.distill else None
    train(ids, garments, len(pool), tasks(outfits, ix, sem, pool), pack(train_q, ix), pack(valid_q, ix), teacher)


if __name__ == '__main__':
    main()
