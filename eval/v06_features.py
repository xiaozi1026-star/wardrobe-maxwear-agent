"""
MaxWear v0.6.0 · 跨语言浏览器端侧可提取特征编码器（Python 镜像，与 src/engine/learnedFeatures.ts 严格等价）

核心约束：
1. 严禁任何随机/哈希模拟补全！未知颜色统一回落低彩度中性灰米 #C8C3B9 且 hasKnownColor=0。
2. 100% 跨语言共享语义本体（62 维单品向量 + 16 维两两交互向量）：
   - 中英文服装标题/品类共同映射至 4 层角色 × 4 下装子类 × 24 通用款式原型 (GarmentArchetype)
   - OKLab/OKLCH 连续感知色彩几何（Ottosson 2020 精确转换，与 culori 对齐）
   - 5 维物理廓形与热阻属性（长短/松紧/材质纹理/厚薄/ISO 9920 Clo/袖长）
   - 6 类面料家族 + 4 维风格正式度 + 2 维花色（中英双语正则对齐）
3. 零 ResNet/CLIP 视觉向量、零英文专有词袋、零 item_id 记忆，确保在中文真实衣橱 100% 原生可用。
"""
import math
import re
from typing import Dict, List, Optional, Sequence, Tuple

BROWSER_FEAT_DIM = 62
PAIR_FEAT_DIM = 16
NUM_ARCHETYPES = 24

NEUTRAL_UNKNOWN_HEX = "#C8C3B9"

ISO_9920_CLO_BASE = {
    "inner": {"thin": 0.14, "medium": 0.25, "thick": 0.36},
    "mid": {"thin": 0.22, "medium": 0.38, "thick": 0.56},
    "outer": {"thin": 0.28, "medium": 0.52, "thick": 0.85},
    "bottom": {"thin": 0.15, "medium": 0.25, "thick": 0.38},
}

ROLE_TO_IDX = {"inner": 0, "mid": 1, "outer": 2, "bottom": 3}
SUB_TO_IDX = {"none": 0, "pants": 1, "shorts": 2, "skirt": 3}
LEN_TO_IDX = {"cropped": 0, "regular": 1, "mid_long": 2, "long": 3}
FIT_TO_IDX = {"slim": 0, "regular": 1, "relaxed": 2}
TEX_TO_IDX = {"smooth": 0, "balanced": 1, "fuzzy": 2}
THK_TO_IDX = {"thin": 0, "medium": 1, "thick": 2}

