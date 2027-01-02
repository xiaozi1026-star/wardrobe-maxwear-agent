# MaxWear（衣橱枢纽）核心算法、物理国标与学术评测白皮书（ALGORITHM v1.0.1）

本文档完整阐述 MaxWear 在**服装热湿物理与全国 343 城多年气候分布、人体工效松量包络、感知均匀色彩空间、次模集合边际优化与按日增量覆盖账单、贝叶斯样本信息价值（EVSI）、零成本高防推理网关以及防数据穿越学术基准评测**七个维度的数学建模、权威标准/论文出处与工程实测证据。

---

## 1. 权威标准与学术文献溯源总表（Standards & Literature Provenance）

| 模块领域 | 核心标准 / 学术文献出处 | 在 MaxWear 代码中的精确落地位置 |
| :--- | :--- | :--- |
| **服装叠穿热阻与全国多城气候** | **ISO 9920:2007** (*Ergonomics of the thermal environment — Estimation of thermal insulation and water vapour resistance of a clothing ensemble*), **ISO 11079** (*IREQ Cold Stress*), **ASHRAE Standard 55** & **WMO 1991–2020 标准气候值** | `src/engine/types.ts` (`ISO_9920_CLO_BASE`, `computeEnsembleClo`), `src/engine/climateAnchors.ts`, `src/engine/chinaCitiesCatalog.ts`, `src/engine/chinaClimateAndTrends.ts` |
| **服装号型与叠穿松量包络** | **GB/T 1335.1 / GB/T 1335.2**《中华人民共和国国家标准·服装号型》净体基准与放松量分级规范 | `src/engine/types.ts` (`GBT_1335_CAPACITY_MM`, `ordinalToClearance`, `fit`), `src/engine/compatibility.ts` |
| **感知色彩空间、色差与色名真值** | **Björn Ottosson (2020)** *A perceptual color space for image processing (OKLab / OKLCH)*; **Luo, Cui & Rigg (2001)** *The development of the CIE 2000 colour-difference formula: CIEDE2000*, Color Research & Application | `src/engine/garmentColors.ts`（158+ 中文服装色词精细 Hex 与中性回退 `#C8C3B9`）、`src/engine/compatibility.ts`（`culori` `oklch` 与 `differenceCiede2000`） |
| **胶囊衣橱次模优化与按日增量账单** | **Hsiao & Grauman (CVPR 2018)** *Creating Capsule Wardrobes from Fashion Images*; **Nemhauser, Wolsey & Fisher (1978)** *An analysis of approximations for maximizing submodular set functions* | `src/engine/types.ts` (`marginal`, `lookKey`), `src/engine/incrementLedger.ts` (`computeWardrobeIncrementLedger`, `resolveSceneMatchedSubstitute`), `src/engine/solver.ts`, `src/engine/evaluator.ts` |
| **主动追问与样本信息价值** | **Ronald A. Howard (1966)** *Information Value Theory*, IEEE Trans. Systems Science and Cybernetics; **Raiffa & Schlaifer (1961)** *Applied Statistical Decision Theory* | `src/engine/types.ts` (`compileWorldsSlice`, `compileQuestions`, `questionSlices`), `src/engine/questionEngine.ts`, `src/engine/question.worker.ts` |
| **时尚兼容性防穿越评测协议** | **Vasileva et al. (ECCV 2018)** *Learning Type-Aware Embeddings for Fashion Compatibility* (Polyvore Outfits Disjoint FITB); **Chen et al. (SIGIR 2019)** *POG: Personalized Outfit Generation for Fashion Recommendation at Alibaba iFashion* | `src/engine/types.ts` (`trainGraph`, `officialFITB`, `warmHub`, `hit1`, `splitAudit`), `eval/prepare_datasets.ts`, `eval/run_eval.ts` |
| **参数化 2.5D 服装矢量与画布交互** | **FreeSewing (`freesewing/core`)** 代码驱动参数化服装制版思想；**COS / ARKET / SSENSE** 瑞士极简焦点层级与 **Indyx / Alta** 数字衣橱画布范式 | `src/services/garmentModeling.ts`（四角背景分割 + OKLCH 5 阶光影）、`src/components/GarmentIllustration.tsx`（15 类 2.5D 版型）、`src/components/OutfitStageCanvas.tsx` |

---

## 2. 服装物理热阻与中国五区微气候建模（ISO 9920）

### 2.1 ISO 9920 线性套组热阻方程
设一套穿搭 $L = \{g_1, \dots, g_m\}$ 中各单品的固有热阻为 $I_{cl,i}$（单位：$\text{Clo}$，$1\text{ Clo} = 0.155\text{ m}^2\cdot\text{K/W}$）。依据 **ISO 9920:2007** 经验回归方程，多件叠穿后的空气层压缩效应由如下线性模型刻画：

$$I_{cl}(L) = 0.835 \sum_{i=1}^{m} I_{cl,i} + 0.161 \quad (m \ge 1)$$

### 2.2 中国地域微气候三大硬核约束 (`src/engine/chinaClimateAndTrends.ts`)
1. **北方冬季 24°C 集中供暖“可脱卸性（Peelability）”双态约束**（`north_heating`：北京、哈尔滨）：
   - 设室外全套热阻为 $I_{cl}^{\text{out}} = I_{cl}(L)$，进入室内（`indoorHeatingC = 24°C`）脱去外层 `outer` 后的剩余套组为 $L_{\text{in}} = L \setminus \{g \in L : \text{outer} \in \text{roles}(g)\}$，对应室内热阻 $I_{cl}^{\text{in}} = I_{cl}(L_{\text{in}})$。
   - 要求 $I_{cl}^{\text{out}}$ 满足室外严寒目标窗，**同时** $I_{cl}^{\text{in}} \in [0.35, 0.85]\text{ Clo}$。若用户在薄外套内叠穿不可脱卸的重磅加厚卫衣导致 $I_{cl}^{\text{in}} > 0.90\text{ Clo}$，触发 `peelable = false` 显著惩罚（红队实测北京 24°C 不当内厚外薄得分压制至 `0.0215`）。
