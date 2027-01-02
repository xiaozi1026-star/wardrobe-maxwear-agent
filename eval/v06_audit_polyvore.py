"""
MaxWear v0.6.0 Stage B2 · Polyvore Outfits Disjoint 数据集与预提取特征对齐核验脚本
严格核验：
1. 官方 ECCV 2018 Polyvore Outfits Disjoint 的 train / valid / test 套装与 FITB 题库；
2. 零物品泄漏（train ∩ valid = ∅, train ∩ test = ∅, valid ∩ test = ∅）；
3. 真实元数据（title/url_name/description/category_id/semantic_category）覆盖率；
4. lzcn/outfit-datasets 预提取 ResNet-34 视觉特征 LMDB 覆盖率与维度核验；
5. 全品类官方 FITB vs 服装核心子集（tops/bottoms/outerwear）双口径统计。
"""
import collections
import json
import os
import struct
import sys

BASE = os.path.join("eval", ".cache", "polyvore_disjoint")


def load_json(name: str):
    with open(os.path.join(BASE, name), "r", encoding="utf-8") as f:
        return json.load(f)


def main():
    meta = load_json("polyvore_item_metadata.json")
    sem_counts = collections.Counter(v.get("semantic_category", "") for v in meta.values())
    print(f"Metadata items total: {len(meta)}")
    print("Top semantic categories:", sem_counts.most_common(15))

    # Optional LMDB probe if lmdb is installed and data.mdb exists
    lmdb_env = None
    lmdb_dir = os.path.join(BASE, "resnet34")
    mdb_path = os.path.join(lmdb_dir, "data.mdb")
    lmdb_dim = None
    lmdb_dtype = None
    lmdb_sample_key_fmt = None
    if os.path.exists(mdb_path):
        try:
            import lmdb
            import numpy as np

            lmdb_env = lmdb.open(
                lmdb_dir, readonly=True, lock=False, readahead=False, meminit=False
            )
            with lmdb_env.begin() as txn:
                cursor = txn.cursor()
                if cursor.first():
                    k0, v0 = cursor.item()
                    k_str = k0.decode("utf-8", errors="replace")
                    lmdb_sample_key_fmt = k_str
                    # Probe numpy/raw float32/float64/pickle
                    arr32 = np.frombuffer(v0, dtype=np.float32) if len(v0) % 4 == 0 else None
                    print(
                        f"LMDB sample key={k_str!r}, val_bytes={len(v0)}, "
                        f"as_float32_len={len(arr32) if arr32 is not None else None}"
                    )
                    if arr32 is not None and len(arr32) in (512, 1024, 2048):
                        lmdb_dim = len(arr32)
                        lmdb_dtype = "float32"
                    else:
                        import pickle

                        try:
                            obj = pickle.loads(v0)
                            print(f"LMDB pickle type={type(obj)}, shape={getattr(obj, 'shape', None)}")
                            lmdb_dim = int(obj.shape[-1]) if hasattr(obj, "shape") else len(obj)
                            lmdb_dtype = str(getattr(obj, "dtype", type(obj).__name__))
                        except Exception as e:
                            print("LMDB decode probe:", e)
        except ImportError:
            print("lmdb module not installed in current python; skipping LMDB check.")

    split_items = {}
    summary = {
        "sources": {
            "splits_and_metadata": "Stylique/Polyvore (HF mirror of Vasileva et al. ECCV 2018 Polyvore Outfits Disjoint, license: MIT in HF card / academic research use)",
            "visual_features": "lzcn/outfit-datasets (HF pre-extracted ResNet-34 LMDB features for Polyvore Outfits)",
        },
        "metadataTotalItems": len(meta),
        "semanticCategoryCounts": dict(sem_counts.most_common()),
        "lmdb": {
            "available": lmdb_env is not None,
            "sampleKey": lmdb_sample_key_fmt,
            "featureDim": lmdb_dim,
            "dtype": lmdb_dtype,
        },
        "splits": {},
    }

    apparel_cats = {"tops", "bottoms", "outerwear"}

    for sp in ("train", "valid", "test"):
        outfits = load_json(f"disjoint_{sp}.json")
        fitb = load_json(f"disjoint_fill_in_blank_{sp}.json")
        id_map = {}
        items = set()
        for o in outfits:
            sid = str(o["set_id"])
            for it in o["items"]:
                iid = str(it["item_id"])
                idx = it["index"]
                id_map[f"{sid}_{idx}"] = iid
                items.add(iid)
        split_items[sp] = items

        has_meta = sum(1 for iid in items if iid in meta)
        has_title = sum(
            1
            for iid in items
            if iid in meta and bool((meta[iid].get("title") or meta[iid].get("url_name") or "").strip())
        )
        has_desc = sum(
            1 for iid in items if iid in meta and bool((meta[iid].get("description") or "").strip())
        )
        has_cat = sum(
            1 for iid in items if iid in meta and bool(str(meta[iid].get("category_id") or "").strip())
        )

        lmdb_hits = 0
        lmdb_key_suffix = ""
        if lmdb_env is not None:
            with lmdb_env.begin() as txn:
                # detect suffix like ".jpg" or raw item_id
                sample_iid = next(iter(items))
                if txn.get(sample_iid.encode("utf-8")) is not None:
                    lmdb_key_suffix = ""
                elif txn.get(f"{sample_iid}.jpg".encode("utf-8")) is not None:
                    lmdb_key_suffix = ".jpg"
                for iid in items:
                    if txn.get(f"{iid}{lmdb_key_suffix}".encode("utf-8")) is not None:
                        lmdb_hits += 1

        # Audit FITB questions
        fitb_total = len(fitb)
        fitb_resolved = 0
        fitb_missing_id = 0
        fitb_missing_meta = 0
        fitb_missing_lmdb = 0
        fitb_unique_gold = 0
        fitb_apparel_target = 0
        fitb_apparel_all_ctx_present = 0
        fitb_apparel_4cand_same_cat = 0
        gold_pos_counts = collections.Counter()

        txn = lmdb_env.begin() if lmdb_env is not None else None
        for q in fitb:
            q_keys = q["question"]
            a_keys = q["answers"]
            q_ids = [id_map.get(k) for k in q_keys]
            a_ids = [id_map.get(k) for k in a_keys]
            if any(x is None for x in q_ids) or any(x is None for x in a_ids):
                fitb_missing_id += 1
                continue
            set_prefix = q_keys[0].split("_")[0]
            gold_indices = [i for i, k in enumerate(a_keys) if k.split("_")[0] == set_prefix]
            if len(gold_indices) != 1:
                continue
            gold_idx = gold_indices[0]
            fitb_unique_gold += 1
            gold_pos_counts[gold_idx] += 1

            all_ids = q_ids + a_ids
            if any(iid not in meta for iid in all_ids):
                fitb_missing_meta += 1
                continue
            if txn is not None:
                if any(txn.get(f"{iid}{lmdb_key_suffix}".encode("utf-8")) is None for iid in all_ids):
                    fitb_missing_lmdb += 1
                    continue
            fitb_resolved += 1

            g_cat = meta[a_ids[gold_idx]].get("semantic_category", "")
            if g_cat in apparel_cats:
                fitb_apparel_target += 1
                ctx_apparel = [iid for iid in q_ids if meta[iid].get("semantic_category", "") in apparel_cats]
                if len(ctx_apparel) >= 1:
                    fitb_apparel_all_ctx_present += 1
                if all(meta[cid].get("semantic_category", "") in apparel_cats for cid in a_ids):
                    fitb_apparel_4cand_same_cat += 1

        if txn is not None:
            txn.abort()

        sp_info = {
            "outfits": len(outfits),
            "uniqueItems": len(items),
            "metadataCoverage": has_meta,
            "metadataCoverageRate": round(has_meta / max(1, len(items)), 6),
            "titleOrUrlNameCoverage": has_title,
            "titleOrUrlNameCoverageRate": round(has_title / max(1, len(items)), 6),
            "descriptionCoverage": has_desc,
            "categoryIdCoverage": has_cat,
            "lmdbVisualCoverage": lmdb_hits if lmdb_env is not None else None,
            "lmdbVisualCoverageRate": round(lmdb_hits / max(1, len(items)), 6) if lmdb_env is not None else None,
            "lmdbKeySuffix": lmdb_key_suffix if lmdb_env is not None else None,
            "fitbTotal": fitb_total,
            "fitbUniqueGold": fitb_unique_gold,
            "fitbResolvedAllFeatures": fitb_resolved,
            "fitbExcludedMissingId": fitb_missing_id,
            "fitbExcludedMissingMeta": fitb_missing_meta,
            "fitbExcludedMissingVisual": fitb_missing_lmdb,
            "fitbApparelTargetCount": fitb_apparel_target,
            "fitbApparelTargetWithApparelCtxCount": fitb_apparel_all_ctx_present,
            "fitbApparelAll4CandsApparelCount": fitb_apparel_4cand_same_cat,
            "rawGoldPositionCounts": dict(sorted(gold_pos_counts.items())),
        }
        summary["splits"][sp] = sp_info
        print(f"\n[{sp}]", json.dumps(sp_info, ensure_ascii=False))

    overlaps = {
        "train_valid": len(split_items["train"] & split_items["valid"]),
        "train_test": len(split_items["train"] & split_items["test"]),
        "valid_test": len(split_items["valid"] & split_items["test"]),
    }
    summary["disjointItemOverlaps"] = overlaps
    print("\nDisjoint overlaps:", overlaps)

    out_path = os.path.join("eval", "v06_dataset_alignment.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"Saved {out_path}")


if __name__ == "__main__":
    main()