# Bilingual color dictionary -> exact sRGB Hex (aligned with src/engine/garmentColors.ts)
# Ordered from longer/more specific phrases to shorter words.
EN_COLOR_HEX: List[Tuple[str, str, str]] = [
    # (regex_pattern, color_family, hex)
    (r"\boff[- ]?white\b|\bivory\b|\becru\b|\bchalk\b|\bcream\b", "white", "#F8F3E4"),
    (r"\bcharcoal\b|\bgraphite\b|\banthracite\b", "gray", "#414449"),
    (r"\bheather gr[ae]y\b|\blight gr[ae]y\b|\bsilver\b|\bpewter\b|\bash\b", "gray", "#C2C6CC"),
    (r"\bdark gr[ae]y\b|\bslate\b", "gray", "#50535A"),
    (r"\bjet black\b|\bobsidian\b|\bnoir\b|\bblack\b", "black", "#1B1B20"),
    (r"\bwhite\b|\bsnow\b", "white", "#FAFAF7"),
    (r"\bgr[ae]y\b|\bstone\b|\btaupe\b", "gray", "#86898F"),
    (r"\boatmeal\b|\bbeige\b|\bsand\b|\bchampagne\b|\bnude\b|\bapricot\b|\bkhaki beige\b|\bbiscuit\b", "beige_oat", "#DED1BA"),
    (r"\bcamel\b|\btan\b|\bcognac\b|\bcaramel\b|\btoffee\b|\bterracotta\b|\brust\b|\bcinnamon\b", "camel_brown", "#BA9065"),
    (r"\bchocolate\b|\bespresso\b|\bchestnut\b|\bmahogany\b|\bmocha\b|\bcocoa\b|\bdark brown\b", "camel_brown", "#643E2B"),
    (r"\bbrown\b|\bbronze\b|\bcopper\b", "camel_brown", "#835339"),
    (r"\bnavy\b|\bmidnight blue\b|\bdark blue\b|\bmarine\b", "navy", "#202E48"),
    (r"\bindigo\b|\bdenim blue\b|\bchambray\b|\bwashed blue\b|\bmedium blue\b|\bsteel blue\b|\bslate blue\b", "denim_blue", "#4C7298"),
    (r"\bbaby blue\b|\blight blue\b|\bice blue\b|\bsky blue\b|\bpowder blue\b|\bpale blue\b", "pastel_soft", "#ACD2F1"),
    (r"\bcobalt\b|\broyal blue\b|\belectric blue\b|\bcerulean\b", "bright_accent", "#1E4EB8"),
    (r"\bteal\b|\bturquoise\b|\baqua\b|\bcyan\b|\bpetrol\b", "olive_khaki", "#27988E"),
    (r"\bblue\b", "denim_blue", "#3A73B5"),
    (r"\bolive\b|\barmy green\b|\bmilitary green\b|\bmoss\b|\bkhaki\b", "olive_khaki", "#737D4A"),
    (r"\bforest green\b|\bhunter green\b|\bdark green\b|\bemerald\b|\bpine\b", "olive_khaki", "#254636"),
    (r"\bsage\b|\bmint\b|\bpistachio\b|\blight green\b|\bpale green\b", "pastel_soft", "#A6E3C9"),
    (r"\blime\b|\bneon green\b|\bchartreuse\b", "bright_accent", "#8BF032"),
    (r"\bgreen\b", "olive_khaki", "#398754"),
    (r"\bburgundy\b|\bmaroon\b|\bwine\b|\boxblood\b|\bbordeaux\b|\bplum\b|\bberry\b|\bcranberry\b|\bclaret\b|\bdark red\b|\bbrick\b", "burgundy_red", "#83283D"),
    (r"\bblush\b|\bbaby pink\b|\blight pink\b|\bpale pink\b|\bpowder pink\b|\bpeach\b|\bcoral pink\b|\brose\b|\bdusty pink\b|\bpink\b", "pastel_soft", "#ECAEC3"),
    (r"\blavender\b|\blilac\b|\bmauve\b|\bviolet\b|\bpurple\b|\baubergine\b", "pastel_soft", "#C9B5E2"),
    (r"\bmagenta\b|\bfuchsia\b|\bhot pink\b|\bcerise\b", "bright_accent", "#D92B6B"),
    (r"\bcrimson\b|\bscarlet\b|\bcherry\b|\bred\b", "bright_accent", "#D62D36"),
    (r"\bmustard\b|\bochre\b|\bgold\b|\bamber\b|\byellow\b|\blemon\b", "bright_accent", "#D9A126"),
    (r"\borange\b|\btangerine\b|\bcoral\b|\bneon\b", "bright_accent", "#F06A1E"),
]

_EN_COLOR_COMPILED = [(re.compile(pat, re.IGNORECASE), fam, hx) for pat, fam, hx in EN_COLOR_HEX]


def hex_to_oklab(hex_str: str) -> Tuple[float, float, float, float]:
    """Exact Björn Ottosson (2020) sRGB -> OKLab / OKLCH (matches culori oklch())."""
    h = hex_str.strip().lstrip("#")
    if len(h) == 3:
        h = "".join(ch * 2 for ch in h)
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0

    def to_lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    rl, gl, bl = to_lin(r), to_lin(g), to_lin(b)
    l_ = math.copysign(abs(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl) ** (1.0 / 3.0),
                       0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl)
    m_ = math.copysign(abs(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl) ** (1.0 / 3.0),
                       0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl)
    s_ = math.copysign(abs(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl) ** (1.0 / 3.0),
                       0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl)

    L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_
    a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_
    b_ok = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
    C = math.hypot(a, b_ok)
    return (L, C, a, b_ok)


def oklab_to_oklch_deg(L: float, C: float, a: float, b_ok: float) -> Tuple[float, float, float]:
    H = (math.degrees(math.atan2(b_ok, a)) + 360.0) % 360.0 if C > 1e-7 else 0.0
    return (L, C, H)


