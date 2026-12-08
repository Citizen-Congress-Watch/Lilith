// Keep the exporter's paragraph order and explicit omission blocks intact.
export function validateDiscussionExcerpt(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || !Array.isArray((value as any).blocks))
    return '討論節錄必須包含 blocks 段落陣列'
  let previous: any
  let hasOmission = false
  for (const block of (value as any).blocks) {
    if (!block || typeof block !== 'object') return '討論段落格式錯誤'
    if (block.type === 'paragraph') {
      if (typeof block.text !== 'string' || typeof block.paragraph_id !== 'string')
        return '原文段落必須包含文字與來源段落 ID'
      if (!Number.isInteger(block.paragraph_number) || block.paragraph_number < 1 || typeof block.document_id !== 'string')
        return '原文段落必須保留來源文件與段號'
      if (!Array.isArray(block.images) || block.images.some((image: unknown) => typeof image !== 'string'))
        return '原文段落的 images 必須是網址字串陣列'
      if (previous && !hasOmission && (previous.document_id !== block.document_id || previous.paragraph_number + 1 !== block.paragraph_number))
        return '非連續段落之間必須加入中略標記'
      previous = block
      hasOmission = false
    } else if (block.type === 'omission') {
      if (block.marker !== '⋯⋯' || !['editor_removed', 'context_gap', 'mixed', 'document_boundary'].includes(block.reason))
        return '中略段落必須保留 ⋯⋯ 標記與刪節原因'
      hasOmission = true
    } else return '未知的討論段落類型'
  }
}

export function hasDiscussionText(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' &&
    Array.isArray((value as any).blocks) &&
    (value as any).blocks.some((block: any) => block?.type === 'paragraph' && typeof block.text === 'string' && block.text.trim()))
}
