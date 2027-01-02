"""
MaxWear v0.6.0 Stage B3 & B4 · 本机 RTX 4060 权威兼容模型训练、蒸馏与 6 级模型阶梯盲测脚本

严格实验纪律：
1. train / valid / test 严格分离：
   - 所有模型参数、TF-IDF/SVD 词表、共现统计仅在 train 上拟合；
   - 早停、超参、融合权重仅在 valid 上选择；
   - test 严格锁定，单次最终盲测；
   - 主评测基准 Apparel-Core Strict Disjoint 额外剔除 ECCV'18 原集 84 个跨切分重叠商品，
     确保 train ∩ test = ∅ 严格零泄漏。
2. 6 级模型阶梯统一候选顺序、统一精确平分期望 (tie-averaged Hit@1) 与固定种子破平：
   (1) Random Baseline
   (2) Category Co-occurrence Baseline (train-only log-odds)
   (3) Legacy MaxWear v0.5 Heuristic (real deterministic 12D attributes, zero simulation)
   (4) Research Type-Aware Model (RTX 4060 GPU, real 512D ResNet-34 + real SVD text + category)
   (5) Research Learned + Physics Guardrail (valid-tuned fusion)
   (6) Browser Deployable Model (RTX 4060 trained + Teacher-distilled, 62D cross-lingual + 16D pair, < 60 KB)
3. 按套装/共享商品簇分组的配对 Bootstrap 重采样 (1,000 次) 计算 95% CI。
4. 导出紧凑 Float32 Base64 权重至 src/engine/learnedWeights.ts，并导出锁定 test 集供 TypeScript 端侧代码独立复测核验。
"""
import base64
import collections
import json
import math
import os
import random
import struct
import time
from typing import Dict, List, Optional, Sequence, Tuple

import lmdb
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer

from v06_features import (
    BROWSER_FEAT_DIM,
    NUM_ARCHETYPES,
    PAIR_FEAT_DIM,
    compute_pair_features,
    encode_browser_garment,
    encode_legacy_12d,
    parse_polyvore_item_to_garment,
)

BASE = os.path.join("eval", ".cache", "polyvore_disjoint")
APPAREL_CATS = {"tops", "bottoms", "outerwear"}
SEM_CATS = [
    "tops",
    "bottoms",
    "outerwear",
    "all-body",
    "shoes",
    "bags",
    "accessories",
    "jewellery",
    "sunglasses",
    "hats",
    "scarves",
]
SEM_TO_IDX = {c: i for i, c in enumerate(SEM_CATS)}
NUM_SEM = len(SEM_CATS)

SEED = 20260601


def set_seed(seed: int = SEED):
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def load_json(name: str):
    with open(os.path.join(BASE, name), "r", encoding="utf-8") as f:
        return json.load(f)


def exact_fitb_metrics(scores: Sequence[float], gold: int, rng_tie: random.Random) -> Tuple[float, float, float, float]:
    """Return (tie_avg_hit1, seeded_hit1, mrr, ndcg5)."""
    g_score = float(scores[gold])
    eps = 1e-12
    ahead = sum(1 for s in scores if float(s) > g_score + eps)
    ties = sum(1 for s in scores if abs(float(s) - g_score) <= eps)
    # Tie-averaged exact expectation (identical to src/engine/types.ts hit1)
    hit1_avg = (1.0 / ties) if ahead == 0 else 0.0
    # Seeded deterministic tie-break
    max_s = max(float(s) for s in scores)
    top_indices = [i for i, s in enumerate(scores) if abs(float(s) - max_s) <= eps]
    chosen = top_indices[0] if len(top_indices) == 1 else rng_tie.choice(top_indices)
    hit1_seeded = 1.0 if chosen == gold else 0.0
    positions = [ahead + k + 1 for k in range(ties)]
    mrr = sum(1.0 / r for r in positions) / ties
    ndcg = sum(1.0 / math.log2(r + 1) for r in positions) / ties
    return hit1_avg, hit1_seeded, mrr, ndcg


def compute_clusters(questions: List[dict]) -> List[List[int]]:
    """
    Build clusters for Cluster-Grouped Paired Bootstrap by union-find over shared
    positive-outfit items (context ∪ {gold}) and set_id.
    This properly accounts for correlation whenever two questions share an outfit
    or any positive garment without collapsing the entire test set via random negatives.
    """
    n = len(questions)
    parent = list(range(n))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    item_owner: Dict[str, int] = {}
    set_owner: Dict[str, int] = {}
    for idx, q in enumerate(questions):
        sid = q["set_id"]
        if sid in set_owner:
            union(idx, set_owner[sid])
        else:
            set_owner[sid] = idx
        pos_items = list(q["ctx_ids"]) + [q["cand_ids"][q["gold"]]]
        for iid in pos_items:
            if iid in item_owner:
                union(idx, item_owner[iid])
            else:
                item_owner[iid] = idx

    groups: Dict[int, List[int]] = collections.defaultdict(list)
    for idx in range(n):
        groups[find(idx)].append(idx)
    return list(groups.values())


def cluster_paired_bootstrap(
    scores_a: np.ndarray,
    scores_b: np.ndarray,
    clusters: List[List[int]],
    n_boot: int = 1000,
    seed: int = 7719,
) -> dict:
    """Cluster-grouped paired bootstrap for mean(A) - mean(B) and 95% percentile CI."""
    rng = np.random.default_rng(seed)
    c_sums_a = np.array([scores_a[idxs].sum() for idxs in clusters], dtype=np.float64)
    c_sums_b = np.array([scores_b[idxs].sum() for idxs in clusters], dtype=np.float64)
    c_lens = np.array([len(idxs) for idxs in clusters], dtype=np.float64)
    m = len(clusters)

    point_a = float(scores_a.mean())
    point_b = float(scores_b.mean())
    point_diff = point_a - point_b

    boot_diffs = np.empty(n_boot, dtype=np.float64)
    boot_a = np.empty(n_boot, dtype=np.float64)
    for b in range(n_boot):
        draw = rng.integers(0, m, size=m)
        denom = c_lens[draw].sum()
        ma = c_sums_a[draw].sum() / denom
        mb = c_sums_b[draw].sum() / denom
        boot_a[b] = ma
        boot_diffs[b] = ma - mb

    boot_diffs.sort()
    boot_a.sort()
    lo_d, hi_d = float(boot_diffs[int(0.025 * n_boot)]), float(boot_diffs[int(0.975 * n_boot) - 1])
    lo_a, hi_a = float(boot_a[int(0.025 * n_boot)]), float(boot_a[int(0.975 * n_boot) - 1])
    return {
        "pointA": round(point_a, 4),
        "ci95A": [round(lo_a, 4), round(hi_a, 4)],
        "pointB": round(point_b, 4),
        "pointDiff": round(point_diff, 4),
        "ci95Diff": [round(lo_d, 4), round(hi_d, 4)],
        "strictlyPositive": bool(lo_d > 0.0),
        "nClusters": m,
        "maxClusterSize": int(c_lens.max()),
        "nBoot": n_boot,
    }


# ---------------------------------------------------------------------------
# Exact Python mirror of Legacy MaxWear v0.5 physical & compatibility scorer
# (verified against src/engine/evaluator.ts in v06_verify_browser_scorer.ts)
# ---------------------------------------------------------------------------
GBT_CAP = {
    "chest": ((905, 940), (965, 1025), (1045, 1145)),
    "armhole": ((385, 412), (425, 465), (472, 525)),
    "sleeve": ((275, 302), (315, 355), (362, 415)),
    "waist": ((680, 718), (730, 782), (792, 865)),
    "hip": ((920, 958), (970, 1022), (1032, 1115)),
}
GBT_BASE = {
    "chest": (870, 900),
    "armhole": (360, 385),
    "sleeve": (255, 275),
    "waist": (660, 695),
    "hip": (900, 935),
}
LAYER_BULK = {
    "chest": (18, 44, 85),
    "armhole": (10, 24, 46),
    "sleeve": (10, 26, 48),
    "waist": (10, 20, 38),
    "hip": (10, 20, 38),
}
FIT_EXTRA = (0, 14, 36)
ZONES = ("chest", "armhole", "sleeve", "waist", "hip")


