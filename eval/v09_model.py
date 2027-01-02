"""Shared train/validation and one-shot scoring model. Zero is padding."""
from collections import Counter
import json
from pathlib import Path
import re
import unicodedata
import torch
from torch import nn
from v09_source import CACHE, sha

SPEC = json.loads(Path('src/engine/chineseAestheticRoots.json').read_text('utf8'))
PATTERNS = [[(name, re.compile(p)) for name, p in group.items()]
            for group in [*SPEC['attributes'], SPEC['roots']]]
ROLE = ['inner', 'mid', 'outer', 'bottom']
DIM = 32
LIMIT = 40
VOCAB = 2200


def features(role, title):
    text = unicodedata.normalize('NFKC', title).lower()
    tokens = ['@' + role]
    fields = [ROLE.index(role)]
    for group in PATTERNS[:-1]:
        hit = 0
        for j, (name, p) in enumerate(group, 1):
            if p.search(text):
                tokens.append('@' + name)
                hit = j
                break
        fields.append(hit)
    tokens.extend('@' + name for name, p in PATTERNS[-1] if p.search(text))
    han = re.sub(r'[^\u3400-\u9fff]', '', text)
    tokens.extend(han[i:i+2] for i in range(len(han)-1))
    return list(dict.fromkeys(tokens)), fields


class Data:
    def __init__(self, split, vocab=None):
        path = CACHE / (split + '.json')
        audit = json.loads(Path('eval/v09_split_audit.json').read_text())
        assert sha(path) == audit['splits'][split]['sha256']
        catalog, self.questions = json.loads(path.read_text('utf8'))
        self.index = {item: j for j, item in enumerate(catalog, 1)}
        features_by_id = [features(r, t) for _, r, t in catalog.values()]
        if vocab is None:
            assert split == 'train'
            counts = Counter(t for tokens, _ in features_by_id for t in tokens)
            vocab = sorted(counts, key=lambda t: (not t.startswith('@'), -counts[t], t))[:VOCAB]
        self.vocab = vocab
        lookup = {t: j for j, t in enumerate(vocab, 1)}
        ids = [[0]*LIMIT]
        fields = [[0]*5]
        for tokens, attr in features_by_id:
            hits = [lookup[t] for t in tokens if t in lookup][:LIMIT]
            ids.append(hits + [0]*(LIMIT-len(hits)))
            fields.append(attr)
        self.ids = torch.tensor(ids, device='cuda')
        self.length = self.ids.count_nonzero(1).float().clamp_min(1).rsqrt()
        self.fields = torch.tensor(fields, device='cuda')
        self.groups = torch.tensor([[self.index[i] for i in ctx] + [0]*(3-len(ctx)) +
                                    [self.index[i] for i in choices] for ctx, choices, _, _ in self.questions],
                                   device='cuda')
        self.y = torch.tensor([q[2] for q in self.questions], device='cuda')


class Model(nn.Module):
    def __init__(self, d):
        super().__init__()
        self.emb = nn.Embedding(VOCAB+1, d, padding_idx=0)
        nn.init.normal_(self.emb.weight, std=.22)
        self.emb.weight.data[0].zero_()
        self.mask = nn.Parameter(torch.ones(16, d))
        self.bias = nn.Parameter(torch.zeros(4, 25))
        self.hidden = nn.Linear(2*d, d)
        self.out = nn.Linear(d, 1, bias=False)

    def pair(self, a, b, x, y):
        lo, hi = torch.minimum(x, y), torch.maximum(x, y)
        mask = self.mask[lo[..., 0]*4 + hi[..., 0]]
        bias = self.bias[torch.arange(4, device=a.device), lo[..., 1:]*5 + hi[..., 1:]].sum(-1)
        prod = a*b*mask
        h = torch.cat((prod, (a-b).abs()), -1)
        return bias + prod.sum(-1) + self.out(self.hidden(h).relu()).squeeze(-1)

    def forward(self, data, batch, whole=False):
        g = data.groups[batch]
        x = data.fields[g]
        h = (self.emb(data.ids[g]).sum(-2)*data.length[g].unsqueeze(-1)).tanh()
        valid = (g[:, :3] != 0)
        logits = self.pair(h[:, :3, None], h[:, None, 3:], x[:, :3, None], x[:, None, 3:])
        total = (logits*valid.unsqueeze(-1)).sum(1)
        count = valid.sum(1, keepdim=True)
        if whole:
            for i, j in [(0, 1), (1, 2), (0, 2)]:
                total += (valid[:, j]*self.pair(h[:, i], h[:, j], x[:, i], x[:, j]))[:, None]
            return total / (count*(count+1)/2)
        return total / count


@torch.no_grad()
def predict(net, data, whole=False):
    return torch.cat([net(data, b, whole) for b in torch.arange(len(data.y), device='cuda').split(2048)])


def quantize(net):
    qnet = Model(DIM).cuda()
    packed = []
    for name, weight in net.state_dict().items():
        scale = max(1e-10, weight.abs().max().item()/127)
        q = (weight/scale).round().clamp(-127, 127).to(torch.int8)
        qnet.state_dict()[name].copy_(q.float()*scale)
        packed.append((name, scale, q.cpu().numpy().tobytes()))
    return qnet, packed