# Precompiled cross-lingual semantic patterns (exact mirror of src/engine/learnedFeatures.ts)
RE_ARCH = {
    # Bottoms (17..23)
    "shorts": re.compile(r"短裤|热裤|五分裤|百慕大|\bshorts?\b|\bbermuda\b|\bskort\b", re.I),
    "skirt_mini": re.compile(r"短裙|超短裙|A字短裙|\bmini[- ]?skirt\b|\bskater skirt\b|\bmicro skirt\b", re.I),
    "skirt_midi_maxi": re.compile(
        r"半身裙|半裙|长裙|中裙|百褶裙|直筒裙|鱼尾裙|包臀裙|伞裙|裙|\bskirt\b|\bmidi skirt\b|\bmaxi skirt\b|\bpencil skirt\b|\bpleated skirt\b",
        re.I,
    ),
    "jeans_denim": re.compile(r"牛仔裤|\bjeans?\b|\bdenim pant|\bdenim trouser", re.I),
    "leggings_skinny": re.compile(
        r"打底裤|瑜伽裤|铅笔裤|紧身裤|\bleggings?\b|\bjeggings?\b|\bskinny pant|\bpencil pant|\btights?\b", re.I
    ),
    "casual_jogger_cargo": re.compile(
        r"卫裤|运动裤|工装裤|机能裤|慢跑裤|灯芯绒裤|锥形裤|\bjoggers?\b|\bsweatpants?\b|\bcargo\b|\btrack pant|\bcorduroy pant|\bharem\b|\bpyjama\b|\blounge pant",
        re.I,
    ),
    "trousers_tailored": re.compile(
        r"西裤|烟管裤|阔腿裤|直筒裤|休闲裤|垂感裤|九分裤|长裤|裤子|\btrousers?\b|\bslacks?\b|\bchinos?\b|\bculottes?\b|\bwide[- ]?leg\b|\bpalazzo\b|\bflared pant|\bpants?\b",
        re.I,
    ),
    # Outer (11..16)
    "down_puffer_parka": re.compile(
        r"羽绒服|羽绒衣|棉服|棉袄|冲锋衣|派克|面包服|\bpuffer\b|\bdown jacket\b|\bdown coat\b|\bparka\b|\bquilted jacket\b|\bski jacket\b|\bshearling\b|\bfur coat\b",
        re.I,
    ),
    "leather_moto": re.compile(
        r"皮衣|机车|翻毛皮外套|麂皮外套|\bleather jacket\b|\bmoto jacket\b|\bbiker jacket\b|\bsuede jacket\b|\bmoto\b|\bbiker\b",
        re.I,
    ),
    "blazer_suit": re.compile(r"西装|西服|小香风|\bblazer\b|\bsuit jacket\b|\btailored jacket\b|\btuxedo\b", re.I),
    "coat_wool_trench": re.compile(
        r"大衣|风衣|双面呢|麦尔登|斗篷|披肩|\btrench\b|\bovercoat\b|\bpeacoat\b|\bwool coat\b|\bcoat\b|\bcape\b|\bponcho\b|\bduster\b",
        re.I,
    ),
    "jacket_casual_denim": re.compile(
        r"夹克|牛仔外套|棒球服|教练夹克|工装外套|防晒衣|\bbomber\b|\bdenim jacket\b|\btrucker\b|\butility jacket\b|\bchore\b|\banorak\b|\bwindbreaker\b|\bvarsity\b|\bblouson\b|\bjacket\b",
        re.I,
    ),
    # Mid (7..10)
    "hoodie_sweatshirt": re.compile(r"卫衣|连帽衫|套头卫衣|抓绒衫|\bhoodie\b|\bsweatshirt\b|\bsweathirt\b|\bfleece pullover\b", re.I),
    "cardigan": re.compile(r"开衫|针织开衫|\bcardigan\b", re.I),
    "vest_gilet": re.compile(r"马甲|坎肩|毛背心|\bvest\b|\bgilet\b|\bwaistcoat\b", re.I),
    "sweater_knit": re.compile(
        r"毛衣|针织衫|羊绒衫|绞花|套头衫|\bsweater\b|\bjumper\b|\bpullover\b|\bknitwear\b|\bknitted top\b|\bcashmere\b", re.I
    ),
    # Inner (0..6)
    "polo_shirt": re.compile(r"\bpolo\b|翻领短袖", re.I),
    "shirt_button": re.compile(r"衬衫|衬衣|牛津纺|\bbutton[- ]?down\b|\boxford\b|\bchambray\b|\bpoplin\b|\bshirt\b", re.I),
    "blouse_drape": re.compile(r"雪纺衫|丝绸上衣|衬衣裙|\bblouse\b|\btunic\b|\bpeplum\b|\bchiffon\b", re.I),
    "tank_cami": re.compile(
        r"背心|吊带|抹胸|\btank\b|\bcami\b|\bcamisole\b|\bhalter\b|\bbustier\b|\bsleeveless\b|\bbodysuit\b|\bbralette\b|\bcrop top\b",
        re.I,
    ),
    "base_knit_longsleeve": re.compile(
        r"打底衫|高领|半高领|罗纹|长袖上衣|\bturtleneck\b|\bmock neck\b|\broll neck\b|\bhenley\b|\bthermal\b|\blong[- ]?sleeve\b",
        re.I,
    ),
    "tee_basic": re.compile(r"T恤|短袖|\btee\b|\bt[- ]?shirt\b|\btshirt\b|\bjersey top\b", re.I),
}

