import { describe, expect, test } from 'bun:test'
import { TextOnlyModels, refusesImages, withoutImages } from '../../src/connections/images'

const NOTE = { type: 'text', text: '[image not shown: this model cannot read images]' }
const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } }

describe('an answer that refuses images', () => {
  test('is known in the words services use', () => {
    const refusals = [
      'image input is not supported - hint: if this is unexpected, you may need to provide the mmproj',
      'Qwen/Qwen2.5-7B-Instruct is not a multimodal model',
      'At most 0 image(s) may be provided in one request.',
      'Model does not support images. Please use a model that does.',
      'this model is missing data required for image input',
      'Invalid content type. image_url is only supported by certain models.',
      'No endpoints found that support image input',
      'Image input modality is not enabled for models/gemma-3-1b-it',
    ]
    for (const message of refusals) {
      expect({ message, refused: refusesImages(JSON.stringify({ error: { message } })) }).toEqual({ message, refused: true })
      expect(refusesImages(JSON.stringify([{ error: { message } }]))).toBe(true)
      expect(refusesImages(message)).toBe(true)
    }
  })

  test('is not every error that mentions an image', () => {
    const others = [
      'image exceeds 5 MB maximum: 6000000 bytes > 5242880 bytes',
      'Could not process image',
      'unsupported image format: image/tiff is not supported',
      'the model does not support images larger than 2048 pixels',
      'this model does not support image inputs of type image/tiff',
      'At most 10 image(s) may be provided in one request.',
      'Invalid image data',
      'image input is too large to process',
      'this model does not support tools',
    ]
    for (const message of others) {
      expect({ message, refused: refusesImages(JSON.stringify({ error: { message } })) }).toEqual({ message, refused: false })
    }
  })
})

describe('a request with its images taken out', () => {
  test('keeps everything else, in user messages and inside tool results', () => {
    const cached = { cache_control: { type: 'ephemeral' } }
    const body = {
      model: 'm',
      messages: [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Read', input: {} }] },
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text: 'a' }, image] },
            { ...image, ...cached },
            { type: 'text', text: 'b' },
          ],
        },
      ],
    }
    expect(withoutImages(body)).toEqual({
      model: 'm',
      messages: [
        body.messages[0],
        body.messages[1],
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text: 'a' }, NOTE] },
            { ...NOTE, ...cached },
            { type: 'text', text: 'b' },
          ],
        },
      ],
    })
    expect(JSON.stringify(body)).toContain('"image"')
  })

  test('is nothing when the request holds no image', () => {
    for (const body of [undefined, 'x', {}, { messages: [{ role: 'user', content: 'image' }] }, { messages: [{ role: 'user', content: [NOTE] }] }]) {
      expect(withoutImages(body)).toBeUndefined()
    }
  })
})

describe('the memory of models that cannot read images', () => {
  test('forgets the oldest past its bound', () => {
    const memory = new TextOnlyModels(2)
    for (const model of ['a', 'b', 'c']) memory.add('conn', model)
    expect(['a', 'b', 'c'].map((model) => memory.has('conn', model))).toEqual([false, true, true])
    expect(memory.has('other', 'b')).toBe(false)
  })
})