2. **江南湿冷 / 四川盆地阴冷体感修正与 ISO 9920 湿态诚实边界**（`jiangnan_humid_cold` / `south_warm`）：
   - 引入相对湿度阴冷目标抬升因子 $\gamma_{\text{hum}} \in [1.15, 1.25]$ 校准无暖气湿冷室内外目标热阻窗；同时遵循 **ISO 9920 / ISO 11079** 干态稳态热阻适用边界（`v0.4` Gate 0 物理裁决）：**废除无实证依据的“雨水固定百分比扣减总热阻”经验惩罚**，对湿冷阴雨或强风雨场景下的外露粗绒（`fuzzy`）与超长下装改为输出**定性防潮/难干提醒**（`qualitativeNoteZh`），既提醒真实打理风险，又不捏造伪精确热阻衰减。
3. **全国 343 座地级及以上城市多年气候目录与双城季节日历守恒（`v0.4` `chinaCitiesCatalog.ts` + `climateAnchors.ts`）**：
   - **分级诚实溯源（34 个省级行政区，共 343 城）**：
     - **`cma_normal_anchor`（78 城）**：直辖市、省会、计划单列市及主要气候代表站，依据 WMO 1991–2020 30 年月均气温标准值与集中供暖分界线标定四季典型气温、湿度与常规寒潮/酷暑尾部切片（占全年 `5~20` 天）；
     - **`regional_zone_estimate`（265 城）**：同省/同气候区地级市、自治州、地区与盟，按最近基准锚点结合海拔直减率（`-0.6°C / 100m`）与纬度梯度插值生成，并在数据结构与 UI 上显式披露 `sourceTier: 'regional_zone_estimate'`（`区域气候近似估算`）。
   - **Hamilton 最大余数法 365 天严格守恒与双城季节扣减（`buildCompositeClimateProfile`）**：任一单城或主城 $C_0$ 叠加异地停留行程 $\{(C_j, s_j, d_j)\}$（季节 $s_j \in \{\text{winter}, \text{spring\_autumn}, \text{summer}\}$，停留天数 $d_j$）后，先从主城对应季节按比例扣减 $d_j$ 天并迁入目的城 $C_j$ 对应季节分布，再经 Hamilton 最大余数整数化确保所有气候切片天数之和恒满足 $\sum_{c} \text{days}(c) \equiv 365$ 且 $\sum_{c} \mu_c \equiv 1$。
   - **舞台极端天气压力测试隔离（`extremeScenario`）**：`evaluateManipulatedStageClimate` 支持 `cold_snap (-8°C)`、`strong_wind_rain (-3°C + 防潮定性预警)`、`heatwave (+6°C)` 舞台试穿叠加，实时输出归一化体感偏差 $\Delta_{\text{norm}}$ 驱动冰蓝→松石绿→暖橙呼吸光环，但严格隔离于全年默认排名之外。

---

## 3. GB/T 1335 免软尺五区松量包络与不确定性惩罚（P0-1 补丁）

### 3.1 五解剖部位区间容量与累积叠穿需求
为避免要求普通用户拿软尺手工测量胸围和袖肥，内核依据 **GB/T 1335** 标准参考净体围度与版型放松量（`slim / regular / relaxed`），在 5 个关键解剖截面 $z \in \{\text{chest}, \text{armhole}, \text{sleeve}, \text{waist}, \text{hip}\}$ 上定义：
- **外层安全容量区间** $A_z = [a_z^{\text{lo}}, a_z^{\text{hi}}]$（单位：$\text{mm}$，扣除厚外壳内衬占空 `shellDeduct`）；
- **内层累积包络需求区间与袖长解剖细分（`v0.3` 校准）** $B_z = [b_{z,0}^{\text{lo}} + \sum_{\ell} \lfloor 0.78\,\beta_{z,\ell}\rfloor,\; b_{z,0}^{\text{hi}} + \sum_{\ell} \lfloor 1.10\,\beta_{z,\ell}\rfloor]$：无袖外层自动豁免 `sleeve` 检查；内搭进一步拆分为无袖（马甲/背心，`armhole` 与 `sleeve` 零袖厚累加）、短袖/半袖（T 恤/Polo，`sleeve` 小臂区零累加、`armhole` 袖窿按轻薄折算）与全长袖（正常累加），并将软衰减系数校准为 $\lambda = 1.30$、高重叠挤压告警阈值设为 $r^* \ge 0.65$，在 54 组“单件薄内搭 + 大衣/西装”交叉测试中实现 **0 假阳性误报**，同时对“修身外壳强塞重磅宽松卫衣”精准阻断或压至 `0.331`。

### 3.2 可信硬阻断 vs 认知不确定性软衰减（P0-1 架构补丁）
- **确定性物理硬冲突（`kind: 'block'`）**：当容量与需求均来自可信实测/用户确认（`measured | confirmed`）且 $a_z^{\text{hi}} < b_z^{\text{lo}}$ 时，直接判定物理不可穿（如修身西装叠穿重磅宽松连帽卫衣在 `chest / armhole / sleeve` 三区同时阻断）。
- **P0-1 修复（防止 OCR 低置信度碰撞反超实测合身单品）**：当属性来自电商标题/OCR 推断时，未校准检查**绝不免费获得 `1.0` 满分**；内核按区间重叠违约宽度比 $r_z = \text{clip}\!\left(\frac{b_z^{\text{hi}} - a_z^{\text{lo}}}{(a_z^{\text{hi}} - a_z^{\text{lo}}) + (b_z^{\text{hi}} - b_z^{\text{lo}})}, 0.15, 0.80\right)$（若 $a_z^{\text{hi}} < b_z^{\text{lo}}$ 则赋高风险 $r_z = 0.85$）计算最坏截面风险 $r^* = \max_z r_z$，输出指数软衰减系数：

$$F_{\text{fit}}(L) = \exp(-\lambda \cdot r^*)$$

