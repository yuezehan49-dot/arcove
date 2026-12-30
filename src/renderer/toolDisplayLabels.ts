/**
 * User-facing display labels for internal Agent tool protocol identifiers.
 * Keeps raw snake_case protocol names out of the Arcove EventStream UI.
 */

export const ARCOVE_TOOL_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  arcove_image_generate: '生成图片',
  arcove_audio_generate: '生成音频',
  arcove_model3d_generate: '生成 3D 模型',
  arcove_audio_synthesize: '合成程序音效',
  arcove_asset_plan: '规划素材工单',
  arcove_asset_register: '登记项目素材',
  arcove_asset_list: '查询项目素材',
  fs_read: '读取文件',
  fs_write: '写入文件',
  fs_list: '浏览目录',
  fs_patch: '修改文件片段',
  shell: '执行命令',
};

const MEDIA_ACTION_SUFFIX_LABELS: Readonly<Record<string, string>> = {
  image_generate: '生成图片',
  audio_generate: '生成音频',
  model3d_generate: '生成 3D 模型',
  audio_synthesize: '合成程序音效',
  asset_plan: '规划素材工单',
  asset_register: '登记项目素材',
  asset_list: '查询项目素材',
};

export function formatToolDisplayLabel(rawToolName: string | null | undefined): string {
  const cleaned = (rawToolName ?? '').trim();
  if (!cleaned) return '';
  const direct = ARCOVE_TOOL_DISPLAY_LABELS[cleaned];
  if (direct) return direct;
  const suffixMatch = /^[a-z0-9]+_([a-z0-9_]+)$/iu.exec(cleaned);
  if (suffixMatch?.[1]) {
    const mapped = MEDIA_ACTION_SUFFIX_LABELS[suffixMatch[1].toLowerCase()];
    if (mapped) return mapped;
  }
  return cleaned;
}

/**
 * Formats event titles so protocol tool identifiers render as localized Arcove
 * labels (including historical persisted event logs).
 */
export function formatEventTitleForDisplay(title: string): string {
  if (!title) return title;
  return title
    .replace(
      /\b([a-z0-9]+_(?:image_generate|audio_generate|model3d_generate|audio_synthesize|asset_plan|asset_register|asset_list)|fs_read|fs_write|fs_list|fs_patch)\b/giu,
      (match) => formatToolDisplayLabel(match),
    )
    .replace(/^(素材工具|工具)(?:\s*·\s*|\s+)(?=\S)/u, '$1 · ');
}
