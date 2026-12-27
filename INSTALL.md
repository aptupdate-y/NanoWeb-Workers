# 安装、更新和自检

[返回首页](README.md) · [域名轮换](DOMAINS.md)

## Windows 上复制安装

先安装 [Node.js 24 LTS](https://nodejs.org/zh-cn/download)，关闭已有终端。在开始菜单里打开 **PowerShell**，把下面整段复制进去，按回车。这段命令会把本仓库的 main 分支下载到你的用户目录，解压并启动安装器。已有同名目录时会停止，避免覆盖原来的密钥。

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Get-Command node.exe, npm.cmd | Out-Null
  $folder = Join-Path $HOME 'NanoWeb-Workers-main'
  if (Test-Path $folder) { throw 'The folder already exists. Open it and run install.cmd there.' }
  $zip = Join-Path $env:TEMP ('NanoWeb-' + [guid]::NewGuid() + '.zip')
  Invoke-WebRequest -UseBasicParsing 'https://github.com/aptupdate-y/NanoWeb-Workers/archive/refs/heads/main.zip' -OutFile $zip
  Expand-Archive -LiteralPath $zip -DestinationPath $HOME
  Set-Location -LiteralPath $folder
  .\install.cmd
}
```

也可以[手动下载 ZIP](https://github.com/aptupdate-y/NanoWeb-Workers/archive/refs/heads/main.zip)，右键「全部解压」后双击 `install.cmd`。无需管理员权限。不要在压缩包预览窗口里运行。若 PowerShell 报无法加载 npm.ps1，下面所有 npm 命令都可以改成 `npm.cmd`。

## macOS 或 Linux 上复制安装

需要 Node.js 24 LTS、npm 和 Git。打开终端，复制以下三行。安装器在你的电脑上执行，部署完成后可以退出。

```sh
git clone https://github.com/aptupdate-y/NanoWeb-Workers.git &&
cd NanoWeb-Workers &&
sh install.sh
```

## 看到什么算成功

1. 安装器先用锁定版本的依赖运行测试及打包检查，再调用官方 Wrangler 登录。设备码只填在 Wrangler 指定的 Cloudflare 官方页面。授权给本地部署工具即可。
2. 看到 `[可以访问]` 和 HTTPS 地址后打开网站。若出现 `[等待生效或检查网络]`，可在稍后打开 `.nano/check.html` 再测。该文件仅测试站点的健康接口。未部署 Pages 或 Pages 失败时，可以先访问 Worker。
3. 用文本编辑器打开 `.nano/bootstrap.json`。Mac 访达显示隐藏文件可按 Command + Shift + 句号。在网站输入 SETUP_KEY，设置两个密码。[查看初始化示例](README.md#第一次打开网站)。
4. **把整个 .nano 目录保存在私密位置**。项目名、账号选择和可选域名密钥都在里面。不要把安装后的目录压缩给别人。首次初始化成功后可以删除本地 bootstrap.json 和云端 SETUP_KEY，重新添加密钥不会重开初始化。
5. 需要动态入口时，接着看[自动轮换](DOMAINS.md)。只使用固定入口可以到此结束。

## 网页部署的构建设置

使用 [Cloudflare 官方部署入口](https://deploy.workers.cloudflare.com/?url=https://github.com/aptupdate-y/NanoWeb-Workers) 时，平台会引导你创建或连接自己的仓库。请核对账号和仓库访问范围。服务端构建和本地安装是两条独立路线，请避免同时运行。

| 设置 | 值 |
| --- | --- |
| 项目类型 | Workers |
| 根目录 | 仓库根目录 |
| 构建命令 | `npm run build` |
| 部署命令 | `npx wrangler deploy` |
| 构建环境 | Node.js 24，必要时设 `NODE_VERSION=24` |
| 运行时 Secret | `SETUP_KEY`，至少 20 位随机字符，每个部署单独生成 |
| Browser Run 绑定 | `BROWSER` |
| Durable Object 绑定 | `SITE`，类名 `NanoSite`，首次 SQLite 迁移由配置文件声明 |

如果 Cloudflare 要求 Worker 名与配置一致，请使用 `nanoweb-workers` 或把自己仓库的 `wrangler.jsonc` 中的 `name` 改为对应项目名。不要覆盖已有的其他 Worker。构建环境变量与运行时 Secret 属于不同位置，缺少密钥时按[首页说明](README.md#方法一-在网页上部署)添加。

[官方部署按钮说明](https://developers.cloudflare.com/workers/platform/deploy-buttons/) · [Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Live View](https://developers.cloudflare.com/browser-run/features/live-view/)

## 本地命令

以下命令都在包含 package.json 的目录中运行。用过 install.cmd 或 install.sh 的用户无需再次安装依赖。

| 命令 | 用途 |
| --- | --- |
| `npm ci` | 安装锁定依赖 |
| `npm run check` | 运行测试，预检 Worker 和 Pages。不会登录、发布、申请域名或更改 .nano |
| `npm run doctor` | 检查 Node.js、本地依赖、绑定和本地项目的可用地址 |
| `npm run deploy` | 本地安装方式的 Worker 与 Pages 部署或更新 |
| `npm run deploy -- --worker-only` | 仅部署 Worker，已有 Pages 项目会保留 |
| `npm run deploy -- --no-login` | 不开启交互授权，适合已配置凭据的终端 |
| `npm run deploy -- --preview` | 额外发布 Pages 预览。它使用同一个后台与数据 |
| `npm run domains` | 配置可选域名模块，详见域名教程 |

开发时可以在本地创建 .dev.vars，填入仅本地使用的随机 SETUP_KEY，执行 `npm run dev`。本地环境可以验证界面和存储。真实远程浏览、限额及第三方证书仍要用自己的账号验证。测试中的 Browser Run 和域名服务使用模拟响应，不会为你申请资源。

## 更新和停用

- **用网页部署的项目**　更新自己的 Git 仓库，在原 Worker 重新构建。保持原有项目名、绑定、密钥和迁移记录。
- **用安装器部署的项目**　先备份 .nano。Git 用户可在原目录运行 `git pull --ff-only`，ZIP 用户把新版源文件覆盖到原目录，注意保留隐藏文件。再运行安装脚本。丢失 .nano/project.json 会生成新项目。网页部署后直接运行本地安装器也会新建独立项目。
- **授权异常**　检查 Wrangler 的当前账号。更换本地部署账号可执行 `npx wrangler login --device`。多账户时选择保存的原账号。如果曾仅授权 Worker，需要用包含 Pages 权限的登录重新部署。
- **停止轮换**　到管理后台把策略改为「只检查」，再按需撤销 Pages 令牌或 Sitey 专用登录。停用整个站点前，先处理自定义域名和站外 DNS，核对项目名称，再在控制台操作。删除 Worker 和关联存储可能导致配置丢失。