def _fit_layers_inferred(layers: List[Tuple[int, int, int, int]]) -> float:
    """Exact mirror of checkLayers() in src/engine/layerFit.ts with source='inferred'."""
    factor = 1.0
    for i in range(1, len(layers)):
        sh_fit, sh_thk, sh_slv, _ = layers[i]
        inner = layers[:i]
        worst_risk = 0.0
        for z in ZONES:
            if z == "sleeve" and not sh_slv:
                continue
            cap_lo, cap_hi = GBT_CAP[z][sh_fit]
            ded = 12 if sh_thk == 2 else (4 if sh_thk == 1 else 0)
            c_lo, c_hi = max(0, cap_lo - ded), max(0, cap_hi - ded)
            b_lo, b_hi = GBT_BASE[z]
            add_lo, add_hi = 0, 0
            for inf, inth, inslv, is_base in inner:
                if z == "sleeve" and not inslv:
                    continue
                if z == "armhole" and not inslv:
                    continue
                light_base = is_base and (inth == 0 or (inth == 1 and inf != 2))
                ef, eth = (0, 0) if light_base else (inf, inth)
                bulk = LAYER_BULK[z][eth] + FIT_EXTRA[ef]
                add_lo += int(round(bulk * 0.78))
                add_hi += int(round(bulk * 1.1))
            d_lo, d_hi = b_lo + add_lo, b_hi + add_hi
            if c_lo >= d_hi:
                risk = 0.0
            elif c_hi < d_lo:
                risk = 0.85
            else:
                span = (c_hi - c_lo) + (d_hi - d_lo)
                r = (d_hi - c_lo) / span if span > 0 else 0.5
                risk = min(0.80, max(0.15, r))
            if risk > worst_risk:
                worst_risk = risk
        factor = min(factor, math.exp(-1.3 * worst_risk))
    return factor


def legacy_physical_score_12d(ctx_12d: List[List[float]], cand_12d: List[float]) -> float:
    """Exact mirror of physicalScore() in src/engine/evaluator.ts."""
    if not ctx_12d:
        return 0.5
    season = sum(v[11] for v in ctx_12d) / len(ctx_12d)
    ensemble = sorted(ctx_12d + [cand_12d], key=lambda v: v[0])
    layers = [(int(v[6]), int(v[8]), int(v[10]), 1 if int(v[0]) == 0 else 0) for v in ensemble if int(v[0]) != 3]
    factor = _fit_layers_inferred(layers)
    insulation = 0.835 * sum(v[9] for v in ensemble) + 0.161
    deviation = abs(insulation - (0.42 + season * 1.04))
    return factor * (0.6 * (1.0 - abs(cand_12d[11] - season)) + 0.4 * math.exp(-2.0 * deviation))


def legacy_violation_check_12d(ctx_12d: List[List[float]], cand_12d: List[float]) -> bool:
    """Exact mirror of inspect() physical conflict check in eval/run_eval.ts."""
    season_conflict = any(
        abs(a[11] - cand_12d[11]) == 1.0 and max(cand_12d[9], a[9]) >= 0.5 and min(cand_12d[9], a[9]) <= 0.2
        for a in ctx_12d
    )
    if season_conflict:
        return True
    layers = [a for a in ctx_12d + [cand_12d] if int(a[0]) != 3]
    for shell in layers:
        inside = [a for a in layers if int(a[0]) < int(shell[0])]
        if not inside or (shell is not cand_12d and cand_12d not in inside):
            continue
        sh_fit, sh_thk, sh_slv = int(shell[6]), int(shell[8]), int(shell[10])
        for z in ("chest", "armhole", "sleeve"):
            if z == "sleeve" and not sh_slv:
                continue
            cap_lo, cap_hi = GBT_CAP[z][sh_fit]
            ded = 12 if sh_thk == 2 else (4 if sh_thk == 1 else 0)
            c_hi = max(0, cap_hi - ded)
            b_lo = GBT_BASE[z][0]
            add_lo = 0
            for a in inside:
                if z == "sleeve" and not int(a[10]):
                    continue
                bulk = LAYER_BULK[z][int(a[8])] + FIT_EXTRA[int(a[6])]
                add_lo += int(round(bulk * 0.78))
            if c_hi < b_lo + add_lo:
                return True
    return False


# ---------------------------------------------------------------------------
# PyTorch Models (RTX 4060 GPU)
# ---------------------------------------------------------------------------
class ResearchTypeAwareModel(nn.Module):
    """
    Model 4: Research Type-Aware Pairwise + Set-Attention Compatibility Network.
    Inspired by Vasileva et al. (ECCV 2018) Type-Aware Embeddings and
    Sarkar et al. (CVPR 2022W) OutfitTransformer.
    Inputs: real 512d ResNet-34 visual + real 128d SVD text + real semantic/fine category.
    """

    def __init__(self, vis_dim: int, txt_dim: int, num_fine_cats: int, emb_dim: int = 128):
        super().__init__()
        self.vis_proj = nn.Sequential(
            nn.Linear(vis_dim, 256),
            nn.LayerNorm(256),
            nn.GELU(),
            nn.Dropout(0.25),
            nn.Linear(256, emb_dim),
        )
        self.txt_proj = nn.Sequential(
            nn.Linear(txt_dim, 128),
            nn.LayerNorm(128),
            nn.GELU(),
            nn.Dropout(0.25),
            nn.Linear(128, emb_dim),
        )
        self.sem_emb = nn.Embedding(NUM_SEM, 24)
        self.cat_emb = nn.Embedding(num_fine_cats, 32)
        self.fuse = nn.Sequential(
            nn.Linear(emb_dim * 2 + 24 + 32, emb_dim * 2),
            nn.LayerNorm(emb_dim * 2),
            nn.GELU(),
            nn.Dropout(0.20),
            nn.Linear(emb_dim * 2, emb_dim),
            nn.LayerNorm(emb_dim),
        )
        # Type-aware subspace masks per symmetric semantic-category pair
        self.num_pairs = (NUM_SEM * (NUM_SEM + 1)) // 2
        self.type_masks = nn.Embedding(self.num_pairs, emb_dim)
        nn.init.ones_(self.type_masks.weight)

        # Pairwise compatibility residual MLP + attention weight head
        self.pair_mlp = nn.Sequential(
            nn.Linear(emb_dim * 2 + 48, 128),
            nn.LayerNorm(128),
            nn.GELU(),
            nn.Dropout(0.15),
            nn.Linear(128, 1),
        )
        self.attn_head = nn.Linear(emb_dim * 2, 1)
        self.scale = nn.Parameter(torch.tensor(4.0))

    @staticmethod
    def pair_idx(t1: torch.Tensor, t2: torch.Tensor) -> torch.Tensor:
        lo = torch.minimum(t1, t2)
        hi = torch.maximum(t1, t2)
        return lo * NUM_SEM - (lo * (lo - 1)) // 2 + (hi - lo)

    def encode_items(self, vis: torch.Tensor, txt: torch.Tensor, sem: torch.Tensor, cat: torch.Tensor) -> torch.Tensor:
        hv = self.vis_proj(vis)
        ht = self.txt_proj(txt)
        hs = self.sem_emb(sem)
        hc = self.cat_emb(cat)
        e = self.fuse(torch.cat([hv, ht, hs, hc], dim=-1))
        return F.normalize(e, p=2, dim=-1)

    def score_candidates(
        self,
        ctx_e: torch.Tensor,
        ctx_sem: torch.Tensor,
        ctx_mask: torch.Tensor,
        cand_e: torch.Tensor,
        cand_sem: torch.Tensor,
    ) -> torch.Tensor:
        """
        ctx_e: [B, L, D], ctx_sem: [B, L], ctx_mask: [B, L] (1=valid, 0=pad)
        cand_e: [B, C, D], cand_sem: [B, C]
        returns logits: [B, C]
        """
        B, L, D = ctx_e.shape
        C = cand_e.shape[1]
        # Expand to [B, C, L, D]
        ce = cand_e.unsqueeze(2).expand(B, C, L, D)
        xe = ctx_e.unsqueeze(1).expand(B, C, L, D)
        cs = cand_sem.unsqueeze(2).expand(B, C, L)
        xs = ctx_sem.unsqueeze(1).expand(B, C, L)

        pidx = self.pair_idx(cs, xs)
        masks = F.softplus(self.type_masks(pidx))  # positive subspace weights
        # Type-aware cosine/dot similarity
        type_sim = ((ce * masks) * (xe * masks)).sum(dim=-1) / math.sqrt(D)

        # Pairwise residual MLP
        prod = ce * xe
        diff = torch.abs(ce - xe)
        se_c = self.sem_emb(cs)
        se_x = self.sem_emb(xs)
        pair_in = torch.cat([prod, diff, se_c + se_x, torch.abs(se_c - se_x)], dim=-1)
        mlp_sim = self.pair_mlp(pair_in).squeeze(-1)

        pair_score = self.scale * type_sim + mlp_sim  # [B, C, L]

        # Set-attention pooling over valid context items
        attn_logits = self.attn_head(torch.cat([prod, diff], dim=-1)).squeeze(-1)  # [B, C, L]
        valid = ctx_mask.unsqueeze(1).expand(B, C, L)
        attn_logits = attn_logits.masked_fill(valid < 0.5, -1e9)
        attn_w = F.softmax(attn_logits, dim=-1) * valid
        attn_w = attn_w / attn_w.sum(dim=-1, keepdim=True).clamp_min(1e-6)

        return (pair_score * attn_w).sum(dim=-1)