# Cross-lingual fabrics (6)
RE_FABRICS = [
    re.compile(r"牛仔|\bdenim\b|\bchambray\b|\bselvedge\b|\bjeans?\b", re.I),
    re.compile(r"皮衣|真皮|羊皮|牛皮|麂皮|漆皮|\bleather\b|\bsuede\b|\bshearling\b|\bfur\b|\bfaux leather\b", re.I),
    re.compile(r"羊毛|羊绒|针织|毛衣|双面呢|麦尔登|罗纹|绞花|粗针|美利奴|\bwool\b|\bwoolen\b|\bcashmere\b|\bmerino\b|\bknit\b|\bribbed\b|\btweed\b|\bmohair\b|\balpaca\b|\bboucle\b|\bflannel\b", re.I),
    re.compile(r"真丝|丝绸|醋酸|缎面|雪纺|丝光|天鹅绒|蕾丝|垂感|垂顺|\bsilk\b|\bsatin\b|\bchiffon\b|\bvelvet\b|\blace\b|\bcrepe\b|\borganza\b|\bviscose\b|\brayon\b|\bmodal\b|\bacetate\b|\bdrape", re.I),
    re.compile(r"棉|亚麻|麻料|牛津纺|精梳|斜纹|帆布|灯芯绒|\bcotton\b|\blinen\b|\boxford\b|\bpoplin\b|\btwill\b|\bcanvas\b|\bcorduroy\b|\bjersey\b|\bchino\b", re.I),
    re.compile(r"速干|机能|冲锋|羽绒|抓绒|尼龙|卫衣|防风|\bnylon\b|\bpolyester\b|\bfleece\b|\bdown\b|\bpuffer\b|\bneoprene\b|\bspandex\b|\btech\b|\bwaterproof\b|\bathletic\b|\bsport", re.I),
]

# Cross-lingual style/formality axis (4)
RE_STYLES = [
    re.compile(r"西装|西服|西裤|衬衫|正肩|醋酸|精纺|通勤|烟管|\bblazer\b|\btailored\b|\bsuit\b|\btrouser|\boxford\b|\bblouse\b|\bpencil\b|\bformal\b|\bevening\b|\btuxedo\b|\bdressy\b|\boffice\b", re.I),
    re.compile(r"卫衣|牛仔|工装|机能|棒球|运动|慢跑|连帽|T恤|复古|\bhoodie\b|\bsweatshirt\b|\bdenim\b|\bjeans?\b|\bcargo\b|\bjogger\b|\bbomber\b|\bstreet\b|\bcasual\b|\bgraphic\b|\bdistressed\b|\bripped\b|\bbiker\b|\bmoto\b|\bsporty\b|\bathletic\b|\btrack\b", re.I),
    re.compile(r"半裙|半身裙|百褶|鱼尾|蕾丝|碎花|荷叶|吊带|缎面|\bpleated\b|\bfloral\b|\blace\b|\bruffle\b|\bwrap\b|\bmidi\b|\bmaxi\b|\bskater\b|\bboho\b|\bembroidered\b|\bsequin\b|\bpeplum\b|\bcami\b|\bcrochet\b|\bchiffon\b", re.I),
    re.compile(r"纯色|基础|极简|圆领|直筒|经典|垂感|双面呢|羊绒|\bclassic\b|\bbasic\b|\bminimal\b|\bcrewneck\b|\bstraight\b|\bcashmere\b|\bmerino\b|\btrench\b|\bwool\b|\bribbed\b|\bsolid\b|\bessential\b", re.I),
]

# Cross-lingual pattern
RE_PATTERNED = re.compile(
    r"格纹|条纹|碎花|印花|波点|豹纹|迷彩|提花|拼色|字母|刺绣|绞花|\bplaid\b|\bcheck\b|\bstripe|\bfloral\b|\bprint|\bpolka\b|\bleopard\b|\bcamo\b|\bjacquard\b|\bcolorblock\b|\bgraphic\b|\blogo\b|\bembroidered\b|\bsequin\b|\bmetallic\b|\bpatchwork\b|\bgingham\b|\bhoundstooth\b|\btartan\b|\bpaisley\b|\btie[- ]?dye\b",
    re.I,
)

