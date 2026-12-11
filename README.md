<p align="center"><img src="assets/logo/tincture.svg" width="96" alt="Tincture"></p>
<h1 align="center">Tincture</h1>
<p align="center">面向 NovelAI 图像生成的桌面端 Prompt 编辑器</p>
<p align="center">
  <a href="https://github.com/setuna00/tincture/releases/latest">下载</a> ·
  <a href="README.en.md">English</a> ·
  <a href="https://github.com/setuna00/tincture/releases/latest"><img src="https://img.shields.io/github/v/release/setuna00/tincture" alt="版本" align="absmiddle"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/setuna00/tincture" alt="许可证" align="absmiddle"></a>
</p>

![Tincture 编辑器与图片生成](assets/readme/editor-zh.png)

Tincture 以区块为单位组织 Prompt。每个区块包含一组相关的 tag，可以单独拖动排序、启用或停用；tag 权重通过滚轮即可调整，无需手动输入括号或数值。tag 数据以 Danbooru 为基础，写法与 NovelAI 的 tag 补全保持一致，并为约四万个常用 tag 提供中文名称与释义，支持中文及拼音检索，输入时还会推荐常用的搭配。

编辑好的区块和角色可以保存为模板，在其他文档中直接拖入复用，也可以导出为内嵌模板数据的 PNG 模板卡，拖入或粘贴到应用中即可重新导入；随机区块可按规则从画师库或 tag 分类中抽取内容。在需要同时管理数十个 tag、反复调整构图与风格时，这种方式比在单个文本框中编辑整段 Prompt 更清晰，也便于积累可复用的组合。

配置 NovelAI API 令牌后，可在应用内直接生成图像，结果自动保存至本地图库，并按文档记录版本。也可以接入第三方 AI 服务修改 Prompt，修改内容会先以预览形式逐项列出，确认后再应用。未配置令牌时，同样可以完成编辑，再将 Prompt 复制到 NovelAI 网页端使用。

![问 AI 修改文档的预览](assets/readme/ai-edit-zh.png)

## 其他功能

- 画师库：收录约 4.9 万位 Danbooru 画师及其代表作品，可按题材查找、整理成合集，或在随机区块中抽取；选中画师 tag 时，可查看画风相近的画师并直接替换
- 百科：按分类浏览 tag 及其中文释义，可整理为自定义列表
- 出图工具：支持 V4、V4.5、V5 的生成参数、角色与参考图，以及放大、Enhance、变体与局部重绘
- 与 NovelAI 互通：可从 NovelAI 生成的图像中导入 Prompt 与参数，也可将当前文档复制为 NovelAI 能直接读取的图像
- 界面语言：提供中文与英文界面，可在「设置 → 通用」中切换
- AI 代理：通过 MCP，让 Claude Code、Cursor 等工具查询 tag、编辑文档与随机区块、设置 Vibe 参考图并生成图像，生成时可限定花费的 Anlas；以 `--background` 参数启动时，应用在系统托盘中运行，不显示窗口

## 下载与使用

安装包在 [Releases](https://github.com/setuna00/tincture/releases) 页面：

- **Windows**（Windows 10 或 Windows 11，64 位）：下载 `Tincture-x.y.z.zip`，解压后运行 `Tincture.exe`，无需安装。由于应用暂未进行代码签名，首次运行时 Windows SmartScreen 可能出现安全提示，选择「更多信息」后点击「仍要运行」即可。
- **macOS**（macOS 13 或更新；**尚未在实体 Mac 上测试**，只通过了自动化测试）：Apple 芯片下载 `Tincture-x.y.z-mac-arm64.dmg`，Intel 芯片下载 `Tincture-x.y.z-mac-x64.dmg`，打开后将 Tincture 拖入「应用程序」。应用未经 Apple 公证，首次打开会被系统拦截：macOS 15 及以上在「系统设置 → 隐私与安全性」中点击「仍要打开」，macOS 13 与 14 按住 Control 点按应用后选择「打开」。

在应用内生成图像需要 NovelAI 订阅及 Persistent API Token。令牌可在 NovelAI 的账户设置中生成，填入本应用的「设置 → NAI 账号」后即可使用。

### 连接 AI 代理

在「设置 → AI」中允许 AI 代理连接后，点击「复制配置」并选择客户端，即可复制对应的命令或配置。菜单中有 Claude Code、Codex、Gemini CLI、VS Code、Cline、Cherry Studio，以及供 Cursor 等客户端使用的通用 JSON。复制的内容中包含连接密钥，客户端以 `Authorization` 请求头携带它，没有密钥的请求会被拒绝。密钥保存在 `%APPDATA%\Tincture`（macOS 为 `~/Library/Application Support/Tincture`）中，重启应用后保持不变；需要作废旧密钥时，可在同一位置选择「更换密钥」，之后各客户端需要重新添加。

从 0.5.0 或更早的版本升级后，原先添加的 AI 代理将无法连接，请重新复制配置，并在客户端中重新添加（Claude Code 中可先执行 `claude mcp remove tincture`）。

应用的本机服务只监听 127.0.0.1，并拒绝其他网站发起的请求。在桌面版中，图库接口只响应应用自身的窗口，AI 代理接口需要上述密钥，因此本机的其他程序和同一台电脑上的其他 Windows 账户无法借此读取图库或生成图像。这些措施不能防范以当前 Windows 账户运行的恶意程序，这类程序本身即可读取图库文件夹和系统加密保存的令牌。

## 开发

开发环境需要 Node.js 24 或更高版本，依赖通过 pnpm 安装。

```bash
pnpm install
npm run dev:test   # 以测试模式启动，使用临时图库，不影响本地数据
npm run release    # 构建便携版，输出至 release/ 目录
```

## 声明

本项目为非官方项目，与 NovelAI 及 Anlatan 无任何关联，NovelAI 是 Anlatan 的商标。应用的网络访问与数据存储方式详见 [PRIVACY.md](PRIVACY.md)，第三方数据与依赖的许可信息详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 许可证

本项目基于 Apache License 2.0 开源。