class BrowserDeployableModel(nn.Module):
    """
    Model 6: Compact Cross-Lingual End-Side Compatibility Scorer (< 60 KB, < 0.1 ms).
    ONLY uses the 62-dim cross-lingual garment vector + 16-dim pairwise geometric/physical vector
    that MaxWear's offline browser UI extracts from Chinese/English titles & OKLCH colors.
    Zero visual embeddings, zero English vocabulary, zero item IDs!
    """

    def __init__(self, feat_dim: int = BROWSER_FEAT_DIM, pair_dim: int = PAIR_FEAT_DIM, emb_dim: int = 32):
        super().__init__()
        self.enc1 = nn.Linear(feat_dim, 64)
        self.ln1 = nn.LayerNorm(64)
        self.enc2 = nn.Linear(64, emb_dim)
        self.ln2 = nn.LayerNorm(emb_dim)
        self.drop = nn.Dropout(0.15)

        # 10 symmetric role pairs for 4 roles (inner/mid/outer/bottom)
        self.role_masks = nn.Parameter(torch.ones(10, emb_dim))
        # Symmetric 24x24 archetype pair compatibility bias
        self.arch_bias_raw = nn.Parameter(torch.zeros(NUM_ARCHETYPES, NUM_ARCHETYPES))

        # Pairwise residual MLP: [e_i*e_j (32), |e_i-e_j| (32), pair_feats (16)] = 80 -> 32 -> 1
        self.pair1 = nn.Linear(emb_dim * 2 + pair_dim, 32)
        self.pair2 = nn.Linear(32, 1)

    @staticmethod
    def role_pair_idx(r1: torch.Tensor, r2: torch.Tensor) -> torch.Tensor:
        lo = torch.minimum(r1, r2)
        hi = torch.maximum(r1, r2)
        return lo * 4 - (lo * (lo - 1)) // 2 + (hi - lo)

    def encode(self, x: torch.Tensor) -> torch.Tensor:
        h = F.gelu(self.ln1(self.enc1(x)))
        h = self.drop(h)
        e = self.ln2(self.enc2(h))
        return F.normalize(e, p=2, dim=-1)

    def score_pairs_batch(
        self,
        ctx_x: torch.Tensor,
        ctx_role: torch.Tensor,
        ctx_arch: torch.Tensor,
        ctx_mask: torch.Tensor,
        cand_x: torch.Tensor,
        cand_role: torch.Tensor,
        cand_arch: torch.Tensor,
        pair_f: torch.Tensor,
    ) -> torch.Tensor:
        """
        ctx_x: [B, L, 62], cand_x: [B, C, 62], pair_f: [B, C, L, 16]
        returns logits: [B, C]
        """
        B, L, _ = ctx_x.shape
        C = cand_x.shape[1]
        ce = self.encode(cand_x).unsqueeze(2).expand(B, C, L, -1)
        xe = self.encode(ctx_x).unsqueeze(1).expand(B, C, L, -1)
        D = ce.shape[-1]

        cr = cand_role.unsqueeze(2).expand(B, C, L)
        xr = ctx_role.unsqueeze(1).expand(B, C, L)
        ridx = self.role_pair_idx(cr, xr)
        rmask = F.softplus(self.role_masks[ridx])
        type_sim = ((ce * rmask) * (xe * rmask)).sum(dim=-1) / math.sqrt(D)

        sym_arch = 0.5 * (self.arch_bias_raw + self.arch_bias_raw.t())
        ca = cand_arch.unsqueeze(2).expand(B, C, L)
        xa = ctx_arch.unsqueeze(1).expand(B, C, L)
        abias = sym_arch[ca, xa]

        pin = torch.cat([ce * xe, torch.abs(ce - xe), pair_f], dim=-1)
        mlp = self.pair2(F.gelu(self.pair1(pin))).squeeze(-1)

        ps = type_sim + abias + mlp
        valid = ctx_mask.unsqueeze(1).expand(B, C, L)
        return (ps * valid).sum(dim=-1) / valid.sum(dim=-1).clamp_min(1.0)


def export_browser_weights_ts(model: BrowserDeployableModel, out_path: str, meta_info: dict) -> dict:
    """Export trained BrowserDeployableModel to compact Float32 Base64 TypeScript module (< 60 KB)."""
    model.eval()
    sd = {k: v.detach().cpu().float().numpy() for k, v in model.state_dict().items()}
    # Symmetrize arch_bias and pre-apply softplus to role_masks so TS inference is minimal!
    role_masks_pos = np.log1p(np.exp(np.clip(sd["role_masks"], -20, 20))).astype(np.float32)
    sym_arch = (0.5 * (sd["arch_bias_raw"] + sd["arch_bias_raw"].T)).astype(np.float32)

    tensors = [
        ("enc1W", sd["enc1.weight"].astype(np.float32)),       # (64, 62)
        ("enc1B", sd["enc1.bias"].astype(np.float32)),         # (64,)
        ("ln1W", sd["ln1.weight"].astype(np.float32)),         # (64,)
        ("ln1B", sd["ln1.bias"].astype(np.float32)),           # (64,)
        ("enc2W", sd["enc2.weight"].astype(np.float32)),       # (32, 64)
        ("enc2B", sd["enc2.bias"].astype(np.float32)),         # (32,)
        ("ln2W", sd["ln2.weight"].astype(np.float32)),         # (32,)
        ("ln2B", sd["ln2.bias"].astype(np.float32)),           # (32,)
        ("roleMasks", role_masks_pos),                         # (10, 32)
        ("archBias", sym_arch),                                # (24, 24)
        ("pair1W", sd["pair1.weight"].astype(np.float32)),     # (32, 80)
        ("pair1B", sd["pair1.bias"].astype(np.float32)),       # (32,)
        ("pair2W", sd["pair2.weight"].astype(np.float32)),     # (1, 32)
        ("pair2B", sd["pair2.bias"].astype(np.float32)),       # (1,)
    ]

    flat_parts = []
    offsets = {}
    cursor = 0
    for name, arr in tensors:
        flat = arr.reshape(-1)
        offsets[name] = [cursor, int(flat.size)]
        flat_parts.append(flat)
        cursor += int(flat.size)

    all_f32 = np.concatenate(flat_parts).astype("<f4")
    raw_bytes = all_f32.tobytes()
    b64 = base64.b64encode(raw_bytes).decode("ascii")

    ts_lines = [
        "/**",
        " * MaxWear v0.6.0 · Compact Cross-Lingual Learned Compatibility Weights (Auto-generated)",
        f" * Model: Type-Aware Pairwise Bilinear + Residual MLP ({cursor} Float32 params, {len(raw_bytes)} raw bytes)",
        f" * Trained strictly on ECCV 2018 Polyvore Outfits Disjoint train split with valid early-stopping.",
        " * Zero item IDs, zero English vocab, zero ResNet/CLIP visual vectors — 100% offline cross-lingual.",
        " */",
        "export const LEARNED_WEIGHTS_META = " + json.dumps(
            {
                "version": "v0.6.0",
                "paramCount": cursor,
                "rawFloat32Bytes": len(raw_bytes),
                "featDim": BROWSER_FEAT_DIM,
                "pairDim": PAIR_FEAT_DIM,
                "embDim": 32,
                "numArchetypes": NUM_ARCHETYPES,
                **meta_info,
            },
            ensure_ascii=False,
            indent=2,
        ) + " as const",
        "",
        "export const WEIGHT_SLICES = " + json.dumps(offsets, indent=2) + " as const",
        "",
        f"export const WEIGHTS_F32_BASE64 = '{b64}'",
        "",
    ]
    ts_content = "\n".join(ts_lines)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(ts_content)
    return {
        "path": out_path,
        "paramCount": cursor,
        "rawFloat32Bytes": len(raw_bytes),
        "tsFileBytes": len(ts_content.encode("utf-8")),
    }