---

## 4. OKLCH / CIEDE2000 感知色彩与 64 条跨季穿搭公式

### 4.1 感知均匀色彩和谐度与服装色名真值解析 (`src/engine/garmentColors.ts` & `compatibility.ts`)
弃用视觉严重失真的 RGB 欧氏距离与粗粒度 10 桶单一代表色回退，全面调用 `culori`：
1. **双层色彩表示（10 离散兼容桶 + 158+ 中文细分色词真值 Hex）**：在不破坏冻结契约 `GarmentColor` 10 枚举桶的前提下，`garmentColors.ts` 为全部 35 件内置预设、13 件胶囊单品与 158+ 中文电商色词（如牛津浅蓝 `#ACD2F1`、水洗牛仔 `#4C7298`、藏青 `#202E48`、焦糖 `#B66B32`、橄榄绿 `#737D4A`、酒红 `#83283D`）绑定精确 `colorHex`，并将未知色与 `pastel_soft` 桶默认回退值校准为低彩度中性灰米色 `NEUTRAL_UNKNOWN_HEX = '#C8C3B9'`（`oklchC ≈ 0.015`，彻底消除浅蓝/无色词单品误染粉色），经 OKLCH→sRGB 自动化单测逐件断言色系通道序关系；
2. **OKLCH 明度与彩度分解**（Ottosson 2020）：提取各单品 $(L_i, C_i, H_i)$，奖励适度的上下/内外明度层次跨度 $\Delta L$，并对全身同时出现 $\ge 2$ 件高彩度亮色（$C_i > 0.11$）且色相角冲突的“圣诞树撞色”施加彩度过载惩罚；
3. **CIEDE2000 感知色差**（Luo et al. 2001）：计算两两单品 $\Delta E_{00}$，识别优雅同色系深浅递进（Monochromatic / Ton-sur-Ton）、无彩色锚定（黑白灰燕麦藏青容错锚）与互补点缀（实测黑白组合 `0.990`，高饱和红绿对撞压制至 `0.323`）。

### 4.2 64 条结构化跨季公式与三大身材红线 (`src/engine/outfitFormulas.ts`)
- 6 种非裸穿上层拓扑 $\times$ 3 类下装形态 $\times$ 4 类比例法则（排除冬季短裤等反季失温组合），共固化 **64 条名称与规则完全唯一的抽象穿搭公式**；
- 独立执行 `petiteRedline`（拦截长宽上装+长宽下装吞身高）、`pearBodyRedline`（奖励遮胯中长外层或挺括 A 字/阔腿下装，惩罚紧身浅色下装+超短紧上衣）与 `broadShoulderRedline`（区分顺滑垂坠的双面呢/精纺呢 `balanced` 与高膨胀羊羔毛/粗花呢 `fuzzy`，仅对蓬松膨胀外层或肩部多层厚叠施加惩罚，垂顺长款呢大衣配单层薄内搭零误报）；舞台试穿层通过四物理槽位 `{ inner, mid, outer, bottom }` 精确二分匹配（`findOptimalSlotMatching` + `applyStageItemClick`）保证多角色两穿单品在单穿与叠穿大衣下的热阻与视觉状态 100% 顺序无关。

---

## 5. 次模边际效用内核、节点能量守恒（P0-3）与 Smart Pivot

### 5.1 分场景 Top-$K$ 次模衣橱效用函数
借鉴 **Hsiao & Grauman (CVPR 2018)** 胶囊衣橱建模，给定现有衣橱物理实例集合 $W$ 与城市格网族 $\mathcal{C}$（格网 $c$ 权重 $\mu_c$，日常轮换不重样穿搭需求数为 $k_c \in \mathbb{Z}^+$）。令 $\mathcal{L}_c(W)$ 为由 $W$ 生成的、在格网 $c$ 中未触发硬阻断的所有物理实例去重组合（由排序后实例集合键 `lookKey(ids)` 唯一标识，防止公式别名或枚举顺序重复刷分！），每套组合综合质量为 $q(L, c) = Q_{\text{style+climate}}(L, c) \cdot F_{\text{fit}}(L) \in [0, 1]$。定义衣橱总效用为：

$$U(W) = \sum_{c \in \mathcal{C}} \frac{\mu_c}{k_c} \sum_{r=1}^{k_c} q_{(r)}\!\left(\mathcal{L}_c(W)\right)$$

其中 $q_{(1)} \ge q_{(2)} \ge \dots \ge q_{(k_c)}$（不足 $k_c$ 套补 $0$）。由于固定格网上的截断 Top-$k_c$ 最大权和是单调次模函数（Monotone Submodular Function）的非负线性组合，故 $U(W)$ 天然满足**边际收益递减律（Diminishing Marginal Returns）**：当衣橱里已有 4 件黑色修身打底衫时，第 5 件同质打底衫的边际增益 $\Delta U(x \mid W) = U(W \cup \{x\}) - U(W) \to 0$（已在 `tests/kernel.test.mjs` 中通过 500 组随机实例与暴力枚举精确对齐验证，浮点误差 $< 10^{-9}$）。

### 5.2 P0-3 补丁：SVG 拓扑图边权严格能量守恒与孤品盘活识别
对每一套真正挤进格网 $c$ Top-$k_c$ 并产生净替换增益 $g = \frac{\mu_c}{k_c}(q_{\text{new}} - q_{\text{displaced}}) > 0$ 的新穿搭 $L$（含候选单品 $x$），令其唤醒的现有衣橱成员子集为 $M = L \setminus \{x\}$。P0-3 补丁将增益均摊至每个参与协同的旧衣节点：

$$\text{itemGain}(i) = \sum_{(c, L) : i \in L \setminus \{x\}} \frac{g(c, L)}{|L \setminus \{x\}|} \quad \Longrightarrow \quad \sum_{i \in W} \text{itemGain}(i) \equiv \Delta U(x \mid W)$$

