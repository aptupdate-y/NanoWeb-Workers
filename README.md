# NanoWeb Workers

在自己的 Cloudflare 账号里运行一个带密码的云端浏览器。输入网址，可以打开可操作的浏览器窗口、保存网页截图，或把页面正文存成 Markdown。部署好就能关掉电脑，无需 VPS。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/aptupdate-y/NanoWeb-Workers)

[下载源码 ZIP](https://github.com/aptupdate-y/NanoWeb-Workers/archive/refs/heads/main.zip) · [Windows 和 macOS 安装](INSTALL.md) · [免费域名和轮换](DOMAINS.md) · [安全与隐私](SECURITY.md) · [VPS 版 NanoWeb](https://github.com/aptupdate-y/NanoWeb)

![NanoWeb 管理员登录后的工作区，三个入口分别用于实时浏览、网页截图和纯文字](web/preview.png)

## 先选一条安装路线

| 我想怎么用 | 从这里开始 | 需要准备 |
| --- | --- | --- |
| 只想先打开一个网站，或已有自己的域名 | [在网页上部署](#方法一-在网页上部署) | Cloudflare 账号和 GitHub 账号 |
| 需要 Pages 备用入口，或者打算用免费临时域名 | [下载后双击安装](#方法二-下载后双击安装) | Cloudflare 账号和一台装了 Node.js 的电脑 |
| 已经装好，想让 Cloudflare 自动换域名 | [设置自动轮换](DOMAINS.md) | 方法二的安装目录和独立的 Pages 编辑令牌 |

两条路线选一条即可。分别执行会创建两个独立站点。项目使用 Browser Run 和 SQLite Durable Object，需要绑定资源并做首次迁移。只把某个 JS 文件粘进在线编辑器会缺少这些配置。

## 方法一 在网页上部署

1. 点击上方 **Deploy to Cloudflare**，登录 Cloudflare，按提示连接 GitHub。选择自己的账号和仓库名。遇到要设置 `workers.dev` 子域名的提示，选一个可用的名字。
2. 找到 **SETUP_KEY**。用密码管理器生成一串 32 位随机字母数字，自己保存一份，再填入这个框。它只用于第一次设置。不要使用 Cloudflare 或 GitHub 的登录密码。
3. 保留默认的 Wrangler 部署方式，点击部署。完成后打开 Cloudflare 给出的 **网站地址**，一般以 `.workers.dev` 结尾。
4. 如果出现「还差一次配置」，打开 [Cloudflare 控制台](https://dash.cloudflare.com/) → Workers & Pages → 刚建的 Worker → Settings → Variables and Secrets → Add。类型选 **Secret**，名称填 `SETUP_KEY`，值填上一步自己的随机串，保存并部署。回到网站点「重新检查」。
5. 按下面的[第一次打开网站](#第一次打开网站)完成设置。如果平台未自动填写构建指令，[这里有手动配置表](INSTALL.md#网页部署的构建设置)。

有自己的域名时，在 Worker 的 **Settings → Domains & Routes → Add → Custom Domain** 绑定同一账号下已由 Cloudflare 托管的域名。先确认没有其他服务在用这个名字。

## 方法二 下载后双击安装

1. 安装 [Node.js 24 LTS](https://nodejs.org/zh-cn/download)。Windows 使用默认选项即可。
2. [下载 ZIP](https://github.com/aptupdate-y/NanoWeb-Workers/archive/refs/heads/main.zip)，完整解压，在包含 `package.json` 的文件夹里双击 **install.cmd**。macOS 或 Linux 在该目录执行 `sh install.sh`。
3. 安装器会先做自检。需要授权时，打开终端显示的 Cloudflare 官方链接，在官网输入设备码。若有多个账号，按序号选择。
4. 脚本会显示 Worker 和 Pages 地址。在 Windows 上会打开密钥文件和入口检测页。**从 `.nano/bootstrap.json` 复制 SETUP_KEY 右边的值**，不含双引号。选一个能打开的地址完成首次设置。

想复制一段命令直接安装，或想先在本机测试，请看 [Windows PowerShell 与 macOS / Linux 命令](INSTALL.md)。需要轮换时，再在同一个目录执行 `npm run domains`，按[域名教程](DOMAINS.md)保存 Pages 令牌。

## 第一次打开网站

| 输入框 | 填什么 | 以后还用吗 |
| --- | --- | --- |
| 一次性初始化密钥 | 方法一自己填写的 SETUP_KEY，或方法二安装器生成的值 | 初始化成功后不再使用 |
| 访问密码 | 自定至少 10 位，给受邀访客使用 | 日常访问 |
| 管理密码 | 自定至少 12 位，不能和访问密码相同 | 管理站点，仅自己保管 |

<details>
<summary>查看初始化页面截图</summary>

![首次进入站点时需要填写的三个输入框](web/setup.png)

</details>

点击「保存并初始化」。网站只有一个密码框，不需要用户名。先用管理密码登录，看到右上角的「管理」就表示成功了。点开可以修改标题、公告、快捷网址、会话时长和两种密码。

**第一次测试**　选「网页截图」，输入 `example.com`，点「截图」。出现网页图片后，点「保存截图」。再选「实时浏览」并允许弹窗，试着滚动网页，用完回到首页点「结束」。

## 功能和使用限制

| 模式 | 使用方式 |
| --- | --- |
| 实时浏览 | 在 Cloudflare 远程 Chrome 中交互，默认 2 分钟，管理员可选 1、2、3 或 5 分钟。超时或空闲回收后需重新打开 |
| 网页截图 | 取回 1280 × 850 的首屏 JPEG，可下载 |
| 纯文字 | 提取正文，支持复制和保存为 Markdown，最多返回 160,000 个字符 |
| YouTube | 识别视频链接后可选本机官方嵌入播放器，需要本机能连接 YouTube。远程窗口的声音、画质、媒体格式、登录和验证码受平台及网站限制，不承诺视频一定能播放 |

- 按 [Browser Run 当前额度](https://developers.cloudflare.com/browser-run/limits/)，Workers Free 每个账号每天合计有 **10 分钟**浏览器时间。截图和正文提取也会用额度。多人共用时，请及时结束会话。付费账号可能产生费用。
- 实时窗口需要能连接 `live.browser.run`。即使首页打开正常，实时窗口仍可能受网络影响。中国大陆不同运营商对默认域名的可达性不同，请在实际网络中使用入口检测页。
- 对外只分享首页和访问密码。**不要转发 Live View 实时窗口链接**，拿到它的人在有效期内可能操作同一会话。不同登录会话新建的浏览器各自独立。切换域名后需要重新登录。
- 默认不申请第三方域名。可选的域名轮换使用 Cloudflare Cron 和 Sitey 的域名接口。无需常驻电脑、外部定时服务器或聊天机器人。

## 有问题时

| 遇到的情况 | 先这样检查 |
| --- | --- |
| 无法初始化 | 检查 SETUP_KEY 是否至少 20 位、是否写入运行时 Secret，复制时去掉两侧引号 |
| 网页按钮构建失败 | 看 [构建设置与排错](INSTALL.md#网页部署的构建设置)，确认使用 Node.js 24 和根目录的 wrangler.jsonc |
| 首页能开，实时窗口打不开 | 允许弹窗，检查 `live.browser.run` 和剩余额度，先用截图测试 |
| 看到 429 | 等待创建频率限制恢复，并在 Cloudflare 查看当天额度 |
| 本地安装中断 | 保留原目录和 `.nano`，在原目录重试。用 `npm run doctor` 检查环境和入口 |
| 只有一个入口可用 | 使用可用入口。轮换用户可收藏 Pages 的 `/entry` 或离线保存 `.nano/latest.html` |

开发与维护见 [安装、更新和本地验证](INSTALL.md)。请仅访问有权使用的内容，并遵守服务商及目标网站的规则。

本项目按 [AGPL-3.0-only](LICENSE) 发布。依赖及其版本见 [package.json](package.json) 与 [package-lock.json](package-lock.json)。
