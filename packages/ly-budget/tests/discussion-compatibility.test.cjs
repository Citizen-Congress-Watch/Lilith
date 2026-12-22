const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { buildSchema, findBreakingChanges, coerceInputValue, validate, parse } = require('graphql')
const { getDMMF } = require('@prisma/internals')
const root = path.resolve(__dirname, '..')
// Immutable contracts captured before this feature, from Lilith b9bc4c4.
const oldSchema = buildSchema(fs.readFileSync(path.join(__dirname, 'fixtures/pre-discussion-schema.graphql'), 'utf8'))
const schema = buildSchema(fs.readFileSync(path.join(root, 'schema.graphql'), 'utf8'))

test('all pre-discussion GraphQL fields and input contracts remain backward compatible', () => {
  assert.deepEqual(findBreakingChanges(oldSchema, schema), [])
  assert.deepEqual(validate(schema, parse(`
    query LegacyDetail($id: ID!) {
      proposal(where: {id: $id}) {
        id reason result cost freezeAmount reductionAmount
        meetings { id meetingDate location meetingRecordUrl }
        unfreezeHistory { id meetingDate }
        historicalProposals { id }
      }
    }
    mutation LegacyImport($data: ProposalCreateInput!) { createProposal(data: $data) { id } }
    mutation LegacyMeeting($data: MeetingCreateInput!) { createMeeting(data: $data) { id } }
  `)), [])
})

test('existing proposal and meeting imports do not need discussion fields', () => {
  const errors = []
  const proposal = { reason: '原案由', cost: 1000000, freezeAmount: 0, meetings: { connect: [{ id: '195' }] }, government: { connect: { id: '150' } } }
  const meeting = { meetingDate: '2025-01-20T00:00:00.000Z', location: 'plenary', meetingRecordUrl: 'https://example.com/record' }
  coerceInputValue(proposal, schema.getType('ProposalCreateInput'), (...args) => errors.push(args))
  coerceInputValue(meeting, schema.getType('MeetingCreateInput'), (...args) => errors.push(args))
  assert.deepEqual(errors, [])
})

test('all existing stored columns, defaults and uniqueness constraints are unchanged', async () => {
  const before = await getDMMF({ datamodel: fs.readFileSync(path.join(__dirname, 'fixtures/pre-discussion-schema.prisma'), 'utf8') })
  const after = await getDMMF({ datamodel: fs.readFileSync(path.join(root, 'schema.prisma'), 'utf8') })
  for (const oldModel of before.datamodel.models) {
    const model = after.datamodel.models.find(m => m.name === oldModel.name)
    assert.ok(model, oldModel.name)
    const stored = fields => fields.filter(f => f.kind !== 'object')
    const existing = stored(model.fields).filter(f => oldModel.name !== 'Proposal' || f.name !== 'isTotalReduction')
    assert.deepEqual(existing, stored(oldModel.fields), oldModel.name + ' stored columns')
    if (oldModel.name === 'Proposal') {
      const field = model.fields.find(f => f.name === 'isTotalReduction')
      assert.equal(field.type, 'Boolean')
      assert.equal(field.isRequired, true)
      assert.equal(field.default, false)
    }
    for (const key of ['dbName', 'primaryKey', 'uniqueFields', 'uniqueIndexes']) assert.deepEqual(model[key], oldModel[key], oldModel.name + ' ' + key)
  }
})
