# Arcove 弧岛模型目录

[目录源文件](../src/shared/modelCatalog.ts)是内置模型的唯一数据源。文件头的 `CATALOG_VERSION` 和 `CATALOG_UPDATED` 记录版本与核对日期。浏览内置目录无需联网，更新条目后需要重新构建应用。

## 选模型

- **首页**　点「查看模型」或当前模型名。可按系列、显示名、ID、档位和备注搜索，用空格组合关键词。选中一个不同于供应商默认值的 ID 后，新项目的引擎判断和首轮制作都使用这个 ID。重置按钮恢复默认选择。
- **API Key**　在「设置 → LLM Provider」选择或新增供应商。「模型目录」展开内置列表，「获取供应商模型」读取当前地址的 `/models`。「全部模型」合并两份列表，「供应商」只看本次返回的 ID。「测试连通」只验证列表接口。即使连接失败，仍可查看目录或手填 ID。
- **ChatGPT**　未启用供应商时，首页、工作台和「设置 → 项目默认值」合并 Codex 返回的模型和内置目录。「需账户可用」表示还要确认账户权限。推理强度取自运行时返回的能力。搜索 `6.3 Ultra` 可定位 `gpt-6.3-astra`，Ultra 仅在运行时提供时可选，参见 [OpenAI 模型目录](https://developers.openai.com/api/docs/models)和 [Codex 推理档位说明](https://help.openai.com/en/articles/20001354-choosing-a-model-in-chatgpt)。
- **工作台**　点输入框底部的模型名，搜索 `GPT` 或具体版本。点选或手填 ID 后自动保存到当前项目，下次发送生效。点「推理强度」可选运行时支持的档位。点重置按钮恢复默认模型和强度。制作中不能切换模型，仍可输入并排队。
- **项目设置**　点工作台顶部的运行状态，或进入「设置 → Agent 内核」。选择或手填「项目模型」后点「保存项目模型」，底部选项同步更新。点「跟随默认」再保存可清除覆盖。项目记录绑定选模时的供应商，切换供应商时不会把旧供应商的 ID 传给新供应商。切换项目内核会清除原会话和项目模型选择。

供应商已返回列表但其中没有所选 ID 时，界面会提示「该供应商可能不提供此模型，请确认」。允许继续自定义输入，以兼容未披露的私有部署。实际生成权限和工具能力仍须通过调用验证。

## 更新目录

1. 核对公开网关，保留完整 ID、大小写、命名空间和版本后缀。下列命令只读公开模型名，无需填入密钥。

   ```sh
   curl -fsS https://aihubmix.com/v1/models | jq -r '.data[].id' | sort -u
   curl -fsS https://openrouter.ai/api/v1/models | jq -r '.data[].id' | sort -u
   ```

2. 在 `MODEL_CATALOG` 中按系列顺序一行写一个条目。`id` 填可查到的请求 ID，`source` 填核对来源。`displayName`、`series`、`tier` 用于展示和搜索，`badge` 可填「新」或「推荐」。只在确认同一模型的完整 OpenRouter ID 后填写 `openRouterId`。公开网关未收录的本地标签须核对 [Ollama 官方库](https://ollama.com/library)，并在 `note` 写「以供应商列表为准」。不要把推理强度拼进模型 ID。
3. 合并按完整字符串去重。只有主 ID 缺席且别名出现在当前列表时，才用该别名作为选项。两种 ID 都出现时都保留。其他独有 ID 进入「其他模型」。更改目录不会迁移已保存的项目 ID。
4. 同步更新 `CATALOG_UPDATED`（年-月-日）和 `CATALOG_VERSION`（年.月.日.当日序号）。运行 `npm run typecheck`、`npm test`，核对结构、重复 ID、系列覆盖、别名和品牌门禁。新增模型沿用已有字段时只需修改目录源文件。
5. 用测试配置依次检查首页、供应商编辑和项目设置，至少覆盖一个已列出 ID、一个未列出 ID、一个自定义 ID 和恢复默认。发布前可使用本地环境注入 `NOOBI_SMOKE_BASE_URL`、`NOOBI_SMOKE_MODEL`、`NOOBI_SMOKE_API_KEY` 后运行 `npm run smoke:provider-proxy` 与 `npx tsx scripts/api-agent-smoke.ts`。真实调用可能产生费用。报告中写明上游是真实服务还是本地模拟，勿记录密钥。
