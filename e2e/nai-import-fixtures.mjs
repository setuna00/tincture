const light = { qualityTags: 'light', ucPreset: 'heavy', useCoords: false }
export const importCases = [
  { seed: 735531459, expected: { model: 'v5-full', qualityTags: 'standard', ucPreset: 'heavy', useCoords: true } },
  { seed: 1209116790, expected: light },
  { seed: 2463236771, expected: light },
  { seed: 2405716865, expected: { model: 'v5-curated', qualityTags: 'standard', ucPreset: 'heavy' }, steps: 23 },
  { seed: 4079949417, expected: { mode: 'furry', qualityTags: 'none', ucPreset: 'none' } },
  { seed: 2012579807, expected: { mode: 'furry', qualityTags: 'light', useCoords: true }, steps: 20, scale: 6, alphaOnly: true },
]

export async function fixturePng(page, fixture) {
  const bytes = await page.evaluate(async ({ seed, expected, steps = 28, scale = 7, alphaOnly, clipboard }) => {
    const { encodePng, insertTextChunks } = await import('/src/lib/png-encode.ts')
    const { stealthPayload, writeStealthAlpha } = await import('/src/lib/nai-write.ts')
    const { UC_PRESET_TEXT } = await import('/src/lib/nai-image.ts')
    const quality = expected.qualityTags
    const curated = expected.model === 'v5-curated'
    const furry = expected.mode === 'furry'
    const prompt = [
      furry && 'fur dataset', '2girls, 1boy', quality === 'light' && '1.2::smile::,',
      { standard: 'very aesthetic, masterpiece, no text', light: 'very aesthetic, amazing quality, no text' }[quality],
    ].filter(Boolean).join(', ')
    const heavy = expected.ucPreset !== 'none'
    const uc = [heavy && !curated && 'nsfw', heavy && UC_PRESET_TEXT.heavy, (curated || furry || quality === 'light') && 'bad hands'].filter(Boolean).join(', ')
    const centers = [{ x: 0.512, y: 0.706 }, { x: 0.137, y: 0.311 }, { x: 0.773, y: 0.704 }]
    const caption = (base, chars) => ({ base_caption: base, char_captions: chars.map((char_caption, i) => ({ char_caption, centers: [centers[i]] })) })
    const comment = {
      prompt, uc, seed, steps, scale, width: 832, height: 1216, cfg_rescale: 0, sampler: 'k_euler_ancestral',
      v4_prompt: { caption: caption(prompt, ['girl, red hoodie', 'boy, navy blazer', 'girl, green jacket']), use_coords: !!expected.useCoords, use_order: true },
      v4_negative_prompt: { caption: caption(uc, ['', alphaOnly ? 'test t3 char2 uc' : '', '']) },
      tag_hint_qt: { none: 0, standard: 1, light: 3 }[quality], tag_hint_uc_preset: heavy ? 2 : 0,
    }
    const meta = { Description: prompt, Software: 'NovelAI', Source: 'NovelAI Diffusion V5 ' + (curated ? 'DB276663' : '0ADF9AB7'), Comment: JSON.stringify(comment) }
    const pixels = new Uint8Array(128 * 160 * 4).fill(255)
    if ((alphaOnly || clipboard) && !writeStealthAlpha(pixels, 128, 160, await stealthPayload(meta))) throw new Error('Fixture metadata exceeds PNG capacity')
    const png = await encodePng(pixels, 128, 160)
    return Array.from(alphaOnly ? png : insertTextChunks(png, Object.entries(meta)))
  }, fixture)
  return Buffer.from(bytes)
}
