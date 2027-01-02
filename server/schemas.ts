import { z } from 'zod'
import type {
  BottomSubType,
  LayerRole,
  ThicknessTier,
} from '../src/engine/types.ts'

import {
  COLOR_FAMILY_VALUES, FIT_TIER_VALUES, LENGTH_TIER_VALUES, TEXTURE_TIER_VALUES, TrendRequestSchema,
} from '../src/services/trendContract.ts'
export {
  COLOR_FAMILY_VALUES, FIT_TIER_VALUES, LENGTH_TIER_VALUES, TEXTURE_TIER_VALUES,
  ExtractedTrendPackSchema, type ExtractedTrendPackPayload,
} from '../src/services/trendContract.ts'

export const LAYER_ROLE_VALUES = ['inner', 'mid', 'outer', 'bottom'] as const satisfies readonly LayerRole[]
export const BOTTOM_SUBTYPE_VALUES = ['pants', 'shorts', 'skirt'] as const satisfies readonly BottomSubType[]
export const THICKNESS_TIER_VALUES = ['thin', 'medium', 'thick'] as const satisfies readonly ThicknessTier[]

const GarmentRequestSchema = z
  .object({
    task: z.enum(['extract_garment', 'parse_title']),
    text: z.string().trim().max(4000).optional(),
    imageDataUrl: z.string().trim().max(2_000_000).optional(),
    region: z.string().trim().max(64).optional(),
    season: z.string().trim().max(64).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.task === 'extract_garment' && !val.imageDataUrl && !val.text) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'extract_garment requires imageDataUrl or text',
      })
    }
    if (val.task === 'parse_title' && (!val.text || val.text.length < 2)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${val.task} requires non-empty text`,
      })
    }
  })

export const AiGatewayRequestSchema = z.union([TrendRequestSchema, GarmentRequestSchema])
export type AiGatewayRequest = z.infer<typeof AiGatewayRequestSchema>

const ConfidenceSchema = z
  .object({
    color: z.number().min(0).max(1).optional(),
    length: z.number().min(0).max(1).optional(),
    fit: z.number().min(0).max(1).optional(),
    texture: z.number().min(0).max(1).optional(),
    thickness: z.number().min(0).max(1).optional(),
  })
  .default({})

export const ExtractedGarmentSchema = z.object({
  name: z.string().trim().min(1).max(60),
  family: z.string().trim().min(1).max(40).default('custom_item'),
  roles: z.array(z.enum(LAYER_ROLE_VALUES)).min(1).max(3),
  bottomSubType: z.enum(BOTTOM_SUBTYPE_VALUES).optional(),
  color: z.enum(COLOR_FAMILY_VALUES),
  colorHex: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  length: z.enum(LENGTH_TIER_VALUES),
  fit: z.enum(FIT_TIER_VALUES),
  texture: z.enum(TEXTURE_TIER_VALUES),
  thickness: z.enum(THICKNESS_TIER_VALUES),
  confidence: ConfidenceSchema,
  priceCny: z.number().min(0).max(100_000).optional(),
  notes: z.string().trim().max(160).optional(),
})

export type ExtractedGarmentPayload = z.infer<typeof ExtractedGarmentSchema>

/**
 * Extracts the first top-level JSON object from an LLM text response,
 * tolerating markdown ```json fences while rejecting non-JSON output.
 */
export function extractJsonFromLlmContent(rawContent: string, mode: 'strict' | 'embedded' = 'embedded'): unknown {
  const trimmed = rawContent.trim()
  if (!trimmed) {
    throw new Error('empty llm content')
  }
  // Rerank only accepts a single JSON value, optionally inside one complete fence.
  if (mode === 'strict') {
    const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)```$/i)
    return JSON.parse(fenced?.[1] ?? trimmed) as unknown
  }
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error('no json object found')
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as unknown
}