# Physical attribute bilingual regexes (aligned with src/engine/chinaClimateAndTrends.ts & titleParser.ts)
RE_LEN_CROPPED = re.compile(r"短款|超短|露脐|短版|短裤|热裤|短裙|\bcropped\b|\bcrop\b|\bmini\b|\bshort skirt\b|\bshorts?\b", re.I)
RE_LEN_LONG = re.compile(r"长款|超长|及踝|拖地|长裙|长裤|阔腿裤|西裤|牛仔裤|直筒裤|\bmaxi\b|\blong\b|\bfull[- ]?length\b|\bankle\b|\bfloor\b", re.I)
RE_LEN_MIDLONG = re.compile(r"中长|过臀|遮胯|及膝|中裙|风衣|西装|\bmidi\b|\bknee[- ]?length\b|\btunic\b|\bmid[- ]?length\b|\bduster\b|\bovercoat\b|\btrench\b", re.I)

RE_FIT_SLIM = re.compile(r"修身|紧身|收腰|显瘦|贴身|铅笔|打底裤|瑜伽裤|\bslim\b|\bskinny\b|\bfitted\b|\btight\b|\bbodycon\b|\btailored\b|\bpencil\b|\blegging", re.I)
RE_FIT_RELAXED = re.compile(r"宽松|落肩|阔腿|oversize|宽大|直筒宽|大廓形|男友风|卫衣|斗篷|\boversized?\b|\bloose\b|\brelaxed\b|\bboyfriend\b|\bwide[- ]?leg\b|\bbaggy\b|\bslouchy\b|\bboxy\b|\bflared\b|\bpalazzo\b", re.I)

RE_TEX_FUZZY = re.compile(r"羊羔毛|摇粒绒|抓绒|加绒|灯芯绒|马海毛|貂绒|毛呢|粗花呢|粗针|绞花|毛绒|皮草|卫衣|\bfleece\b|\bshearling\b|\bfur\b|\bcorduroy\b|\bvelvet\b|\bmohair\b|\bfuzzy\b|\bfluffy\b|\bteddy\b|\bboucle\b|\bchunky knit\b|\bcable knit\b|\bsuede\b", re.I)
RE_TEX_SMOOTH = re.compile(r"真丝|醋酸|缎面|丝光|雪纺|冲锋|防风|速干|皮衣|机能|光滑|垂坠|垂顺|\bsilk\b|\bsatin\b|\bchiffon\b|\bleather\b|\bpatent\b|\bnylon\b|\bvinyl\b|\bsmooth\b|\bsleek\b|\bpoplin\b|\bacetate\b", re.I)

RE_THK_THICK = re.compile(r"加厚|重磅|加绒|厚款|厚实|羽绒|棉服|棉袄|大衣|双面呢|羊绒|毛衣|皮草|羊羔毛|冬|\bheavy\b|\bthick\b|\bchunky\b|\bpuffer\b|\bdown\b|\bparka\b|\bwool coat\b|\bovercoat\b|\bshearling\b|\bfur\b|\bwinter\b|\bquilted\b|\bfleece\b", re.I)
RE_THK_THIN = re.compile(r"轻薄|薄款|超薄|夏|短袖|背心|吊带|雪纺|真丝|亚麻|T恤|短裤|\blightweight\b|\bthin\b|\bsheer\b|\bsummer\b|\bchiffon\b|\blinen\b|\bsleeveless\b|\btank\b|\bcami\b|\bt[- ]?shirt\b|\btee\b|\bshorts?\b|\bsilk\b", re.I)

RE_NO_SLEEVE = re.compile(r"无袖|马甲|背心|吊带|坎肩|抹胸|\bvest\b|\bsleeveless\b|\btank\b|\bcami\b|\bcamisole\b|\bhalter\b|\bbustier\b|\bstrapless\b|\bgilet\b", re.I)
RE_SHORT_SLEEVE = re.compile(r"短袖|半袖|五分袖|T恤|polo|\bshort[- ]?sleeve\b|\btee\b|\bt[- ]?shirt\b|\btshirt\b|\bpolo\b|\bcap[- ]?sleeve\b", re.I)
RE_LONG_SLEEVE = re.compile(r"长袖|\blong[- ]?sleeve\b", re.I)


