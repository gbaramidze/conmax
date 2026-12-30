import assert from 'node:assert/strict'
import { test } from 'node:test'
import { declarations, googleModel, refusal, toGoogle } from '../google.ts'
import { type Message, ModelProblem } from '../model-types.ts'
import { MODEL_TOOLS } from '../prompt.ts'

const part = (name: string, args: Record<string, unknown>, signature?: string) => ({ functionCall: { id: `id-${name}`, name, args }, ...(signature ? { thoughtSignature: signature } : {}) })
const asked = (name: string, args: Record<string, unknown>, from?: { part: unknown; reply: number }): Message => ({ role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args }, google: from }] })

test('правила уходят отдельно, роли чередуются', () => {
  const out = toGoogle([
    { role: 'system', content: 'rules' }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }, { role: 'user', content: 'd' },
  ])
  assert.deepEqual(out.systemInstruction, { parts: [{ text: 'rules' }] })
  assert.deepEqual(out.contents.map((c) => c.role), ['user', 'model', 'user'])
  assert.deepEqual(out.contents[2].parts, [{ text: 'c' }, { text: 'd' }])
})

test('вызовы одного ответа: сначала все вызовы с подписью, потом все результаты', () => {
  const one = part('task', { key: 'ZK7-T-1' }, 'sig')
  const two = part('meetings', {})
  const next = part('place', { place: '501' }, 'sig2')
  const { contents } = toGoogle([
    { role: 'user', content: 'q' },
    asked('task', { key: 'ZK7-T-1' }, { part: one, reply: 1 }), { role: 'tool', tool_name: 'task', content: '{"key":"ZK7-T-1"}' },
    asked('meetings', { project: 'ZK7' }, { part: two, reply: 1 }), { role: 'tool', tool_name: 'meetings', content: 'cut {' },
    asked('place', { place: '501' }, { part: next, reply: 2 }), { role: 'tool', tool_name: 'place', content: '{}' },
  ])
  assert.deepEqual(contents.map((c) => c.role), ['user', 'model', 'user', 'model', 'user'])
  assert.deepEqual(contents[1].parts, [one, two])
  assert.deepEqual(contents[2].parts, [
    { functionResponse: { name: 'task', id: 'id-task', response: { result: { key: 'ZK7-T-1' } } } },
    { functionResponse: { name: 'meetings', id: 'id-meetings', response: { done: { tool: 'meetings', arguments: { project: 'ZK7' } }, result: 'cut {' } } },
  ])
  assert.deepEqual(contents[3].parts, [next])
})

test('вызов без подписи (место выбрал человек) — обычный текст', () => {
  const { contents } = toGoogle([{ role: 'user', content: 'q' }, asked('place', { place: 'K1' }), { role: 'tool', tool_name: 'place', content: '{"n":1}' }])
  assert.deepEqual(contents.length, 1)
  assert.ok(String(contents[0].parts[1].text).includes('{"n":1}'))
  assert.ok(!JSON.stringify(contents).includes('functionCall'))
})

test('скан уходит вместе с вопросом', () => {
  const { contents } = toGoogle([{ role: 'user', content: 'read', files: [{ mime: 'application/pdf', data: 'QUJD' }] }])
  assert.deepEqual(contents[0].parts, [{ inlineData: { mimeType: 'application/pdf', data: 'QUJD' } }, { text: 'read' }])
})

test('инструменты: у пустых условий формы нет', () => {
  const list = declarations(MODEL_TOOLS)
  assert.deepEqual(list.length, MODEL_TOOLS.length)
  const mail = list.find((t) => t.name === 'mail')!
  assert.ok(!('parametersJsonSchema' in mail))
  assert.ok('parametersJsonSchema' in list.find((t) => t.name === 'search_tasks')!)
})

