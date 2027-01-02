export * from './types.ts'
export * from './garmentExtensions.ts'
export * from './chinaCitiesCatalog.ts'
export * from './styleCapsules.ts'
export { scoreChineseOutfitAesthetic, scoreOutfitAesthetic } from './aestheticRanker.ts'
export {
  rankAnchoredOutfits, scoreChineseEverydayAesthetics,
  type AestheticScoreBreakdown, type AnchoredOutfitRankContext,
  type AnchoredOutfitRankingResult, type RankedOutfitOption,
} from './outfitAesthetics.ts'
export {
  resolveSceneMatchedSubstitute, type SceneMatchedSubstituteResult,
  type WardrobeIncrementLedger, type WardrobeCompleteness,
} from './incrementLedger.ts'
export {
  CHINA_CITIES, getCityProfile, DEFAULT_TREND_PACKS, getDefaultTrendPack,
  compileTrendTextToPack, evaluateClimateScore, type ClimateEvalResult,
  evaluateManipulatedStageClimate, type SeasonKey, type SeasonClimateContext,
  type ThermalComfortState, type WeatherMood,
} from './chinaClimateAndTrends.ts'
export { OUTFIT_FORMULAS, type OutfitFormula } from './outfitFormulas.ts'
export {
  COLOR_HEX_MAP, resolveGarmentHex, computeColorHarmony, scoreOutfitCompatibility, type CompatibilityBreakdown,
} from './compatibility.ts'
export {
  scoreLearnedOutfitCompatibility, LEARNED_WEIGHTS_META,
} from './learnedCompatibility.ts'
export { COLOR_WORDS, NEUTRAL_UNKNOWN_HEX, namedGarmentHex } from './garmentColors.ts'
export { generateWardrobeLooks, recommendDualTrack } from './solver.ts'
export {
  evaluateCandidate, encodeGarmentAttributes, scoreFeatureRankInput, type AblationVariant, type CandidateEvaluation,
} from './evaluator.ts'
export { PERSONA_PRESETS, type PersonaPreset } from './presets.ts'
export { parseEcommerceTitle, type ParsedTitleResult } from './titleParser.ts'
export {
  planDiagnosticQuestion, applyQuestionAnswer, type DiagnosticQuestionCardMeta,
  type QuestionPlanOutput, type QuestionWorkerRequest, type QuestionWorkerResponse,
} from './questionEngine.ts'
