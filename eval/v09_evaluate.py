"""Validate parity first. --blind creates a non-overwriting lock before scoring."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import numpy as np
import torch
from v09_source import CACHE, dump, sha
from v09_model import Data, Model, DIM, predict
from v09_train import WEIGHTS

ARMS = ['A', 'B', 'C', 'raw']
LOCK = CACHE / 'blind.lock'


def metrics(scores, labels, clusters, replicates):
    """Resample positive components together, conditional on the sealed choice sets."""
    unique, ix = np.unique(clusters, return_inverse=True)
    gold = np.arange(4)[None, :] == labels[:, None]
    rng = np.random.default_rng(908)
    hits, bins = [], []
    for name in ARMS:
        fitb, whole = scores[name]
        # Average credit under random tie breaking.
        best = fitb == fitb.max(1, keepdims=True)
        hits.append((gold & best).sum(1)/best.sum(1))
        ranks = np.unique(whole.ravel(), return_inverse=True)[1].reshape(whole.shape)
        bins.append((ranks[gold], ranks[~gold], ranks.max()+1))
    results = []
    for i in range(replicates+1):
        weights = np.ones(len(unique)) if i == 0 else np.bincount(
            rng.integers(len(unique), size=len(unique)), minlength=len(unique))
        w = weights[ix]
        negative = w.repeat(3)
        record = []
        for hit, (pos, neg, size) in zip(hits, bins):
            counts = np.bincount(neg, weights=negative, minlength=size)
            mid = np.cumsum(counts) - counts*.5
            auc = np.dot(mid[pos], w)/(3*w.sum()**2)
            record.append([np.dot(hit, w)/w.sum(), auc])
        results.append(record + [np.subtract(record[2], record[1]), np.subtract(record[1], record[0])])
    a = np.asarray(results)
    estimates = np.stack([a[0], *np.percentile(a[1:], [2.5, 97.5], axis=0)], -1)
    return {'questions': len(ix), 'components': len(unique), 'replicates': replicates,
            'estimates': {k: dict(zip(['hit1', 'auc'], v.round(6).tolist()))
                          for k, v in zip(ARMS + ['C-B', 'B-A'], estimates)}}


def run(blind):
    split = 'test' if blind else 'valid'
    log = json.loads((CACHE / 'train_log.json').read_text())
    assert sha(WEIGHTS) == log['weightSHA'] and sha(CACHE / 'student.pt') == log['referenceSHA']
    files = [WEIGHTS, Path('src/engine/chineseAesthetic.ts'), Path('src/engine/chineseAestheticRoots.json'),
             *map(Path, ['eval/v09_arms.ts', 'eval/v09_score.ts', 'eval/v09_model.py', 'eval/v09_evaluate.py',
                         'eval/v09_split_audit.json'])]
    fingerprint = {str(path): sha(path) for path in files}
    if blind:
        assert json.loads((CACHE / 'valid-result.json').read_text())['fingerprint'] == fingerprint
        with LOCK.open('x') as f:
            f.write('running')
    state, vocab = torch.load(CACHE / 'student.pt', weights_only=True)
    model = Model(DIM).cuda()
    model.load_state_dict(state)
    data = Data(split, vocab)
    reference = np.array([predict(model, data, whole).cpu().numpy() for whole in [False, True]])
    subprocess.run(['node', '--import', 'tsx', 'eval/v09_score.ts', split], check=True,
                   env={**os.environ, 'V09_CACHE': str(CACHE)})
    rows = json.loads((CACHE / (split+'-ts.json')).read_text())
    if blind:
        LOCK.write_text('scored')
    scores = {k: np.array([[[p[k] for p in option] for option in row] for row in rows]).transpose(2, 0, 1)
              for k in ARMS}
    diff = np.abs(scores['raw'] - reference)
    assert diff.max() < 1e-4, diff.max()
    report = metrics(scores, data.y.cpu().numpy(), [q[3] for q in data.questions], 2000 if blind else 100)
    report.update(maxAbsDiff=diff.max().item(), logits=diff.size, fingerprint=fingerprint)
    dump(CACHE / (split+'-result.json'), report)
    print(report)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--blind', action='store_true')
    run(parser.parse_args().blind)
