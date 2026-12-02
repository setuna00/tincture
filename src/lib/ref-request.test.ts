import { expect, it, vi } from 'vitest'
import { encodeVibe } from './ref-request'

it('encodeVibe sends the request JSON and original image bytes as named multipart parts', async () => {
  const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0x80)
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('encoded'))
  try {
    await encodeVibe('test-token', new Blob([bytes], { type: 'image/png' }), 'nai-diffusion-4-5-full', 0.75)
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('https://image.novelai.net/ai/encode-vibe')
    expect(init?.method).toBe('POST')
    const form = await new Request(url, init).formData()
    expect([...form.keys()].sort()).toEqual(['image', 'request'])
    const request = form.get('request') as File
    expect(request.type).toBe('application/json')
    expect(JSON.parse(await request.text())).toEqual({ image: 'image', model: 'nai-diffusion-4-5-full', information_extracted: 0.75 })
    const image = form.get('image') as File
    expect(image.type).toBe('image/png')
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes)
  } finally {
    fetch.mockRestore()
  }
})
