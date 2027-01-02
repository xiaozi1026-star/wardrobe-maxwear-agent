"""
MaxWear v0.6.1 Stage B6 · 本机 RTX 4060 细粒度时尚词表 + 对称 Int8 量化端侧蒸馏训练脚本

严格防泄漏纪律：
1. Top-1,280 细粒度时尚 unigram+bigram 词表、IDF 权重与全部模型参数 100% 仅在 train 上拟合；
2. 教师模型（ResNet-34 + train-only SVD 文本 + 品类感知集合注意力）在 train 上训练、仅在 valid 上早停；
3. 学生模型（62D 跨语言结构物理特征 + 1,280 细粒度时尚词表嵌入 + 16D 成对交互 + Type-Aware Role Masks + 24x24 Archetype Bias）
   在 train 上联合使用：
   - 真实标签 4-way/8-way InfoNCE 排序损失
   - 冻结教师软标签 KL 蒸馏损失（覆盖全部 21,742 个 train 套装补全任务 + 4,112 个 train FITB）
   - 教师隐空间余弦表示对齐损失（将 512d ResNet-34 视觉兼容几何蒸馏进文本+物理词向量）
4. 所有超参（蒸馏系数、早停步数）严格仅在零重叠 app_valid_fitb 上选择；锁定 app_test_fitb (n=3,845, |train ∩ test|=0) 仅单次盲测。
5. 将核心矩阵按对称 Int8 + per-channel Float32 缩放因子量化导出至 src/engine/learnedWeights.ts（严格 < 200 KB），
   并用完全一致的 Int8 反量化权重输出锁定测试集 logits 供 TypeScript 独立核验（maxAbsDiff < 1e-4）。
"""
import base64
import collections
import json
import math
import os
import random
import re
import time
from typing import Dict, List, Sequence, Tuple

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
from v06_train_and_eval import (
    APPAREL_CATS,
    BASE,
    NUM_SEM,
    SEED,
    SEM_TO_IDX,
    ResearchTypeAwareModel,
    cluster_paired_bootstrap,
    compute_clusters,
    exact_fitb_metrics,
    load_json,
    set_seed,
)

VOCAB_SIZE = 1280
EMB_DIM = 48
MAX_TOKENS_PER_ITEM = 36

STOPWORDS = {
    "the", "and", "for", "with", "from", "this", "that", "your", "our", "are", "was", "has", "have",
    "you", "all", "not", "can", "will", "its", "into", "out", "over", "off", "one", "two", "new",
    "women", "womens", "woman", "female", "gender", "men", "mens", "size", "sizes", "clothing",
    "apparel", "fashion", "color", "colour", "material", "materials", "pattern", "style", "styles",
    "shop", "buy", "sale", "online", "price", "free", "shipping", "item", "items", "product",
    "featuring", "features", "feature", "made", "designed", "design", "detail", "details", "detailed",
    "perfect", "great", "collection", "wear", "wearing", "look", "looks", "crafted", "finished",
    "crafted", "front", "back", "side", "hem", "cut", "fit", "length", "inch", "inches", "model",
    "imported", "dry", "clean", "machine", "wash", "cold", "care", "polyvore", "set", "brand",
    "more", "also", "just", "very", "super", "easy", "soft", "comfortable", "quality", "high",
}

RE_WORD = re.compile(r"[a-z]{2,}")


def extract_raw_fashion_tokens(text: str, cat_id: str = "") -> List[str]:
    """Exact deterministic tokenizer mirrored 1:1 in src/engine/learnedFeatures.ts."""
    words = [w for w in RE_WORD.findall(text.lower()) if w not in STOPWORDS]
    toks = list(words)
    for i in range(len(words) - 1):
        toks.append(f"{words[i]} {words[i + 1]}")
    if cat_id:
        toks.append(f"cat_{cat_id}")
    return toks


