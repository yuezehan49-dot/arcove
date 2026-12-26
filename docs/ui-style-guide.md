# Arcove 弧岛 · 界面设计规范

## ① 设计原则

- 弧岛以圆润的矢量伙伴和星环轨道替换原版像素角色与方格转场，营造安静的创作工作室。
- 靛蓝标出主操作，薄荷绿提示进展。状态同时配文字与图形。
- 插画集中在首页和制作场景。审批突出请求摘要，素材失败保留原因和重试入口，报告展开不挤压预览。

## ② 色彩 token

[styles.css](../src/renderer/styles.css) 定义变量，[arcove.css](../src/renderer/arcove.css) 引用。HEX 按**浅色 / 深色**排列，单值通用。

| 用途 | CSS 变量及色值 | 配套变量及色值 |
| --- | --- | --- |
| 主色与按钮文字 | `--indigo` #554BE2 | `--paper` #FFFFFF |
| 选中强调与卫星 | `--accent` #5046D9 / #B1ACFF | `--mint` #56E7BF / #72F2CA |
| 成功与警告 | `--green` #08755F / #72E7BF | `--amber` #98510D / #FFCB82 |
| 错误与信息 | `--red` #BB365B / #FF93AB | `--blue` #2069B2 / #83CFFF |
| 画布底色与面板 | `--bg` #F3F5FF / #11142B | `--panel` #FFFFFF / #191D38 |
| 正文与辅助文字 | `--text` #1C2349 / #F1F3FF | `--muted` #586589 / #AFBBDB |
| 中性描边与强描边 | `--line` #DCE2F3 / #343B60 | `--line-strong` #BAC5E3 / #515D89 |

## ③ 字体排印与商用许可

| 层级 | 字体栈，按回退顺序 | 字号 px / 字重 |
| --- | --- | --- |
| 标题 `--title` | Avenir Next、Segoe UI、PingFang SC、Microsoft YaHei、system-ui、sans-serif | 项目 18/700，设置 22/700，弹窗 23/720，首页 `clamp(30px, 3.2vw, 48px)`/750 |
| 正文 `--sans` | system-ui、PingFang SC、Microsoft YaHei、sans-serif | 阶段标签 12/600，弹窗说明 13/400，首页说明 15/400，基础正文 16/400 |
| 等宽 `--mono` | Menlo、Consolas、ui-monospace、monospace | 弹窗眉题 10/650，文件代码 11/400，审批详情 12/400 |

**商用许可**　依据 [Apple macOS Tahoe 许可 §2.E](https://www.apple.com/legal/sla/docs/macOSTahoe.pdf#page=3) 与 [Microsoft Windows 字体 FAQ](https://learn.microsoft.com/en-us/typography/fonts/font-faq)，商用应用可在获授权设备上调用本机系统字体显示界面。弧岛只声明字体名，嵌入或再分发字体文件须另核授权。

## ④ 组件规格

| 组件 | 圆角 | 1 px 实线描边 | 默认阴影 | 动效 |
| --- | --- | --- | --- | --- |
| 主按钮 | `--radius-control` 11 px | 透明 | `0 3px 9px var(--shadow)` | `--t-hover`，悬停上移 1 px |
| 首页项目卡片 | `--radius-card` 18 px | `--glass-border` 即 `--line` | `--surface-shadow` | `--t-hover`，悬停上移 2 px |
| 工作台面板 | `--radius-panel` 24 px | `--line` | `--surface-shadow` | 面板静止 |
| 设置内模型输入框 | `--radius-control` 11 px | `--line` | 无 | `--t-hover`，键盘聚焦显示 2 px 轮廓 |
| 弹窗 | `--radius-panel` 24 px | `--line` | `--float-shadow` | `--t-enter`，从下方 8 px 淡入 |

`--t-hover` 为 150 ms，`--t-enter` 为 240 ms。阴影统一取色 `--shadow`。常驻 `--surface-shadow` 用 `0 5px 18px`，浮层 `--float-shadow` 叠加 `0 22px 56px` 与 `0 4px 12px`。

## ⑤ 八阶段流水线图形语言

[流水线](../src/renderer/components/Pipeline.tsx) 用 2 px 轨道连接 36 px 圆站，站内为 16 px 线性图标。依次为需求拆解（钢笔）→ 工程骨架（叠层）→ 玩法设计（几何形）→ 素材准备（调色板）→ 场景关卡（罗盘）→ 代码实现（代码符号）→ 构建验证（圆勾）→ 完成交付（旗帜）。

待办用描边圆，当前站用靛蓝底白图标，制作中 8 px 薄荷绿卫星每 4 秒匀速绕行一周。失败时当前站变红，完成站改用绿勾，交付后八站全勾。窄屏可横滚，系统开启减少动态效果时停用动画与平滑滚动。

## ⑥ 品牌字标使用与禁用示例

**使用**　正式全称「Arcove 弧岛」。展开侧栏用 37 px [星环 A 标志](../src/renderer/assets/arcove/mark.svg)，右侧两行依次为「Arcove」（23 px/750）和「弧岛 · 游戏工作室」（10 px/500）。收起时仅留标志。窗口名用「Arcove」，Dock 与打包使用[方形应用图标](../build/icon.png)。

**禁用**　字标禁写「ArCove」或「Arcove 孤岛」。禁止拉伸标志、改色、裁掉轨道或卫星，禁止用伙伴头像、项目行星图标或旧品牌图形替代应用标志。
