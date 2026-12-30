import type { EnvironmentStatusSnapshot } from './contracts.js';

export interface GodotReadiness {
  canCreateProjects: boolean;
  canExportWeb: boolean;
  version: string | null;
}

// Route explicit game requirements locally. A reference asset alone is not an
// engine selection. Ambiguous requests still go through the engine advisor.
export function requestedEngine(idea: string): 'godot' | 'web' | null {
  const text = idea.normalize('NFKC').toLowerCase();
  if (/(?:不用|不要|别用|不使用|without|avoid|no)\s*godot/u.test(text)) return 'web';
  if (/(?:用|使用|基于|采用|use|in|with)\s*godot(?:\s*4)?\b/u.test(text)) return 'godot';
  if (/\b(?:webgl|webgpu|three\.?js|babylon\.?js|web)\b|网页游戏|浏览器游戏/u.test(text)) return 'web';
  const positive = text.replace(/(?:不用|不要|并非|不是|非|without|avoid|no|not)\s*(?:3\s*d|三维)/gu, '');
  const gameplay = positive.replace(/(?:3\s*d|三维)\s*(?:模型|素材|文件|附件|打印|asset|model)/gu, '');
  if (/(?:^|[^a-z0-9.])3\s*d(?![a-z0-9])|三维/u.test(gameplay)
    || /(?:第一|第三)人称(?:射击|冒险|探索|漫游)|\b(?:first|third)[ -]person (?:shooter|adventure)\b/u.test(gameplay)) {
    return 'godot';
  }
  return null;
}

export function godotSetupIssue(godot: GodotReadiness): string | null {
  if (!godot.canCreateProjects) {
    return '未找到可用的 Godot 4，暂时无法制作这个游戏。请在「设置 → 高级与扩展 → 环境管理」恢复自动查找或选择已安装的 Godot 4，也可安装内置引擎的弧岛版本。';
  }
  if (!godot.canExportWeb) {
    const version = godot.version?.split('.official')[0] ?? '4';
    return `已检测到 Godot ${version}，缺少匹配的 Web 导出模板，暂时无法制作和预览这个游戏。请在「设置 → 高级与扩展 → 环境管理」恢复自动查找，或为当前引擎安装同版本的 Web 模板。`;
  }
  return null;
}

export function godotIssueFromSnapshot(snapshot: EnvironmentStatusSnapshot): string | null {
  const engine = snapshot.tools.find(tool => tool.id === 'godot');
  return godotSetupIssue({
    canCreateProjects: engine?.state === 'ready',
    canExportWeb: snapshot.exportTemplates.state === 'ready' && snapshot.exportTemplates.targets.web,
    version: engine?.version ?? null,
  });
}
