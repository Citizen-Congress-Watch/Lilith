const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => {
  const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  })
  module._compile(result.outputText, filename)
}
const { validateDiscussionExcerpt, hasDiscussionText } = require('../discussion-excerpt.ts')
const paragraph = (n) => ({ type: 'paragraph', text: '主席：保留。', paragraph_id: `doc:${n}`, document_id: 'doc', paragraph_number: n, images: [], source_url: 'https://example.com/record' })
const excerpt = { blocks: [paragraph(1), { type: 'omission', marker: '⋯⋯', reason: 'editor_removed' }, paragraph(3)] }
function load(strategy) {
  process.env.ACCESS_CONTROL_STRATEGY = strategy
  for (const name of Object.keys(require.cache)) if (name.endsWith('.ts') && name.startsWith(path.resolve(__dirname, '..'))) delete require.cache[name]
  return require('../lists/ProposalDiscussion.ts').default
}
test('preserves explicit gaps, rejects missing gaps and malformed blocks', () => {
  const before = JSON.stringify(excerpt)
  assert.equal(validateDiscussionExcerpt(excerpt), undefined)
  assert.equal(JSON.stringify(excerpt), before)
  assert.match(validateDiscussionExcerpt({ blocks: [paragraph(1), paragraph(3)] }), /中略/)
  assert.match(validateDiscussionExcerpt({ blocks: [paragraph(1), { ...paragraph(2), document_id: 'other' }] }), /中略/)
  assert.match(validateDiscussionExcerpt({ blocks: [{ type: 'html', text: '<b>changed</b>' }] }), /未知/)
  assert.equal(hasDiscussionText({ blocks: [{ type: 'omission', marker: '⋯⋯' }] }), false)
})
test('published excerpts require real relations; pending outcomes remain independent', async () => {
  const list = load('cms')
  const check = async (resolvedData, item, current = null) => {
    const errors = []
    await list.hooks.validateInput({ resolvedData, item, context: { query: { ProposalDiscussion: { findOne: async () => current } } }, addValidationError: (e) => errors.push(e) })
    return errors
  }
  const data = { excerpt, publishStatus: 'published', meeting: { connect: { id: '195' } }, proposals: { connect: [{ id: '12' }, { id: '13' }] }, outcomeConfirmation: 'needs_check', outcome: '' }
  assert.deepEqual(await check(data), [])
  assert.equal((await check({ excerpt, publishStatus: 'published' })).length, 2)
  assert.equal((await check({ ...data, excerpt: { blocks: [] } })).length, 1)
  assert.deepEqual(await check({ excerpt, publishStatus: 'draft' }), [])
  assert.deepEqual(await check({ outcome: '保留' }, { id: 1, excerpt, publishStatus: 'published' }, { meeting: { id: '195' }, proposals: [{ id: '12' }] }), [])
  assert.equal((await check({ proposals: { disconnect: [{ id: '12' }] } }, { id: 1, excerpt, publishStatus: 'published' }, { meeting: { id: '195' }, proposals: [{ id: '12' }] })).length, 1)
  assert.equal((await check({ proposals: { set: [] } }, { id: 1, excerpt, publishStatus: 'published' }, { meeting: { id: '195' }, proposals: [{ id: '12' }] })).length, 1)
  assert.deepEqual(await check({ proposals: { set: [{ id: '13' }] } }, { id: 1, excerpt, publishStatus: 'published' }, { meeting: { id: '195' }, proposals: [{ id: '12' }] }), [])
})
test('public services hide draft discussions and deny writes; CMS retains drafts', () => {
  for (const strategy of ['gql', 'preview']) {
    const list = load(strategy)
    assert.deepEqual(list.access.filter.query(), { publishStatus: { equals: 'published' } })
    for (const operation of ['create', 'update', 'delete']) assert.equal(list.access.operation[operation](), false)
  }
  assert.equal(load('cms').access.filter.query(), true)
})