def main():
    t0 = time.time()
    set_seed(SEED)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"Running Stage B3/B4 on device={device} ({torch.cuda.get_device_name(0) if device.type == 'cuda' else 'CPU'})")

    # 1. Load metadata & splits
    meta = load_json("polyvore_item_metadata.json")
    splits_outfits = {}
    splits_fitb = {}
    splits_id_maps = {}
    splits_items = {}
    for sp in ("train", "valid", "test"):
        outfits = load_json(f"disjoint_{sp}.json")
        fitb = load_json(f"disjoint_fill_in_blank_{sp}.json")
        id_map = {}
        items = set()
        for o in outfits:
            sid = str(o["set_id"])
            for it in o["items"]:
                iid = str(it["item_id"])
                id_map[f"{sid}_{it['index']}"] = iid
                items.add(iid)
        splits_outfits[sp] = outfits
        splits_fitb[sp] = fitb
        splits_id_maps[sp] = id_map
        splits_items[sp] = items

    train_items_set = splits_items["train"]
    all_items = sorted(splits_items["train"] | splits_items["valid"] | splits_items["test"])
    item_to_idx = {iid: i for i, iid in enumerate(all_items)}
    N_ITEMS = len(all_items)
    print(f"Total unique items across disjoint train/valid/test: {N_ITEMS}")

    # 2. Load real ResNet-34 512d visual features from LMDB
    print("Loading real 512-dim ResNet-34 features from LMDB...")
    vis_mat = np.zeros((N_ITEMS, 512), dtype=np.float32)
    env = lmdb.open(os.path.join(BASE, "resnet34"), readonly=True, lock=False, readahead=False, meminit=False)
    missing_vis = 0
    with env.begin() as txn:
        for i, iid in enumerate(all_items):
            buf = txn.get(iid.encode("utf-8"))
            if buf is None:
                missing_vis += 1
                continue
            vec = np.frombuffer(buf, dtype=np.float32)
            norm = np.linalg.norm(vec)
            vis_mat[i] = vec / norm if norm > 1e-8 else vec
    env.close()
    assert missing_vis == 0, f"Unexpected missing visual vectors: {missing_vis}"
    print(f"Loaded ResNet-34 features: shape={vis_mat.shape}, missing={missing_vis}")

    # 3. Build real text SVD (128d) + fine category IDs strictly on TRAIN
    print("Fitting TF-IDF + TruncatedSVD(128) strictly on TRAIN real item texts...")

    def item_text(iid: str) -> str:
        m = meta[iid]
        cats = m.get("catgeories") or ""
        cats_s = " ".join(cats) if isinstance(cats, list) else str(cats)
        return f"{m.get('title','')} {m.get('url_name','')} {cats_s} {m.get('description','')}".strip()

    train_sorted = sorted(train_items_set)
    tfidf = TfidfVectorizer(max_features=12000, ngram_range=(1, 2), min_df=3, sublinear_tf=True)
    X_train_tf = tfidf.fit_transform([item_text(iid) for iid in train_sorted])
    svd = TruncatedSVD(n_components=128, random_state=SEED)
    svd.fit(X_train_tf)
    X_all_tf = tfidf.transform([item_text(iid) for iid in all_items])
    txt_mat = svd.transform(X_all_tf).astype(np.float32)
    # L2 normalize rows
    norms = np.linalg.norm(txt_mat, axis=1, keepdims=True)
    txt_mat = np.divide(txt_mat, np.maximum(norms, 1e-8))
    print(f"Text SVD features ready: shape={txt_mat.shape}")

    # Category mappings (train-only vocab for fine category_id)
    sem_arr = np.zeros(N_ITEMS, dtype=np.int64)
    train_cat_ids = sorted({str(meta[iid].get("category_id") or "") for iid in train_sorted})
    cat_vocab = {c: i + 1 for i, c in enumerate(train_cat_ids)}  # 0 = UNK
    cat_arr = np.zeros(N_ITEMS, dtype=np.int64)
    for i, iid in enumerate(all_items):
        m = meta[iid]
        sem_arr[i] = SEM_TO_IDX.get(m.get("semantic_category", ""), 0)
        cat_arr[i] = cat_vocab.get(str(m.get("category_id") or ""), 0)

    # 4. Build parsed apparel garments & exact 62D browser features + 12D legacy features (ZERO simulation!)
    print("Extracting deterministic cross-lingual 62D browser features + 12D legacy features for apparel items...")
    apparel_garments: Dict[str, dict] = {}
    browser_feat_mat = np.zeros((N_ITEMS, BROWSER_FEAT_DIM), dtype=np.float32)
    browser_role_arr = np.zeros(N_ITEMS, dtype=np.int64)
    browser_arch_arr = np.zeros(N_ITEMS, dtype=np.int64)
    legacy_12d_map: Dict[str, List[float]] = {}
    known_color_count = 0
    for i, iid in enumerate(all_items):
        g = parse_polyvore_item_to_garment(iid, meta[iid])
        if g is not None:
            apparel_garments[iid] = g
            if g["hasKnownColor"]:
                known_color_count += 1
            bv = encode_browser_garment(g)
            browser_feat_mat[i] = bv
            browser_role_arr[i] = int(np.argmax(bv[0:4]))
            browser_arch_arr[i] = int(np.argmax(bv[8:32]))
            legacy_12d_map[iid] = encode_legacy_12d(g)

    print(
        f"Apparel items parsed: {len(apparel_garments)}/{N_ITEMS} "
        f"(explicit color detected in metadata: {known_color_count}/{len(apparel_garments)} = "
        f"{100.0*known_color_count/max(1,len(apparel_garments)):.1f}%; rest kept neutral #C8C3B9 with hasKnownColor=0)"
    )

    # 5. Parse official FITB questions with unified deterministic candidate order
    def parse_fitb_split(sp: str, strict_zero_overlap: bool = False):
        id_map = splits_id_maps[sp]
        full_qs = []
        apparel_qs = []
        excluded_overlap = 0
        rng_order = random.Random(SEED + (101 if sp == "train" else 202 if sp == "valid" else 303))
        for q_raw in splits_fitb[sp]:
            q_keys = q_raw["question"]
            a_keys = q_raw["answers"]
            set_id = q_keys[0].split("_")[0]
            q_ids = [id_map[k] for k in q_keys]
            a_ids = [id_map[k] for k in a_keys]
            gold_matches = [i for i, k in enumerate(a_keys) if k.split("_")[0] == set_id]
            assert len(gold_matches) == 1
            gold_raw = gold_matches[0]

            # Unified deterministic permutation of the 4 candidates
            perm = [0, 1, 2, 3]
            rng_order.shuffle(perm)
            cand_ids = [a_ids[p] for p in perm]
            gold = perm.index(gold_raw)

            q_obj = {
                "set_id": set_id,
                "ctx_ids": q_ids,
                "cand_ids": cand_ids,
                "gold": gold,
                "target_sem": meta[cand_ids[gold]]["semantic_category"],
            }
            full_qs.append(q_obj)

            # Apparel-core filter: target & all 4 candidates in {tops, bottoms, outerwear} AND >=1 apparel ctx
            if all(cid in apparel_garments for cid in cand_ids):
                app_ctx = [iid for iid in q_ids if iid in apparel_garments]
                if len(app_ctx) >= 1:
                    if strict_zero_overlap and sp != "train":
                        if any(iid in train_items_set for iid in (app_ctx + cand_ids)):
                            excluded_overlap += 1
                            continue
                    apparel_qs.append(
                        {
                            "set_id": set_id,
                            "ctx_ids": app_ctx,
                            # Keep the exact apparel cohort. Never reintroduce a train
                            # accessory via the research model's extended context.
                            "full_ctx_ids": [i for i in q_ids if i not in train_items_set]
                            if strict_zero_overlap and sp != "train" else q_ids,
                            "cand_ids": cand_ids,
                            "gold": gold,
                            "target_sem": meta[cand_ids[gold]]["semantic_category"],
                        }
                    )
        return full_qs, apparel_qs, excluded_overlap

    full_train_fitb, app_train_fitb, _ = parse_fitb_split("train", strict_zero_overlap=False)
    full_valid_fitb, app_valid_fitb, valid_excl = parse_fitb_split("valid", strict_zero_overlap=True)
    full_test_fitb, app_test_fitb, test_excl = parse_fitb_split("test", strict_zero_overlap=True)

    print(f"Full Official FITB: train={len(full_train_fitb)}, valid={len(full_valid_fitb)}, test={len(full_test_fitb)}")
    print(
        f"Apparel-Core Strict Zero-Overlap FITB: train={len(app_train_fitb)}, "
        f"valid={len(app_valid_fitb)} (excluded {valid_excl} train-overlap), "
        f"test={len(app_test_fitb)} (excluded {test_excl} train-overlap)"
    )

    for cohort in (app_valid_fitb, app_test_fitb):
        assert all(train_items_set.isdisjoint(q["full_ctx_ids"] + q["cand_ids"]) for q in cohort)
    print("Verified STRICT ZERO item overlap between train and Apparel-Core test (|train ∩ test| == 0).")

    # Build positive outfits lists for training
    train_outfits_full = [[str(it["item_id"]) for it in o["items"]] for o in splits_outfits["train"]]
    train_outfits_app = [
        [iid for iid in o if iid in apparel_garments]
        for o in train_outfits_full
    ]
    train_outfits_app = [o for o in train_outfits_app if len(o) >= 2]
    print(f"Train outfits: full={len(train_outfits_full)}, apparel(>=2 items)={len(train_outfits_app)}")

    # -----------------------------------------------------------------------
    # TIER 2: Category Co-occurrence Baseline (train-only log-odds / PMI)
    # -----------------------------------------------------------------------
    print("\n--- Fitting Tier 2: Category Co-occurrence Baseline (train only) ---")
    # Full: fine category_id co-occurrence
    cat_pair_cnt = collections.Counter()
    cat_uni_cnt = collections.Counter()
    total_pairs_full = 0
    for o in train_outfits_full:
        cs = [cat_arr[item_to_idx[iid]] for iid in o]
        for c in cs:
            cat_uni_cnt[c] += 1
        for a in range(len(cs)):
            for b in range(a + 1, len(cs)):
                pair = (min(cs[a], cs[b]), max(cs[a], cs[b]))
                cat_pair_cnt[pair] += 1
                total_pairs_full += 1
    total_uni_full = sum(cat_uni_cnt.values())

    def score_cooc_full(q: dict) -> List[float]:
        ctx_cs = [cat_arr[item_to_idx[iid]] for iid in q["ctx_ids"]]
        out = []
        for cid in q["cand_ids"]:
            cc = cat_arr[item_to_idx[cid]]
            p_c = (cat_uni_cnt[cc] + 1.0) / (total_uni_full + len(cat_vocab) + 1.0)
            s = 0.0
            for xc in ctx_cs:
                p_x = (cat_uni_cnt[xc] + 1.0) / (total_uni_full + len(cat_vocab) + 1.0)
                pair = (min(cc, xc), max(cc, xc))
                p_cx = (cat_pair_cnt[pair] + 0.5) / (total_pairs_full + 0.5 * 5000.0)
                s += math.log(p_cx / (p_c * p_x))
            out.append(s / max(1, len(ctx_cs)))
        return out

    # Apparel-Core: (archetype, thickness, color_family_bucket) + archetype co-occurrence from train
    arch_pair_cnt = collections.Counter()
    arch_uni_cnt = collections.Counter()
    total_pairs_app = 0
    for o in train_outfits_app:
        ar = [browser_arch_arr[item_to_idx[iid]] for iid in o]
        for a in ar:
            arch_uni_cnt[a] += 1
        for i in range(len(ar)):
            for j in range(i + 1, len(ar)):
                pair = (min(ar[i], ar[j]), max(ar[i], ar[j]))
                arch_pair_cnt[pair] += 1
                total_pairs_app += 1
    total_uni_app = sum(arch_uni_cnt.values())

    def score_cooc_app(q: dict) -> List[float]:
        ctx_ar = [browser_arch_arr[item_to_idx[iid]] for iid in q["ctx_ids"]]
        out = []
        for cid in q["cand_ids"]:
            ca = browser_arch_arr[item_to_idx[cid]]
            p_c = (arch_uni_cnt[ca] + 1.0) / (total_uni_app + NUM_ARCHETYPES)
            s = 0.0
            for xa in ctx_ar:
                p_x = (arch_uni_cnt[xa] + 1.0) / (total_uni_app + NUM_ARCHETYPES)
                pair = (min(ca, xa), max(ca, xa))
                p_cx = (arch_pair_cnt[pair] + 0.5) / (total_pairs_app + 0.5 * 300.0)
                s += math.log(p_cx / (p_c * p_x))
            out.append(s / max(1, len(ctx_ar)))
        return out

    # -----------------------------------------------------------------------
    # TIER 4: Train Research Type-Aware Model on RTX 4060 GPU
    # -----------------------------------------------------------------------
    print("\n--- Training Tier 4: Research Type-Aware Model on RTX 4060 ---")
    vis_t = torch.from_numpy(vis_mat).to(device)
    txt_t = torch.from_numpy(txt_mat).to(device)
    sem_t = torch.from_numpy(sem_arr).to(device)
    cat_t = torch.from_numpy(cat_arr).to(device)

    # Group train items by semantic_category for fast same-category negative sampling
    train_items_by_sem: Dict[int, np.ndarray] = {}
    for s_idx in range(NUM_SEM):
        arr = np.array([item_to_idx[iid] for iid in train_sorted if sem_arr[item_to_idx[iid]] == s_idx], dtype=np.int64)
        train_items_by_sem[s_idx] = arr

    # Build train tasks from ALL train outfits (every item blanked once) + official train FITB
    outfit_blanks = []
    for o in train_outfits_full:
        o_idx = [item_to_idx[iid] for iid in o]
        if len(o_idx) < 2:
            continue
        for pos in range(len(o_idx)):
            ctx = [o_idx[k] for k in range(len(o_idx)) if k != pos]
            gold_item = o_idx[pos]
            outfit_blanks.append((ctx, gold_item, int(sem_arr[gold_item])))

    def prepare_fitb_tensors(qs: List[dict], max_ctx: int = 16, use_full_ctx: bool = True):
        n = len(qs)
        ctx_ids_arr = np.zeros((n, max_ctx), dtype=np.int64)
        ctx_mask_arr = np.zeros((n, max_ctx), dtype=np.float32)
        cand_ids_arr = np.zeros((n, 4), dtype=np.int64)
        gold_arr = np.zeros(n, dtype=np.int64)
        for i, q in enumerate(qs):
            c_list = q.get("full_ctx_ids", q["ctx_ids"]) if use_full_ctx else q["ctx_ids"]
            c_list = c_list[:max_ctx]
            for j, iid in enumerate(c_list):
                ctx_ids_arr[i, j] = item_to_idx[iid]
                ctx_mask_arr[i, j] = 1.0
            for j, iid in enumerate(q["cand_ids"]):
                cand_ids_arr[i, j] = item_to_idx[iid]
            gold_arr[i] = q["gold"]
        return ctx_ids_arr, ctx_mask_arr, cand_ids_arr, gold_arr

    val_full_pack = prepare_fitb_tensors(full_valid_fitb)
    test_full_pack = prepare_fitb_tensors(full_test_fitb)
    val_app_pack = prepare_fitb_tensors(app_valid_fitb, use_full_ctx=True)
    test_app_pack = prepare_fitb_tensors(app_test_fitb, use_full_ctx=True)
    train_fitb_pack = prepare_fitb_tensors(full_train_fitb)

    research_model = ResearchTypeAwareModel(512, 128, len(cat_vocab) + 1, emb_dim=128).to(device)
    optimizer = torch.optim.AdamW(research_model.parameters(), lr=1.5e-3, weight_decay=2e-2)
    EPOCHS_RES = 18
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=EPOCHS_RES, eta_min=1e-4)

    @torch.no_grad()
    def eval_research(model: ResearchTypeAwareModel, pack, batch_size: int = 512) -> Tuple[float, np.ndarray]:
        model.eval()
        ctx_ids_arr, ctx_mask_arr, cand_ids_arr, gold_arr = pack
        n = len(gold_arr)
        all_logits = np.zeros((n, 4), dtype=np.float32)
        # Precompute all item embeddings once per eval pass (super fast on RTX 4060!)
        all_e = torch.empty((N_ITEMS, 128), device=device, dtype=torch.float32)
        for s in range(0, N_ITEMS, 4096):
            e_idx = min(N_ITEMS, s + 4096)
            all_e[s:e_idx] = model.encode_items(vis_t[s:e_idx], txt_t[s:e_idx], sem_t[s:e_idx], cat_t[s:e_idx])
        for s in range(0, n, batch_size):
            e_idx = min(n, s + batch_size)
            ci = torch.from_numpy(ctx_ids_arr[s:e_idx]).to(device)
            cm = torch.from_numpy(ctx_mask_arr[s:e_idx]).to(device)
            ki = torch.from_numpy(cand_ids_arr[s:e_idx]).to(device)
            logits = model.score_candidates(all_e[ci], sem_t[ci], cm, all_e[ki], sem_t[ki])
            all_logits[s:e_idx] = logits.cpu().numpy()
        hits = (all_logits.argmax(axis=1) == gold_arr).mean()
        return float(hits), all_logits

    best_val_app = -1.0
    best_res_state = None
    rng_np = np.random.default_rng(SEED)
    NUM_NEGS = 7  # 1 positive + 7 same-semantic-category negatives per blank

    for epoch in range(1, EPOCHS_RES + 1):
        research_model.train()
        order = rng_np.permutation(len(outfit_blanks))
        total_loss = 0.0
        steps = 0
        BS = 384
        for s in range(0, len(order), BS):
            batch_idxs = order[s : s + BS]
            B = len(batch_idxs)
            max_l = max(len(outfit_blanks[i][0]) for i in batch_idxs)
            ci = np.zeros((B, max_l), dtype=np.int64)
            cm = np.zeros((B, max_l), dtype=np.float32)
            ki = np.zeros((B, 1 + NUM_NEGS), dtype=np.int64)
            for b, idx in enumerate(batch_idxs):
                ctx, gold_it, g_sem = outfit_blanks[idx]
                ci[b, : len(ctx)] = ctx
                cm[b, : len(ctx)] = 1.0
                ki[b, 0] = gold_it
                pool = train_items_by_sem[g_sem]
                negs = pool[rng_np.integers(0, len(pool), size=NUM_NEGS)]
                # avoid exact self collision
                for k_n in range(NUM_NEGS):
                    if negs[k_n] == gold_it:
                        negs[k_n] = pool[int(rng_np.integers(0, len(pool)))]
                ki[b, 1:] = negs

            ci_t = torch.from_numpy(ci).to(device)
            cm_t = torch.from_numpy(cm).to(device)
            ki_t = torch.from_numpy(ki).to(device)
            # Encode unique indices in batch for efficiency
            uniq, inv_ci = torch.unique(torch.cat([ci_t.reshape(-1), ki_t.reshape(-1)]), return_inverse=True)
            ue = research_model.encode_items(vis_t[uniq], txt_t[uniq], sem_t[uniq], cat_t[uniq])
            n_ci = ci_t.numel()
            ctx_e = ue[inv_ci[:n_ci]].view(B, max_l, -1)
            cand_e = ue[inv_ci[n_ci:]].view(B, 1 + NUM_NEGS, -1)
            logits = research_model.score_candidates(ctx_e, sem_t[ci_t], cm_t, cand_e, sem_t[ki_t])
            targets = torch.zeros(B, dtype=torch.long, device=device)
            loss = F.cross_entropy(logits, targets)
            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(research_model.parameters(), 2.0)
            optimizer.step()
            total_loss += float(loss.item())
            steps += 1

        # Also 1 pass over official train FITB 4-way tasks each epoch
        t_ci, t_cm, t_ki, t_g = train_fitb_pack
        perm_f = rng_np.permutation(len(t_g))
        for s in range(0, len(perm_f), BS):
            b_idx = perm_f[s : s + BS]
            B = len(b_idx)
            ci_t = torch.from_numpy(t_ci[b_idx]).to(device)
            cm_t = torch.from_numpy(t_cm[b_idx]).to(device)
            ki_t = torch.from_numpy(t_ki[b_idx]).to(device)
            tg_t = torch.from_numpy(t_g[b_idx]).to(device)
            uniq, inv = torch.unique(torch.cat([ci_t.reshape(-1), ki_t.reshape(-1)]), return_inverse=True)
            ue = research_model.encode_items(vis_t[uniq], txt_t[uniq], sem_t[uniq], cat_t[uniq])
            n_ci = ci_t.numel()
            ctx_e = ue[inv[:n_ci]].view(B, ci_t.shape[1], -1)
            cand_e = ue[inv[n_ci:]].view(B, 4, -1)
            logits = research_model.score_candidates(ctx_e, sem_t[ci_t], cm_t, cand_e, sem_t[ki_t])
            loss = F.cross_entropy(logits, tg_t)
            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(research_model.parameters(), 2.0)
            optimizer.step()

        scheduler.step()
        val_app_acc, _ = eval_research(research_model, val_app_pack)
        if val_app_acc > best_val_app:
            best_val_app = val_app_acc
            best_res_state = {k: v.detach().cpu().clone() for k, v in research_model.state_dict().items()}
        if epoch in (1, 3, 6, 9, 12, 15, 18):
            print(
                f"  [Research] epoch={epoch:02d}/{EPOCHS_RES} loss={total_loss/steps:.4f} "
                f"valid_apparel={val_app_acc:.4f} (best_apparel={best_val_app:.4f})"
            )

    research_model.load_state_dict(best_res_state)
    research_model.eval()
    val_full_acc, val_full_res_logits = eval_research(research_model, val_full_pack)
    test_full_acc, test_full_res_logits = eval_research(research_model, test_full_pack)
    val_app_acc, val_app_res_logits = eval_research(research_model, val_app_pack)
    test_app_acc, test_app_res_logits = eval_research(research_model, test_app_pack)
    print(
        f"Research Model Best Checkpoint -> valid_full={val_full_acc:.4f}, test_full={test_full_acc:.4f} | "
        f"valid_apparel={val_app_acc:.4f}, test_apparel={test_app_acc:.4f}"
    )

    # Also compute frozen Teacher soft logits on Apparel-Core train FITB for Knowledge Distillation!
    train_app_pack_fullctx = prepare_fitb_tensors(app_train_fitb, use_full_ctx=True)
    _, train_app_teacher_logits = eval_research(research_model, train_app_pack_fullctx)

    # -----------------------------------------------------------------------
    # TIER 5: Research Learned + Physics Guardrail (tune fusion weight ONLY on valid!)
    # -----------------------------------------------------------------------
    val_app_phys = np.array(
        [
            [
                legacy_physical_score_12d([legacy_12d_map[iid] for iid in q["ctx_ids"]], legacy_12d_map[cid])
                for cid in q["cand_ids"]
            ]
            for q in app_valid_fitb
        ],
        dtype=np.float32,
    )
    test_app_phys = np.array(
        [
            [
                legacy_physical_score_12d([legacy_12d_map[iid] for iid in q["ctx_ids"]], legacy_12d_map[cid])
                for cid in q["cand_ids"]
            ]
            for q in app_test_fitb
        ],
        dtype=np.float32,
    )
    val_app_res_norm = (val_app_res_logits - val_app_res_logits.mean(axis=1, keepdims=True)) / (
        val_app_res_logits.std(axis=1, keepdims=True) + 1e-6
    )
    test_app_res_norm = (test_app_res_logits - test_app_res_logits.mean(axis=1, keepdims=True)) / (
        test_app_res_logits.std(axis=1, keepdims=True) + 1e-6
    )
    best_phys_w = 0.0
    best_val_t5 = -1.0
    for w_phys in [0.0, 0.05, 0.10, 0.15, 0.25, 0.40, 0.60, 0.80, 1.0]:
        comb = val_app_res_norm + w_phys * val_app_phys
        acc = float((comb.argmax(axis=1) == np.array([q["gold"] for q in app_valid_fitb])).mean())
        if acc > best_val_t5:
            best_val_t5 = acc
            best_phys_w = w_phys
    print(f"Tier 5 (Research + Physics) valid-tuned w_phys={best_phys_w:.2f}, valid_acc={best_val_t5:.4f}")

    # -----------------------------------------------------------------------
    # TIER 6: Train Browser Deployable Model on RTX 4060 (Cross-Lingual 62D + 16D pair)
    # -----------------------------------------------------------------------
    print("\n--- Training Tier 6: Browser Deployable Model (Cross-Lingual 62D + 16D pair) ---")
    b_feat_t = torch.from_numpy(browser_feat_mat).to(device)
    b_role_t = torch.from_numpy(browser_role_arr).to(device)
    b_arch_t = torch.from_numpy(browser_arch_arr).to(device)

    def build_browser_fitb_batch_data(qs: List[dict], max_ctx: int = 8):
        n = len(qs)
        ctx_ids = np.zeros((n, max_ctx), dtype=np.int64)
        ctx_mask = np.zeros((n, max_ctx), dtype=np.float32)
        cand_ids = np.zeros((n, 4), dtype=np.int64)
        pair_feats = np.zeros((n, 4, max_ctx, PAIR_FEAT_DIM), dtype=np.float32)
        gold = np.zeros(n, dtype=np.int64)
        for i, q in enumerate(qs):
            c_list = q["ctx_ids"][:max_ctx]
            for j, iid in enumerate(c_list):
                ctx_ids[i, j] = item_to_idx[iid]
                ctx_mask[i, j] = 1.0
            for k, cid in enumerate(q["cand_ids"]):
                c_idx = item_to_idx[cid]
                cand_ids[i, k] = c_idx
                vc = browser_feat_mat[c_idx]
                for j, iid in enumerate(c_list):
                    vx = browser_feat_mat[item_to_idx[iid]]
                    pair_feats[i, k, j] = compute_pair_features(vc, vx)
            gold[i] = q["gold"]
        return ctx_ids, ctx_mask, cand_ids, pair_feats, gold

    b_train_fitb = build_browser_fitb_batch_data(app_train_fitb)
    b_val_fitb = build_browser_fitb_batch_data(app_valid_fitb)
    b_test_fitb = build_browser_fitb_batch_data(app_test_fitb)

    # Also build dynamic blank tasks from ALL apparel train outfits (>=2 apparel items)!
    app_outfit_blanks = []
    app_train_by_sem = {
        s_idx: np.array(
            [item_to_idx[iid] for iid in train_sorted if iid in apparel_garments and sem_arr[item_to_idx[iid]] == s_idx],
            dtype=np.int64,
        )
        for s_idx in (SEM_TO_IDX["tops"], SEM_TO_IDX["bottoms"], SEM_TO_IDX["outerwear"])
    }
    for o in train_outfits_app:
        o_idx = [item_to_idx[iid] for iid in o]
        for pos in range(len(o_idx)):
            ctx = [o_idx[k] for k in range(len(o_idx)) if k != pos]
            g_it = o_idx[pos]
            app_outfit_blanks.append((ctx, g_it, int(sem_arr[g_it])))
    print(f"Apparel-Core train outfit blank tasks: {len(app_outfit_blanks)} + {len(app_train_fitb)} FITB tasks")

    def compute_pair_feats_tensor(cand_x: torch.Tensor, ctx_x: torch.Tensor) -> torch.Tensor:
        """Vectorized GPU computation of exact 16-dim compute_pair_features()."""
        # cand_x: [B, C, 62] -> [B, C, L, 62]; ctx_x: [B, L, 62] -> [B, C, L, 62]
        B, C, _ = cand_x.shape
        L = ctx_x.shape[1]
        vi = cand_x.unsqueeze(2).expand(B, C, L, -1)
        vj = ctx_x.unsqueeze(1).expand(B, C, L, -1)

        Li, Ci, ai, bi, achi, hasi = vi[..., 32], vi[..., 33], vi[..., 34], vi[..., 35], vi[..., 36], vi[..., 39]
        Lj, Cj, aj, bj, achj, hasj = vj[..., 32], vj[..., 33], vj[..., 34], vj[..., 35], vj[..., 36], vj[..., 39]
        ok_dist = torch.sqrt((Li - Lj) ** 2 + ((ai - aj) * 0.35) ** 2 + ((bi - bj) * 0.35) ** 2 + 1e-12)
        both_chrom = (Ci > 0.1) & (Cj > 0.1)
        denom = torch.clamp(torch.hypot(ai, bi) * torch.hypot(aj, bj), min=1e-6)
        hue_cos = torch.where(both_chrom, (ai * aj + bi * bj) / denom, torch.zeros_like(Li))

        same_role = ((vi[..., 0:4] > 0.5) & (vj[..., 0:4] > 0.5)).any(dim=-1).float()
        same_arch = ((vi[..., 8:32] > 0.5) & (vj[..., 8:32] > 0.5)).any(dim=-1).float()
        form_dot = torch.clamp((vi[..., 56:60] * vj[..., 56:60]).sum(dim=-1), max=2.0) / 2.0
        form_clash = torch.clamp(vi[..., 56] * vj[..., 57] + vi[..., 57] * vj[..., 56], max=1.0)

        return torch.stack(
            [
                torch.abs(Li - Lj),
                0.5 * (Li + Lj),
                torch.minimum(Ci, Cj),
                torch.maximum(Ci, Cj),
                ok_dist,
                hue_cos,
                achi * achj,
                ((achi > 0.5) ^ (achj > 0.5)).float(),
                hasi * hasj,
                torch.abs(vi[..., 45] - vj[..., 45]),
                torch.abs(vi[..., 46] - vj[..., 46]),
                torch.abs(vi[..., 41] - vj[..., 41]),
                same_role,
                same_arch,
                form_dot,
                form_clash,
            ],
            dim=-1,
        )

    @torch.no_grad()
    def eval_browser(model: BrowserDeployableModel, pack) -> Tuple[float, np.ndarray]:
        model.eval()
        ci, cm, ki, pf, g = pack
        n = len(g)
        logits_all = np.zeros((n, 4), dtype=np.float32)
        for s in range(0, n, 512):
            e = min(n, s + 512)
            ci_t = torch.from_numpy(ci[s:e]).to(device)
            cm_t = torch.from_numpy(cm[s:e]).to(device)
            ki_t = torch.from_numpy(ki[s:e]).to(device)
            pf_t = torch.from_numpy(pf[s:e]).to(device)
            logits = model.score_pairs_batch(
                b_feat_t[ci_t],
                b_role_t[ci_t],
                b_arch_t[ci_t],
                cm_t,
                b_feat_t[ki_t],
                b_role_t[ki_t],
                b_arch_t[ki_t],
                pf_t,
            )
            logits_all[s:e] = logits.cpu().numpy()
        return float((logits_all.argmax(axis=1) == g).mean()), logits_all

    # Tune distillation weight lambda_kd strictly on valid!
    best_overall_val = -1.0
    best_browser_state = None
    best_kd_cfg = None
    t_logits_t = torch.from_numpy(train_app_teacher_logits).to(device)

    for kd_lambda in (0.0, 0.35, 0.65):
        set_seed(SEED + int(kd_lambda * 100))
        b_model = BrowserDeployableModel().to(device)
        b_opt = torch.optim.AdamW(b_model.parameters(), lr=2e-3, weight_decay=2.5e-2)
        EPOCHS_B = 28
        b_sched = torch.optim.lr_scheduler.CosineAnnealingLR(b_opt, T_max=EPOCHS_B, eta_min=1e-4)
        best_val_this = -1.0
        best_state_this = None

        for epoch in range(1, EPOCHS_B + 1):
            b_model.train()
            # 1. Dynamic outfit blank completion (1 pos + 7 same-semantic-cat negs)
            order = rng_np.permutation(len(app_outfit_blanks))
            BS = 256
            for s in range(0, len(order), BS):
                b_idxs = order[s : s + BS]
                B = len(b_idxs)
                max_l = max(len(app_outfit_blanks[i][0]) for i in b_idxs)
                ci = np.zeros((B, max_l), dtype=np.int64)
                cm = np.zeros((B, max_l), dtype=np.float32)
                ki = np.zeros((B, 8), dtype=np.int64)
                for b, idx in enumerate(b_idxs):
                    ctx, g_it, g_sem = app_outfit_blanks[idx]
                    ci[b, : len(ctx)] = ctx
                    cm[b, : len(ctx)] = 1.0
                    ki[b, 0] = g_it
                    pool = app_train_by_sem[g_sem]
                    negs = pool[rng_np.integers(0, len(pool), size=7)]
                    for k_n in range(7):
                        if negs[k_n] == g_it:
                            negs[k_n] = pool[int(rng_np.integers(0, len(pool)))]
                    ki[b, 1:] = negs
                ci_t = torch.from_numpy(ci).to(device)
                cm_t = torch.from_numpy(cm).to(device)
                ki_t = torch.from_numpy(ki).to(device)
                pf_t = compute_pair_feats_tensor(b_feat_t[ki_t], b_feat_t[ci_t])
                logits = b_model.score_pairs_batch(
                    b_feat_t[ci_t], b_role_t[ci_t], b_arch_t[ci_t], cm_t,
                    b_feat_t[ki_t], b_role_t[ki_t], b_arch_t[ki_t], pf_t,
                )
                loss = F.cross_entropy(logits, torch.zeros(B, dtype=torch.long, device=device))
                b_opt.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(b_model.parameters(), 2.0)
                b_opt.step()

            # 2. Apparel-Core train FITB + Knowledge Distillation from frozen Research Teacher
            f_ci, f_cm, f_ki, f_pf, f_g = b_train_fitb
            perm = rng_np.permutation(len(f_g))
            for s in range(0, len(perm), BS):
                b_idx = perm[s : s + BS]
                ci_t = torch.from_numpy(f_ci[b_idx]).to(device)
                cm_t = torch.from_numpy(f_cm[b_idx]).to(device)
                ki_t = torch.from_numpy(f_ki[b_idx]).to(device)
                pf_t = torch.from_numpy(f_pf[b_idx]).to(device)
                g_t = torch.from_numpy(f_g[b_idx]).to(device)
                logits = b_model.score_pairs_batch(
                    b_feat_t[ci_t], b_role_t[ci_t], b_arch_t[ci_t], cm_t,
                    b_feat_t[ki_t], b_role_t[ki_t], b_arch_t[ki_t], pf_t,
                )
                ce_loss = F.cross_entropy(logits, g_t)
                if kd_lambda > 0.0:
                    T = 2.0
                    t_prob = F.softmax(t_logits_t[b_idx] / T, dim=-1)
                    s_logp = F.log_softmax(logits / T, dim=-1)
                    kd_loss = F.kl_div(s_logp, t_prob, reduction="batchmean") * (T * T)
                    loss = (1.0 - kd_lambda) * ce_loss + kd_lambda * kd_loss
                else:
                    loss = ce_loss
                b_opt.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(b_model.parameters(), 2.0)
                b_opt.step()

            b_sched.step()
            val_acc, _ = eval_browser(b_model, b_val_fitb)
            if val_acc > best_val_this:
                best_val_this = val_acc
                best_state_this = {k: v.detach().cpu().clone() for k, v in b_model.state_dict().items()}

        print(f"  [Browser] kd_lambda={kd_lambda:.2f} -> best valid_apparel Hit@1 = {best_val_this:.4f}")
        if best_val_this > best_overall_val:
            best_overall_val = best_val_this
            best_browser_state = best_state_this
            best_kd_cfg = kd_lambda

    browser_model = BrowserDeployableModel().to(device)
    browser_model.load_state_dict(best_browser_state)
    browser_model.eval()
    val_b_acc, val_b_logits = eval_browser(browser_model, b_val_fitb)
    test_b_acc, test_b_logits = eval_browser(browser_model, b_test_fitb)
    print(f"Browser Deployable Model Best (kd_lambda={best_kd_cfg}) -> valid={val_b_acc:.4f}, test={test_b_acc:.4f}")

    # Export weights to src/engine/learnedWeights.ts
    weight_export_info = export_browser_weights_ts(
        browser_model,
        os.path.join("src", "engine", "learnedWeights.ts"),
        meta_info={
            "kdLambda": best_kd_cfg,
            "validApparelHit1": round(val_b_acc, 4),
            "testApparelHit1": round(test_b_acc, 4),
            "trainApparelOutfits": len(train_outfits_app),
        },
    )
    print("Exported compact browser weights:", weight_export_info)

    # -----------------------------------------------------------------------
    # Export locked Apparel-Core Test Bundle for exact TypeScript verification
    # (so eval/v06_verify_browser_scorer.ts scores every single question with the
    # REAL TypeScript scoreFeatureRankInput & src/engine/learnedCompatibility.ts!)
    # -----------------------------------------------------------------------
    export_test_bundle = {
        "nQuestions": len(app_test_fitb),
        "questions": [
            {
                "set_id": q["set_id"],
                "gold": q["gold"],
                "target_sem": q["target_sem"],
                "ctx_ids": q["ctx_ids"],
                "cand_ids": q["cand_ids"],
                "ctx_garments": [apparel_garments[iid] for iid in q["ctx_ids"]],
                "cand_garments": [apparel_garments[iid] for iid in q["cand_ids"]],
                "ctx_12d": [legacy_12d_map[iid] for iid in q["ctx_ids"]],
                "cand_12d": [legacy_12d_map[iid] for iid in q["cand_ids"]],
                "py_browser_logits": [round(float(x), 6) for x in test_b_logits[idx]],
                "py_research_logits": [round(float(x), 6) for x in test_app_res_logits[idx]],
                "py_research_phys_logits": [
                    round(float(test_app_res_norm[idx, k] + best_phys_w * test_app_phys[idx, k]), 6)
                    for k in range(4)
                ],
                "py_cooc_logits": [round(float(x), 6) for x in score_cooc_app(q)],
            }
            for idx, q in enumerate(app_test_fitb)
        ],
    }
    bundle_path = os.path.join(BASE, "v06_apparel_test_bundle.json")
    with open(bundle_path, "w", encoding="utf-8") as f:
        json.dump(export_test_bundle, f)
    print(f"Saved locked Apparel-Core test bundle for TypeScript verification: {bundle_path}")

    # -----------------------------------------------------------------------
    # Evaluate Full Official ECCV 2018 Disjoint Test (n = 15,145)
    # -----------------------------------------------------------------------
    print("\n--- Computing Full Official Disjoint Test Metrics + Cluster-Grouped Bootstrap ---")
    full_clusters = compute_clusters(full_test_fitb)
    rng_tie = random.Random(SEED + 999)

    def summarize_model(qs: List[dict], logits_list: Sequence[Sequence[float]], clusters: List[List[int]], check_phys: bool = False):
        n = len(qs)
        h_avg = np.zeros(n, dtype=np.float64)
        h_seed = np.zeros(n, dtype=np.float64)
        mrrs = np.zeros(n, dtype=np.float64)
        ndcgs = np.zeros(n, dtype=np.float64)
        ties_top1 = 0
        phys_viol = 0
        for i, q in enumerate(qs):
            sc = logits_list[i]
            a, s_h, m, nd = exact_fitb_metrics(sc, q["gold"], rng_tie)
            h_avg[i], h_seed[i], mrrs[i], ndcgs[i] = a, s_h, m, nd
            sd = sorted([float(x) for x in sc], reverse=True)
            if sd[0] - sd[1] < 1e-9:
                ties_top1 += 1
            if check_phys:
                top_idx = int(np.argmax(sc))
                if legacy_violation_check_12d([legacy_12d_map[iid] for iid in q["ctx_ids"]], legacy_12d_map[q["cand_ids"][top_idx]]):
                    phys_viol += 1
        rand_vec = np.full(n, 0.25, dtype=np.float64)
        vs_rand = cluster_paired_bootstrap(h_avg, rand_vec, clusters)
        return {
            "hit1": round(float(h_avg.mean()), 4),
            "hit1Seeded": round(float(h_seed.mean()), 4),
            "ci95Hit1": vs_rand["ci95A"],
            "mrr": round(float(mrrs.mean()), 4),
            "ndcg5": round(float(ndcgs.mean()), 4),
            "exactTieRate": round(ties_top1 / n, 4),
            "physicalViolationRate": round(phys_viol / n, 4) if check_phys else None,
            "vsRandom": vs_rand,
            "_raw_hit1": h_avg,
        }

    # Full 15,145 models
    full_rand_logits = [[0.0, 0.0, 0.0, 0.0] for _ in full_test_fitb]
    full_cooc_logits = [score_cooc_full(q) for q in full_test_fitb]
    full_results = {
        "nQuestions": len(full_test_fitb),
        "nClusters": len(full_clusters),
        "maxClusterSize": max(len(c) for c in full_clusters),
        "literatureReferences": {
            "Vasileva_ECCV2018_Table5_TypeAware_Disjoint": 0.5520,
            "Sarkar_CVPR2022W_Table2_TypeAware_Disjoint": 0.5565,
            "Sarkar_CVPR2022W_Table2_OutfitTransformer_Disjoint": 0.5948,
        },
        "models": {},
    }
    for name, lgs in [
        ("Random Baseline", full_rand_logits),
        ("Category Co-occurrence Baseline", full_cooc_logits),
        ("Research Type-Aware Model (ResNet-34 + Text/Cat)", test_full_res_logits),
    ]:
        res = summarize_model(full_test_fitb, lgs, full_clusters, check_phys=False)
        res.pop("_raw_hit1")
        full_results["models"][name] = res
        print(f"  [Full n={len(full_test_fitb)}] {name:50s} Hit@1={res['hit1']:.4f} 95%CI={res['ci95Hit1']} MRR={res['mrr']:.4f}")

    # -----------------------------------------------------------------------
    # Evaluate Primary Gate 1 Endpoint: Apparel-Core Strict Zero-Overlap Test
    # (Legacy MaxWear v0.5 exact scores will be filled & cross-verified by TS script too!)
    # -----------------------------------------------------------------------
    app_clusters = compute_clusters(app_test_fitb)
    app_rand_logits = [[0.0, 0.0, 0.0, 0.0] for _ in app_test_fitb]
    app_cooc_logits = [score_cooc_app(q) for q in app_test_fitb]
    app_t5_logits = test_app_res_norm + best_phys_w * test_app_phys

    app_raw = {}
    app_models_summary = {}
    for name, lgs in [
        ("Random Baseline", app_rand_logits),
        ("Category Co-occurrence Baseline", app_cooc_logits),
        ("Research Type-Aware Model (ResNet-34 + Text/Cat)", test_app_res_logits),
        ("Research Learned + Physics Guardrail", app_t5_logits),
        ("Browser Deployable Model (Python pre-TS check)", test_b_logits),
    ]:
        res = summarize_model(app_test_fitb, lgs, app_clusters, check_phys=True)
        app_raw[name] = res.pop("_raw_hit1")
        app_models_summary[name] = res
        print(
            f"  [Apparel-Core n={len(app_test_fitb)}] {name:50s} Hit@1={res['hit1']:.4f} "
            f"95%CI={res['ci95Hit1']} MRR={res['mrr']:.4f} PhysViol={res['physicalViolationRate']:.4f}"
        )

    paired_py = {
        "browser_vs_random": cluster_paired_bootstrap(
            app_raw["Browser Deployable Model (Python pre-TS check)"],
            app_raw["Random Baseline"],
            app_clusters,
        ),
        "browser_vs_cooccurrence": cluster_paired_bootstrap(
            app_raw["Browser Deployable Model (Python pre-TS check)"],
            app_raw["Category Co-occurrence Baseline"],
            app_clusters,
        ),
        "research_vs_cooccurrence": cluster_paired_bootstrap(
            app_raw["Research Type-Aware Model (ResNet-34 + Text/Cat)"],
            app_raw["Category Co-occurrence Baseline"],
            app_clusters,
        ),
        "research_vs_browser": cluster_paired_bootstrap(
            app_raw["Research Type-Aware Model (ResNet-34 + Text/Cat)"],
            app_raw["Browser Deployable Model (Python pre-TS check)"],
            app_clusters,
        ),
    }
    print("\nPaired Cluster-Grouped Bootstrap (Python):")
    for k, v in paired_py.items():
        print(f"  {k:28s}: diff={v['pointDiff']:+.4f} 95%CI={v['ci95Diff']} strictlyPos={v['strictlyPositive']}")

    out_report = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "elapsedSec": round(time.time() - t0, 1),
        "hardware": {
            "device": str(device),
            "gpuName": torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU",
            "torchVersion": torch.__version__,
        },
        "datasetAudit": {
            "fullOfficialTrain": len(full_train_fitb),
            "fullOfficialValid": len(full_valid_fitb),
            "fullOfficialTest": len(full_test_fitb),
            "apparelCoreTrain": len(app_train_fitb),
            "apparelCoreValidStrictZeroOverlap": len(app_valid_fitb),
            "apparelCoreValidExcludedTrainOverlap": valid_excl,
            "apparelCoreTestStrictZeroOverlap": len(app_test_fitb),
            "apparelCoreTestExcludedTrainOverlap": test_excl,
            "visualFeatureCoverage": 1.0,
            "metadataCoverage": 1.0,
            "explicitColorMetadataCoverageOnApparel": round(known_color_count / max(1, len(apparel_garments)), 4),
            "trainTestItemOverlapOnApparelCore": 0,
        },
        "hyperparamsTunedStrictlyOnValid": {
            "researchBestValidFullHit1": round(val_full_acc, 4),
            "researchBestValidApparelHit1": round(val_app_acc, 4),
            "researchPlusPhysicsWeight": best_phys_w,
            "browserBestKdLambda": best_kd_cfg,
            "browserBestValidApparelHit1": round(val_b_acc, 4),
        },
        "exportedBrowserWeights": weight_export_info,
        "fullOfficialDisjointTest": full_results,
        "apparelCoreStrictDisjointTest": {
            "nQuestions": len(app_test_fitb),
            "nClusters": len(app_clusters),
            "maxClusterSize": max(len(c) for c in app_clusters),
            "models": app_models_summary,
            "pairedBootstrapPython": paired_py,
        },
    }

    with open(os.path.join("eval", "v06_python_train_results.json"), "w", encoding="utf-8") as f:
        json.dump(out_report, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"\nSaved eval/v06_python_train_results.json in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