def detect_archetype(name: str, role: str, bottom_sub: Optional[str], polyvore_cat_id: Optional[str] = None) -> int:
    """Deterministic cross-lingual GarmentArchetype index in [0..23]."""
    if role == "bottom":
        if bottom_sub == "shorts" or polyvore_cat_id == "29" or RE_ARCH["shorts"].search(name):
            return 21
        if bottom_sub == "skirt" or polyvore_cat_id in ("7", "8", "9", "10") or RE_ARCH["skirt_midi_maxi"].search(name):
            if polyvore_cat_id in ("7", "8") or RE_ARCH["skirt_mini"].search(name):
                return 22
            return 23
        if polyvore_cat_id in ("237", "27", "240", "310", "4452", "238") or RE_ARCH["jeans_denim"].search(name):
            return 17
        if RE_ARCH["leggings_skinny"].search(name):
            return 20
        if polyvore_cat_id in ("253", "249") or RE_ARCH["casual_jogger_cargo"].search(name):
            return 19
        return 18  # trousers_tailored default for pants

    if role == "outer":
        if RE_ARCH["down_puffer_parka"].search(name):
            return 15
        if RE_ARCH["leather_moto"].search(name):
            return 14
        if polyvore_cat_id == "236" or RE_ARCH["blazer_suit"].search(name):
            return 11
        if polyvore_cat_id == "24" or RE_ARCH["coat_wool_trench"].search(name):
            return 12
        if polyvore_cat_id == "25" or RE_ARCH["jacket_casual_denim"].search(name):
            return 13
        return 16

    if role == "mid":
        if polyvore_cat_id in ("4495", "4496") or RE_ARCH["hoodie_sweatshirt"].search(name):
            return 9
        if polyvore_cat_id == "18" or RE_ARCH["cardigan"].search(name):
            return 8
        if polyvore_cat_id == "26" or RE_ARCH["vest_gilet"].search(name):
            return 10
        return 7  # sweater_knit

    # role == "inner"
    if RE_ARCH["polo_shirt"].search(name):
        return 5
    if polyvore_cat_id == "104" or RE_ARCH["tank_cami"].search(name):
        return 3
    if RE_ARCH["shirt_button"].search(name):
        return 1
    if polyvore_cat_id in ("15", "17") or RE_ARCH["blouse_drape"].search(name):
        return 2
    if RE_ARCH["base_knit_longsleeve"].search(name):
        return 4
    if polyvore_cat_id == "21" or RE_ARCH["tee_basic"].search(name):
        return 0
    return 6