def quantize_int8_per_col(arr: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Symmetric per-column Int8 quantization for [R, C] -> (q_int8[R,C], scale[C], deq_f32[R,C])."""
    max_abs = np.max(np.abs(arr), axis=0).astype(np.float32)
    scale = np.where(max_abs > 1e-8, max_abs / 127.0, 1.0).astype(np.float32)
    q = np.clip(np.round(arr / scale[None, :]), -127, 127).astype(np.int8)
    deq = (q.astype(np.float32) * scale[None, :]).astype(np.float32)
    return q, scale, deq


def quantize_int8_per_row(arr: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Symmetric per-row Int8 quantization for [R, C] -> (q_int8[R,C], scale[R], deq_f32[R,C])."""
    max_abs = np.max(np.abs(arr), axis=1).astype(np.float32)
    scale = np.where(max_abs > 1e-8, max_abs / 127.0, 1.0).astype(np.float32)
    q = np.clip(np.round(arr / scale[:, None]), -127, 127).astype(np.int8)
    deq = (q.astype(np.float32) * scale[:, None]).astype(np.float32)
    return q, scale, deq


class BrowserFineGrainedModel(nn.Module):
    """
    v0.6.1 End-Side Fine-Grained Cross-Lingual Compatibility Network (< 160 KB in Int8, < 0.2 ms).
    Combines:
      1. 62D cross-lingual physical + OKLab color + archetype vector
      2. IDF-weighted Top-1,280 fine-grained fashion token embedding bag (48d)
      3. Fusion -> L2-normalized 48d item embedding
      4. Type-Aware Role-Pair Masks (10 x 48) + 24x24 Archetype Bias
      5. Pairwise Residual MLP ([e_i*e_j, |e_i-e_j|, 16D pair_feats] = 112 -> 48 -> 1)
      6. Auxiliary projection head (48 -> 128) used ONLY during training to align with ResNet-34 Teacher!
    """

    def __init__(self, vocab_size: int = VOCAB_SIZE, emb_dim: int = EMB_DIM):
        super().__init__()
        self.tok_emb = nn.Embedding(vocab_size + 1, emb_dim, padding_idx=0)  # 0 = pad/empty
        nn.init.normal_(self.tok_emb.weight, std=0.08)
        with torch.no_grad():
            self.tok_emb.weight[0].zero_()
        self.tok_ln = nn.LayerNorm(emb_dim)

        self.struct1 = nn.Linear(BROWSER_FEAT_DIM, 64)
        self.struct_ln = nn.LayerNorm(64)

        self.fuse = nn.Linear(64 + emb_dim, emb_dim)
        self.fuse_ln = nn.LayerNorm(emb_dim)
        self.drop = nn.Dropout(0.18)

        # Type-aware role-pair masks (10 unordered pairs of 4 roles)
        self.role_masks = nn.Parameter(torch.ones(10, emb_dim))
        # Symmetric 24x24 archetype pair bias
        self.arch_bias_raw = nn.Parameter(torch.zeros(NUM_ARCHETYPES, NUM_ARCHETYPES))

        # Pairwise Residual MLP: [48 + 48 + 16 = 112] -> 48 -> 1
        self.pair1 = nn.Linear(emb_dim * 2 + PAIR_FEAT_DIM, 48)
        self.pair2 = nn.Linear(48, 1)

        # Training-only distillation projector (NOT exported to browser!)
        self.teacher_align = nn.Linear(emb_dim, 128)

    @staticmethod
    def role_pair_idx(r1: torch.Tensor, r2: torch.Tensor) -> torch.Tensor:
        lo = torch.minimum(r1, r2)
        hi = torch.maximum(r1, r2)
        return lo * 4 - (lo * (lo - 1)) // 2 + (hi - lo)

    def encode(
        self,
        struct_x: torch.Tensor,
        tok_ids: torch.Tensor,
        tok_w: torch.Tensor,
    ) -> torch.Tensor:
        """
        struct_x: [..., 62]
        tok_ids:  [..., T] (1..V, 0=pad)
        tok_w:    [..., T] (normalized IDF weights summing to 1 if any token present, else 0)
        """
        hs = F.gelu(self.struct_ln(self.struct1(struct_x)))
        hs = self.drop(hs)
        te = self.tok_emb(tok_ids)  # [..., T, D]
        ht = (te * tok_w.unsqueeze(-1)).sum(dim=-2)  # [..., D]
        ht = self.drop(self.tok_ln(ht))
        e = self.fuse_ln(self.fuse(torch.cat([hs, ht], dim=-1)))
        return F.normalize(e, p=2, dim=-1)

    def score_pairs_batch(
        self,
        ctx_x: torch.Tensor,
        ctx_tok: torch.Tensor,
        ctx_tw: torch.Tensor,
        ctx_role: torch.Tensor,
        ctx_arch: torch.Tensor,
        ctx_mask: torch.Tensor,
        cand_x: torch.Tensor,
        cand_tok: torch.Tensor,
        cand_tw: torch.Tensor,
        cand_role: torch.Tensor,
        cand_arch: torch.Tensor,
        pair_f: torch.Tensor,
    ) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        B, L, _ = ctx_x.shape
        C = cand_x.shape[1]
        ce_raw = self.encode(cand_x, cand_tok, cand_tw)  # [B, C, D]
        xe_raw = self.encode(ctx_x, ctx_tok, ctx_tw)      # [B, L, D]
        D = ce_raw.shape[-1]

        ce = ce_raw.unsqueeze(2).expand(B, C, L, D)
        xe = xe_raw.unsqueeze(1).expand(B, C, L, D)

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
        logits = (ps * valid).sum(dim=-1) / valid.sum(dim=-1).clamp_min(1.0)
        return logits, ce_raw, xe_raw


def compute_pair_feats_tensor(cand_x: torch.Tensor, ctx_x: torch.Tensor) -> torch.Tensor:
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


def apply_int8_quantization_and_export(
    model: BrowserFineGrainedModel,
    vocab_list: List[str],
    idf_arr: np.ndarray,
    out_path: str,
    meta_info: dict,
) -> Tuple[BrowserFineGrainedModel, dict]:
    """
    Quantize tok_emb (per-col) & dense linear matrices (per-row) to symmetric Int8,
    load the exact dequantized weights back into a clone for zero-drift Python verification,
    and export compact Int8 + Float32 Base64 TypeScript module (< 200 KB).
    """
    model.eval()
    sd = {k: v.detach().cpu().float().numpy() for k, v in model.state_dict().items()}

    # 1. Symmetric Int8 matrices
    # tok_emb[1:] -> (V, 48) per-column Int8
    tok_q, tok_s, tok_deq = quantize_int8_per_col(sd["tok_emb.weight"][1:])
    s1_q, s1_s, s1_deq = quantize_int8_per_row(sd["struct1.weight"])    # (64, 62)
    fu_q, fu_s, fu_deq = quantize_int8_per_row(sd["fuse.weight"])       # (48, 112)
    p1_q, p1_s, p1_deq = quantize_int8_per_row(sd["pair1.weight"])      # (48, 112)

    # 2. Compact Float32 tensors (biases, LayerNorm, scales, roleMasks, archBias, pair2, idf)
    role_masks_pos = np.log1p(np.exp(np.clip(sd["role_masks"], -20, 20))).astype(np.float32)
    sym_arch = (0.5 * (sd["arch_bias_raw"] + sd["arch_bias_raw"].T)).astype(np.float32)

    # Quantize idf to uint8 over [0, max_idf] or keep float32 (1280 * 4 = 5.1 KB -> very small!)
    int8_tensors = [
        ("tokEmbQ", tok_q),     # (V, 48)
        ("struct1WQ", s1_q),    # (64, 62)
        ("fuseWQ", fu_q),       # (48, 112)
        ("pair1WQ", p1_q),      # (48, 112)
    ]
    f32_tensors = [
        ("tokEmbS", tok_s),                              # (48,)
        ("tokLnW", sd["tok_ln.weight"].astype("<f4")),   # (48,)
        ("tokLnB", sd["tok_ln.bias"].astype("<f4")),     # (48,)
        ("struct1WS", s1_s),                             # (64,)
        ("struct1B", sd["struct1.bias"].astype("<f4")),  # (64,)
        ("structLnW", sd["struct_ln.weight"].astype("<f4")),  # (64,)
        ("structLnB", sd["struct_ln.bias"].astype("<f4")),    # (64,)
        ("fuseWS", fu_s),                                # (48,)
        ("fuseB", sd["fuse.bias"].astype("<f4")),        # (48,)
        ("fuseLnW", sd["fuse_ln.weight"].astype("<f4")), # (48,)
        ("fuseLnB", sd["fuse_ln.bias"].astype("<f4")),   # (48,)
        ("roleMasks", role_masks_pos.astype("<f4")),     # (10, 48)
        ("archBias", sym_arch.astype("<f4")),            # (24, 24)
        ("pair1WS", p1_s),                               # (48,)
        ("pair1B", sd["pair1.bias"].astype("<f4")),      # (48,)
        ("pair2W", sd["pair2.weight"].astype("<f4")),    # (1, 48)
        ("pair2B", sd["pair2.bias"].astype("<f4")),      # (1,)
        ("tokIdf", idf_arr.astype("<f4")),               # (V,)
    ]

    # Build dequantized Python model for exact parity checking
    deq_model = BrowserFineGrainedModel(len(vocab_list), EMB_DIM)
    deq_sd = deq_model.state_dict()
    for k, v in model.state_dict().items():
        deq_sd[k] = v.detach().cpu().clone()
    deq_sd["tok_emb.weight"][0].zero_()
    deq_sd["tok_emb.weight"][1:] = torch.from_numpy(tok_deq)
    deq_sd["struct1.weight"] = torch.from_numpy(s1_deq)
    deq_sd["fuse.weight"] = torch.from_numpy(fu_deq)
    deq_sd["pair1.weight"] = torch.from_numpy(p1_deq)
    deq_model.load_state_dict(deq_sd)
    deq_model.eval()

    # Pack Int8 blob
    i8_parts, i8_slices = [], {}
    cur = 0
    for name, arr in int8_tensors:
        flat = arr.reshape(-1)
        i8_slices[name] = [cur, int(flat.size)]
        i8_parts.append(flat)
        cur += int(flat.size)
    raw_i8 = np.concatenate(i8_parts).tobytes()
    b64_i8 = base64.b64encode(raw_i8).decode("ascii")

    # Pack Float32 blob
    f32_parts, f32_slices = [], {}
    cur_f = 0
    for name, arr in f32_tensors:
        flat = arr.reshape(-1).astype("<f4")
        f32_slices[name] = [cur_f, int(flat.size)]
        f32_parts.append(flat)
        cur_f += int(flat.size)
    raw_f32 = np.concatenate(f32_parts).tobytes()
    b64_f32 = base64.b64encode(raw_f32).decode("ascii")

    total_params = cur + cur_f - len(vocab_list)  # exclude idf from param count
    raw_total_bytes = len(raw_i8) + len(raw_f32)
    vocab_packed = "|".join(vocab_list)

    ts_lines = [
        "/**",
        " * MaxWear v0.6.1 · Compact Int8-Quantized Fine-Grained Cross-Lingual Compatibility Weights",
        f" * Architecture: 62D Structured Physics/OKLab + Top-{len(vocab_list)} Fashion Token Bag (Int8) + Type-Aware Pairwise MLP",
        f" * Quantized Weights: {len(raw_i8)} Int8 bytes + {len(raw_f32)} Float32 bytes ({raw_total_bytes} raw bytes total)",
        " * Vocab & parameters fitted 100% strictly on ECCV 2018 Polyvore Disjoint train split; early-stopped on zero-overlap valid.",
        " */",
        "export const LEARNED_WEIGHTS_META = "
        + json.dumps(
            {
                "version": "v0.6.1",
                "quantization": "symmetric-int8-per-channel",
                "vocabSize": len(vocab_list),
                "paramCount": total_params,
                "rawInt8Bytes": len(raw_i8),
                "rawFloat32Bytes": len(raw_f32),
                "rawTotalBytes": raw_total_bytes,
                "featDim": BROWSER_FEAT_DIM,
                "pairDim": PAIR_FEAT_DIM,
                "embDim": EMB_DIM,
                "numArchetypes": NUM_ARCHETYPES,
                **meta_info,
            },
            ensure_ascii=False,
            indent=2,
        )
        + " as const",
        "",
        "export const INT8_SLICES = " + json.dumps(i8_slices, indent=2) + " as const",
        "",
        "export const F32_SLICES = " + json.dumps(f32_slices, indent=2) + " as const",
        "",
        f"export const FASHION_VOCAB_PACKED = {json.dumps(vocab_packed)}",
        "",
        f"export const WEIGHTS_I8_BASE64 = '{b64_i8}'",
        "",
        f"export const WEIGHTS_F32_BASE64 = '{b64_f32}'",
        "",
    ]
    ts_content = "\n".join(ts_lines)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(ts_content)
    info = {
        "path": out_path,
        "vocabSize": len(vocab_list),
        "paramCount": total_params,
        "rawInt8Bytes": len(raw_i8),
        "rawFloat32Bytes": len(raw_f32),
        "rawTotalBytes": raw_total_bytes,
        "tsFileBytes": len(ts_content.encode("utf-8")),
    }
    return deq_model, info


def main():
    t0 = time.time()
    set_seed(SEED)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"Stage B6 (v0.6.1 Int8 Fine-Grained Distillation) on {device} ({torch.cuda.get_device_name(0) if device.type == 'cuda' else 'CPU'})")

    # 1. Load metadata & official splits
    meta = load_json("polyvore_item_metadata.json")
    splits_outfits, splits_fitb, splits_id_maps, splits_items = {}, {}, {}, {}
    for sp in ("train", "valid", "test"):
        outfits = load_json(f"disjoint_{sp}.json")
        fitb = load_json(f"disjoint_fill_in_blank_{sp}.json")
        id_map, items = {}, set()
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
    train_sorted = sorted(train_items_set)

    # 2. Load real ResNet-34 features + train-only SVD text for Teacher
    vis_mat = np.zeros((N_ITEMS, 512), dtype=np.float32)
    env = lmdb.open(os.path.join(BASE, "resnet34"), readonly=True, lock=False, readahead=False, meminit=False)
    with env.begin() as txn:
        for i, iid in enumerate(all_items):
            vec = np.frombuffer(txn.get(iid.encode("utf-8")), dtype=np.float32)
            nrm = np.linalg.norm(vec)
            vis_mat[i] = vec / nrm if nrm > 1e-8 else vec
    env.close()

    def item_text(iid: str) -> str:
        m = meta[iid]
        cats = m.get("catgeories") or ""
        cats_s = " ".join(cats) if isinstance(cats, list) else str(cats)
        return f"{m.get('title','')} {m.get('url_name','')} {cats_s} {m.get('description','')}".strip()

    tfidf = TfidfVectorizer(max_features=12000, ngram_range=(1, 2), min_df=3, sublinear_tf=True)
    X_train_tf = tfidf.fit_transform([item_text(iid) for iid in train_sorted])
    svd = TruncatedSVD(n_components=128, random_state=SEED)
    svd.fit(X_train_tf)
    txt_mat = svd.transform(tfidf.transform([item_text(iid) for iid in all_items])).astype(np.float32)
    txt_mat /= np.maximum(np.linalg.norm(txt_mat, axis=1, keepdims=True), 1e-8)

    sem_arr = np.zeros(N_ITEMS, dtype=np.int64)
    train_cat_ids = sorted({str(meta[iid].get("category_id") or "") for iid in train_sorted})
    cat_vocab = {c: i + 1 for i, c in enumerate(train_cat_ids)}
    cat_arr = np.zeros(N_ITEMS, dtype=np.int64)
    for i, iid in enumerate(all_items):
        m = meta[iid]
        sem_arr[i] = SEM_TO_IDX.get(m.get("semantic_category", ""), 0)
        cat_arr[i] = cat_vocab.get(str(m.get("category_id") or ""), 0)

    # 3. Parse apparel garments + 62D structured features
    apparel_garments: Dict[str, dict] = {}
    browser_feat_mat = np.zeros((N_ITEMS, BROWSER_FEAT_DIM), dtype=np.float32)
    browser_role_arr = np.zeros(N_ITEMS, dtype=np.int64)
    browser_arch_arr = np.zeros(N_ITEMS, dtype=np.int64)
    legacy_12d_map: Dict[str, List[float]] = {}
    for i, iid in enumerate(all_items):
        g = parse_polyvore_item_to_garment(iid, meta[iid])
        if g is not None:
            apparel_garments[iid] = g
            bv = encode_browser_garment(g)
            browser_feat_mat[i] = bv
            browser_role_arr[i] = int(np.argmax(bv[0:4]))
            browser_arch_arr[i] = int(np.argmax(bv[8:32]))
            legacy_12d_map[iid] = encode_legacy_12d(g)

    # 4. Fit Top-1,280 Fine-Grained Fashion Vocab + IDF STRICTLY on TRAIN apparel items!
    print(f"Building Top-{VOCAB_SIZE} fine-grained fashion vocab STRICTLY on TRAIN apparel items...")
    train_app_ids = [iid for iid in train_sorted if iid in apparel_garments]
    doc_freq = collections.Counter()
    for iid in train_app_ids:
        g = apparel_garments[iid]
        uniq_toks = set(extract_raw_fashion_tokens(g["fullText"], g["polyvoreCatId"]))
        for t in uniq_toks:
            doc_freq[t] += 1
    n_train_app = len(train_app_ids)
    # Keep tokens appearing in >= 12 train apparel items and <= 65% of train apparel items (exclude uninformative ubiquities)
    filtered = [(t, df) for t, df in doc_freq.items() if 12 <= df <= int(0.65 * n_train_app)]
    # Sort by doc_freq descending (highest coverage fashion terms!) with deterministic tie-break
    filtered.sort(key=lambda kv: (-kv[1], kv[0]))
    vocab_list = [t for t, _ in filtered[:VOCAB_SIZE]]
    vocab_to_id = {t: idx + 1 for idx, t in enumerate(vocab_list)}  # 1..VOCAB_SIZE, 0=pad
    idf_arr = np.array(
        [math.log((n_train_app + 1.0) / (doc_freq[t] + 1.0)) + 1.0 for t in vocab_list],
        dtype=np.float32,
    )
    print(f"Fitted train-only vocab: {len(vocab_list)} tokens (sample top 15: {vocab_list[:15]})")

    # Encode token bags for all apparel items
    tok_ids_mat = np.zeros((N_ITEMS, MAX_TOKENS_PER_ITEM), dtype=np.int64)
    tok_w_mat = np.zeros((N_ITEMS, MAX_TOKENS_PER_ITEM), dtype=np.float32)
    matched_tok_counts = []
    for iid, g in apparel_garments.items():
        i = item_to_idx[iid]
        raw_t = extract_raw_fashion_tokens(g["fullText"], g["polyvoreCatId"])
        # Deduplicate keeping highest-IDF tokens if > MAX_TOKENS_PER_ITEM
        hits = sorted({vocab_to_id[t] for t in raw_t if t in vocab_to_id}, key=lambda tid: (-float(idf_arr[tid - 1]), tid))
        hits = hits[:MAX_TOKENS_PER_ITEM]
        matched_tok_counts.append(len(hits))
        if hits:
            ws = np.array([idf_arr[tid - 1] for tid in hits], dtype=np.float32)
            ws /= float(ws.sum())
            tok_ids_mat[i, : len(hits)] = hits
            tok_w_mat[i, : len(hits)] = ws
    print(
        f"Token coverage on apparel items: mean={np.mean(matched_tok_counts):.2f} tokens/item, "
        f"nonzero={100.0 * np.mean([c > 0 for c in matched_tok_counts]):.2f}%"
    )

    # 5. Parse FITB splits with IDENTICAL candidate permutations to v0.6.0
    def parse_fitb_split(sp: str, strict_zero_overlap: bool = False):
        id_map = splits_id_maps[sp]
        full_qs, app_qs = [], []
        rng_order = random.Random(SEED + (101 if sp == "train" else 202 if sp == "valid" else 303))
        for q_raw in splits_fitb[sp]:
            q_keys, a_keys = q_raw["question"], q_raw["answers"]
            set_id = q_keys[0].split("_")[0]
            q_ids = [id_map[k] for k in q_keys]
            a_ids = [id_map[k] for k in a_keys]
            gold_raw = [i for i, k in enumerate(a_keys) if k.split("_")[0] == set_id][0]
            perm = [0, 1, 2, 3]
            rng_order.shuffle(perm)
            cand_ids = [a_ids[p] for p in perm]
            gold = perm.index(gold_raw)
            full_qs.append({"set_id": set_id, "ctx_ids": q_ids, "cand_ids": cand_ids, "gold": gold})
            if all(cid in apparel_garments for cid in cand_ids):
                app_ctx = [iid for iid in q_ids if iid in apparel_garments]
                if len(app_ctx) >= 1:
                    if strict_zero_overlap and sp != "train":
                        if any(iid in train_items_set for iid in (app_ctx + cand_ids)):
                            continue
                    app_qs.append(
                        {
                            "set_id": set_id,
                            "ctx_ids": app_ctx,
                            "full_ctx_ids": [i for i in q_ids if i not in train_items_set]
                            if strict_zero_overlap and sp != "train" else q_ids,
                            "cand_ids": cand_ids,
                            "gold": gold,
                        }
                    )
        return full_qs, app_qs

    full_train_fitb, app_train_fitb = parse_fitb_split("train", False)
    full_valid_fitb, app_valid_fitb = parse_fitb_split("valid", True)
    full_test_fitb, app_test_fitb = parse_fitb_split("test", True)
    for cohort in (app_valid_fitb, app_test_fitb):
        assert all(train_items_set.isdisjoint(q["full_ctx_ids"] + q["cand_ids"]) for q in cohort)
    print(f"Strict Zero-Overlap Apparel FITB: train={len(app_train_fitb)}, valid={len(app_valid_fitb)}, test={len(app_test_fitb)}")

    # 6. Train or load cached Research Teacher (ResNet-34 + Text/Cat) for rich distillation
    vis_t = torch.from_numpy(vis_mat).to(device)
    txt_t = torch.from_numpy(txt_mat).to(device)
    sem_t = torch.from_numpy(sem_arr).to(device)
    cat_t = torch.from_numpy(cat_arr).to(device)

    # Do not reuse the historical checkpoint selected on overlapping full valid.
    teacher_ckpt = os.path.join(BASE, "teacher_res_v061_strict_app_valid.pt")
    teacher = ResearchTypeAwareModel(512, 128, len(cat_vocab) + 1, emb_dim=128).to(device)
    train_outfits_full = [[str(it["item_id"]) for it in o["items"]] for o in splits_outfits["train"]]

    if os.path.exists(teacher_ckpt):
        print(f"Loading cached Research Teacher checkpoint from {teacher_ckpt}")
        teacher.load_state_dict(torch.load(teacher_ckpt, map_location=device, weights_only=True))
    else:
        print("Training Research Teacher (ResNet-34 + Text/Cat) on RTX 4060...")
        train_items_by_sem = {
            s_idx: np.array([item_to_idx[iid] for iid in train_sorted if sem_arr[item_to_idx[iid]] == s_idx], dtype=np.int64)
            for s_idx in range(NUM_SEM)
        }
        outfit_blanks = []
        for o in train_outfits_full:
            o_idx = [item_to_idx[iid] for iid in o]
            if len(o_idx) < 2:
                continue
            for pos in range(len(o_idx)):
                outfit_blanks.append(([o_idx[k] for k in range(len(o_idx)) if k != pos], o_idx[pos], int(sem_arr[o_idx[pos]])))

        def pack_fitb_res(qs, max_ctx=16):
            n = len(qs)
            ci = np.zeros((n, max_ctx), dtype=np.int64)
            cm = np.zeros((n, max_ctx), dtype=np.float32)
            ki = np.zeros((n, 4), dtype=np.int64)
            g = np.zeros(n, dtype=np.int64)
            for i, q in enumerate(qs):
                cl = q.get("full_ctx_ids", q["ctx_ids"])[:max_ctx]
                for j, iid in enumerate(cl):
                    ci[i, j] = item_to_idx[iid]
                    cm[i, j] = 1.0
                for j, iid in enumerate(q["cand_ids"]):
                    ki[i, j] = item_to_idx[iid]
                g[i] = q["gold"]
            return ci, cm, ki, g

        val_app_pack = pack_fitb_res(app_valid_fitb)
        tr_fitb_pack = pack_fitb_res(full_train_fitb)
        opt = torch.optim.AdamW(teacher.parameters(), lr=1.5e-3, weight_decay=2e-2)
        EPOCHS_T = 14
        sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=EPOCHS_T, eta_min=1e-4)
        rng_np = np.random.default_rng(SEED)
        best_v, best_st = -1.0, None
        for ep in range(1, EPOCHS_T + 1):
            teacher.train()
            order = rng_np.permutation(len(outfit_blanks))
            for s in range(0, len(order), 384):
                b_idxs = order[s : s + 384]
                B = len(b_idxs)
                ml = max(len(outfit_blanks[i][0]) for i in b_idxs)
                ci = np.zeros((B, ml), dtype=np.int64)
                cm = np.zeros((B, ml), dtype=np.float32)
                ki = np.zeros((B, 8), dtype=np.int64)
                for b, idx in enumerate(b_idxs):
                    ctx, gi, gs = outfit_blanks[idx]
                    ci[b, : len(ctx)] = ctx
                    cm[b, : len(ctx)] = 1.0
                    ki[b, 0] = gi
                    pool = train_items_by_sem[gs]
                    ki[b, 1:] = pool[rng_np.integers(0, len(pool), size=7)]
                ci_t, cm_t, ki_t = torch.from_numpy(ci).to(device), torch.from_numpy(cm).to(device), torch.from_numpy(ki).to(device)
                uniq, inv = torch.unique(torch.cat([ci_t.reshape(-1), ki_t.reshape(-1)]), return_inverse=True)
                ue = teacher.encode_items(vis_t[uniq], txt_t[uniq], sem_t[uniq], cat_t[uniq])
                n_ci = ci_t.numel()
                logits = teacher.score_candidates(ue[inv[:n_ci]].view(B, ml, -1), sem_t[ci_t], cm_t, ue[inv[n_ci:]].view(B, 8, -1), sem_t[ki_t])
                loss = F.cross_entropy(logits, torch.zeros(B, dtype=torch.long, device=device))
                opt.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(teacher.parameters(), 2.0)
                opt.step()
            # 1 pass on train FITB
            t_ci, t_cm, t_ki, t_g = tr_fitb_pack
            pf = rng_np.permutation(len(t_g))
            for s in range(0, len(pf), 384):
                bi = pf[s : s + 384]
                B = len(bi)
                ci_t, cm_t, ki_t, g_t = torch.from_numpy(t_ci[bi]).to(device), torch.from_numpy(t_cm[bi]).to(device), torch.from_numpy(t_ki[bi]).to(device), torch.from_numpy(t_g[bi]).to(device)
                uniq, inv = torch.unique(torch.cat([ci_t.reshape(-1), ki_t.reshape(-1)]), return_inverse=True)
                ue = teacher.encode_items(vis_t[uniq], txt_t[uniq], sem_t[uniq], cat_t[uniq])
                n_ci = ci_t.numel()
                logits = teacher.score_candidates(ue[inv[:n_ci]].view(B, ci_t.shape[1], -1), sem_t[ci_t], cm_t, ue[inv[n_ci:]].view(B, 4, -1), sem_t[ki_t])
                loss = F.cross_entropy(logits, g_t)
                opt.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(teacher.parameters(), 2.0)
                opt.step()
            sched.step()
            # eval valid
            teacher.eval()
            with torch.no_grad():
                all_e = torch.empty((N_ITEMS, 128), device=device)
                for s in range(0, N_ITEMS, 4096):
                    e_i = min(N_ITEMS, s + 4096)
                    all_e[s:e_i] = teacher.encode_items(vis_t[s:e_i], txt_t[s:e_i], sem_t[s:e_i], cat_t[s:e_i])
                v_ci, v_cm, v_ki, v_g = val_app_pack
                preds = []
                for s in range(0, len(v_g), 512):
                    e_i = min(len(v_g), s + 512)
                    lg = teacher.score_candidates(all_e[torch.from_numpy(v_ci[s:e_i]).to(device)], sem_t[torch.from_numpy(v_ci[s:e_i]).to(device)], torch.from_numpy(v_cm[s:e_i]).to(device), all_e[torch.from_numpy(v_ki[s:e_i]).to(device)], sem_t[torch.from_numpy(v_ki[s:e_i]).to(device)])
                    preds.append(lg.argmax(dim=1).cpu().numpy())
                vacc = float((np.concatenate(preds) == v_g).mean())
            if vacc > best_v:
                best_v = vacc
                best_st = {k: v.detach().cpu().clone() for k, v in teacher.state_dict().items()}
            if ep in (1, 5, 10, 14):
                print(f"  [Teacher] ep={ep:02d}/{EPOCHS_T} valid_apparel={vacc:.4f} (best={best_v:.4f})")
        teacher.load_state_dict(best_st)
        torch.save(best_st, teacher_ckpt)

    teacher.eval()
    for p in teacher.parameters():
        p.requires_grad_(False)
    with torch.no_grad():
        teacher_all_e = torch.empty((N_ITEMS, 128), device=device)
        for s in range(0, N_ITEMS, 4096):
            e_i = min(N_ITEMS, s + 4096)
            teacher_all_e[s:e_i] = teacher.encode_items(vis_t[s:e_i], txt_t[s:e_i], sem_t[s:e_i], cat_t[s:e_i])

    # 7. Train Stage B6 Fine-Grained Student Model with FULL Teacher Logit + Representation Distillation!
    b_feat_t = torch.from_numpy(browser_feat_mat).to(device)
    b_tok_t = torch.from_numpy(tok_ids_mat).to(device)
    b_tw_t = torch.from_numpy(tok_w_mat).to(device)
    b_role_t = torch.from_numpy(browser_role_arr).to(device)
    b_arch_t = torch.from_numpy(browser_arch_arr).to(device)

    train_outfits_app = [[iid for iid in o if iid in apparel_garments] for o in train_outfits_full]
    train_outfits_app = [o for o in train_outfits_app if len(o) >= 2]
    app_train_by_sem = {
        s_idx: np.array(
            [item_to_idx[iid] for iid in train_sorted if iid in apparel_garments and sem_arr[item_to_idx[iid]] == s_idx],
            dtype=np.int64,
        )
        for s_idx in (SEM_TO_IDX["tops"], SEM_TO_IDX["bottoms"], SEM_TO_IDX["outerwear"])
    }
    app_outfit_blanks = []
    for o in train_outfits_app:
        o_idx = [item_to_idx[iid] for iid in o]
        for pos in range(len(o_idx)):
            app_outfit_blanks.append(([o_idx[k] for k in range(len(o_idx)) if k != pos], o_idx[pos], int(sem_arr[o_idx[pos]])))

    def pack_student_fitb(qs: List[dict], max_ctx: int = 8):
        n = len(qs)
        ci = np.zeros((n, max_ctx), dtype=np.int64)
        cm = np.zeros((n, max_ctx), dtype=np.float32)
        ki = np.zeros((n, 4), dtype=np.int64)
        pf = np.zeros((n, 4, max_ctx, PAIR_FEAT_DIM), dtype=np.float32)
        g = np.zeros(n, dtype=np.int64)
        for i, q in enumerate(qs):
            cl = q["ctx_ids"][:max_ctx]
            for j, iid in enumerate(cl):
                ci[i, j] = item_to_idx[iid]
                cm[i, j] = 1.0
            for k, cid in enumerate(q["cand_ids"]):
                c_idx = item_to_idx[cid]
                ki[i, k] = c_idx
                vc = browser_feat_mat[c_idx]
                for j, iid in enumerate(cl):
                    pf[i, k, j] = compute_pair_features(vc, browser_feat_mat[item_to_idx[iid]])
            g[i] = q["gold"]
        return ci, cm, ki, pf, g

    s_train_pack = pack_student_fitb(app_train_fitb)
    s_val_pack = pack_student_fitb(app_valid_fitb)
    s_test_pack = pack_student_fitb(app_test_fitb)

    # Precompute Teacher logits on train FITB (with full context for richest visual signal!)
    with torch.no_grad():
        f_ci_res = np.zeros((len(app_train_fitb), 16), dtype=np.int64)
        f_cm_res = np.zeros((len(app_train_fitb), 16), dtype=np.float32)
        f_ki_res = np.zeros((len(app_train_fitb), 4), dtype=np.int64)
        for i, q in enumerate(app_train_fitb):
            cl = q["full_ctx_ids"][:16]
            for j, iid in enumerate(cl):
                f_ci_res[i, j] = item_to_idx[iid]
                f_cm_res[i, j] = 1.0
            for k, cid in enumerate(q["cand_ids"]):
                f_ki_res[i, k] = item_to_idx[cid]
        teacher_fitb_logits = torch.empty((len(app_train_fitb), 4), device=device)
        for s in range(0, len(app_train_fitb), 512):
            e_i = min(len(app_train_fitb), s + 512)
            ci_t = torch.from_numpy(f_ci_res[s:e_i]).to(device)
            cm_t = torch.from_numpy(f_cm_res[s:e_i]).to(device)
            ki_t = torch.from_numpy(f_ki_res[s:e_i]).to(device)
            teacher_fitb_logits[s:e_i] = teacher.score_candidates(teacher_all_e[ci_t], sem_t[ci_t], cm_t, teacher_all_e[ki_t], sem_t[ki_t])

    @torch.no_grad()
    def eval_student(m: BrowserFineGrainedModel, pack) -> Tuple[float, np.ndarray]:
        m.eval()
        ci, cm, ki, pf, g = pack
        n = len(g)
        out = np.zeros((n, 4), dtype=np.float32)
        for s in range(0, n, 512):
            e = min(n, s + 512)
            ci_t = torch.from_numpy(ci[s:e]).to(device)
            cm_t = torch.from_numpy(cm[s:e]).to(device)
            ki_t = torch.from_numpy(ki[s:e]).to(device)
            pf_t = torch.from_numpy(pf[s:e]).to(device)
            lg, _, _ = m.score_pairs_batch(
                b_feat_t[ci_t], b_tok_t[ci_t], b_tw_t[ci_t], b_role_t[ci_t], b_arch_t[ci_t], cm_t,
                b_feat_t[ki_t], b_tok_t[ki_t], b_tw_t[ki_t], b_role_t[ki_t], b_arch_t[ki_t], pf_t,
            )
            out[s:e] = lg.cpu().numpy()
        return float((out.argmax(axis=1) == g).mean()), out

    print("\n--- Training Stage B6 Student (1,280 Fine-Grained Fashion Tokens + Full Teacher Distillation) ---")
    best_overall_val = -1.0
    best_student_state = None
    best_cfg = None
    rng_np = np.random.default_rng(SEED + 61)
    train_app_indices = np.array([item_to_idx[iid] for iid in train_app_ids], dtype=np.int64)

    for kd_w, align_w in [(0.50, 0.30), (0.65, 0.50), (0.75, 0.60)]:
        set_seed(SEED + int(kd_w * 100 + align_w * 10))
        student = BrowserFineGrainedModel(len(vocab_list), EMB_DIM).to(device)
        s_opt = torch.optim.AdamW(student.parameters(), lr=2.5e-3, weight_decay=2.5e-2)
        EPOCHS_S = 24
        s_sched = torch.optim.lr_scheduler.CosineAnnealingLR(s_opt, T_max=EPOCHS_S, eta_min=1e-4)
        best_v_this, best_st_this = -1.0, None
        T_KD = 2.0

        for ep in range(1, EPOCHS_S + 1):
            student.train()
            # A. Representation alignment on all train apparel items (transfers visual compatibility geometry!)
            perm_items = rng_np.permutation(train_app_indices)
            for s in range(0, len(perm_items), 512):
                idx_t = torch.from_numpy(perm_items[s : s + 512]).to(device)
                se = student.encode(b_feat_t[idx_t], b_tok_t[idx_t], b_tw_t[idx_t])
                pred_te = F.normalize(student.teacher_align(se), p=2, dim=-1)
                loss_rep = align_w * (1.0 - (pred_te * teacher_all_e[idx_t]).sum(dim=-1).mean())
                s_opt.zero_grad()
                loss_rep.backward()
                s_opt.step()

            # B. Dynamic train outfit blank completion + on-the-fly frozen Teacher logit distillation
            order = rng_np.permutation(len(app_outfit_blanks))
            BS = 256
            for s in range(0, len(order), BS):
                b_idxs = order[s : s + BS]
                B = len(b_idxs)
                ml = max(len(app_outfit_blanks[i][0]) for i in b_idxs)
                ci = np.zeros((B, ml), dtype=np.int64)
                cm = np.zeros((B, ml), dtype=np.float32)
                ki = np.zeros((B, 8), dtype=np.int64)
                for b, idx in enumerate(b_idxs):
                    ctx, gi, gs = app_outfit_blanks[idx]
                    ci[b, : len(ctx)] = ctx
                    cm[b, : len(ctx)] = 1.0
                    ki[b, 0] = gi
                    pool = app_train_by_sem[gs]
                    negs = pool[rng_np.integers(0, len(pool), size=7)]
                    for k_n in range(7):
                        if negs[k_n] == gi:
                            negs[k_n] = pool[int(rng_np.integers(0, len(pool)))]
                    ki[b, 1:] = negs
                ci_t, cm_t, ki_t = torch.from_numpy(ci).to(device), torch.from_numpy(cm).to(device), torch.from_numpy(ki).to(device)
                pf_t = compute_pair_feats_tensor(b_feat_t[ki_t], b_feat_t[ci_t])
                logits, ce_raw, _ = student.score_pairs_batch(
                    b_feat_t[ci_t], b_tok_t[ci_t], b_tw_t[ci_t], b_role_t[ci_t], b_arch_t[ci_t], cm_t,
                    b_feat_t[ki_t], b_tok_t[ki_t], b_tw_t[ki_t], b_role_t[ki_t], b_arch_t[ki_t], pf_t,
                )
                ce_loss = F.cross_entropy(logits, torch.zeros(B, dtype=torch.long, device=device))
                with torch.no_grad():
                    t_lg = teacher.score_candidates(teacher_all_e[ci_t], sem_t[ci_t], cm_t, teacher_all_e[ki_t], sem_t[ki_t])
                kd_loss = F.kl_div(F.log_softmax(logits / T_KD, dim=-1), F.softmax(t_lg / T_KD, dim=-1), reduction="batchmean") * (T_KD * T_KD)
                loss = (1.0 - kd_w) * ce_loss + kd_w * kd_loss
                s_opt.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(student.parameters(), 2.0)
                s_opt.step()

            # C. Apparel train FITB + precomputed full-context Teacher logits
            f_ci, f_cm, f_ki, f_pf, f_g = s_train_pack
            perm_f = rng_np.permutation(len(f_g))
            for s in range(0, len(perm_f), BS):
                bi = perm_f[s : s + BS]
                ci_t, cm_t, ki_t = torch.from_numpy(f_ci[bi]).to(device), torch.from_numpy(f_cm[bi]).to(device), torch.from_numpy(f_ki[bi]).to(device)
                pf_t, g_t = torch.from_numpy(f_pf[bi]).to(device), torch.from_numpy(f_g[bi]).to(device)
                logits, _, _ = student.score_pairs_batch(
                    b_feat_t[ci_t], b_tok_t[ci_t], b_tw_t[ci_t], b_role_t[ci_t], b_arch_t[ci_t], cm_t,
                    b_feat_t[ki_t], b_tok_t[ki_t], b_tw_t[ki_t], b_role_t[ki_t], b_arch_t[ki_t], pf_t,
                )
                ce_loss = F.cross_entropy(logits, g_t)
                t_lg = teacher_fitb_logits[bi]
                kd_loss = F.kl_div(F.log_softmax(logits / T_KD, dim=-1), F.softmax(t_lg / T_KD, dim=-1), reduction="batchmean") * (T_KD * T_KD)
                loss = (1.0 - kd_w) * ce_loss + kd_w * kd_loss
                s_opt.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(student.parameters(), 2.0)
                s_opt.step()

            s_sched.step()
            vacc, _ = eval_student(student, s_val_pack)
            if vacc > best_v_this:
                best_v_this = vacc
                best_st_this = {k: v.detach().cpu().clone() for k, v in student.state_dict().items()}

        print(f"  [Student B6] kd_w={kd_w:.2f}, align_w={align_w:.2f} -> best valid_apparel Hit@1 = {best_v_this:.4f}")
        if best_v_this > best_overall_val:
            best_overall_val = best_v_this
            best_student_state = best_st_this
            best_cfg = {"kdWeight": kd_w, "alignWeight": align_w}

    best_student = BrowserFineGrainedModel(len(vocab_list), EMB_DIM).to(device)
    best_student.load_state_dict(best_student_state)
    fp32_val_acc, _ = eval_student(best_student, s_val_pack)
    fp32_test_acc, fp32_test_logits = eval_student(best_student, s_test_pack)
    print(f"Best FP32 Student ({best_cfg}): valid={fp32_val_acc:.4f}, test={fp32_test_acc:.4f}")

    # Quantize to symmetric Int8, evaluate exact dequantized Int8 model, and export to src/engine/learnedWeights.ts
    deq_student, export_info = apply_int8_quantization_and_export(
        best_student,
        vocab_list,
        idf_arr,
        os.path.join("src", "engine", "learnedWeights.ts"),
        meta_info={
            **best_cfg,
            "validApparelHit1Fp32": round(fp32_val_acc, 4),
            "testApparelHit1Fp32": round(fp32_test_acc, 4),
            "trainApparelOutfits": len(train_outfits_app),
        },
    )
    deq_student = deq_student.to(device)
    int8_val_acc, _ = eval_student(deq_student, s_val_pack)
    int8_test_acc, int8_test_logits = eval_student(deq_student, s_test_pack)
    print(f"Exported Int8 Student: valid={int8_val_acc:.4f}, test={int8_test_acc:.4f}, size={export_info}")
    assert export_info["tsFileBytes"] < 200 * 1024, f"Exported weights exceed 200 KB: {export_info['tsFileBytes']}"

    # Update locked test bundle with Int8 student logits for exact TypeScript verification!
    bundle_path = os.path.join(BASE, "v06_apparel_test_bundle.json")
    with open(bundle_path, "r", encoding="utf-8") as f:
        bundle = json.load(f)
    assert len(bundle["questions"]) == len(app_test_fitb)
    for idx, q in enumerate(bundle["questions"]):
        q["py_browser_logits"] = [round(float(x), 6) for x in int8_test_logits[idx]]
        q["py_browser_fp32_logits"] = [round(float(x), 6) for x in fp32_test_logits[idx]]
    with open(bundle_path, "w", encoding="utf-8") as f:
        json.dump(bundle, f)

    # Quick cluster-grouped paired bootstrap summary in Python
    clusters = compute_clusters(app_test_fitb)
    rng_tie = random.Random(SEED + 999)
    h_int8 = np.array([exact_fitb_metrics(int8_test_logits[i], q["gold"], rng_tie)[0] for i, q in enumerate(app_test_fitb)])
    h_rand = np.full(len(app_test_fitb), 0.25)
    boot_rand = cluster_paired_bootstrap(h_int8, h_rand, clusters)
    print(
        f"Int8 Student (n={len(app_test_fitb)}, {len(clusters)} clusters): "
        f"tie-avg Hit@1={boot_rand['pointA']:.4f} 95%CI={boot_rand['ci95A']} "
        f"vs Random diff={boot_rand['pointDiff']:+.4f} {boot_rand['ci95Diff']} "
        f"(elapsed {time.time() - t0:.1f}s)"
    )

    summary = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "elapsedSec": round(time.time() - t0, 1),
        "bestConfigValidSelected": best_cfg,
        "fp32ValidHit1": round(fp32_val_acc, 4),
        "fp32TestHit1Argmax": round(fp32_test_acc, 4),
        "int8ValidHit1": round(int8_val_acc, 4),
        "int8TestHit1Argmax": round(int8_test_acc, 4),
        "int8TestHit1TieAvg": boot_rand["pointA"],
        "int8TestCi95": boot_rand["ci95A"],
        "quantizationDrop": round(fp32_test_acc - int8_test_acc, 4),
        "exportInfo": export_info,
    }
    with open(os.path.join("eval", "v061_int8_distill_summary.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2, ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    main()
