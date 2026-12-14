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
- **Linux**（x64，glibc 2.35 或更新，如 Ubuntu 22.04、Debian 12、Fedora 36 及以后；**尚未在实体 Linux 上测试**，只通过了自动化测试）：下载 `.AppImage`（添加可执行权限后直接运行）、`.deb`（`sudo apt install ./<文件名>.deb`）或 `.rpm`（`sudo dnf install ./<文件名>.rpm`）。令牌保存在系统钥匙串中，没有可用的钥匙串时无法保存；原版 GNOME 需要安装 AppIndicator 扩展才能显示托盘图标。
- **Docker**：见下文「Docker（服务器版）」。

在应用内生成图像需要 NovelAI 订阅及 Persistent API Token。令牌可在 NovelAI 的账户设置中生成，填入本应用的「设置 → NAI 账号」后即可使用。

### 连接 AI 代理

在「设置 → AI」中允许 AI 代理连接后，点击「复制配置」并选择客户端，即可复制对应的命令或配置。菜单中有 Claude Code、Codex、Gemini CLI、VS Code、Cline、Cherry Studio，以及供 Cursor 等客户端使用的通用 JSON。复制的内容中包含连接密钥，客户端以 `Authorization` 请求头携带它，没有密钥的请求会被拒绝。密钥保存在 `%APPDATA%\Tincture`（macOS 为 `~/Library/Application Support/Tincture`，Linux 为 `~/.config/Tincture`）中，重启应用后保持不变；需要作废旧密钥时，可在同一位置选择「更换密钥」，之后各客户端需要重新添加。

从 0.5.0 或更早的版本升级后，原先添加的 AI 代理将无法连接，请重新复制配置，并在客户端中重新添加（Claude Code 中可先执行 `claude mcp remove tincture`）。

应用的本机服务只监听 127.0.0.1，并拒绝其他网站发起的请求。在桌面版中，图库接口只响应应用自身的窗口，AI 代理接口需要上述密钥，因此本机的其他程序和同一台电脑上的其他 Windows 账户无法借此读取图库或生成图像。这些措施不能防范以当前 Windows 账户运行的恶意程序，这类程序本身即可读取图库文件夹和系统加密保存的令牌。

## Docker（服务器版）

Docker 版在浏览器中使用，功能与桌面版相同，适合放在 NAS 或家中常开的电脑上，由多台设备访问。镜像支持 64 位 x86 与 ARM（`linux/amd64`、`linux/arm64`），不支持 32 位 ARM。

**仅本机使用**：

```bash
docker run -d --name tincture -p 127.0.0.1:4520:4520 -v tincture-data:/data -e TZ=Asia/Shanghai --restart unless-stopped ghcr.io/setuna00/tincture:latest
```

在浏览器中打开 http://localhost:4520 。也可以下载仓库中的 `compose.yaml`，执行 `docker compose up -d`；已下载源码时，`docker compose up -d --build` 从源码构建镜像。更新：`docker compose pull && docker compose up -d`。

**局域网中的其他设备访问**：必须设置密码。将密码写入与 `compose.lan.yaml` 同目录的 `tincture-password.txt`，然后执行 `docker compose -f compose.lan.yaml up -d`，在其他设备上打开 `http://<这台电脑的地址>:4520` 并输入密码。容器以 uid 1000 运行，Linux 上需要让该用户能读取密码文件（`sudo chown 1000:1000 tincture-password.txt && chmod 600 tincture-password.txt`）。密码文件不存在时，Docker 会创建一个同名的空文件夹，应用拒绝启动，日志中显示 `EISDIR`：删除该文件夹、创建文件后重新启动即可。不使用 compose 时，可设置环境变量 `PE_PASSWORD`（会出现在 `docker inspect` 中）或 `PE_PASSWORD_FILE`。修改密码后，所有设备需要重新登录。

同一个图库同时只能在一个页面中编辑。在其他设备或标签页中打开时，页面显示「已在另一个页面中打开」，点击「在此处打开」后，原页面完成正在进行的生成和保存后交出。

通过 HTTP 而非 HTTPS 访问局域网地址时，浏览器不允许网页写入图片到剪贴板，图片的「复制」与「复制为 NAI 图」不可用，其他功能正常；需要这些功能时，请使用下面的 HTTPS 反向代理。

**HTTPS 反向代理**：以 Caddy 为例，与 Tincture 放在同一个 compose 项目中：

```
tincture.example.com {
	request_body {
		max_size 256MB
	}
	reverse_proxy tincture:4520 {
		transport http {
			read_timeout 900s
			write_timeout 900s
		}
	}
}
```

使用其他反向代理时：读取超时至少 900 秒（AI 代理生成图像前会等待确认，最长 15 分钟），请求体上限至少 128 MB（单张图片或素材的上传上限），并关闭对 `text/event-stream` 响应的缓冲（Nginx：`proxy_buffering off`）。同时设置 `PE_TRUST_PROXY` 为代理的地址或网段（如 `172.16.0.0/12`），使登录限速按真实客户端地址计算、页面能识别 HTTPS；不设置时，所有访问者共用代理的地址，任一人连续输错密码会使所有人暂时无法登录。`PE_TRUST_PROXY` 只能在设置密码时使用。

**连接 AI 代理**：与桌面版相同，在「设置 → AI」中允许连接并「复制配置」，地址为 `http://<访问页面时的地址>/mcp`，客户端需要携带复制内容中的密钥（与登录密码无关）。Docker 版没有后台模式，AI 代理生成图像时需要有一个浏览器页面保持打开。

**数据与备份**：图库（`library.db`、`images/`、`assets/`）位于 volume 中的 `/data/library`，AI 代理密钥、登录签名密钥和日志位于 `/data/app`。NAI 令牌与其他 AI 服务的 API Key 保存在各浏览器本地，不上传到服务器，每台设备需要分别填写。备份前先停止容器：

```bash
docker compose stop
docker run --rm -v tincture_tincture-data:/data -v "$PWD":/backup busybox tar czf /backup/tincture-backup.tgz -C /data .
docker compose start
```

（volume 名称为 `<compose 项目名>_tincture-data`，可用 `docker volume ls` 查看。）

**改用主机目录、群晖等 NAS**：将 `tincture-data:/data` 改为主机路径（如 `/volume1/docker/tincture:/data`）时，该目录需要允许 uid 1000 写入（`sudo chown -R 1000:1000 /volume1/docker/tincture`）。群晖 DSM 的用户 uid 通常从 1026 开始，可以将目录授权给 uid 1000，或以 `user: "1026:100"` 运行容器（目录归该用户所有）。图库文件夹不要放在 NFS、SMB 等网络共享上。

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
