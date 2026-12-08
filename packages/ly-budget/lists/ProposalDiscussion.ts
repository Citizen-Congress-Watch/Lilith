import { list } from '@keystone-6/core'
import { json, relationship, select, text } from '@keystone-6/core/fields'
import { gqlReadOnly } from '../access'
import { isReadOnly } from '../security-config'
import { hasDiscussionText, validateDiscussionExcerpt } from '../discussion-excerpt'

export default list({
  fields: {
    reviewItemId: text({ label: '來源審議紀錄 ID', isIndexed: 'unique', validation: { isRequired: true } }),
    meeting: relationship({ label: '會議', ref: 'Meeting.discussions' }),
    proposals: relationship({ label: '相關提案', ref: 'Proposal.discussions', many: true }),
    committee: text({ label: '原案委員會' }),
    caseNumber: text({ label: '原案號' }),
    outcome: text({ label: '本次會議處理結果', ui: { description: '僅記錄此次會議結果，不會改寫提案最終審議結果。' } }),
    outcomeConfirmation: select({
      label: '處理結果確認狀態', defaultValue: 'draft',
      options: [
        { value: 'draft', label: '草稿' }, { value: 'needs_check', label: '待確認' },
        { value: 'confirmed', label: '已確認' }, { value: 'corrected', label: '已修正確認' },
      ],
    }),
    mergedIntoCase: text({ label: '併入母案原案號' }),
    excerpt: json({ label: '討論節錄', defaultValue: { blocks: [] }, ui: { description: '貼入網站匯出資料的 excerpt，保留原文段落與 omission 中略標記。' } }),
    sourceDocuments: json({ label: '來源文件', defaultValue: [] }),
    proposalRefs: json({ label: '原始提案配對資料', defaultValue: [] }),
    evidenceSha256: text({ label: '逐案證據 SHA256' }),
    sourceSha256: text({ label: '來源資料 SHA256' }),
    publishStatus: select({ label: '發布狀態', defaultValue: 'draft', isIndexed: true,
      options: [{ value: 'draft', label: '草稿' }, { value: 'published', label: '已發布' }],
    }),
  },
  hooks: {
    validateInput: async ({ resolvedData, item, context, addValidationError }) => {
      const excerpt = resolvedData.excerpt === undefined ? item?.excerpt : resolvedData.excerpt
      const error = validateDiscussionExcerpt(excerpt)
      if (error) addValidationError(error)
      const status = resolvedData.publishStatus ?? item?.publishStatus
      if (status !== 'published') return
      if (!hasDiscussionText(excerpt)) addValidationError('發布前須保留至少一段討論原文')
      // Resolved relationship input is not persisted yet: validate the effective relation.
      const meetingChange = resolvedData.meeting
      const currentMeeting = item ? await context.query.ProposalDiscussion.findOne({
        where: { id: String(item.id) }, query: 'meeting { id } proposals { id }',
      }) : null
      const meetingId = meetingChange?.connect?.id ?? (meetingChange?.disconnect ? null : currentMeeting?.meeting?.id)
      if (!meetingId) addValidationError('發布前須關聯真正的 Meeting')
      const proposalChange = resolvedData.proposals
      const proposalIds = new Set((proposalChange?.set ?? currentMeeting?.proposals ?? []).map((p: { id: string }) => String(p.id)))
      for (const p of proposalChange?.disconnect ?? []) proposalIds.delete(String(p.id))
      for (const p of proposalChange?.connect ?? []) proposalIds.add(String(p.id))
      if (!proposalIds.size) addValidationError('發布前須關聯至少一筆真正的 Proposal')
    },
  },
  ui: { label: '提案審議過程', labelField: 'reviewItemId', listView: { initialColumns: ['meeting', 'committee', 'caseNumber', 'outcome', 'publishStatus'] } },
  access: {
    operation: gqlReadOnly() as any,
    filter: { query: () => isReadOnly ? { publishStatus: { equals: 'published' } } : true },
  },
})