def parse_polyvore_item_to_garment(item_id: str, meta_entry: dict) -> Optional[dict]:
    """
    Map a real Polyvore item metadata entry to a MaxWear FiveDimGarment-compatible dict.
    Returns None if not in apparel core {tops, bottoms, outerwear}.
    100% deterministic, ZERO random/hash simulation!
    """
    sem = meta_entry.get("semantic_category", "")
    if sem not in ("tops", "bottoms", "outerwear"):
        return None
    cat_id = str(meta_entry.get("category_id") or "")
    title = (meta_entry.get("title") or "").strip()
    url_name = (meta_entry.get("url_name") or "").strip()
    desc = (meta_entry.get("description") or "").strip()
    cats_raw = meta_entry.get("catgeories") or ""
    cats_text = " ".join(cats_raw) if isinstance(cats_raw, list) else str(cats_raw)
    name = title or url_name or cats_text or sem
    full_text = f"{title} {url_name} {cats_text} {desc}".strip()

    # 1. Role & bottomSubType from real Polyvore semantic_category + category_id + title
    bottom_sub: Optional[str] = None
    if sem == "bottoms":
        role = "bottom"
        if cat_id == "29" or RE_ARCH["shorts"].search(full_text):
            bottom_sub = "shorts"
        elif cat_id in ("7", "8", "9", "10") or RE_ARCH["skirt_midi_maxi"].search(full_text):
            bottom_sub = "skirt"
        else:
            bottom_sub = "pants"
    elif sem == "outerwear":
        if cat_id == "18" or (RE_ARCH["cardigan"].search(name) and not RE_ARCH["coat_wool_trench"].search(name)):
            role = "mid"
        else:
            role = "outer"
    else:  # tops
        if (
            cat_id in ("19", "4495", "4496", "26")
            or RE_ARCH["sweater_knit"].search(name)
            or RE_ARCH["hoodie_sweatshirt"].search(name)
            or RE_ARCH["cardigan"].search(name)
            or RE_ARCH["vest_gilet"].search(name)
        ):
            role = "mid"
        else:
            role = "inner"

    # 2. Color from real title / description / url_name (NO random fallback!)
    color_family = "gray"
    color_hex = NEUTRAL_UNKNOWN_HEX
    has_known_color = False
    for pat, fam, hx in _EN_COLOR_COMPILED:
        if pat.search(full_text):
            color_family = fam
            color_hex = hx
            has_known_color = True
            break
    if not has_known_color and RE_FABRICS[0].search(full_text):
        color_family = "denim_blue"
        color_hex = "#4C7298"
        has_known_color = True

    # 3. 5D Physical attributes from real category + text (deterministic defaults, zero RNG)
    if RE_LEN_CROPPED.search(full_text) or bottom_sub == "shorts" or cat_id in ("7", "8"):
        length = "cropped"
    elif RE_LEN_LONG.search(full_text) or bottom_sub == "pants" or cat_id == "10":
        length = "long"
    elif RE_LEN_MIDLONG.search(full_text) or cat_id in ("24", "236", "9"):
        length = "mid_long"
    else:
        length = "regular"

    if RE_FIT_SLIM.search(full_text):
        fit_tier = "slim"
    elif RE_FIT_RELAXED.search(full_text):
        fit_tier = "relaxed"
    else:
        fit_tier = "regular"

    if RE_TEX_FUZZY.search(full_text):
        texture = "fuzzy"
    elif RE_TEX_SMOOTH.search(full_text):
        texture = "smooth"
    else:
        texture = "balanced"

    if RE_THK_THICK.search(full_text) or (role == "outer" and cat_id == "24"):
        thickness = "thick"
    elif RE_THK_THIN.search(full_text) or (role == "inner" and cat_id in ("21", "104", "17")):
        thickness = "thin"
    else:
        thickness = "medium"

    clo = ISO_9920_CLO_BASE[role][thickness]
    has_sleeves = role != "bottom" and not bool(RE_NO_SLEEVE.search(full_text)) and cat_id != "104"
    has_long_sleeves = has_sleeves and (
        bool(RE_LONG_SLEEVE.search(full_text))
        or (not bool(RE_SHORT_SLEEVE.search(full_text)) and cat_id != "21")
    )

    return {
        "id": item_id,
        "name": name,
        "fullText": full_text,
        "role": role,
        "bottomSubType": bottom_sub,
        "polyvoreCatId": cat_id,
        "color": color_family,
        "colorHex": color_hex,
        "hasKnownColor": has_known_color,
        "length": length,
        "fit": fit_tier,
        "texture": texture,
        "thickness": thickness,
        "clo": clo,
        "hasSleeves": has_sleeves,
        "hasLongSleeves": has_long_sleeves,
    }


def encode_browser_garment(g: dict) -> List[float]:
    """
    Encode a garment dict into the exact 62-dim cross-lingual browser feature vector.
    Strictly mirrors encodeBrowserGarment() in src/engine/learnedFeatures.ts.
    """
    vec = [0.0] * BROWSER_FEAT_DIM
    role = g["role"]
    bottom_sub = g.get("bottomSubType")
    text = g.get("fullText") or g.get("name") or ""
    cat_id = g.get("polyvoreCatId")

    # [0..3] role one-hot
    vec[ROLE_TO_IDX[role]] = 1.0
    # [4..7] bottomSubType one-hot
    sub_idx = SUB_TO_IDX.get(bottom_sub or "none", 0) if role == "bottom" else 0
    vec[4 + sub_idx] = 1.0
    # [8..31] archetype one-hot (24d)
    arch = detect_archetype(text, role, bottom_sub, cat_id)
    vec[8 + arch] = 1.0

    # [32..39] OKLab/OKLCH color geometry (8d)
    hx = g.get("colorHex") or NEUTRAL_UNKNOWN_HEX
    L, C, a, b_ok = hex_to_oklab(hx)
    has_col = 1.0 if g.get("hasKnownColor", hx.upper() != NEUTRAL_UNKNOWN_HEX) else 0.0
    c_norm = min(1.0, C / 0.35)
    a_norm = max(-1.0, min(1.0, a / 0.35))
    b_norm = max(-1.0, min(1.0, b_ok / 0.35))
    vec[32] = max(0.0, min(1.0, L))
    vec[33] = c_norm
    vec[34] = a_norm
    vec[35] = b_norm
    vec[36] = 1.0 if C < 0.035 else 0.0
    vec[37] = 1.0 if L < 0.35 else 0.0
    vec[38] = 1.0 if L > 0.78 else 0.0
    vec[39] = has_col

    # [40..49] 5D physical coordinates (10d)
    len_norm = LEN_TO_IDX[g["length"]] / 3.0
    fit_norm = FIT_TO_IDX[g["fit"]] / 2.0
    tex_idx = TEX_TO_IDX[g["texture"]]
    thk_norm = THK_TO_IDX[g["thickness"]] / 2.0
    clo_norm = min(1.5, float(g["clo"]))
    vec[40] = len_norm
    vec[41] = fit_norm
    vec[42 + tex_idx] = 1.0
    vec[45] = thk_norm
    vec[46] = clo_norm
    vec[47] = 1.0 if g["hasSleeves"] else 0.0
    vec[48] = 1.0 if g["hasLongSleeves"] else 0.0
    vec[49] = 0.0 if bottom_sub == "shorts" else thk_norm

    # [50..55] fabrics (6d)
    for idx, pat in enumerate(RE_FABRICS):
        if pat.search(text):
            vec[50 + idx] = 1.0

    # [56..59] style / formality (4d)
    for idx, pat in enumerate(RE_STYLES):
        if pat.search(text):
            vec[56 + idx] = 1.0

    # [60..61] pattern (2d)
    is_pat = 1.0 if RE_PATTERNED.search(text) else 0.0
    vec[60] = is_pat
    vec[61] = 1.0 - is_pat

    return vec