test('отказы Google', () => {
  const minute = '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","details":[{"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier"},{"retryDelay":"12s"}]}}'
  assert.deepEqual(refusal(429, minute, null), { code: 'busy', wait: 12_500 })
  assert.deepEqual(refusal(429, minute.replace('12s', '57s'), null), { code: 'busy', wait: null })
  assert.deepEqual(refusal(429, minute.replace('PerMinute', 'PerDay'), null).code, 'quota')
  assert.deepEqual(refusal(429, '{"error":{"code":"quota_exceeded"}}', null).code, 'quota')
  assert.deepEqual(refusal(503, 'overloaded', null).code, 'busy')
  assert.deepEqual(refusal(400, '{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}', null).code, 'key')
  assert.deepEqual(refusal(403, '', null).code, 'key')
  assert.deepEqual(refusal(400, 'Invalid JSON payload', null).code, null)
})

async function withGoogle(answers: Response[], run: (sent: { url: string; init: RequestInit }[]) => Promise<void>) {
  const real = globalThis.fetch
  const sent: { url: string; init: RequestInit }[] = []
  globalThis.fetch = ((url: string, init: RequestInit) => {
    sent.push({ url: String(url), init })
    return Promise.resolve(answers.shift()!)
  }) as typeof fetch
  try {
    await run(sent)
  } finally {
    globalThis.fetch = real
  }
}
const model = googleModel('secret-key', 'gemini-test')
const say = (text: string, more = {}) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, ...more }] })}\r\n\r\n`

test('поток: текст собирается, размышления не показываются, ключа в адресе нет', async () => {
  const thought = `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hmm', thought: true }] } }] })}\r\n\r\n`
  await withGoogle([new Response(thought + say('{"a":') + say('1}', { finishReason: 'STOP' }))], async (sent) => {
    const seen: string[] = []
    const out = await model.write([{ role: 'user', content: 'q' }], 100, AbortSignal.timeout(5000), (t) => seen.push(t), { type: 'object' })
    assert.deepEqual(out, { text: '{"a":1}', cut: false })
    assert.deepEqual(seen.at(-1), '{"a":1}')
    assert.ok(!sent[0].url.includes('secret-key'))
    const body = JSON.parse(String(sent[0].init.body))
    assert.deepEqual(body.generationConfig.responseJsonSchema, { type: 'object' })
    assert.ok(!('temperature' in body.generationConfig))
  })
})

test('ответ оборван по длине', async () => {
  await withGoogle([new Response(say('abc', { finishReason: 'MAX_TOKENS' }))], async () => {
    assert.deepEqual((await model.write([{ role: 'user', content: 'q' }], 10, AbortSignal.timeout(5000))).cut, true)
  })
})

test('перегрузка пережидается, неверный ключ — сразу ошибка без ключа в тексте', async () => {
  await withGoogle([new Response('overloaded', { status: 503 }), Response.json({ candidates: [{ content: { parts: [part('my_tasks', {}, 's')] }, finishReason: 'STOP' }] })], async (sent) => {
    const out = await model.chat([{ role: 'user', content: 'q' }], MODEL_TOOLS, 10, AbortSignal.timeout(9000))
    assert.deepEqual(sent.length, 2)
    assert.deepEqual(out.message.tool_calls![0].google!.part, part('my_tasks', {}, 's'))
  })
  await withGoogle([Response.json({ error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 400 })], async (sent) => {
    await assert.rejects(() => model.chat([{ role: 'user', content: 'q' }], [], 10, AbortSignal.timeout(5000)), (e: unknown) => e instanceof ModelProblem && e.code === 'key' && !e.message.includes('secret-key'))
    assert.equal(sent.length, 1)
  })
})

test('«Остановить» прерывает ожидание лимита', async () => {
  await withGoogle([new Response('{"retryDelay":"30s"}', { status: 429 })], async () => {
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 50)
    await assert.rejects(() => model.chat([{ role: 'user', content: 'q' }], [], 10, stop.signal), { name: 'AbortError' })
  })
})
