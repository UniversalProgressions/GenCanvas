export type Locale = 'zh' | 'en';

const zh = {
  'app.tagline': '把出图拖进来，记下每一次探索',
  'app.nodeCount': '{count} 个节点',
  'app.clear': '清空',

  'canvas.drop': '把图片拖到这里',
  'canvas.dropHint': '除 seed 外参数相同的图会合并成同一个节点',
  'canvas.parsing': '正在解析…',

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
  'app.clear': 'Clear',

  'canvas.drop': 'Drop images here',
  'canvas.dropHint':
    'Images sharing every parameter except the seed become one node',
  'canvas.parsing': 'Parsing…',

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