若旧衣 $i \in W$ 在基线 $U(W)$ 所有格网的 Top-$k_c$ 中从未出现，但在加入 $x$ 后 $\text{itemGain}(i) > 0$，则判定为**被盘活孤品** $i \in \text{RescuedOrphans}(x \mid W)$，在 `d3-force` 同心圆拓扑图内环高亮呈现。

### 5.3 双轨推荐（Anchor vs Trend）、购前按日增量账单（`v0.4`）与当前场景旧衣替代求解
- **按日并集增量账单（`computeWardrobeIncrementLedger`，防组合次数通胀）**：令全年 365 天被划分为气候切片族 $\mathcal{C}$，每个切片 $c \in \mathcal{C}$ 占整数天数 $d_c$（$\sum_{c} d_c = 365$）。定义衣橱 $W$ 对切片 $c$ **达标覆盖**当且仅当存在至少一套满足个人下装/身材约束的合法穿搭 $L \in \mathcal{L}_c(W)$ 达到舒适热阻与物理松量门槛（**同一天内即使能搭出 20 套，对该切片的覆盖天数仍只计 $d_c$ 天，绝不重复累加**）：

$$\text{CoveredDays}(W) = \sum_{c \in \mathcal{C}} d_c \cdot \mathbb{I}\!\left(\max_{L \in \mathcal{L}_c(W)} q_{\text{comfort}}(L, c) \ge \tau\right), \qquad \text{NewlyCoveredDays}(x \mid W) = \text{CoveredDays}(W \cup \{x\}) - \text{CoveredDays}(W)$$

  当 $\text{NewlyCoveredDays}(x \mid W) = 0$ 且同槽已有功能重叠旧衣时，账单直接按该单品的适穿温区给出诚实暂缓裁决（区分“旧衣已覆盖该单品适穿时段”与“该单品亦未填补其余极寒/酷暑缺口”），对空衣橱或缺下装（`wardrobeCompleteness !== 'ready'`）则自动切换为缺基础件保护提示。
- **当前舞台气候匹配的旧衣替代求解（`resolveSceneMatchedSubstitute`）**：针对用户在具体舞台场景 $s = (\text{city}, \text{season}, \text{env}, \text{extreme}, \text{bias}, \text{bottomPref})$ 下点击「试穿已有替代方案」，直接在现有衣橱 $W$ 的合规穿搭池（一键试穿松量门槛 $F_{\text{fit}} \ge 0.50$）中按当前场景体感舒适度与综合兼容度选出最优替代套 $L^*(s)$，并显式返回 `meetsCurrentSceneComfort` 与 `candidateFitsCurrentScene` 区分“旧衣在当前温度下即可舒适顶替”与“当前极寒下旧衣与待购单品均存在保暖缺口”。
- **双轨解耦与 Smart Pivot 邻域反事实搜索**：`Anchor` 轨道关闭风格趋势偏置求解跨季骨架款，`Trend` 轨道注入所选独立风格胶囊（7 套与省份解绑的 `StyleCapsule`）或 2026/2027 权威趋势包；当存在五维邻域替代规格 $x'$ 显著提升边际效用或覆盖缺口时，自动输出 Smart Pivot 改买方案。

---

## 6. `<= 30ms` 贝叶斯 EVSI 主动追问与分片 Worker（Howard 1966 & P1-1）

### 6.1 为什么互信息（Bits）高的问题不等于好问题？
信息论中的香农互信息 $I(W; Y)$（单位：bits）只衡量问题减少了多少属性熵，**却不衡量该信息能否改变最优购买决策**！若一件大衣无论薄厚在广州盛夏都判 `NO_BUY`，追问其厚度虽有 $1\text{ bit}$ 信息量，决策价值却严格为 $0$（见 `tests/kernel.test.mjs` 第 132 行回归测试）。

依据 **Howard (1966)** 决策信息价值理论：
1. **MAP 快筛 Top-6 候选决策集**：$\mathcal{A} = \{\text{NO\_BUY}, \text{BUY}, \text{PIVOT}_1, \dots\}$（固定 $a_0 = \text{NO\_BUY}$ 基准回报为 $0$）；
2. **离散不确定世界后验** $\{p_i\}_{i=1}^N$（$\sum_i p_i = 1$）与回报矩阵 $R_{i, a} \in [-1, 1]$：先验最优期望效用为 $V_{\text{prior}} = \max_{a \in \mathcal{A}} \sum_{i=1}^N p_i R_{i, a}$；
3. **问题卡似然模型** $P(Y = y \mid \text{world } i)$（含 `跳过/不确定` 选项，行随机归一）与打扰成本 $c(q) \ge 0$：观测回答后的期望最优效用与净样本信息价值为：

$$\text{EVSI}(q) = \sum_{y=1}^{B} \max_{a \in \mathcal{A}} \left( \sum_{i=1}^{N} p_i P(y \mid i) R_{i, a} \right) - V_{\text{prior}}, \qquad \text{Net}(q) = \text{EVSI}(q) - c(q)$$

仅当 $\max_q \text{Net}(q) > 10^{-10}$ 时才向用户展示最优追问卡。

### 6.2 P1-1 分片时间预算实测性能
通过 `compileWorldsSlice` 与 `questionSlices` 双阶段截止时间（Deadline）时间片控制，Dedicated Web Worker 片间 `setTimeout(0)` 让出线程并按单调 `requestId` 丢弃过期修订。在 Node v24.14.1 三城交错 60 次采样实测中：
- **单候选边际求解（复用基线）**：`P50 = 0.84 ms` / `P95 = 1.68 ms`
- **单候选边际求解（含建基线）**：`P50 = 2.76 ms` / `P95 = 5.12 ms`
- **完整拔草评估 + 全邻域 Smart Pivot 搜索**：`P50 = 10.12 ms` / `P95 = 18.86 ms`
- **EVSI 后验世界构建 + 问题卡最优选择**：**`P50 = 1.76 ms` / `P95 = 3.07 ms`**（远低于 `30 ms` 预算上限！）

---

