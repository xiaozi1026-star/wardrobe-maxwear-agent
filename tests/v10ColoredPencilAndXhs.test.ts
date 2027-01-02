import { describe, expect, it, vi, afterEach } from 'vitest'
import { differenceCiede2000, formatHex, oklch } from 'culori'
import { readFileSync, statSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { COLOR_WORDS } from '../src/engine/garmentColors.ts'
import { PERSONA_PRESETS } from '../src/engine/presets.ts'
import { buildXhsLink } from '../src/engine/xhsLinkBuilder.ts'
import { pencilSprites, spriteFor } from '../src/components/pencilSpriteManifest.ts'
import { LayeredOutfitSvg } from '../src/components/OutfitRecommendationGallery.tsx'
import { pencilColor, tintPixels } from '../src/services/pencilTintEngine.ts'
import { photoToPencilShader, sketchPhotoPixels } from '../src/services/photoToPencilShader.ts'
import { firstSketch, outfitSignature, saveSketchOption, sketchEnabled } from '../src/services/sketchPreferences.ts'
import { buildGarmentFromCatalogSelection, WARDROBE_CATALOG_STAPLES } from '../src/services/wardrobeCatalog.ts'

const { wardrobe, sampleCandidate: knit } = PERSONA_PRESETS[0]
const coat = wardrobe[6]
const pants = wardrobe[7]

describe('v1.0 pencil plates', () => {
  it('ships twenty-four WebP plates and maps the 18 catalog entries plus camisole, tank, dress and polo', () => {
    expect(Object.keys(pencilSprites)).toHaveLength(24)
    let bytes = 0
    for (const [id, spec] of Object.entries(pencilSprites)) {
      const path = 'public/pencils/' + id + '.webp'
      bytes += statSync(path).size
      const data = readFileSync(path)
      expect(data.toString('ascii',8,16)).toBe('WEBPVP8X')
      expect(data[20] & 16).toBeTruthy()
      expect(data.readUIntLE(24,3)+1).toBe(spec.width)
      expect(data.readUIntLE(27,3)+1).toBe(spec.height)
    }
    expect(bytes).toBeLessThanOrEqual(820000)
    expect(WARDROBE_CATALOG_STAPLES.map(t => spriteFor(buildGarmentFromCatalogSelection(t)))).toEqual([
      'tee_short','tee_long','shirt','tee_long','knit_crew','hoodie','cardigan_v','turtleneck',
      'blazer','trench_coat','trench_coat','short_jacket','puffer','straight_pants',
      'wide_pants','straight_pants','pleated_skirt','straight_skirt',
    ])
    for (const [name, id] of Object.entries({ 工装裤:'cargo_pants', 小脚牛仔裤:'slim_pants',
      拖地西裤:'wide_pants', 直筒西装裤:'straight_pants' })) {
      expect(spriteFor({ ...pants, name })).toBe(id)
    }
  })

  it('keeps all named swatches ordered in lightness after gamut mapping', () => {
    const hexes = Object.values(COLOR_WORDS).flatMap(colors => Object.values(colors))
    expect(hexes.length).toBeGreaterThanOrEqual(158)
    const shade = (hex: string, y: number) => formatHex(pencilColor(oklch(hex)!, y))
    for (const hex of hexes) {
      const levels = [.35,.45,.78,.86,.96,1].map(y => oklch(shade(hex,y))!.l)
      expect(levels, hex).toEqual([...levels].sort((a,b) => a-b))
      expect(levels[1]).toBeGreaterThanOrEqual(.15)
      expect(levels[3]-levels[1], hex).toBeGreaterThanOrEqual(.06)
      if (hex === COLOR_WORDS.black.曜石黑) expect(levels[2]-levels[1]).toBeGreaterThanOrEqual(.06)
    }
    const delta = differenceCiede2000()
    // Keep testing the original linear-light samples at their encoded sRGB values.
    for (const luminance of [.45,.78,.85]) {
      const y = 1.055 * luminance ** (1 / 2.4) - .055
      expect(delta(shade('#526742',y), shade('#C2AA7E',y))).toBeGreaterThanOrEqual(25)
      expect(delta(shade('#83283D',y), shade('#E9C8D0',y))).toBeGreaterThanOrEqual(40)
    }
    expect(oklch(shade('#FCFCFA',.85))!.l).toBeGreaterThan(.95)
  })

  it('never reverses the 256-level sRGB ramp or the original warm hatching', () => {
    const source = new Uint8ClampedArray(258 * 4)
    for (let g=0; g<256; g++) source.set([g,g,g,255], 4*g)
    source.set([158,153,144,255, 223,220,213,255], 256*4)
    const colors = ['#1B1C20','#414449','#737D4A','#B66B32','#F8F3E4','#FCFCFA']
    for (const hex of colors) {
      const pixels = tintPixels(source,258,hex,'solid')
      const lightness = (i: number) => oklch({ mode:'rgb',
        r:pixels[i*4]/255, g:pixels[i*4+1]/255, b:pixels[i*4+2]/255 }).l
      const levels = Array.from({ length:256 }, (_,i) => lightness(i))
      expect(levels, hex).toEqual([...levels].sort((a,b) => a-b))
      const samples = [30,80,120,153,190,220,245].map(lightness)
      for (let i=1; i<samples.length; i++) expect(samples[i], hex).toBeGreaterThan(samples[i-1])
      expect(lightness(256), hex).toBeLessThan(lightness(257))
    }
  })

  it('tints dark ink and preserves alpha across all four patterns', () => {
    const src = new Uint8ClampedArray(48*48*4).fill(235)
    src.set([43,38,35,211,255,255,255,0])
    const variants = new Set<string>()
    for (const pat of ['solid','stripe','check','print'] as const) {
      const out = tintPixels(src,48,'#1B1C20',pat)
      expect(Math.max(...out.slice(0,3))).toBeLessThan(32)
      expect([...out.slice(3,8)]).toEqual([211,0,0,0,0])
      variants.add(out.join(','))
    }
    expect(variants.size).toBe(4)
  })

  it('renders local images without browser APIs and never animates gallery previews', () => {
    const html = renderToStaticMarkup(createElement(LayeredOutfitSvg, { items: [knit,pants,coat], ariaLabel: 'look' }))
    expect(html).toContain('trench_coat.webp')
    expect(html).toContain('<filter')
    expect(html).not.toMatch(/<mask| mask=/)
  })
})

describe('photographic wash', () => {
  const size = 48
  const image = new Uint8ClampedArray(size*size*4).fill(255)
  for (let y=6; y<40; y++) for (let x=7; x<41; x++) image.set([151,58,41,255], (y*size+x)*4)
  image.set([255,255,255,255], (20*size+20)*4)
  it('removes only connected white pixels and retains enclosed highlights', () => {
    const result = sketchPhotoPixels(image,size,size)
    expect(result.framed).toBe(false)
    expect(result.bounds).toEqual([7,6,34,34])
    expect(result.data[3]).toBe(0)
    expect(result.data[(20*size+20)*4+3]).toBe(255)
    expect(image[3]).toBe(255)
  })
  it('frames a busy border without dropping pixels', () => {
    const noisy = image.slice()
    for (let i=0; i<size; i+=2) noisy[i*4] = 0
    const result = sketchPhotoPixels(noisy,size,size)
    expect(result.framed).toBe(true)
    expect(result.data.filter((_,i) => i%4 === 3).every(a => a === 255)).toBe(true)
  })
  it('blocks external thumbnails before decoding', async () => {
    await expect(photoToPencilShader('https://example.org/photo.jpg')).rejects.toThrow('Local photos only')
  })
})

describe('short search terms and session behavior', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('uses exactly two concrete terms for a complete look, encoding once', () => {
    const link = buildXhsLink([pants,knit,coat,wardrobe[0]])!
    expect(link.keyword.split(' ').sort()).toEqual(['焦糖毛衣','炭灰大衣','穿搭'].sort())
    expect(link.href).toBe('https://www.xiaohongshu.com/search_result?keyword=' + encodeURIComponent(link.keyword))
    expect(buildXhsLink([{...pants,name:'小个子高腰垂感西裤'}])!.keyword).toBe('藏青西裤 穿搭')
  })
  it('does not invent pants or publish raw filenames, enum values or placeholder gray', () => {
    const solo = { ...coat, family:'outer', colorHex:'#C8C3B9', name:'待购极寒加厚长款鹅绒服' }
    expect(buildXhsLink([solo])!.keyword).toBe('羽绒服 穿搭')
    for (const name of ['IMG_2027_01','mmexport170000.png','inner bottom pants 待购单品']) {
      expect(buildXhsLink([{...solo,name,family:'毛衣'}])!.keyword).toBe('毛衣 穿搭')
      expect(buildXhsLink([{...solo,name}])).toBeNull()
    }
  })
  it('consumes each outfit once, including visits while disabled', () => {
    expect(firstSketch(outfitSignature([knit,coat]),true)).toBe(true)
    expect(firstSketch(outfitSignature([coat,knit]),true)).toBe(false)
    expect(firstSketch(outfitSignature([{...knit, id: knit.id + '_1700000000000_3'}, coat]),true)).toBe(false)
    expect(firstSketch('off',false)).toBe(false)
    expect(firstSketch('off',true)).toBe(false)
  })
  it('honors reduced motion until the user overrides it and persists both switches', () => {
    const store = new Map<string,string>()
    vi.stubGlobal('localStorage',{ getItem:(k:string) => store.get(k) ?? null, setItem:(k:string,v:string) => store.set(k,v) })
    vi.stubGlobal('matchMedia',() => ({ matches:true }))
    expect(sketchEnabled('anim')).toBe(false)
    expect(sketchEnabled('sound')).toBe(true)
    saveSketchOption('anim',true)
    saveSketchOption('sound',false)
    expect(store.get('mw_sketch_anim_v1')).toBe('true')
    expect(store.get('mw_sketch_sound_v1')).toBe('false')
    expect(sketchEnabled('anim')).toBe(true)
    expect(sketchEnabled('sound')).toBe(false)
  })
})
