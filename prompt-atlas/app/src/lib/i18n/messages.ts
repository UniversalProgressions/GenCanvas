export type Locale = 'zh' | 'en';

const zh = {
  'app.tagline': '把出图拖进来，记下每一次探索',
  'app.nodeCount': '{count} 个节点',
  'app.edgeCount': '{count} 条边',
  'app.clear': '清空',

  'canvas.drop': '把图片拖到这里',
  'canvas.dropHint': '除 seed 外参数相同的图会合并成同一个节点',
  'canvas.parsing': '正在解析…',

  'edge.hint': '拖动节点两侧的圆点连成一条边；点击边可以写下这步的意图',
  'edge.incomparable': '无法比较（缺少参数）',
  'edge.identical': '参数相同',
  'edge.scalarMore': '还有 {count} 项',
  'edge.tagsUnit': '标签',
  'edge.inspectorTitle': '这步的意图',
  'edge.notePlaceholder': '为什么这样改？（可留空）',
  'edge.diffTitle': '参数变化',
  'edge.positive': '正向',
  'edge.negative': '负向',
  'edge.added': '新增',
  'edge.removed': '移除',
  'edge.noDiff': '两端没有任何参数差异',
  'edge.delete': '删除这条边',

  'inspector.nodeTitle': '节点详情',
  'inspector.edgeTitle': '这一步',
  'inspector.close': '关闭',
  'inspector.images': '批次图片',
  'inspector.file': '当前图片',
  'inspector.params': '参数',
  'inspector.prompt': '正向提示词',
  'inspector.negativePrompt': '负向提示词',
  'inspector.promptEmpty': '（空）',
  'inspector.raw': '原始元数据',
  'inspector.comfyGraph': 'ComfyUI 节点图',
  'inspector.comfyNodeCount': '{count} 个节点',
  'inspector.context': '探索上下文',
  'inspector.incoming': '来自',
  'inspector.outgoing': '去向',
  'inspector.noContext': '还没有和其他节点连接',
  'inspector.seedIsPerImage': 'seed 逐张不同，不在这里列出',
  'inspector.nodeNote': '节点备注',
  'inspector.nodeNotePlaceholder': '为什么从这里开始，或为什么停在这里？（可留空）',
  'inspector.pivot': '转折点',
  'inspector.pivotHint': '从这里换了一个大方向，不是微调',
  'inspector.nodeDelete': '删除这个节点',

  'skipped.title': '已跳过 {count} 个文件',
  'skipped.reason.not-an-image': '不是图片',
  'skipped.reason.duplicate': '重复',
  'skipped.reason.read-failed': '读取失败',
  'skipped.dismiss': '知道了',

  'node.imageCount': '{count} 张',
  'node.seedRange': 'seed {seeds}',

  'issue.no-metadata': '无参数',
  'issue.no-metadata.detail': '这张图里没有可读取的生成参数',
  'issue.provenance-only': '仅有来源凭证',
  'issue.provenance-only.detail': '只有 C2PA 来源凭证（{vendor}），没有生成参数',
  'issue.unsupported-format': '{format} 暂不支持',
  'issue.unsupported-format.detail': '当前解析库只能读取 PNG / JPEG / WebP 的元数据',
  'issue.unrecognized-metadata': '无法识别',
  'issue.unrecognized-metadata.detail': '有元数据，但不属于已知的生成工具格式',
  'issue.corrupt': '无法读取',
  'issue.corrupt.detail': '文件解析失败：{detail}',
  'issue.unverified-batch': '批次未校验',
  'issue.unverified-batch.detail': '这些图没有参数，无法确认它们属于同一次生成',
  'issue.params-differ': '{count} 处参数不同',
  'issue.params-differ.detail': '与本次拖入中最大的那一组相比：',
} as const;

export type MessageKey = keyof typeof zh;

const en: Record<MessageKey, string> = {
  'app.tagline': 'Drop your renders in, keep a record of every exploration',
  'app.nodeCount': '{count} nodes',
  'app.edgeCount': '{count} edges',
  'app.clear': 'Clear',

  'canvas.drop': 'Drop images here',
  'canvas.dropHint':
    'Images sharing every parameter except the seed become one node',
  'canvas.parsing': 'Parsing…',

  'edge.hint':
    'Drag between the dots on two nodes to link them; click an edge to note your intent',
  'edge.incomparable': 'Cannot compare (missing parameters)',
  'edge.identical': 'Identical parameters',
  'edge.scalarMore': '+{count} more',
  'edge.tagsUnit': 'tags',
  'edge.inspectorTitle': 'Intent of this step',
  'edge.notePlaceholder': 'Why this change? (optional)',
  'edge.diffTitle': 'Parameter changes',
  'edge.positive': 'Positive',
  'edge.negative': 'Negative',
  'edge.added': 'added',
  'edge.removed': 'removed',
  'edge.noDiff': 'No parameter differences across this edge',
  'edge.delete': 'Delete this edge',

  'inspector.nodeTitle': 'Node details',
  'inspector.edgeTitle': 'This step',
  'inspector.close': 'Close',
  'inspector.images': 'Batch images',
  'inspector.file': 'Current image',
  'inspector.params': 'Parameters',
  'inspector.prompt': 'Positive prompt',
  'inspector.negativePrompt': 'Negative prompt',
  'inspector.promptEmpty': '(empty)',
  'inspector.raw': 'Raw metadata',
  'inspector.comfyGraph': 'ComfyUI node graph',
  'inspector.comfyNodeCount': '{count} nodes',
  'inspector.context': 'Exploration context',
  'inspector.incoming': 'From',
  'inspector.outgoing': 'To',
  'inspector.noContext': 'Not connected to anything yet',
  'inspector.seedIsPerImage': 'Seeds differ per image, so they are listed above',
  'inspector.nodeNote': 'Node note',
  'inspector.nodeNotePlaceholder':
    'Why you started here, or why you stopped (optional)',
  'inspector.pivot': 'Turning point',
  'inspector.pivotHint':
    'A new direction begins here, rather than a tweak of what came before',
  'inspector.nodeDelete': 'Delete this node',

  'skipped.title': 'Skipped {count} file(s)',
  'skipped.reason.not-an-image': 'not an image',
  'skipped.reason.duplicate': 'duplicate',
  'skipped.reason.read-failed': 'unreadable',
  'skipped.dismiss': 'Dismiss',

  'node.imageCount': '{count} images',
  'node.seedRange': 'seed {seeds}',

  'issue.no-metadata': 'No parameters',
  'issue.no-metadata.detail': 'No readable generation parameters in this file',
  'issue.provenance-only': 'Provenance only',
  'issue.provenance-only.detail':
    'Only C2PA Content Credentials ({vendor}), no generation parameters',
  'issue.unsupported-format': '{format} unsupported',
  'issue.unsupported-format.detail':
    'The parser can only read metadata from PNG / JPEG / WebP',
  'issue.unrecognized-metadata': 'Unrecognized',
  'issue.unrecognized-metadata.detail':
    'Metadata is present but matches no known generation tool',
  'issue.corrupt': 'Unreadable',
  'issue.corrupt.detail': 'Could not parse the file: {detail}',
  'issue.unverified-batch': 'Batch unverified',
  'issue.unverified-batch.detail':
    'These files carry no parameters, so grouping them is an assumption',
  'issue.params-differ': '{count} parameter(s) differ',
  'issue.params-differ.detail': 'Compared to the largest group in this drop:',
};

export const messages: Record<Locale, Record<MessageKey, string>> = { zh, en };