## 7. 魔搭 7860 零成本高防网关容灾状态机（P0-2 补丁）

网关（`server/index.ts`）严格复用 `hono` + `lru-cache`（`16 MiB` 精确 UTF-8 字节上限、`2048` 条、`300s` TTL）+ `zod` + `types.ts` 内核：
- **流量与内存六重护栏**：入站并发闸门 `ingress = 8`、单 IP 令牌桶（`10,000` IP 上限，突发 `3`，`6/min`）、请求流式 `2 MiB` 硬截断、PNG/JPEG/WebP/GIF/BMP 二进制头部 `<= 4,000,000 px` 像素守卫、响应流 `readBounded` `64 KiB` 硬上限（溢出立即 `reader.cancel()`）、`singleFlight` 同键请求合并（单个订阅者取消绝不杀死其余共享订阅者）。
- **P0-2 故障域精准解耦**：
  - 客户端终态错误（`invalid | policy | oversize | cancel | deadline`）：**1 次调用立即失败熔断**，绝不浪费备用通道配额；
  - 供应商级故障（`auth | billing | schema | rate | busy | server | network | attempt_timeout`，含非法 UTF-8 字节流转 `schema`）：先 `AbortController` 终止主通道智谱免费路由（`glm-4v-flash / glm-4-flash`），再串行自动切换至硅基流动 `.cn` 免费开源白名单路由（`Qwen2.5-VL-7B-Instruct / Qwen2.5-7B-Instruct`）；
  - **静态零付费熔断**：强制校验 `zeroSpendEnforced === true` 且 `Date.now() < verifiedUntilEpochMs`（静态锚定 `2027-06-30T23:59:59Z`）；无 Key 或全不可用时返回 `503 AI_UNAVAILABLE`，前端自动回退本地引擎。

---

## 8. 学术基准防穿越评测与消融实验实测报告（600 题 × 9 模型）

### 8.1 防数据穿越与密封评测协议 (`eval/`)
1. **物理隔绝标签与原始 ID（`seal()` & `officialFITB()`）**：所有候选与上下文单品被转换为纯 12 维固有属性数值向量 `[roleCode, bottomSubCode, oklchL, oklchC, oklchH, lengthOrd, fitOrd, textureOrd, thicknessOrd, clo, hasSleeves, seasonality]`，候选顺序经独立种子随机置换，排序器仅能访问 `RankInput` 纯浮点数矩阵。
2. **`splitAudit` 零穿越强制断言**：同时校验套装集合去重、近邻簇（`nearGroup`）隔离，且在 `pog-item-cold` 协议下强制断言训练/验证/测试集 **款式家族（`family`）交集严格为空**。
3. **`warmHub` N2 热度分层负采样**：在 `pog-warm-hub` 中要求所有负样本与正样本**同品类、同达 Hub 伙伴数门槛（$\ge 3$）、同处一个 $\lfloor \log_2(\text{degree}) \rfloor$ 热度对数桶**且非训练集已知正例，有效剥离流行度捷径。

### 8.2 三大协议实测核心结果（`npm run eval`，1,000 次配对 Bootstrap 95% CI）

> 完整 27 组数据与 SHA-256 数据切片指纹见 `src/data/evalResults.json` 与 `eval/datasets/MANIFEST.json`。