def encode_legacy_12d(g: dict) -> List[float]:
    """Exact 12D vector matching src/engine/evaluator.ts encodeGarmentAttributes()."""
    hx = g.get("colorHex") or NEUTRAL_UNKNOWN_HEX
    L, C, a, b_ok = hex_to_oklab(hx)
    L_c, C_c, H_deg = oklab_to_oklch_deg(L, C, a, b_ok)
    role_idx = ROLE_TO_IDX[g["role"]]
    sub_idx = SUB_TO_IDX.get(g.get("bottomSubType") or "none", 0) if role_idx == 3 else 0
    thk_idx = THK_TO_IDX[g["thickness"]]
    return [
        role_idx,
        sub_idx,
        max(0.0, min(1.0, L_c)),
        min(0.4, C_c),
        H_deg,
        LEN_TO_IDX[g["length"]],
        FIT_TO_IDX[g["fit"]],
        TEX_TO_IDX[g["texture"]],
        thk_idx,
        float(g["clo"]),
        1 if g["hasSleeves"] else 0,
        0.0 if g.get("bottomSubType") == "shorts" else thk_idx / 2.0,
    ]


def compute_pair_features(vi: Sequence[float], vj: Sequence[float]) -> List[float]:
    """
    Exact 16-dim symmetric pairwise geometric/physical/style interaction vector.
    Strictly mirrors computePairFeatures() in src/engine/learnedFeatures.ts.
    """
    Li, Ci, ai, bi, achi, hasi = vi[32], vi[33], vi[34], vi[35], vi[36], vi[39]
    Lj, Cj, aj, bj, achj, hasj = vj[32], vj[33], vj[34], vj[35], vj[36], vj[39]
    ok_dist = math.sqrt((Li - Lj) ** 2 + ((ai - aj) * 0.35) ** 2 + ((bi - bj) * 0.35) ** 2)
    hue_cos = 0.0
    if Ci > 0.1 and Cj > 0.1:
        hue_cos = (ai * aj + bi * bj) / max(1e-6, math.hypot(ai, bi) * math.hypot(aj, bj))

    same_role = 1.0 if any(vi[k] > 0.5 and vj[k] > 0.5 for k in range(4)) else 0.0
    same_arch = 1.0 if any(vi[8 + k] > 0.5 and vj[8 + k] > 0.5 for k in range(NUM_ARCHETYPES)) else 0.0
    form_dot = sum(vi[56 + k] * vj[56 + k] for k in range(4))
    form_clash = vi[56] * vj[57] + vi[57] * vj[56]

    return [
        abs(Li - Lj),
        0.5 * (Li + Lj),
        min(Ci, Cj),
        max(Ci, Cj),
        ok_dist,
        hue_cos,
        achi * achj,
        1.0 if (achi > 0.5) != (achj > 0.5) else 0.0,
        hasi * hasj,
        abs(vi[45] - vj[45]),  # thickness diff
        abs(vi[46] - vj[46]),  # clo diff
        abs(vi[41] - vj[41]),  # fit contrast
        same_role,
        same_arch,
        min(2.0, form_dot) / 2.0,
        min(1.0, form_clash),
    ]