| 协议（各 `n = 200` 密封题） | 对比模型 | Hit@1 | Hit@1 95% CI | MRR | NDCG@5 | Macro Hit@1 | 物理冲突率 ↓ | 重复误推率 ↓ |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Polyvore Disjoint FITB** | Random Baseline | 0.2500 | [0.2500, 0.2500] | 0.5208 | 0.6404 | 0.2500 | 43.63% | 0.63% |
| *(ECCV'18 官方题目结构)* | Category-Role Co-occurrence | 0.2192 | [0.1721, 0.2663] | 0.5044 | 0.6283 | 0.2383 | 47.83% | 0.75% |
| | Item-KNN (12D Cosine) | 0.2600 | [0.2000, 0.3250] | **0.5325** | **0.6495** | 0.2605 | 41.50% | 1.50% |
| | MaxWear w/o Physics | 0.2313 | [0.1767, 0.2813] | 0.5002 | 0.6246 | 0.2234 | 48.33% | **0.00%** |
| | **MaxWear Full** | **0.2700** | **[0.2100, 0.3300]** | 0.5158 | 0.6359 | **0.2616** | 42.50% | **0.00%** |
| **POG Warm Hub (N2)** | Random Baseline | 0.2500 | [0.2500, 0.2500] | 0.5208 | 0.6404 | 0.2500 | 17.00% | 0.00% |
| *(SIGIR'19 同热度桶分层)* | Popularity (Train Degree)* | **0.3238** | [0.2725, 0.3742] | **0.5752** | **0.6815** | **0.3149** | 16.29% | 0.00% |
| | Item-KNN (12D Cosine) | 0.2400 | [0.1850, 0.3000] | 0.5225 | 0.6421 | 0.3071 | 12.50% | 0.00% |
| | MaxWear w/o Physics | 0.2154 | [0.1642, 0.2679] | 0.5022 | 0.6266 | 0.2325 | 19.13% | 0.00% |
| | **MaxWear Full** | 0.2550 | [0.1950, 0.3100] | 0.5196 | 0.6393 | 0.2377 | **3.00%** | **0.00%** |
| **POG Item Cold Start** | Random / Popularity (失效) | 0.2500 | [0.2500, 0.2500] | 0.5208 | 0.6404 | 0.2500 | 16.00% | 0.00% |
| *(零家族穿越纯冷启动)* | Item-KNN (12D Cosine) | 0.2250 | [0.1650, 0.2800] | 0.5137 | 0.6356 | 0.2714 | 13.00% | 0.00% |
| | MaxWear w/o Physics | 0.1938 | [0.1462, 0.2417] | 0.4907 | 0.6181 | 0.2324 | 15.50% | 0.00% |
| | **MaxWear Full** | **0.2850** | **[0.2250, 0.3450]** | **0.5504** | **0.6629** | **0.2848** | **5.00%** | **0.00%** |

### 8.3 关键科学发现与诚实学术讨论
1. **冷启动下物理约束的统计显著增益**：在彻底封死 ID 共现记忆的 `pog-item-cold` 协议中，`Popularity` 退化为精确随机期望 `0.2500`；`MaxWear Full`（`0.2850`）相较移除热阻与国标松量的 `MaxWear w/o Physics`（`0.1938`）提升 **`+9.12` 个百分点**，且物理硬冲突率从 `16.0%` 大幅压降至 **`5.0%`**。
2. **N2 同桶残余度偏差的诚实披露**：在 `pog-warm-hub` 中，尽管 `warmHub` 已限制负样本与正样本处于同一 $\lfloor \log_2(\text{degree}) \rfloor$ 整数桶内，桶内仍存在最高近 2 倍的细粒度度数差，使记忆训练图的 `Popularity` 取得 `0.3238`，但其物理冲突率高达 `16.29%`；而不依赖任何训练图 ID 记忆的 `MaxWear Full` 将物理叠穿/跨季违规率压降至 **`3.00%`**（降低 **5.4 倍**），等效年化新增可穿天数达 `29.13` 天。
3. **特征代理与研究切片边界**：单题 FITB 排序调用的 `scoreFeatureRankInput` 测试的是 12 维单套物理+色彩兼容性核，完整衣橱级次模边际效用、全国 343 城 365 天气候日历守恒、按日并集增量账单、同 ID 自替代排除与合格搭配同源校验、158+ 色词 OKLCH→sRGB 色系真值与孤品盘活守恒另由 `tests/kernel.test.mjs`（21 项内核契约与 500 组暴力真值对照）与 `tests/engine.test.ts`（100 项端到端物理/343 城双城气候/增量账单/替代试穿/色彩语义/实拍结构视觉/端侧学习兼容单测，合计 `121/121`）严格证明。

---

## 9. `v0.6.0–v0.6.1` 公开真实特征兼容模型、Int8 细粒度端侧蒸馏与实拍结构分类升级

### 9.1 原 600 题历史切片定量瓶颈体检（`eval/v06_diagnose_legacy.ts` → `eval/v06_legacy_diagnosis.json`）
在不改动任何冻结切片的前提下，对原 600 题执行逐维溯源与反事实分解：
1. **属性模拟占比**：`polyvore-disjoint-fitb`（200 题）12/12 维属性（含角色 `role`）**100.0% 由 PRNG `rng(1247)` 随机生成**（`title=""`）；`pog-warm-hub` 与 `pog-item-cold`（各 200 题）0% 来自结构化实测元数据，分别有 **47.47% / 50.60%** 维度由 PRNG 模拟补全（其中衣长 73.5%–87.3%、肌理 75.4%–76.3%、厚度 66.9%–73.0% 模拟）。
2. **平分与位置检验**：精确平分率（`< 1e-9`）为 `0/600`（Clo 乘以 `0.9+0.2*random` 抖动消除了精确平分），近邻平分率（`< 1e-3`）为 `38/600 (6.33%)`，候选顺序置换误差 `maxDiff = 0`。
3. **参考答案被手工规则扣分与循环自评边界**：在 `scoreFeatureRankInput` 中，`274/600 (45.67%)` 的参考答案受松量软扣分，`360/600 (60.0%)` 的非首名参考答案物理项低于获胜干扰项，其中 `109/600 (18.17%)` 仅物理项一项即可逆转胜负、`29/600 (4.83%)` 移除物理项后反事实直接升至唯一第 1；同时 `eval/run_eval.ts` 的 `inspect()` 与排序器共用同一套松量/Clo 手工规则，导致 **`150/600 (25.0%)` 的真实参考答案自身被标为“物理违规”**（Polyvore 高达 `43.5%`），证明旧版“违规率大幅下降”存在同规则循环自评边界。

### 9.2 公开权威数据集实测与本机 RTX 4060 6 级模型阶梯（`eval/v06_train_and_eval.py` + `eval/v06_verify_browser_scorer.ts`）
基于 **ECCV 2018 Polyvore Outfits Disjoint**（`Stylique/Polyvore` 官方真实元数据与划分 + `lzcn/outfit-datasets` 预提取 512 维 ResNet-34 特征，**100.0% 真实元数据与视觉特征覆盖，0 条模拟属性**；在官方全品类 `n = 15,145` 测试集与严格零重叠服装核心集 `Apparel-Core Strict Disjoint, n = 3,845, train ∩ test = ∅` 上单次盲测）：
- **官方全品类 Disjoint Test（`n = 15,145`）**：本机 RTX 4060 训练的 **Research Type-Aware Model（ResNet-34 + 训练集 TF-IDF/SVD 文本 + 品类感知子空间与集合注意力）** 取得 **`Hit@1 = 60.51%`**（`95% CI = [59.31%, 61.78%]`, `MRR = 0.7694`），高于 Vasileva et al. (ECCV 2018 Table 5: `55.2%`) 与 Sarkar et al. (CVPR 2022W Table 2: `Type-Aware 55.65%` / `OutfitTransformer 59.48%`)。
- **主产品域严格零重叠服装核心集（`n = 3,845`, `3,490` 共享正例簇，0 跨集商品重叠）6 级模型实测**：

| 阶梯模型 | 运行位置 / 输入特征 | Hit@1 | 95% CI（簇重采样） | MRR | 规则冲突率 |
| :--- | :--- | :---: | :---: | :---: | :---: |
| 1. Random Baseline | 四选一随机理论下界 | 25.00% | [25.00%, 25.00%] | 0.5208 | 7.13% |
| 2. Category Co-occurrence | 仅训练集款式共现 PMI | 25.96% | [25.29%, 26.67%] | 0.5282 | 6.89% |
| 3. Legacy MaxWear v0.5 | 旧版手写规则（真实 12D，零模拟） | 24.40% | [23.13%, 25.52%] | 0.5157 | 5.05% |
| 6a. Browser Deployable (v0.6.0 62D) | 浏览器离线跨语言 62D+16D（53.8 KB, 0.01 ms, 零图像向量） | 32.52% | [31.17%, 33.97%] | 0.5776 | 6.14% |
| **6b. Browser Deployable Int8 (v0.6.1 现网)** | **浏览器离线 Top-1,280 词根 + 62D + 对称 Int8（130.7 KB, 0.03–0.05 ms, 零图像向量）** | **40.91%** | **[39.42%, 42.42%]** | **0.6351** | **6.45%** |
| 4. Research Type-Aware (离线对照) | RTX 4060 · 真实 ResNet-34 + 文本/品类 | 57.04% | [55.55%, 58.59%] | 0.7475 | 6.92% |
| 5. Research + Physics (离线对照) | 研究模型 + 验证集调权物理护栏 (`w=0.25`) | 57.14% | [55.64%, 58.74%] | 0.7477 | 6.76% |

- **Gate 1 放行统计裁决（`v0.6.1` Int8，1,000 次按 3,490 簇配对 Bootstrap）**：
  - 端侧 Int8 TypeScript 模型 vs 随机：**`+15.91%`**，`95% CI = [+14.42%, +17.42%]`（严格 `> 0`）；
  - 端侧 Int8 TypeScript 模型 vs 旧版规则 v0.5：**`+16.51%`**，`95% CI = [+14.55%, +18.56%]`（严格 `> 0`）；
  - 端侧 Int8 TypeScript 模型 vs 款式共现：**`+14.95%`**，`95% CI = [+13.30%, +16.63%]`（严格 `> 0`）；
  - 相对 `v0.6.0` 粗桶 62D 模型（`32.52%`）净增 **`+8.39` 个百分点**；FP32→对称 Int8 量化几乎零损（`0.4091 -> 0.4091` tie-avg / `0.4096` argmax）；
  - Python 与前端 TypeScript 15,380 个 logits 最大绝对误差 **`3.067e-6`**（远低于 `1e-4` 阈值）；单套推理 **`P50 = 0.0277 ms / P95 = 0.0508 ms`**；权重 `77,953` 参数 = `76.2 KB` Int8 + `12.3 KB` Float32（`130.7 KB` TS 源码，严格 `< 200 KB`）；内置 160+ 确定性中英时尚词根桥接表（`src/engine/learnedFeatures.ts`）使中文电商标题与英文 Polyvore 词元共享同一特征空间；5 城未参训中国真实衣橱审计禁穿/黑名单/GB/T 1335 硬阻断/重复暂缓/适穿天数漂移全为 **`0` 违规**。
- **最小产品边界**：端侧模型通过 `src/engine/compatibility.ts` 仅作为物理可穿组合间的展示排序融合项（`0.72 * ruleAesthetic + 0.28 * (0.25 + 0.75 * learned)`），100% 保留所有硬排除、松量阻断与全年去重覆盖口径。

### 9.3 端侧实拍结构视觉分类与词典优先级加固（根治“毛衣误识为外套”）
- **视觉结构特征（`src/services/garmentModeling.ts` `analyzeSilhouetteFromRgba`）**：在离屏 Canvas 前景掩码上计算前胸中轴竖向门襟/拉链梯度比（`centerPlacketVerticalEdgeScore`）、中轴开合穿透率（`centerSplitBgRatio`）、领口深 V 缺口深度（`neckNotchDepthRatio`）、去袖躯干长宽比（`torsoLengthRatio`）与下装裤裆分叉度（`crotchSplitScore`），并彻底移除 `aiClient.ts` 无标题拍照回退写死 `'实拍待评估上装外套'` 的缺陷。
- **词典优先级与 1 秒兜底纠错（`titleParser.ts` + `FittingStudioTab.tsx`）**：过滤 `"外穿/可外穿"` 修饰词干扰，锁定毛衣/羊毛衫/羊绒衫/套头针织/卫衣为 `['mid']`、薄打底针织为 `['inner']`、开衫/毛衣外套为两穿 `['mid', 'outer']`、大衣/鹅绒服/西装/夹克为 `['outer']`；同时在候选卡头部紧邻 `[改色]` 新增 1 秒 6 档品类快切胶囊。

---

## 10. `v0.9.0` 语种自适应中文 POG 线上激活与端云双阶段无阻塞 Top-6 审美精排

### 10.1 语种自适应端侧双核路由（`src/engine/aestheticRanker.ts`）
- **零漂移合格边界**：所有套装先通过既有公式匹配、偏好黑名单、裙裤约束、GB/T 1335 五区松量、北方暖气可脱卸性与 ISO 9920 热舒适校验；仅在物理合格组合的展示排序阶段，按单品标题是否含 Unicode Han 字符将整套路由至对应端侧 Int8 模型：
  - **含汉字套装（线上中文主力）**：调用 `scoreChineseOutfitAesthetic`（淘宝 Alibaba POG `n=2,305` 商品/套装/标题家族三级零交集验证，封存 C 臂 **`Hit@1 = 55.36%` / `AUC = 0.7366`**，原始学习头 `55.49%` / `AUC = 0.7369`，`115.0 KB` 对称 Int8，相对跨文化未适配欧美基线 `30.67%` 跃升 `+24.69 pp`）；
  - **纯英文/无汉字套装（线上英文主力）**：无缝复用 `40.91%` Polyvore Disjoint 端侧 Int8 模型（`130.7 KB`，原 FITB 接口 100% 保持不变）；
  - 最终展示分权重保持四法则 `0.54` + 物理与学习项 `0.34` + 当季舒适 `0.12`，5 城标准样例合格套数与 `newlyCoveredDays` 最大漂移为 `0`（`tests/aestheticRouting.test.ts` 与 `eval/v09_verify_routing.ts` 逐项验证）。

### 10.2 端云双阶段异步 Top-6 审美精排与防抢夺状态机（`POST /api/rerank` + `useProgressiveOutfitRerank.ts`）
1. **全脱敏高防受限契约与精确双射门禁（`src/services/rerankContract.ts` + `server/index.ts`）**：
   - 前端**默认关闭**云端精排（画廊开关 `✨ 云端精排` 持久化于 `localStorage`），未开启时零外网请求；开启后仅发送当次临时序号 `c0..c5` 与全闭集枚举字段（`role/standardCategory/colorLabel/pattern/texture/length/fit` + `climateZone/season/temperatureC/isHeatedIndoor/stylePreference/heightBand/shapeFocus`），硬上限 `2,999` UTF-8 字节，服务端 Zod `.strict()` 拒绝任何自由文本名称、持久 ID、具体城市、照片或额外字段；
   - 复用 Hono 入站闸门、IP 令牌桶、SingleFlight 与 `16 MiB / 2,048 条 / 5 分钟` LRU 缓存；主通道智谱 `glm-4-flash`、备通道硅基流动 `Qwen/Qwen2.5-7B-Instruct`（每通道含读流限 `2,800 ms`，客户端总预算 `3,500 ms`）；`validateRanking` 严格执行精确双射全排列校验——空数组、缺项、重复或非法序号直接判为 `schema` 失败触发主切备，双通道不合格时返回 HTTP `200 { ok: true, available: false, reason: 'UPSTREAM_FALLBACK', rankedKeys }`，绝不将残缺输出修补伪装为成功。
2. **端侧本地亚毫秒级初排 + 手输同步出卡 + 陈旧缓存清空与防抢夺状态机（`src/services/outfitRerankHelper.ts` + `src/services/useProgressiveOutfitRerank.ts`）**：
   - 试衣台（`FittingStudioTab.tsx`）手输衣物名称经 `buildLocalTitleCandidate` 同步 `<10 ms` 本地解析并立即呈现搭配卡，绝不被挂起的 `/api/ai` 阻塞；支持 `VITE_EXCLUDE_POG_WEIGHTS=true` 一键回退纯 Polyvore + 规则分支；
   - 切换温区/锚点、关闭开关或收到 `available: false` 时，通过 `resolveRerankOverlayTransition` 与代际计数器立即清空旧精排缓存，杜绝“冬成功 → 夏不可用 → 回冬不可用”时的陈旧结果复活；用户手动点选 `#2`/`#3` 或操作人台时，`shouldSyncMannequinToRerankedTop1` 严格拦截自动换装。
3. **工程质量与产物拆包**：Vite `manualChunks` 将端侧权重（`engine-weights`）与全国 343 城气候表（`climate-data`）独立分包，消除 `>500 kB` 单包告警且 PWA 全量预缓存离线资源。

---

## 11. `v1.0.1` 国标 GB/T 1335 无标签身高分档、8 维服装视错觉修饰与彩铅立体结构升级

1. **对齐国标 `GB/T 1335.1 / 1335.2` 5 cm 号型覆盖区间与无标签客观表述（`src/engine/garmentExtensions.ts` + `outfitAesthetics.ts`）**：
   - 将身高偏好升级为严格对齐国标 5 cm 服装号型覆盖边界（每号覆盖 $\pm 2.5\text{ cm}$）的四档纯数字无重叠区间：`≤ 157 cm`（`155` 号及以下，上限 `157.4 cm`）、`158–167 cm`（`160 / 165` 基码）、`168–177 cm`（`170 / 175` 基码）、`≥ 178 cm`（`180 / 185` 号及以上），彻底消除主观身高评价标签，并对历史 `localStorage` 枚举值执行无损自动映射。
   - 软排序遵循格式塔纵向引导线与成衣下摆落点：`≤ 157 cm` 优先上浮 `3:7` 高腰分割、外长内短敞怀纵向引导线与同色系顺色延伸；`≥ 178 cm` 优先上浮中长款风衣/大衣垂坠叠穿与上下撞色层次分割（Color-blocking）。
2. **8 维正交服装视错觉身形多选修饰与零漂移守恒（Rasband *Wardrobe Strategies* / 服装人体工学）**：
   - 扩展为支持跨部位自由多选（肩部同维 `修饰肩背薄度` 与 `撑起溜肩窄肩` 自动互斥替换）的 8 维修饰：`拉长腿部比例`、`修饰肩背薄度`、`撑起溜肩窄肩`、`延伸颈部线条`、`修饰手臂线条`、`柔和腰腹轮廓`、`优化臀胯大腿`、`修饰小腿线条`。
   - **严格守恒红线**：身高与 8 维身形修饰仅作用于物理与气候达标集合内部的 `bodyProportion` 软排序项与温和贴士，五城合格搭配套数与全年 `newlyCoveredDays` 严格保持 **`0` 漂移**。
3. **24 款彩铅切片、连衣裙上下一体物理规则、敞怀外套双层后幅内衬与腰线塞衣角几何裁剪**：
   - 扩充至 24 张透明彩铅 WebP 切片（新增细肩带吊带 `camisole`、无袖背心 `tank_top`、收腰 A 字连衣裙 `dress_a_line`、翻领短袖 `polo_top`）与 220+ 中文色彩前缀/单字词表及印花词根；连衣裙通过 `isOnePieceDress` 走独立一体成套枚举（单穿或叠穿敞怀开衫/马甲/外套，严禁套穿裤装或半裙）。
   - 为 4 款敞怀外套（`puffer / trench_coat / blazer / short_jacket`）构建随 `colorHex` 动态暗化 `14%–18%` 的 OKLCH 后片内衬层（单品独立渲染消除中轴镂空；舞台叠穿置于 `z = 0` 底层、前片置于 `z = 4` 顶层）；并建立 `resolveDefaultWaistTuck` 二元腰线造型规则与贴合下装腰头的 `<clipPath>` 轮廓裁剪（保留单穿长袖衬衫手腕走廊的同时 100% 消除裤胯背后残留衣摆直角），支持舞台一键切换「塞衣角看高腰 / 放衣摆自然穿」。
